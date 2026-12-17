#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""API路由模块"""

from flask import jsonify, request
from industry_names import full_industry_name
import pymysql
import pymysql.cursors
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
import pandas as pd
from datetime import datetime, timezone
from functools import lru_cache
import json
import re
from data_fetchers import get_realtime_data, get_timeline_data, get_minute_kline, get_daily_kline, get_money_flow, get_money_flow_history, get_money_flow_realtime_kline, get_fundamental_data, get_industry_comparison, get_news_from_stock, get_guba_posts, get_market_sentiment_stats, calculate_stock_volume_prediction
from technical_indicators import get_comprehensive_data, get_comprehensive_data_with_indicators, calculate_market_sentiment, get_latest_sentiment_summary
from data_formatters import format_for_ai, to_json
import requests
import os
from datetime import date, timedelta
from models import get_db, SessionLocal
import models
from db import (
    get_watchlist, add_to_watchlist, remove_from_watchlist, update_watchlist_order,
    get_config, set_config, get_all_configs,
    get_agents, get_agent, create_agent, update_agent, delete_agent,
    get_cached_analysis, save_analysis_cache,
    create_debate_job, update_debate_job, get_debate_job, list_debate_jobs, cancel_debate_job, delete_debate_job,
    upsert_volume_prediction, get_volume_predictions_dict,
    create_trading_log, get_trading_logs, get_trading_log, update_trading_log, delete_trading_log,
    create_trade_action, get_trade_actions, delete_trade_action, recalculate_log_summary,
    create_trade_tag, get_trade_tags, delete_trade_tag,
    add_log_tag, remove_log_tag, get_log_tags, get_trading_log_statistics,
    get_journal, upsert_journal, list_journals, delete_journal
)
from ai_service import AIService
from intraday import minute_bars, session_closes

# ==================== 成交量预测定时任务 ====================

def run_watchlist_volume_prediction_task():
    """
    定时任务：扫描自选股列表，计算每只股票的 15 分钟成交量与全天预测，
    并与 5 日平均成交量对比得到增减百分比。
    """
    print("[Scheduler] 开始执行【自选股成交量预测】任务...")
    db = SessionLocal()
    try:
        watchlist = get_watchlist(db)
        if not watchlist:
            print("[Scheduler] 自选股为空，跳过任务")
            return {'count': 0, 'success': 0, 'failed': 0}
        
        today = datetime.now().strftime('%Y-%m-%d')
        success_count = 0
        fail_count = 0
        
        def worker(item):
            try:
                name = item.name
                res = calculate_stock_volume_prediction(item.code, name=name, date_str=today)
                return item, res
            except Exception as e:
                print(f"[Scheduler] 处理 {item.code} 失败: {e}")
                return item, None
        
        # 并发计算提高效率，但限制 workers
        with ThreadPoolExecutor(max_workers=8) as executor:
            futures = [executor.submit(worker, item) for item in watchlist]
            for future in as_completed(futures):
                item, result = future.result()
                if not result:
                    fail_count += 1
                    continue
                try:
                    upsert_volume_prediction(
                        db,
                        date=today,
                        code=result['code'],
                        name=result['name'] or item.name or '',
                        vol_15min=result['vol_15min'],
                        predicted_vol=result['predicted_vol'],
                        today_actual_vol=result.get('today_actual_vol', 0),
                        avg_5d_vol=result['avg_5d_vol'],
                        change_pct=result['change_pct'],
                    )
                    success_count += 1
                except Exception as e:
                    print(f"[Scheduler] 写入 {item.code} 失败: {e}")
                    fail_count += 1
        
        ret = {
            'date': today,
            'count': len(watchlist),
            'success': success_count,
            'failed': fail_count
        }
        print(f"[Scheduler] 自选股成交量预测任务完成: {ret}")
        return ret
    except Exception as e:
        print(f"[Scheduler] 自选股成交量预测任务执行失败: {e}")
        import traceback
        traceback.print_exc()
        return {'success': 0, 'failed': -1, 'error': str(e)}
    finally:
        db.close()


def run_single_stock_volume_prediction_task(code: str):
    """单只股票的成交量预测计算（给单只刷新接口用）"""
    code = str(code).strip()
    if not code or len(code) != 6:
        return None, "股票代码格式错误"
    
    db = next(get_db())
    try:
        # 确认该股票在自选列表里（否则不让刷，避免随便刷任意代码）
        wl = db.query(models.Watchlist).filter(models.Watchlist.code == code).first()
        if not wl:
            return None, "股票不在自选列表中"
        name = wl.name if wl.name else code

        date_str = datetime.now().strftime('%Y-%m-%d')
        vp = calculate_stock_volume_prediction(code, name=name, date_str=date_str)
        if vp is None:
            return None, "计算失败（可能非交易日或接口无数据）"
        
        upsert_volume_prediction(
            db,
            date=vp['date'],
            code=code,
            name=vp['name'] or name or code,
            vol_15min=vp['vol_15min'],
            predicted_vol=vp['predicted_vol'],
            today_actual_vol=vp.get('today_actual_vol', 0),
            avg_5d_vol=vp['avg_5d_vol'],
            change_pct=vp['change_pct'],
        )
        return vp, None
    except Exception as e:
        print(f"[Scheduler] 单只成交量预测任务执行失败 {code}: {e}")
        import traceback
        traceback.print_exc()
        return None, str(e)
    finally:
        db.close()


# ==================== 分时9转信号推送任务 ====================

# 上一次扫描的信号集合（用于判断信号是否消失后重新出现）
_sent_intraday_nine_turn_keys = set()

def _calc_td_count(closes):
    """TD Sequential 计算，返回 (count, direction)"""
    if len(closes) < 5:
        return 0, None
    buy_count = 0
    sell_count = 0
    for i in range(4, len(closes)):
        if closes[i] < closes[i - 4]:
            buy_count += 1
            sell_count = 0
        elif closes[i] > closes[i - 4]:
            sell_count += 1
            buy_count = 0
        else:
            buy_count = 0
            sell_count = 0
        if buy_count > 9:
            buy_count = 1
        if sell_count > 9:
            sell_count = 1
    if buy_count >= sell_count and buy_count > 0:
        return buy_count, 'buy'
    elif sell_count > 0:
        return sell_count, 'sell'
    return 0, None

def scan_intraday_nine_turn():
    """扫描自选股1分钟K线的分时9转信号，返回命中列表"""
    db = SessionLocal()
    try:
        watchlist = get_watchlist(db)
    finally:
        db.close()

    if not watchlist:
        return []

    stocks_info = [{'code': item.code, 'name': item.name or item.code} for item in watchlist]

    def _scan_one(stock_info):
        code = stock_info['code']
        try:
            df = get_minute_kline(code, scale=1, datalen=240)
            if df is None or len(df) < 13:
                return None
            closes = df['close'].tolist()
            # 回看最近5根1分钟K线，避免新分钟K线到来后漏掉上一根上的9转。
            start_idx = max(4, len(df) - 5)
            signals = []
            for idx in range(start_idx, len(df)):
                count, direction = _calc_td_count(closes[:idx + 1])
                if count != 9 or not direction:
                    continue

                row = df.iloc[idx]
                signal_dt = row.get('datetime')
                if hasattr(signal_dt, 'strftime'):
                    signal_time = signal_dt.strftime('%Y-%m-%d %H:%M:%S')
                else:
                    signal_time = str(signal_dt)
                if not signal_time or signal_time in ('NaT', 'nan', 'None'):
                    continue

                prev_close = df.iloc[idx - 1]['close'] if idx >= 1 else row['close']
                current_price = float(row['close'])
                change_pct = None
                if prev_close and prev_close > 0:
                    change_pct = round((current_price - float(prev_close)) / float(prev_close) * 100, 2)
                signals.append({
                    'code': stock_info['code'],
                    'name': stock_info['name'],
                    'current_price': current_price,
                    'change_percent': change_pct,
                    'td_count': count,
                    'direction': direction,
                    'signal_time': signal_time,
                    'direction_label': '低9（买入信号）' if direction == 'buy' else '高9（卖出信号）',
                })
            return signals
        except Exception:
            pass
        return None

    results = []
    with ThreadPoolExecutor(max_workers=10) as executor:
        futures = [executor.submit(_scan_one, s) for s in stocks_info]
        for f in as_completed(futures):
            try:
                r = f.result(timeout=30)
                if r:
                    results.extend(r)
            except Exception:
                pass

    results.sort(key=lambda x: (0 if x['direction'] == 'sell' else 1, -(x['change_percent'] or 0), x['code']))
    return results

def run_intraday_nine_turn_push_task():
    """定时扫描自选股分时9转信号，发现新信号时推送PushPlus
    只处理分钟K线；同一股票、方向和信号K线时间只推送一次。"""
    global _sent_intraday_nine_turn_keys

    try:
        signals = scan_intraday_nine_turn()
        new_signals = [
            s for s in signals
            if f"{s['code']}_{s['direction']}_{s['signal_time']}" not in _sent_intraday_nine_turn_keys
        ]

        if not new_signals:
            return

        # 每只股票单独推送一条消息
        now_str = datetime.now().strftime('%H:%M:%S')

        from notification import send_wechat_notification

        success_count = 0
        fail_count = 0
        for s in new_signals:
            is_buy = s['direction'] == 'buy'
            emoji = '🟢' if is_buy else '🔴'
            label = '低9买入' if is_buy else '高9卖出'
            pct = f"{s['change_percent']:+.2f}%" if s['change_percent'] is not None else '-'

            title = f"{emoji} {s['name']} {label}信号"
            lines = [f'<h3>{emoji} {s["name"]}（{s["code"]}）{label}信号</h3>']
            lines.append(f'<p><b>当前价：</b>{s["current_price"]:.2f}</p>')
            lines.append(f'<p><b>涨幅：</b>{pct}</p>')
            lines.append(f'<p><b>信号K线：</b>{s["signal_time"]}</p>')
            lines.append(f'<p><b>推送时间：</b>{now_str}</p>')
            content = '\n'.join(lines)

            res = send_wechat_notification(title, content, template='html')
            if res.get('success'):
                _sent_intraday_nine_turn_keys.add(f"{s['code']}_{s['direction']}_{s['signal_time']}")
                success_count += 1
                print(f"[Scheduler] 推送成功: {s['name']} {label}")
            else:
                fail_count += 1
                print(f"[Scheduler] 推送失败: {s['name']} - {res.get('message')}")

        print(f"[Scheduler] 分时9转推送完成: 成功{success_count}只, 失败{fail_count}只")

    except Exception as e:
        print(f"[Scheduler] 分时9转推送任务异常: {e}")
        import traceback
        traceback.print_exc()


def register_routes(app):
    """注册所有API路由"""
    from sector_research import register_sector_routes
    register_sector_routes(app)
    from market_movers import register_market_mover_routes
    register_market_mover_routes(app)
    
    @app.route('/')
    def index():
        """首页 - API文档"""
        response = jsonify({
            'message': '股票数据API服务（新浪API）',
            'version': '3.0.0',
            'endpoints': {
                '/api/sina/comprehensive/<code>': '获取股票综合数据（实时、分钟K线、分时、日K线）',
                '/api/sina/comprehensive_with_indicators/<code>': '获取股票综合数据（包含技术指标：MA/EMA/MACD/RSI/KDJ/BOLL/OBV）',
                '/api/sina/realtime/<code>': '获取实时行情数据',
                '/api/sina/timeline/<code>': '获取分时数据（每分钟）',
                '/api/sina/minute/<code>': '分钟K线，?scale=1&datalen=240&fields=close 返回最近交易日的240个分钟收盘价位置',
                '/api/sina/daily/<code>': '获取日K线数据，参数: ?count=240',
                '/api/sina/money_flow/<code>': '获取今日资金流向数据',
                '/api/sina/money_flow/history/<code>': '获取历史资金流向数据（日线），参数: ?days=60',
                '/api/sina/money_flow/realtime/<code>': '获取实时资金流向分钟线数据，参数: ?klt=1&lmt=0',
                '/api/sina/fundamental/<code>': '获取基本面数据',
                '/api/sina/industry_comparison/<code>': '获取行业对比数据',
                '/api/sina/for_ai/<code>': '获取格式化的股票数据，用于AI分析',
                '/api/sina/for_ai_with_indicators/<code>': '获取格式化的股票数据（含技术指标），用于AI分析',
                '/api/sentiment/news/<code>': '获取股票相关新闻，参数: ?days=7',
                '/api/sentiment/posts/<code>': '获取股吧帖子（最新+热门），参数: ?latest=10&hot=10',
                '/api/sentiment/all/<code>': '获取完整舆情数据（新闻+帖子），参数: ?days=7&latest=10&hot=10',
                '/api/strategy/strong_stocks': '获取强势股（前两个交易日10:30前涨停，当前未涨停）',
                '/api/watchlist': '自选股管理，GET获取列表，POST添加',
                '/api/watchlist/<code>': '自选股管理，DELETE删除',
                '/api/config': '配置管理，GET获取所有配置，POST设置配置',
                '/api/config/<key>': '配置管理，GET获取单个配置，POST设置配置',
                '/api/agents': 'Agent管理，GET获取列表，POST创建',
                '/api/agents/<id>': 'Agent管理，PUT更新，DELETE删除',
                '/api/ai/analyze/<code>': 'AI分析股票，POST请求，body: {"agent_id": 1}',
                '/api/ai/debate/start/<code>': '启动多Agent辩论任务，POST请求',
                '/api/ai/debate/start_multi': '启动多选一辩论任务，POST: codes, agent_ids, decision_agent_id, analysis_rounds, debate_rounds',
                '/api/ai/debate/status/<job_id>': '查询多Agent辩论任务状态',
                '/api/ai/debate/jobs': '获取辩论任务列表，参数: ?status=active|completed|failed|canceled',
                '/api/ai/debate/stop/<job_id>': '终止辩论任务，POST请求',
                '/api/ai/debate/delete/<job_id>': '删除辩论任务，DELETE请求',
                '/api/market/sentiment': '获取市场情绪强弱量化指标',
                '/api/health': '健康检查',
            }
        })
        response.headers['Content-Type'] = 'application/json; charset=utf-8'
        return response

    @lru_cache(maxsize=2)
    def valid_sentiment_stats(days, interval):
        # 手机端只对实际返回的完整记录做平滑。按北京时间每五分钟共享一次上游请求。
        stats = get_market_sentiment_stats(days=days, as_of=interval)
        valid = ~stats['placeholder']
        if 'incomplete' in stats:
            valid &= stats['incomplete'].eq(False)
        if not valid.any():
            # 避免把一次全量失败缓存五分钟。
            raise ValueError('暂无有效情绪数据')
        return stats.loc[valid].reset_index(drop=True)

    @app.route('/api/market/sentiment', methods=['GET'])
    def get_market_sentiment():
        """获取市场情绪强弱量化指标"""
        try:
            days = int(request.args.get('days', 30))
            
            print(f"[API] 获取市场情绪指标，days: {days}")
            # 1. 获取基础统计数据
            if request.args.get('valid_only') == '1':
                now = datetime.now(timezone(timedelta(hours=8)))
                interval = now.replace(minute=now.minute // 5 * 5, second=0, microsecond=0)
                df_stats = valid_sentiment_stats(days, interval)
            else:
                df_stats = get_market_sentiment_stats(days=days)
            
            # 2. 计算情绪指标
            df_sentiment = calculate_market_sentiment(df_stats)
            
            # 3. 获取最新摘要
            summary = get_latest_sentiment_summary(df_sentiment)
            
            # 4. 转换历史数据为前端可用格式
            history_data = []
            if df_sentiment is not None and not df_sentiment.empty:
                for _, row in df_sentiment.iterrows():
                    history_data.append({
                        'placeholder': bool(row.get('placeholder', False)),
                        'date': str(row.get('date', '')),
                        'score': float(row.get('sentiment_score', 0)),
                        'smooth_score': float(row.get('sentiment_smooth', 0)),
                        'level': str(row.get('sentiment_level', '')),
                        'color': str(row.get('level_color', ''))
                    })
            
            result = {
                'success': True,
                'summary': summary,
                'history': history_data
            }
            
            response = jsonify(result)
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取市场情绪指标失败: {error_msg}")
            return jsonify({'success': False, 'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/health')
    def health():
        """健康检查"""
        return jsonify({
            'status': 'ok',
            'timestamp': datetime.now().isoformat(),
            'service': '新浪股票API服务'
        })

    @app.route('/api/sina/comprehensive/<code>')
    def get_sina_comprehensive(code):
        """获取股票的综合数据"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            print(f"[API] 获取综合数据，股票代码: {code_str}")
            data = get_comprehensive_data(code_str)
            result = to_json(data)
            
            response = jsonify(result)
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取综合数据失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/comprehensive_with_indicators/<code>')
    def get_sina_comprehensive_with_indicators(code):
        """获取股票的综合数据（包含技术指标）"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            print(f"[API] 获取综合数据（含技术指标），股票代码: {code_str}")
            data = get_comprehensive_data_with_indicators(code_str)
            result = to_json(data)
            
            response = jsonify(result)
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取综合数据失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/realtime/<code>')
    def get_sina_realtime(code):
        """获取实时行情数据"""
        try:
            code_str = str(code).strip()
            # 支持sh/sz格式的代码（如sh000001用于上证指数）
            if code_str.startswith(('sh', 'sz')):
                # 直接使用，不需要验证6位数字
                print(f"[API] 获取实时行情，股票代码: {code_str}")
                data = get_realtime_data(code_str)
            elif not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            else:
                print(f"[API] 获取实时行情，股票代码: {code_str}")
                data = get_realtime_data(code_str)
            
            if data is None:
                return jsonify({'error': '获取数据失败', 'message': '无法获取实时行情数据'}), 500
            
            response = jsonify(data)
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取实时行情失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/timeline/<code>')
    def get_sina_timeline(code):
        """获取分时数据（每分钟的数据点）"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            print(f"[API] 获取分时数据，股票代码: {code_str}")
            df = get_timeline_data(code_str)
            
            if df is None or len(df) == 0:
                return jsonify({'code': code_str, 'data': [], 'count': 0})
            
            records = df.to_dict('records')
            for record in records:
                for key, value in record.items():
                    if pd.isna(value):
                        record[key] = None
                    elif isinstance(value, pd.Timestamp):
                        record[key] = value.strftime('%Y-%m-%d %H:%M:%S')
            
            response = jsonify({'code': code_str, 'data': records, 'count': len(records)})
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取分时数据失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/minute/<code>')
    def get_sina_minute(code):
        """获取分钟K线数据"""
        try:
            code_str = str(code).strip()
            # 首页指数须保留交易所前缀，避免将上证指数与同代码个股混淆。
            if code_str not in ('sh000001', 'sz399001', 'sz399006', 'sz000001') and not (code_str.isdigit() and len(code_str) == 6):
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            scale = int(request.args.get('scale', 5))
            datalen = int(request.args.get('datalen', 240))
            
            if scale not in [1, 5, 15, 30, 60]:
                return jsonify({'error': '参数错误', 'message': 'scale参数应为 1, 5, 15, 30, 60 之一'}), 400
            closes_only = request.args.get('fields') == 'close'
            if closes_only and (scale != 1 or datalen != 240):
                return jsonify({'error': '分时收盘价需要 scale=1 和 datalen=240'}), 400
            
            print(f"[API] 获取分钟K线，股票代码: {code_str}, scale: {scale}, datalen: {datalen}")
            df = (minute_bars(code_str) if scale == 1 and datalen == 240
                  else get_minute_kline(code_str, scale=scale, datalen=datalen))
            if closes_only:
                if df is None or df.empty:
                    return jsonify({'error': '暂无可用的分钟行情'}), 502
                return jsonify(code=code_str, scale=1, **session_closes(df))
            
            if df is None or len(df) == 0:
                return jsonify({'code': code_str, 'scale': scale, 'data': [], 'count': 0})
            
            records = df.to_dict('records')
            for record in records:
                for key, value in record.items():
                    if pd.isna(value):
                        record[key] = None
                    elif isinstance(value, pd.Timestamp):
                        record[key] = value.strftime('%Y-%m-%d %H:%M:%S')
            
            response = jsonify({'code': code_str, 'scale': scale, 'data': records, 'count': len(records)})
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取分钟K线失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/daily/<code>')
    def get_sina_daily(code):
        """获取日K线数据"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            count = int(request.args.get('count', 240))
            
            print(f"[API] 获取日K线，股票代码: {code_str}, count: {count}")
            df = get_daily_kline(code_str, count=count)
            
            if df is None or len(df) == 0:
                return jsonify({'code': code_str, 'data': [], 'count': 0})
            
            records = df.to_dict('records')
            for record in records:
                for key, value in record.items():
                    if pd.isna(value):
                        record[key] = None
                    elif isinstance(value, pd.Timestamp):
                        record[key] = value.strftime('%Y-%m-%d')
            
            response = jsonify({'code': code_str, 'data': records, 'count': len(records)})
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取日K线失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/money_flow/<code>')
    def get_sina_money_flow(code):
        """获取今日资金流向数据"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            print(f"[API] 获取资金流向，股票代码: {code_str}")
            data = get_money_flow(code_str)
            
            response = jsonify(data)
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取资金流向失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/money_flow/history/<code>')
    def get_sina_money_flow_history(code):
        """获取历史资金流向数据（日线）"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            days = int(request.args.get('days', 60))  # 默认60天
            
            print(f"[API] 获取历史资金流向，股票代码: {code_str}, days: {days}")
            data = get_money_flow_history(code_str, days=days)
            
            response = jsonify({
                'code': code_str,
                'days': days,
                'count': len(data),
                'data': data
            })
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取历史资金流向失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/money_flow/realtime/<code>')
    def get_sina_money_flow_realtime(code):
        """获取实时资金流向分钟线数据"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            klt = int(request.args.get('klt', 1))  # 1=1分钟，5=5分钟
            lmt = int(request.args.get('lmt', 0))  # 0=获取所有数据
            
            print(f"[API] 获取实时资金流向分钟线，股票代码: {code_str}, klt: {klt}, lmt: {lmt}")
            data = get_money_flow_realtime_kline(code_str, klt=klt, lmt=lmt)
            
            response = jsonify({
                'code': code_str,
                'klt': klt,
                'count': len(data),
                'data': data
            })
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取实时资金流向分钟线失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/fundamental/<code>')
    def get_sina_fundamental(code):
        """获取股票的基本面数据"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            print(f"[API] 获取基本面数据，股票代码: {code_str}")
            data = get_fundamental_data(code_str)
            
            response = jsonify(data)
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取基本面数据失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/industry_comparison/<code>')
    def get_sina_industry_comparison(code):
        """获取股票的行业对比数据"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            print(f"[API] 获取行业对比数据，股票代码: {code_str}")
            data = get_industry_comparison(code_str)
            
            response = jsonify(data)
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取行业对比数据失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/for_ai/<code>')
    def get_sina_for_ai(code):
        """获取格式化的股票数据，用于AI分析"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            print(f"[API] 获取AI分析数据，股票代码: {code_str}")
            data = get_comprehensive_data(code_str)
            formatted = format_for_ai(data)
            
            raw_data = {
                'realtime': data['realtime'],
                'timeline_count': len(data['timeline']) if data['timeline'] is not None else 0,
                'minute_5_count': len(data['minute_5']) if data['minute_5'] is not None else 0,
                'minute_15_count': len(data['minute_15']) if data['minute_15'] is not None else 0,
                'minute_30_count': len(data['minute_30']) if data['minute_30'] is not None else 0,
                'daily_count': len(data['daily']) if data['daily'] is not None else 0,
                'sector_info': data.get('sector_info', []),
                'money_flow': data.get('money_flow', {}),
                'fundamental': data.get('fundamental', {}),
                'industry_comparison': data.get('industry_comparison', {}),
            }
            
            response = jsonify({'code': code_str, 'formatted_text': formatted, 'raw_data': raw_data})
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取AI分析数据失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500

    @app.route('/api/sina/for_ai_with_indicators/<code>')
    def get_sina_for_ai_with_indicators(code):
        """获取格式化的股票数据（包含技术指标），用于AI分析"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'error': '股票代码格式错误', 'message': '股票代码应为6位数字，如 000001'}), 400
            
            print(f"[API] 获取AI分析数据（含技术指标），股票代码: {code_str}")
            data = get_comprehensive_data_with_indicators(code_str)
            formatted = format_for_ai(data)
            
            raw_data = {
                'realtime': data['realtime'],
                'timeline_count': len(data['timeline']) if data['timeline'] is not None else 0,
                'minute_5_count': len(data['minute_5']) if data['minute_5'] is not None else 0,
                'minute_15_count': len(data['minute_15']) if data['minute_15'] is not None else 0,
                'minute_30_count': len(data['minute_30']) if data['minute_30'] is not None else 0,
                'daily_count': len(data['daily']) if data['daily'] is not None else 0,
                'sector_info': data.get('sector_info', []),
                'money_flow': data.get('money_flow', {}),
                'fundamental': data.get('fundamental', {}),
                'industry_comparison': data.get('industry_comparison', {}),
            }
            
            # 添加技术指标摘要
            if data['daily'] is not None and len(data['daily']) > 0:
                latest = data['daily'].iloc[-1]
                indicators_summary = {}
                
                ma_cols = [col for col in data['daily'].columns if col.startswith('MA') and not col.startswith('MACD')]
                if ma_cols:
                    indicators_summary['MA'] = {col: float(latest[col]) for col in ma_cols if pd.notna(latest[col])}
                
                if 'MACD_DIF' in data['daily'].columns and pd.notna(latest['MACD_DIF']):
                    indicators_summary['MACD'] = {
                        'DIF': float(latest['MACD_DIF']),
                        'DEA': float(latest.get('MACD_DEA', 0)) if pd.notna(latest.get('MACD_DEA')) else 0,
                        'MACD': float(latest.get('MACD', 0)) if pd.notna(latest.get('MACD')) else 0
                    }
                
                if 'RSI14' in data['daily'].columns and pd.notna(latest['RSI14']):
                    indicators_summary['RSI'] = float(latest['RSI14'])
                
                if 'KDJ_K' in data['daily'].columns and pd.notna(latest['KDJ_K']):
                    indicators_summary['KDJ'] = {
                        'K': float(latest['KDJ_K']),
                        'D': float(latest.get('KDJ_D', 0)) if pd.notna(latest.get('KDJ_D')) else 0,
                        'J': float(latest.get('KDJ_J', 0)) if pd.notna(latest.get('KDJ_J')) else 0
                    }
                
                if 'BOLL_UPPER' in data['daily'].columns and pd.notna(latest['BOLL_UPPER']):
                    indicators_summary['BOLL'] = {
                        'upper': float(latest['BOLL_UPPER']),
                        'mid': float(latest.get('BOLL_MID', 0)) if pd.notna(latest.get('BOLL_MID')) else 0,
                        'lower': float(latest.get('BOLL_LOWER', 0)) if pd.notna(latest.get('BOLL_LOWER')) else 0
                    }
                
                raw_data['indicators'] = indicators_summary
            
            response = jsonify({'code': code_str, 'formatted_text': formatted, 'raw_data': raw_data})
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取AI分析数据失败: {error_msg}")
            return jsonify({'error': '获取数据失败', 'message': error_msg}), 500
    
    # ==================== 舆情数据API ====================
    
    @app.route('/api/sentiment/news/<code>')
    def get_sentiment_news(code):
        """获取股票相关新闻"""
        try:
            code_str = str(code).strip()
            days = int(request.args.get('days', 7))
            
            news_list = get_news_from_stock(code_str, days=days)
            
            response = jsonify({
                'code': code_str,
                'days': days,
                'count': len(news_list),
                'news': news_list
            })
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取新闻失败: {error_msg}")
            return jsonify({'error': '获取新闻失败', 'message': error_msg}), 500
    
    @app.route('/api/sentiment/posts/<code>')
    def get_sentiment_posts(code):
        """获取股吧帖子（最新+热门）"""
        try:
            code_str = str(code).strip()
            latest_count = int(request.args.get('latest', 10))
            hot_count = int(request.args.get('hot', 10))
            
            posts_list = get_guba_posts(code_str, latest_count=latest_count, hot_count=hot_count)
            
            # 按类型分组
            latest_posts = [p for p in posts_list if p.get('sort_type') == 'latest']
            hot_posts = [p for p in posts_list if p.get('sort_type') == 'hot']
            
            response = jsonify({
                'code': code_str,
                'latest_count': len(latest_posts),
                'hot_count': len(hot_posts),
                'total_count': len(posts_list),
                'latest_posts': latest_posts,
                'hot_posts': hot_posts,
                'all_posts': posts_list
            })
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取股吧帖子失败: {error_msg}")
            return jsonify({'error': '获取股吧帖子失败', 'message': error_msg}), 500
    
    @app.route('/api/sentiment/all/<code>')
    def get_sentiment_all(code):
        """获取完整舆情数据（新闻+帖子）"""
        try:
            code_str = str(code).strip()
            days = int(request.args.get('days', 7))
            latest_count = int(request.args.get('latest', 10))
            hot_count = int(request.args.get('hot', 10))
            
            # 获取新闻
            news_list = get_news_from_stock(code_str, days=days)
            
            # 获取帖子
            posts_list = get_guba_posts(code_str, latest_count=latest_count, hot_count=hot_count)
            
            # 按类型分组
            latest_posts = [p for p in posts_list if p.get('sort_type') == 'latest']
            hot_posts = [p for p in posts_list if p.get('sort_type') == 'hot']
            
            response = jsonify({
                'code': code_str,
                'news': {
                    'count': len(news_list),
                    'days': days,
                    'list': news_list
                },
                'posts': {
                    'latest_count': len(latest_posts),
                    'hot_count': len(hot_posts),
                    'total_count': len(posts_list),
                    'latest_posts': latest_posts,
                    'hot_posts': hot_posts,
                    'all_posts': posts_list
                }
            })
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取舆情数据失败: {error_msg}")
            return jsonify({'error': '获取舆情数据失败', 'message': error_msg}), 500
    
    # ==================== 自选股API ====================
    
    @app.route('/api/watchlist', methods=['GET'])
    def get_watchlist_api():
        """获取自选股列表（附带当日成交量预测数据）"""
        db = next(get_db())
        try:
            items = get_watchlist(db)
            today = datetime.now().strftime('%Y-%m-%d')
            
            # 读取当日的成交量预测数据
            vol_dict = get_volume_predictions_dict(db, today)
            
            data_list = []
            for item in items:
                rec = {
                    'id': item.id,
                    'code': item.code,
                    'name': item.name,
                    'sort_order': item.sort_order
                }
                if item.code in vol_dict:
                    v = vol_dict[item.code]
                    rec['volume_prediction'] = {
                        'date': v.date,
                        'vol_15min': float(v.vol_15min or 0),
                        'predicted_vol': float(v.predicted_vol or 0),
                        'today_actual_vol': float(v.today_actual_vol or 0),
                        'avg_5d_vol': float(v.avg_5d_vol or 0),
                        'change_pct': float(v.change_pct or 0),
                        'calculated_at': v.calculated_at.isoformat() if v.calculated_at else None
                    }
                else:
                    rec['volume_prediction'] = None
                data_list.append(rec)
            
            return jsonify({
                'success': True,
                'data': data_list
            })
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    @app.route('/api/watchlist/volume_predict', methods=['POST'])
    def trigger_watchlist_volume_predict_api():
        """手动触发计算全部自选股的成交量预测（补跑用）"""
        try:
            result = run_watchlist_volume_prediction_task()
            return jsonify({'success': True, 'result': result})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500

    @app.route('/api/watchlist/<code>/volume_predict', methods=['POST'])
    def trigger_single_watchlist_volume_predict_api(code):
        """手动触发计算单只自选股的成交量预测"""
        try:
            vp, err = run_single_stock_volume_prediction_task(code)
            if err:
                return jsonify({'success': False, 'error': err}), 400
            return jsonify({'success': True, 'result': vp})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
    
    @app.route('/api/watchlist', methods=['POST'])
    def add_watchlist_api():
        """添加自选股"""
        db = next(get_db())
        try:
            data = request.json
            code = data.get('code', '').strip()
            if not code or len(code) != 6:
                return jsonify({'success': False, 'error': '股票代码格式错误'}), 400
            
            name = data.get('name', '')
            item = add_to_watchlist(db, code, name)
            return jsonify({
                'success': True,
                'data': {'id': item.id, 'code': item.code, 'name': item.name}
            })
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    @app.route('/api/watchlist/<code>', methods=['DELETE'])
    def remove_watchlist_api(code):
        """移除自选股"""
        db = next(get_db())
        try:
            success = remove_from_watchlist(db, code)
            return jsonify({'success': success})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    @app.route('/api/watchlist/order', methods=['POST'])
    def update_watchlist_order_api():
        """更新自选股排序"""
        db = next(get_db())
        try:
            data = request.json
            orders = data.get('orders', [])  # [{'code': '000001', 'sort_order': 0}, ...]
            update_watchlist_order(db, [(item['code'], item['sort_order']) for item in orders])
            return jsonify({'success': True})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    # ==================== 配置API ====================
    
    @app.route('/api/config', methods=['GET'])
    def get_config_api():
        """获取所有配置"""
        db = next(get_db())
        try:
            configs = get_all_configs(db)
            return jsonify({'success': True, 'data': configs})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    @app.route('/api/config/<key>', methods=['GET'])
    def get_config_key_api(key):
        """获取单个配置"""
        db = next(get_db())
        try:
            value = get_config(db, key)
            return jsonify({'success': True, 'data': {key: value}})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    @app.route('/api/config/<key>', methods=['POST'])
    def set_config_api(key):
        """设置配置"""
        db = next(get_db())
        try:
            data = request.json
            value = data.get('value', '')
            set_config(db, key, value)
            return jsonify({'success': True})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    # ==================== Agent API ====================
    
    @app.route('/api/agents', methods=['GET'])
    def get_agents_api():
        """获取所有Agent"""
        db = next(get_db())
        try:
            enabled_only = request.args.get('enabled_only', 'false').lower() == 'true'
            agents = get_agents(db, enabled_only)
            return jsonify({
                'success': True,
                'data': [{
                    'id': a.id,
                    'name': a.name,
                    'type': a.type,
                    'prompt': a.prompt,
                    'enabled': a.enabled,
                    'ai_provider': a.ai_provider,
                    'model': a.model,
                    'sort_order': a.sort_order
                } for a in agents]
            })
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    @app.route('/api/agents', methods=['POST'])
    def create_agent_api():
        """创建Agent"""
        db = next(get_db())
        try:
            data = request.json
            agent = create_agent(
                db,
                name=data.get('name'),
                type=data.get('type'),
                prompt=data.get('prompt'),
                ai_provider=data.get('ai_provider'),
                model=data.get('model'),
                enabled=data.get('enabled', True),
                sort_order=data.get('sort_order', 0)
            )
            return jsonify({'success': True, 'data': {'id': agent.id}})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    @app.route('/api/agents/<int:agent_id>', methods=['PUT'])
    def update_agent_api(agent_id):
        """更新Agent"""
        db = next(get_db())
        try:
            data = request.json
            agent = update_agent(db, agent_id, **data)
            return jsonify({'success': agent is not None, 'data': {'id': agent.id} if agent else None})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    @app.route('/api/agents/<int:agent_id>', methods=['DELETE'])
    def delete_agent_api(agent_id):
        """删除Agent"""
        db = next(get_db())
        try:
            success = delete_agent(db, agent_id)
            return jsonify({'success': success})
        except Exception as e:
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
    
    # ==================== AI服务工具API ====================
    
    @app.route('/api/ai/models', methods=['GET'])
    def get_ai_models():
        """获取指定AI提供商的可用模型列表"""
        try:
            provider = request.args.get('provider')
            api_key = request.args.get('api_key')
            
            if not provider:
                return jsonify({'success': False, 'error': '缺少provider参数'}), 400
            
            if not api_key:
                # 尝试从数据库获取
                db = next(get_db())
                try:
                    api_key_key = f'{provider}_api_key'
                    api_key = get_config(db, api_key_key)
                finally:
                    db.close()
            
            if not api_key:
                return jsonify({'success': False, 'error': '未配置API Key'}), 400
            
            models = AIService.get_models(provider, api_key)
            return jsonify({
                'success': True,
                'data': models
            })
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取模型列表失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500
    
    @app.route('/api/ai/test', methods=['POST'])
    def test_ai_connection():
        """测试AI服务连接"""
        try:
            data = request.json
            provider = data.get('provider')
            api_key = data.get('api_key')
            model = data.get('model')
            
            if not provider or not api_key:
                return jsonify({'success': False, 'error': '缺少provider或api_key参数'}), 400
            
            result = AIService.test_connection(provider, api_key, model)
            return jsonify(result)
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 测试连接失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500

    def _serialize_job(job):
        agent_info = {}
        try:
            agent_info = json.loads(job.agent_ids) if job.agent_ids else {}
        except Exception:
            agent_info = {}
        steps = []
        try:
            steps = json.loads(job.steps) if job.steps else []
        except Exception:
            steps = []
        return {
            'job_id': job.job_id,
            'code': job.code,
            'name': job.name,
            'agent_ids': agent_info.get('agent_ids', []),
            'analysis_rounds': agent_info.get('analysis_rounds', 3),
            'debate_rounds': agent_info.get('debate_rounds', 3),
            'meta': agent_info.get('meta', {}),
            'status': job.status,
            'progress': job.progress,
            'steps': steps,
            'report_md': job.report_md or '',
            'error': job.error,
            'created_at': job.created_at.isoformat() if job.created_at else None,
            'updated_at': job.updated_at.isoformat() if job.updated_at else None,
        }

    def _update_debate_job(db: SessionLocal, job_id, **kwargs):
        if 'steps' in kwargs and isinstance(kwargs['steps'], list):
            kwargs['steps'] = json.dumps(kwargs['steps'], ensure_ascii=False)
        update_debate_job(db, job_id, **kwargs)

    def _is_job_canceled(db, job_id):
        job = get_debate_job(db, job_id)
        return True if (job and job.canceled) else False

    def _run_debate_job(job_id, code_str, agent_ids, analysis_rounds, debate_rounds):
        db = SessionLocal()
        try:
            _update_debate_job(db, job_id, status='running', progress=5)

            agents = []
            for agent_id in agent_ids:
                agent = get_agent(db, agent_id)
                if not agent or not agent.enabled:
                    raise ValueError(f'Agent不存在或未启用: {agent_id}')
                agents.append(agent)

            # 获取股票数据
            print(f"[API] 获取股票数据（辩论）: {code_str}")
            stock_data = get_comprehensive_data_with_indicators(code_str)
            formatted_data = format_for_ai(stock_data)

            # 获取舆情数据（新闻+帖子）
            try:
                news_list = get_news_from_stock(code_str, days=7)[:5]
                posts_list = get_guba_posts(code_str, latest_count=5, hot_count=5)
                sentiment_text = "News:\n" + "\n".join([f"- {n.get('title','')}" for n in news_list]) + "\n\nPosts:\n" + "\n".join([f"- {p.get('title','')}" for p in posts_list[:10]])
            except Exception as e:
                sentiment_text = f"Sentiment data unavailable: {str(e)}"

            # 获取大盘市场情绪指数（偏多头/偏空头环境）
            try:
                df_stats = get_market_sentiment_stats(days=5)
                df_sentiment = calculate_market_sentiment(df_stats)
                sentiment_summary = get_latest_sentiment_summary(df_sentiment)
                score = sentiment_summary.get('sentiment_smooth', 50)
                level = sentiment_summary.get('level', '震荡/中性')
                metrics = sentiment_summary.get('metrics', {})
                if score >= 60:
                    bias_desc = '偏多头'
                    env_hint = '市场赚钱效应良好，有利于多头运作，看多观点应得到更多权重'
                elif score <= 40:
                    bias_desc = '偏空头'
                    env_hint = '市场亏钱效应明显，风险较高，看空观点应得到更多权重'
                else:
                    bias_desc = '中性震荡'
                    env_hint = '市场情绪中性，多空力量相对均衡'
                market_sentiment_context = (
                    f"\n### Market Environment Sentiment (大盘情绪环境) ###\n"
                    f"当前市场情绪: {level} ({bias_desc})\n"
                    f"情绪平滑分数: {score:.1f}/100 (0=极度恐慌, 50=中性, 100=极度贪婪)\n"
                    f"涨停数: {metrics.get('limit_up_count', 'N/A')}, 跌停数: {metrics.get('limit_down_count', 'N/A')}\n"
                    f"封板率: {metrics.get('seal_rate', 'N/A')}%, 涨跌比: {metrics.get('up_down_ratio', 'N/A')}\n"
                    f"环境判断: {env_hint}\n"
                    f"IMPORTANT: 在分析、辩论和最终决策中，必须充分考虑当前大盘情绪环境。"
                    f"当市场明显{bias_desc}时，{'看多方的论据应被赋予更高权重，不应仅因风险提示而偏向看空' if bias_desc == '偏多头' else '风险提示应被高度重视，不应盲目乐观'}。\n"
                    f"### End Market Sentiment ###\n"
                )
            except Exception as e:
                market_sentiment_context = "\n(市场情绪数据暂不可用，请基于个股数据独立判断)\n"
                print(f"[API] 获取市场情绪失败: {e}")

            default_model_map = {
                'openai': 'gpt-3.5-turbo',
                'deepseek': 'deepseek-chat',
                'qwen': 'qwen-turbo',
                'gemini': 'gemini-pro',
                'siliconflow': 'Qwen/Qwen2.5-7B-Instruct',
                'grok': 'grok-4-0709'
            }

            def resolve_agent_config(agent):
                provider = agent.ai_provider or get_config(db, 'default_ai_provider', 'openai')
                api_key = get_config(db, f'{provider}_api_key')
                if not api_key:
                    raise ValueError(f'未配置{provider} API Key')
                model = agent.model or get_config(db, f'{provider}_model', default_model_map.get(provider, 'gpt-3.5-turbo'))
                return provider, api_key, model

            steps = []
            analysis_memory = {agent.id: [] for agent in agents}

            # 多轮分析（同一轮并行）
            for round_idx in range(1, analysis_rounds + 1):
                if _is_job_canceled(db, job_id):
                    _update_debate_job(db, job_id, status='canceled')
                    return
                # 获取当前时间（每轮分析都更新）
                current_time = datetime.now()
                current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')
                current_time_info = f"Current Time: {current_time_str} (Weekday: {current_time.strftime('%A')})"
                
                prompts = []
                for agent in agents:
                    prev_analysis = "\n\n".join(analysis_memory[agent.id][-2:]) if analysis_memory[agent.id] else "None"
                    prompts.append((
                        agent,
                        f"{agent.prompt}\n\n"
                        f"{current_time_info}\n\n"
                        f"Stock Data:\n{formatted_data}\n\n"
                        f"{market_sentiment_context}\n\n"
                        f"Sentiment Data:\n{sentiment_text}\n\n"
                        f"Round {round_idx} Analysis:\n"
                        f"Build on your previous analysis and provide new insights without repetition.\n\n"
                        f"Previous Analysis (if any):\n{prev_analysis}\n\n"
                        f"Please provide your analysis in Chinese."
                    ))

                with ThreadPoolExecutor(max_workers=min(6, len(prompts))) as executor:
                    futures = {
                        executor.submit(
                            AIService.call_agent,
                            *resolve_agent_config(agent),
                            prompt
                        ): agent
                        for agent, prompt in prompts
                    }
                    for future in as_completed(futures):
                        agent = futures[future]
                        try:
                            result = future.result()
                        except Exception as e:
                            result = f"[ERROR] {agent.name} analysis failed: {str(e)}"
                        analysis_memory[agent.id].append(result)
                        steps.append({
                            'phase': 'analysis',
                            'round': round_idx,
                            'agent_id': agent.id,
                            'agent_name': agent.name,
                            'content': result,
                            'timestamp': datetime.now().isoformat()
                        })
                        progress = 20 + round_idx * 10
                        _update_debate_job(db, job_id, steps=steps, progress=progress)

            # 多轮辩论（同一轮并行）
            debate_history = []
            for round_idx in range(1, debate_rounds + 1):
                if _is_job_canceled(db, job_id):
                    _update_debate_job(db, job_id, status='canceled')
                    return
                # 获取当前时间（每轮辩论都更新）
                current_time = datetime.now()
                current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')
                current_time_info = f"Current Time: {current_time_str} (Weekday: {current_time.strftime('%A')})"
                
                prompts = []
                other_latest = "\n\n".join([
                    f"{a.name}:\n{analysis_memory[a.id][-1]}"
                    for a in agents if analysis_memory[a.id]
                ])
                recent_debate = "\n\n".join([
                    f"Round {item['round']} - {item['agent_name']}:\n{item['content']}"
                    for item in debate_history[-min(len(debate_history), len(agents) * 2):]
                ]) if debate_history else "None"

                for agent in agents:
                    prompts.append((
                        agent,
                        f"{agent.prompt}\n\n"
                        f"{current_time_info}\n\n"
                        f"{market_sentiment_context}\n\n"
                        "You are participating in a multi-agent debate.\n\n"
                        f"Debate Round {round_idx}:\n"
                        "Respond with counterarguments, supporting evidence, and actionable insights.\n"
                        "Focus on your unique perspective and address opposing viewpoints.\n\n"
                        f"Other agents' latest analyses:\n{other_latest}\n\n"
                        f"Recent Debate History:\n{recent_debate}\n\n"
                        "Please provide your debate response in Chinese."
                    ))

                with ThreadPoolExecutor(max_workers=min(6, len(prompts))) as executor:
                    futures = {
                        executor.submit(
                            AIService.call_agent,
                            *resolve_agent_config(agent),
                            prompt
                        ): agent
                        for agent, prompt in prompts
                    }
                    for future in as_completed(futures):
                        agent = futures[future]
                        try:
                            result = future.result()
                        except Exception as e:
                            result = f"[ERROR] {agent.name} debate failed: {str(e)}"
                        item = {
                            'phase': 'debate',
                            'round': round_idx,
                            'agent_id': agent.id,
                            'agent_name': agent.name,
                            'content': result,
                            'timestamp': datetime.now().isoformat()
                        }
                        debate_history.append(item)
                        steps.append(item)
                        progress = 60 + round_idx * 10
                        _update_debate_job(db, job_id, steps=steps, progress=progress)

            # 资深操作员记录与最终报告
            operator_provider = get_config(db, 'default_ai_provider', 'openai')
            operator_api_key = get_config(db, f'{operator_provider}_api_key')
            if not operator_api_key:
                raise ValueError(f'未配置{operator_provider} API Key')
            operator_model = get_config(db, f'{operator_provider}_model', default_model_map.get(operator_provider, 'gpt-3.5-turbo'))

            transcript = "\n\n".join([
                f"[{item['phase']} R{item['round']}] {item['agent_name']}:\n{item['content']}"
                for item in steps
            ])

            operator_prompt = (
                "You are a senior trading operator and debate recorder.\n"
                "Based on the multi-agent analysis and debate transcript, produce a final research report in Markdown.\n"
                "The report must include sections: Basic Info, Overview, Key Points by Agent, Debate Summary, Risks, Final Recommendation.\n"
                "Use tables and bullet points where appropriate for readability.\n"
                "Provide a clear trading operation suggestion in the Final Recommendation section.\n\n"
                f"Stock Data (key fields):\n{formatted_data}\n\n"
                f"{market_sentiment_context}\n\n"
                f"Sentiment Summary:\n{sentiment_text}\n\n"
                f"Transcript:\n{transcript}\n\n"
                "IMPORTANT: 最终建议必须与当前大盘情绪环境一致。如果市场明显偏多头，最终结论不应仅因风险因素就偏向看空；"
                "如果市场明显偏空头，最终结论应重视风险警示。请在 Final Recommendation 中明确引用市场情绪环境作为决策依据之一。\n\n"
                "Please output the report in Chinese."
            )

            try:
                report_md = AIService.call_agent(operator_provider, operator_api_key, operator_model, operator_prompt)
                _update_debate_job(db, job_id, status='completed', progress=100, report_md=report_md, steps=steps, error=None)
            except Exception as e:
                fallback_report = (
                    "## 报告生成失败（已提供原始记录）\n\n"
                    f"- Error: {str(e)}\n\n"
                    "### 原始辩论记录（节选）\n\n"
                    f"{transcript[:8000]}\n\n"
                    "请稍后重试生成报告。"
                )
                _update_debate_job(db, job_id, status='completed', progress=100, report_md=fallback_report, steps=steps, error=None)
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 辩论分析失败: {error_msg}")
            _update_debate_job(db, job_id, status='failed', error=error_msg)
        finally:
            db.close()

    def _run_multi_select_job(job_id, codes, agent_ids, analysis_rounds, debate_rounds):
        db = SessionLocal()
        try:
            _update_debate_job(db, job_id, status='running', progress=5)

            agents = []
            for agent_id in agent_ids:
                agent = get_agent(db, agent_id)
                if not agent or not agent.enabled:
                    raise ValueError(f'Agent不存在或未启用: {agent_id}')
                agents.append(agent)

            default_model_map = {
                'openai': 'gpt-3.5-turbo',
                'deepseek': 'deepseek-chat',
                'qwen': 'qwen-turbo',
                'gemini': 'gemini-pro',
                'siliconflow': 'Qwen/Qwen2.5-7B-Instruct',
                'grok': 'grok-4-0709'
            }

            # 固定裁判，不使用数据库Agent
            operator_provider = get_config(db, 'default_ai_provider', 'openai')
            operator_api_key = get_config(db, f'{operator_provider}_api_key')
            if not operator_api_key:
                raise ValueError(f'未配置{operator_provider} API Key')
            operator_model = get_config(db, f'{operator_provider}_model', default_model_map.get(operator_provider, 'gpt-3.5-turbo'))

            # 获取多股票数据
            stock_blocks = []
            for code_str in codes:
                try:
                    stock_data = get_comprehensive_data_with_indicators(code_str)
                    formatted = format_for_ai(stock_data)
                    stock_name = ''
                    try:
                        stock_name = stock_data.get('realtime', {}).get('name', '')
                    except Exception:
                        stock_name = ''
                    stock_blocks.append(f"Stock {code_str} {stock_name}:\n{formatted}")
                except Exception as e:
                    stock_blocks.append(f"Stock {code_str}:\nData unavailable: {str(e)}")

            combined_data = "\n\n".join(stock_blocks)

            # 获取大盘市场情绪指数（偏多头/偏空头环境）
            try:
                df_stats = get_market_sentiment_stats(days=5)
                df_sentiment = calculate_market_sentiment(df_stats)
                sentiment_summary = get_latest_sentiment_summary(df_sentiment)
                score = sentiment_summary.get('sentiment_smooth', 50)
                level = sentiment_summary.get('level', '震荡/中性')
                metrics = sentiment_summary.get('metrics', {})
                if score >= 60:
                    bias_desc = '偏多头'
                    env_hint = '市场赚钱效应良好，有利于多头运作，看多观点应得到更多权重'
                elif score <= 40:
                    bias_desc = '偏空头'
                    env_hint = '市场亏钱效应明显，风险较高，看空观点应得到更多权重'
                else:
                    bias_desc = '中性震荡'
                    env_hint = '市场情绪中性，多空力量相对均衡'
                market_sentiment_context = (
                    f"\n### Market Environment Sentiment (大盘情绪环境) ###\n"
                    f"当前市场情绪: {level} ({bias_desc})\n"
                    f"情绪平滑分数: {score:.1f}/100 (0=极度恐慌, 50=中性, 100=极度贪婪)\n"
                    f"涨停数: {metrics.get('limit_up_count', 'N/A')}, 跌停数: {metrics.get('limit_down_count', 'N/A')}\n"
                    f"封板率: {metrics.get('seal_rate', 'N/A')}%, 涨跌比: {metrics.get('up_down_ratio', 'N/A')}\n"
                    f"环境判断: {env_hint}\n"
                    f"IMPORTANT: 在分析、辩论和最终决策中，必须充分考虑当前大盘情绪环境。"
                    f"当市场明显{bias_desc}时，{'看多方的论据应被赋予更高权重，不应仅因风险提示而偏向看空' if bias_desc == '偏多头' else '风险提示应被高度重视，不应盲目乐观'}。\n"
                    f"### End Market Sentiment ###\n"
                )
            except Exception as e:
                market_sentiment_context = "\n(市场情绪数据暂不可用，请基于个股数据独立判断)\n"
                print(f"[API] 获取市场情绪失败: {e}")

            multi_instruction = (
                "You must choose exactly ONE stock to invest in from the list below. "
                "A capital MUST be allocated to one of these stocks. "
                "Provide your preferred choice and reasoning from your unique perspective."
            )

            def resolve_agent_config(agent):
                provider = agent.ai_provider or get_config(db, 'default_ai_provider', 'openai')
                api_key = get_config(db, f'{provider}_api_key')
                if not api_key:
                    raise ValueError(f'未配置{provider} API Key')
                model = agent.model or get_config(db, f'{provider}_model', default_model_map.get(provider, 'gpt-3.5-turbo'))
                return provider, api_key, model

            steps = []
            analysis_memory = {agent.id: [] for agent in agents}

            # 多轮分析
            for round_idx in range(1, analysis_rounds + 1):
                if _is_job_canceled(db, job_id):
                    _update_debate_job(db, job_id, status='canceled')
                    return
                # 获取当前时间（每轮分析都更新）
                current_time = datetime.now()
                current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')
                current_time_info = f"Current Time: {current_time_str} (Weekday: {current_time.strftime('%A')})"
                
                prompts = []
                for agent in agents:
                    prev_analysis = "\n\n".join(analysis_memory[agent.id][-2:]) if analysis_memory[agent.id] else "None"
                    prompts.append((
                        agent,
                        f"{agent.prompt}\n\n"
                        f"{current_time_info}\n\n"
                        "Multi-Stock Selection Task:\n"
                        f"{combined_data}\n\n"
                        f"{market_sentiment_context}\n\n"
                        f"{multi_instruction}\n\n"
                        f"Round {round_idx} Analysis:\n"
                        "Provide new insights and clearly state your preferred stock.\n\n"
                        f"Previous Analysis (if any):\n{prev_analysis}\n\n"
                        "Please provide your analysis in Chinese."
                    ))

                with ThreadPoolExecutor(max_workers=min(6, len(prompts))) as executor:
                    futures = {
                        executor.submit(
                            AIService.call_agent,
                            *resolve_agent_config(agent),
                            prompt
                        ): agent
                        for agent, prompt in prompts
                    }
                    for future in as_completed(futures):
                        agent = futures[future]
                        try:
                            result = future.result()
                        except Exception as e:
                            result = f"[ERROR] {agent.name} analysis failed: {str(e)}"
                        analysis_memory[agent.id].append(result)
                        steps.append({
                            'phase': 'analysis',
                            'round': round_idx,
                            'agent_id': agent.id,
                            'agent_name': agent.name,
                            'content': result,
                            'timestamp': datetime.now().isoformat()
                        })
                        progress = 20 + round_idx * 10
                        _update_debate_job(db, job_id, steps=steps, progress=progress)

            # 多轮辩论
            debate_history = []
            for round_idx in range(1, debate_rounds + 1):
                if _is_job_canceled(db, job_id):
                    _update_debate_job(db, job_id, status='canceled')
                    return
                # 获取当前时间（每轮辩论都更新）
                current_time = datetime.now()
                current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')
                current_time_info = f"Current Time: {current_time_str} (Weekday: {current_time.strftime('%A')})"
                
                prompts = []
                other_latest = "\n\n".join([
                    f"{a.name}:\n{analysis_memory[a.id][-1]}"
                    for a in agents if analysis_memory[a.id]
                ])
                recent_debate = "\n\n".join([
                    f"Round {item['round']} - {item['agent_name']}:\n{item['content']}"
                    for item in debate_history[-min(len(debate_history), len(agents) * 2):]
                ]) if debate_history else "None"

                for agent in agents:
                    prompts.append((
                        agent,
                        f"{agent.prompt}\n\n"
                        f"{current_time_info}\n\n"
                        f"{market_sentiment_context}\n\n"
                        "You are participating in a multi-agent debate for a multi-stock selection task.\n"
                        f"{multi_instruction}\n\n"
                        f"Debate Round {round_idx}:\n"
                        "Respond with counterarguments and emphasize your preferred stock.\n\n"
                        f"Other agents' latest analyses:\n{other_latest}\n\n"
                        f"Recent Debate History:\n{recent_debate}\n\n"
                        "Please provide your debate response in Chinese."
                    ))

                with ThreadPoolExecutor(max_workers=min(6, len(prompts))) as executor:
                    futures = {
                        executor.submit(
                            AIService.call_agent,
                            *resolve_agent_config(agent),
                            prompt
                        ): agent
                        for agent, prompt in prompts
                    }
                    for future in as_completed(futures):
                        agent = futures[future]
                        try:
                            result = future.result()
                        except Exception as e:
                            result = f"[ERROR] {agent.name} debate failed: {str(e)}"
                        item = {
                            'phase': 'debate',
                            'round': round_idx,
                            'agent_id': agent.id,
                            'agent_name': agent.name,
                            'content': result,
                            'timestamp': datetime.now().isoformat()
                        }
                        debate_history.append(item)
                        steps.append(item)
                        progress = 60 + round_idx * 10
                        _update_debate_job(db, job_id, steps=steps, progress=progress)

            # 决策员最终结论
            transcript = "\n\n".join([
                f"[{item['phase']} R{item['round']}] {item['agent_name']}:\n{item['content']}"
                for item in steps
            ])

            decision_prompt = (
                "You are a decisive, ruthless senior trader and final decision maker.\n"
                "You must choose exactly ONE stock to buy from the candidates.\n"
                "Be bold, concise, and action-oriented. No hedging.\n\n"
                f"Candidates:\n{combined_data}\n\n"
                f"{market_sentiment_context}\n\n"
                f"Debate Transcript:\n{transcript}\n\n"
                "IMPORTANT: 最终决策必须与当前大盘情绪环境一致。如果市场明显偏多头，应更倾向于选择进攻性强的标的；"
                "如果市场明显偏空头，应优先选择防御性或确定性更高的标的。请在决策中明确引用市场情绪环境。\n\n"
                "Output a Markdown report with sections: Final Choice, Rationale, Entry Plan, Risk Control.\n"
                "Please output in Chinese."
            )

            try:
                report_md = AIService.call_agent(operator_provider, operator_api_key, operator_model, decision_prompt)
                steps.append({
                    'phase': 'debate',
                    'round': debate_rounds + 1,
                    'agent_id': 0,
                    'agent_name': "裁判（决策）",
                    'content': report_md,
                    'timestamp': datetime.now().isoformat()
                })
                _update_debate_job(db, job_id, status='completed', progress=100, report_md=report_md, steps=steps, error=None)
            except Exception as e:
                fallback_report = (
                    "## 决策生成失败（已提供原始记录）\n\n"
                    f"- Error: {str(e)}\n\n"
                    "### 原始辩论记录（节选）\n\n"
                    f"{transcript[:8000]}\n\n"
                    "请稍后重试生成决策报告。"
                )
                _update_debate_job(db, job_id, status='completed', progress=100, report_md=fallback_report, steps=steps, error=None)

        except Exception as e:
            error_msg = str(e)
            print(f"[API] 多选一辩论失败: {error_msg}")
            _update_debate_job(db, job_id, status='failed', error=error_msg)
        finally:
            db.close()

    @app.route('/api/ai/debate/start/<code>', methods=['POST'])
    def start_debate_job_api(code):
        """启动多Agent辩论任务（后台执行）"""
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'success': False, 'error': '股票代码格式错误'}), 400

            data = request.json or {}
            agent_ids = data.get('agent_ids', [])
            analysis_rounds = int(data.get('analysis_rounds', 3))
            debate_rounds = int(data.get('debate_rounds', 3))

            if not isinstance(agent_ids, list) or len(agent_ids) < 2:
                return jsonify({'success': False, 'error': '至少需要选择2个Agent参与辩论'}), 400

            job_id = str(uuid.uuid4())
            # 生成任务名称：股票名 + 日期
            try:
                realtime = get_realtime_data(code_str)
                stock_name = realtime.get('name') if isinstance(realtime, dict) else None
            except Exception:
                stock_name = None
            job_name = f"{stock_name or code_str} {datetime.now().strftime('%Y-%m-%d')}"

            db = next(get_db())
            try:
                create_debate_job(db, job_id, code_str, job_name, agent_ids, analysis_rounds, debate_rounds)
            finally:
                db.close()

            thread = threading.Thread(
                target=_run_debate_job,
                args=(job_id, code_str, agent_ids, analysis_rounds, debate_rounds),
                daemon=True
            )
            thread.start()

            return jsonify({'success': True, 'data': {'job_id': job_id, 'name': job_name}})
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 启动辩论任务失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500

    @app.route('/api/ai/debate/start_multi', methods=['POST'])
    def start_multi_debate_job_api():
        """启动多选一辩论任务（后台执行）"""
        try:
            data = request.json or {}
            codes = data.get('codes', [])
            agent_ids = data.get('agent_ids', [])
            analysis_rounds = int(data.get('analysis_rounds', 2))
            debate_rounds = int(data.get('debate_rounds', 1))

            if not isinstance(codes, list) or len(codes) < 2:
                return jsonify({'success': False, 'error': '至少需要选择2只股票'}), 400
            if not isinstance(agent_ids, list) or len(agent_ids) < 2:
                return jsonify({'success': False, 'error': '至少需要选择2个Agent参与辩论'}), 400
            codes = [str(c).strip() for c in codes if str(c).strip()]
            if not all(code.isdigit() and len(code) == 6 for code in codes):
                return jsonify({'success': False, 'error': '股票代码格式错误'}), 400

            job_id = str(uuid.uuid4())
            job_name = f"多选一: {'/'.join(codes)} {datetime.now().strftime('%Y-%m-%d')}"
            job_code = ",".join(codes)

            db = next(get_db())
            try:
                create_debate_job(
                    db, job_id, job_code, job_name, agent_ids, analysis_rounds, debate_rounds,
                    meta={'mode': 'multi_select', 'codes': codes}
                )
            finally:
                db.close()

            thread = threading.Thread(
                target=_run_multi_select_job,
                args=(job_id, codes, agent_ids, analysis_rounds, debate_rounds),
                daemon=True
            )
            thread.start()

            return jsonify({'success': True, 'data': {'job_id': job_id, 'name': job_name}})
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 启动多选一辩论任务失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500

    @app.route('/api/ai/debate/status/<job_id>', methods=['GET'])
    def get_debate_job_status(job_id):
        """查询辩论任务状态"""
        db = next(get_db())
        try:
            job = get_debate_job(db, job_id)
        finally:
            db.close()
        if not job:
            return jsonify({'success': False, 'error': '任务不存在'}), 404
        return jsonify({'success': True, 'data': _serialize_job(job)})

    @app.route('/api/ai/debate/jobs', methods=['GET'])
    def list_debate_jobs_api():
        """获取辩论任务列表"""
        try:
            status = request.args.get('status')
            limit = int(request.args.get('limit', 50))
            db = next(get_db())
            try:
                jobs = list_debate_jobs(db, status=status, limit=limit)
                data = [_serialize_job(job) for job in jobs]
            finally:
                db.close()
            return jsonify({'success': True, 'data': data})
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 获取辩论任务列表失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500

    @app.route('/api/ai/debate/stop/<job_id>', methods=['POST'])
    def stop_debate_job_api(job_id):
        """终止辩论任务"""
        db = next(get_db())
        try:
            job = get_debate_job(db, job_id)
            if not job:
                return jsonify({'success': False, 'error': '任务不存在'}), 404
            if job.status in ['completed', 'failed', 'canceled']:
                return jsonify({'success': False, 'error': '任务已结束，无法终止'}), 400
            cancel_debate_job(db, job_id)
            return jsonify({'success': True})
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 终止辩论任务失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500
        finally:
            db.close()

    @app.route('/api/ai/debate/delete/<job_id>', methods=['DELETE'])
    def delete_debate_job_api(job_id):
        """删除辩论任务"""
        db = next(get_db())
        try:
            job = get_debate_job(db, job_id)
            if not job:
                return jsonify({'success': False, 'error': '任务不存在'}), 404
            if job.status in ['queued', 'running']:
                return jsonify({'success': False, 'error': '任务进行中，无法删除，请先终止'}), 400
            success = delete_debate_job(db, job_id)
            return jsonify({'success': success})
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 删除辩论任务失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500
        finally:
            db.close()
    
    @app.route('/api/ai/debate/<code>', methods=['POST'])
    def debate_stock_api(code):
        """多Agent分析+辩论（含记录与最终报告）"""
        db = next(get_db())
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'success': False, 'error': '股票代码格式错误'}), 400

            data = request.json or {}
            agent_ids = data.get('agent_ids', [])
            analysis_rounds = int(data.get('analysis_rounds', 3))
            debate_rounds = int(data.get('debate_rounds', 3))

            if not isinstance(agent_ids, list) or len(agent_ids) < 2:
                return jsonify({'success': False, 'error': '至少需要选择2个Agent参与辩论'}), 400

            # 获取Agent配置
            agents = []
            for agent_id in agent_ids:
                agent = get_agent(db, agent_id)
                if not agent or not agent.enabled:
                    return jsonify({'success': False, 'error': f'Agent不存在或未启用: {agent_id}'}), 400
                agents.append(agent)

            # 获取股票数据
            print(f"[API] 获取股票数据（辩论）: {code_str}")
            stock_data = get_comprehensive_data_with_indicators(code_str)
            formatted_data = format_for_ai(stock_data)

            default_model_map = {
                'openai': 'gpt-3.5-turbo',
                'deepseek': 'deepseek-chat',
                'qwen': 'qwen-turbo',
                'gemini': 'gemini-pro',
                'siliconflow': 'Qwen/Qwen2.5-7B-Instruct',
                'grok': 'grok-4-0709'
            }

            def resolve_agent_config(agent):
                provider = agent.ai_provider or get_config(db, 'default_ai_provider', 'openai')
                api_key = get_config(db, f'{provider}_api_key')
                if not api_key:
                    raise ValueError(f'未配置{provider} API Key')
                model = agent.model or get_config(db, f'{provider}_model', default_model_map.get(provider, 'gpt-3.5-turbo'))
                return provider, api_key, model

            steps = []
            analysis_memory = {agent.id: [] for agent in agents}

            # 获取当前时间
            current_time = datetime.now()
            current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')
            current_time_info = f"Current Time: {current_time_str} (Weekday: {current_time.strftime('%A')})"
            
            # 3轮分析
            for round_idx in range(1, analysis_rounds + 1):
                for agent in agents:
                    provider, api_key, model = resolve_agent_config(agent)
                    prev_analysis = "\n\n".join(analysis_memory[agent.id][-2:]) if analysis_memory[agent.id] else "None"
                    prompt = (
                        f"{agent.prompt}\n\n"
                        f"{current_time_info}\n\n"
                        f"Stock Data:\n{formatted_data}\n\n"
                        f"Round {round_idx} Analysis:\n"
                        f"Build on your previous analysis and provide new insights without repetition.\n\n"
                        f"Previous Analysis (if any):\n{prev_analysis}\n\n"
                        f"Please provide your analysis in Chinese."
                    )
                    result = AIService.call_agent(provider, api_key, model, prompt)
                    analysis_memory[agent.id].append(result)
                    steps.append({
                        'phase': 'analysis',
                        'round': round_idx,
                        'agent_id': agent.id,
                        'agent_name': agent.name,
                        'content': result,
                        'timestamp': datetime.now().isoformat()
                    })

            # 3轮辩论
            debate_history = []
            for round_idx in range(1, debate_rounds + 1):
                # 获取当前时间（每轮辩论都更新）
                current_time = datetime.now()
                current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')
                current_time_info = f"Current Time: {current_time_str} (Weekday: {current_time.strftime('%A')})"
                
                for agent in agents:
                    provider, api_key, model = resolve_agent_config(agent)
                    other_latest = "\n\n".join([
                        f"{a.name}:\n{analysis_memory[a.id][-1]}"
                        for a in agents if a.id != agent.id and analysis_memory[a.id]
                    ])
                    recent_debate = "\n\n".join([
                        f"Round {item['round']} - {item['agent_name']}:\n{item['content']}"
                        for item in debate_history[-min(len(debate_history), len(agents) * 2):]
                    ]) if debate_history else "None"

                    prompt = (
                        f"{agent.prompt}\n\n"
                        f"{current_time_info}\n\n"
                        "You are participating in a multi-agent debate.\n\n"
                        f"Debate Round {round_idx}:\n"
                        "Respond with counterarguments, supporting evidence, and actionable insights.\n"
                        "Focus on your unique perspective and address opposing viewpoints.\n\n"
                        f"Other agents' latest analyses:\n{other_latest}\n\n"
                        f"Recent Debate History:\n{recent_debate}\n\n"
                        "Please provide your debate response in Chinese."
                    )
                    result = AIService.call_agent(provider, api_key, model, prompt)
                    item = {
                        'phase': 'debate',
                        'round': round_idx,
                        'agent_id': agent.id,
                        'agent_name': agent.name,
                        'content': result,
                        'timestamp': datetime.now().isoformat()
                    }
                    debate_history.append(item)
                    steps.append(item)

            # 资深操作员记录与最终报告
            operator_provider = get_config(db, 'default_ai_provider', 'openai')
            operator_api_key = get_config(db, f'{operator_provider}_api_key')
            if not operator_api_key:
                return jsonify({'success': False, 'error': f'未配置{operator_provider} API Key'}), 400
            operator_model = get_config(db, f'{operator_provider}_model', default_model_map.get(operator_provider, 'gpt-3.5-turbo'))

            transcript = "\n\n".join([
                f"[{item['phase']} R{item['round']}] {item['agent_name']}:\n{item['content']}"
                for item in steps
            ])

            operator_prompt = (
                "You are a senior trading operator and debate recorder.\n"
                "Based on the multi-agent analysis and debate transcript, produce a final research report in Markdown.\n"
                "The report must include sections: Overview, Key Points by Agent, Debate Summary, Risks, Final Recommendation.\n"
                "Provide a clear trading operation suggestion in the Final Recommendation section.\n\n"
                f"Transcript:\n{transcript}\n\n"
                "Please output the report in Chinese."
            )

            report_md = AIService.call_agent(operator_provider, operator_api_key, operator_model, operator_prompt)

            return jsonify({
                'success': True,
                'data': {
                    'steps': steps,
                    'report_md': report_md,
                    'analysis_rounds': analysis_rounds,
                    'debate_rounds': debate_rounds
                }
            })
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 辩论分析失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500
        finally:
            db.close()

    # ==================== AI分析API ====================
    
    @app.route('/api/ai/analyze/<code>', methods=['POST'])
    def analyze_stock_api(code):
        """使用Agent分析股票"""
        db = next(get_db())
        try:
            code_str = str(code).strip()
            if not code_str.isdigit() or len(code_str) != 6:
                return jsonify({'success': False, 'error': '股票代码格式错误'}), 400
            
            data = request.json
            agent_id = data.get('agent_id')
            use_cache = data.get('use_cache', True)
            
            # 获取Agent配置
            agent = get_agent(db, agent_id)
            if not agent or not agent.enabled:
                return jsonify({'success': False, 'error': 'Agent不存在或未启用'}), 400
            
            # 检查缓存
            if use_cache:
                cached = get_cached_analysis(db, code_str, agent.type, max_age_minutes=30)
                if cached:
                    return jsonify({
                        'success': True,
                        'data': cached,
                        'cached': True
                    })
            
            # 获取AI配置
            ai_provider = agent.ai_provider or get_config(db, 'default_ai_provider', 'openai')
            api_key_key = f'{ai_provider}_api_key'
            api_key = get_config(db, api_key_key)
            if not api_key:
                return jsonify({'success': False, 'error': f'未配置{ai_provider} API Key'}), 400
            
            model = agent.model or get_config(db, f'{ai_provider}_model', 'gpt-3.5-turbo')
            
            # 获取股票数据
            print(f"[API] 获取股票数据: {code_str}")
            stock_data = get_comprehensive_data_with_indicators(code_str)
            formatted_data = format_for_ai(stock_data)
            
            # 获取当前时间
            current_time = datetime.now()
            current_time_str = current_time.strftime('%Y-%m-%d %H:%M:%S')
            current_time_info = f"Current Time: {current_time_str} (Weekday: {current_time.strftime('%A')})"
            
            # 构建完整prompt
            full_prompt = f"{agent.prompt}\n\n{current_time_info}\n\nStock Data:\n{formatted_data}\n\nPlease provide your analysis in Chinese."
            
            # 调用AI
            try:
                print(f"[API] 调用AI分析: {agent.name} ({ai_provider})")
                result = AIService.call_agent(ai_provider, api_key, model, full_prompt)
                
                # 解析结果（如果是日内做T Agent，尝试提取价格建议）
                analysis_result = {
                    'analysis': result,
                    'agent_name': agent.name,
                    'agent_type': agent.type,
                    'timestamp': datetime.now().isoformat()
                }
                
                # 如果是日内做T Agent，尝试解析买入卖出价格
                if agent.type == 'intraday_t':
                    buy_price, sell_price = parse_intraday_t_prices(result)
                    if buy_price and sell_price:
                        analysis_result['recommendation'] = {
                            'buy_price': buy_price,
                            'sell_price': sell_price
                        }
                
                # 保存缓存
                if use_cache:
                    save_analysis_cache(db, code_str, agent.type, analysis_result)
                
                return jsonify({
                    'success': True,
                    'data': analysis_result,
                    'cached': False
                })
            except Exception as e:
                error_msg = str(e)
                print(f"[API] AI分析失败: {error_msg}")
                return jsonify({'success': False, 'error': f'AI分析失败: {error_msg}'}), 500
                
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 分析股票失败: {error_msg}")
            return jsonify({'success': False, 'error': error_msg}), 500
        finally:
            db.close()
    
    def parse_intraday_t_prices(text: str):
        """从文本中解析买入卖出价格（简单实现）"""
        try:
            # 尝试提取价格数字
            buy_match = re.search(r'买入[价格]?[：:]\s*(\d+\.?\d*)', text)
            sell_match = re.search(r'卖出[价格]?[：:]\s*(\d+\.?\d*)', text)
            
            buy_price = float(buy_match.group(1)) if buy_match else None
            sell_price = float(sell_match.group(1)) if sell_match else None
            
            return buy_price, sell_price
        except:
            return None, None
    
    # ==================== 策略API ====================
    
    @app.route('/api/strategy/strong_stocks')
    def get_strong_stocks():
        """获取强势股（前两个交易日指定时间前涨停，当前未涨停）"""
        try:
            # 获取参数：涨停截止时间，默认11:30
            limit_time = request.args.get('limit_time', '11:30')  # 涨停截止时间（T-1和T-2共用）
            
            print(f"[API] 开始筛选强势股... 截止时间={limit_time}")
            
            # 获取最近的交易日
            def get_recent_trade_dates():
                """获取最近的交易日（使用akshare）"""
                try:
                    import akshare as ak
                    # 使用akshare获取交易日历
                    calendar_api = getattr(ak, 'calendar_trade_date_hist_sina', None) or getattr(ak, 'tool_trade_date_hist_sina')
                    trade_cal = calendar_api()
                    today = datetime.now().date()
                    
                    # 找到最近的交易日
                    trade_dates = pd.to_datetime(trade_cal['trade_date']).dt.date.tolist()
                    trade_dates = [d for d in trade_dates if d <= today]
                    trade_dates.sort(reverse=True)
                    
                    if len(trade_dates) >= 3:
                        return [trade_dates[0], trade_dates[1], trade_dates[2]]
                    else:
                        print(f"[API] 交易日数据不足，只有 {len(trade_dates)} 个")
                        # 返回简单估计的日期
                        today = date.today()
                        return [today, today - timedelta(days=1), today - timedelta(days=2)]
                except Exception as e:
                    print(f"[API] 获取交易日失败: {e}")
                    import traceback
                    print(f"[API] 错误堆栈: {traceback.format_exc()}")
                    # 返回简单估计的日期
                    today = date.today()
                    return [today, today - timedelta(days=1), today - timedelta(days=2)]
            
            trade_dates = get_recent_trade_dates()
            if len(trade_dates) < 3:
                return jsonify({'error': '无法获取足够的交易日数据'}), 500
            
            t_date = trade_dates[0]
            t1_date = trade_dates[1]
            t2_date = trade_dates[2]
            
            print(f"[API] 交易日: T={t_date}, T-1={t1_date}, T-2={t2_date}")
            
            # 获取T-1和T-2的涨停数据
            def get_limit_up_stocks(date_obj):
                """获取指定日期的涨停股票（使用akshare）"""
                try:
                    import akshare as ak
                    date_str = date_obj.strftime('%Y%m%d')
                    
                    print(f"[API] 调用akshare获取涨停数据，日期: {date_str}")
                    limit_up_df = ak.stock_zt_pool_em(date=date_str)
                    
                    if limit_up_df is None or len(limit_up_df) == 0:
                        print(f"[API] 日期 {date_str} 无涨停数据")
                        return []
                    
                    print(f"[API] 日期 {date_str} 获取到 {len(limit_up_df)} 条涨停数据")
                    
                    stocks = []
                    for idx, row in limit_up_df.iterrows():
                        # 提取股票代码
                        code = None
                        for code_field in ['代码', '股票代码', 'code']:
                            if code_field in row and pd.notna(row[code_field]):
                                code_str = str(row[code_field]).strip()
                                if code_str.isdigit() and len(code_str) == 6:
                                    code = code_str
                                    break
                                elif code_str.isdigit():
                                    code = code_str.zfill(6)
                                    break
                        
                        if not code:
                            continue
                        
                        # 提取股票名称
                        name = None
                        for name_field in ['名称', '股票名称', 'name']:
                            if name_field in row and pd.notna(row[name_field]):
                                name = str(row[name_field]).strip()
                                break
                        
                        # 提取涨停时间
                        first_limit_time = None
                        for field in ['首次封板时间', '最后封板时间', '封板时间', '涨停时间', '首次涨停时间']:
                            if field in row and pd.notna(row[field]) and str(row[field]).strip():
                                first_limit_time = str(row[field]).strip()
                                if ' ' in first_limit_time:
                                    first_limit_time = first_limit_time.split(' ')[1]
                                break
                        
                        # 提取连板数和炸板次数
                        consecutive_days = 0
                        for field in ['连板数', '连板']:
                            if field in row and pd.notna(row[field]):
                                try:
                                    consecutive_days = int(row[field])
                                except:
                                    pass
                                break
                        
                        break_count = 0
                        for field in ['炸板次数', '炸板']:
                            if field in row and pd.notna(row[field]):
                                try:
                                    break_count = int(row[field])
                                except:
                                    pass
                                break
                        
                        # 提取行业
                        industry = ''
                        for field in ['所属行业', '行业']:
                            if field in row and pd.notna(row[field]):
                                industry = str(row[field]).strip()
                                break

                        # 提取封板资金（元）
                        seal_capital = 0
                        for field in ['封板资金', '封单资金']:
                            if field in row and pd.notna(row[field]):
                                try:
                                    seal_capital = float(row[field])
                                except Exception:
                                    pass
                                break

                        stocks.append({
                            'code': code,
                            'name': name or '未知',
                            'first_limit_time': first_limit_time,
                            'consecutive_days': consecutive_days,
                            'break_count': break_count,
                            'industry': industry,
                            'seal_capital': seal_capital,
                            'date': date_str
                        })
                    
                    return stocks
                except Exception as e:
                    print(f"[API] 获取 {date_obj} 涨停数据失败: {e}")
                    import traceback
                    print(f"[API] 错误堆栈: {traceback.format_exc()}")
                    return []
            
            print("[API] 获取T-1和T-2涨停数据...")
            t1_stocks = get_limit_up_stocks(t1_date)
            t2_stocks = get_limit_up_stocks(t2_date)
            
            print(f"[API] T-1涨停股票数: {len(t1_stocks)}, T-2涨停股票数: {len(t2_stocks)}")
            
            # 筛选指定时间之前涨停的股票
            def filter_early_limit(stocks, cutoff_time):
                """筛选指定时间之前涨停的股票"""
                result = []
                try:
                    # 将截止时间转换为数字格式（如11:30 -> 113000）
                    if ':' in cutoff_time:
                        parts = cutoff_time.split(':')
                        cutoff_value = int(parts[0]) * 10000 + int(parts[1]) * 100
                    else:
                        cutoff_value = int(cutoff_time)
                except:
                    cutoff_value = 113000  # 默认11:30
                
                print(f"[API] 筛选截止时间值: {cutoff_value}")
                
                for stock in stocks:
                    time_str = stock.get('first_limit_time', '')
                    try:
                        # 处理不同格式的时间
                        if ':' in str(time_str):
                            # 格式如 "09:25:00" 或 "09:25"
                            parts = str(time_str).split(':')
                            time_value = int(parts[0]) * 10000 + int(parts[1]) * 100
                            if len(parts) > 2:
                                time_value += int(parts[2])
                        else:
                            # 格式如 "092500" 或 92500
                            time_value = int(time_str)
                        
                        # 在截止时间之前或等于截止时间涨停
                        if time_value <= cutoff_value:
                            result.append(stock)
                    except Exception as e:
                        print(f"[API] 解析时间失败: {time_str}, 错误: {e}")
                        continue
                
                print(f"[API] 筛选前{len(stocks)}只，筛选后{len(result)}只")
                return result
            
            t1_early = filter_early_limit(t1_stocks, limit_time)
            t2_early = filter_early_limit(t2_stocks, limit_time)
            
            print(f"[API] T-1早盘涨停: {len(t1_early)}, T-2早盘涨停: {len(t2_early)}")
            
            # 找出同时在T-1和T-2都早盘涨停的股票
            t1_codes = {s['code'] for s in t1_early}
            t2_codes = {s['code'] for s in t2_early}
            common_codes = t1_codes & t2_codes
            
            print(f"[API] 同时在T-1和T-2早盘涨停的股票数: {len(common_codes)}")
            
            # 获取T日（今天）的涨停股票
            t_limit_stocks = get_limit_up_stocks(t_date)
            t_limit_codes = {s['code'] for s in t_limit_stocks}
            
            print(f"[API] T日涨停股票数: {len(t_limit_codes)}")

            # 获取T日（今天）的跌停股票
            t_down_codes = set()
            try:
                import akshare as ak
                t_down_df = ak.stock_zt_pool_dtgc_em(date=t_date.strftime('%Y%m%d'))
                if t_down_df is not None and len(t_down_df) > 0 and '代码' in t_down_df.columns:
                    t_down_codes = set(t_down_df['代码'].astype(str).str.zfill(6).tolist())
                print(f"[API] T日跌停股票数: {len(t_down_codes)}")
            except Exception as e:
                print(f"[API] 获取T日跌停数据失败: {e}")
            
            # 筛选出今天还没有涨停且未跌停的股票
            result_codes = common_codes - t_limit_codes - t_down_codes
            
            # 过滤掉创业板(30开头)和科创板(68开头)股票
            result_codes = {code for code in result_codes if not (code.startswith('30') or code.startswith('68'))}
            
            print(f"[API] 符合条件的强势股数量(过滤后): {len(result_codes)}")
            
            # 性能优化：预取板块数据，并在共振评分中复用 t_limit_stocks 来取代全市场快照
            try:
                import akshare as ak
                df_sectors = ak.stock_board_industry_name_em()
            except: 
                df_sectors = None
            
            sector_cache = {}

            from concurrent.futures import ThreadPoolExecutor, as_completed

            # 构建行业涨停数映射（用于板块共振评分）
            industry_limit_count = {}
            for s in t_limit_stocks:
                ind = s.get('industry', '')
                if ind:
                    industry_limit_count[ind] = industry_limit_count.get(ind, 0) + 1

            # ---------- 综合评分函数（0-100，连续函数） ----------
            def _parse_time_minutes(time_str):
                """将时间字符串解析为分钟数（09:25:00 → 565）"""
                if not time_str:
                    return 690  # 默认 11:30
                try:
                    parts = str(time_str).split(':')
                    h, m = int(parts[0]), int(parts[1])
                    s = int(parts[2]) if len(parts) > 2 else 0
                    return h * 60 + m + s / 60.0
                except Exception:
                    return 690

            def _clamp(value, lo, hi):
                return max(lo, min(hi, value))

            def calc_score(stock, ind_limit_count):
                score = 0

                # ===== 1. 封板质量分（25分）=====

                # 1a. 首次封板时间（0-15分）—— 连续线性插值
                #     09:25(565min) → 15分，  11:30(690min) → 3分
                t1_min = _parse_time_minutes(stock.get('t1_limit_time'))
                t1_min = _clamp(t1_min, 565, 690)
                time_score = round(15 - (t1_min - 565) / (690 - 565) * 12, 1)
                score += time_score

                # 1b. 炸板次数（0-10分）—— 连续衰减
                bc = stock.get('break_count', 0)
                break_score = max(0, 10 - bc * 4)
                score += break_score

                # ===== 2. 回调质量分（0-25分）× 量比因子 =====
                chg = stock.get('change_percent')
                vol_ratio = stock.get('volume_ratio')

                if chg is not None:
                    # 连续函数：以涨幅 1.5% 为峰值（25分），向两侧平滑衰减
                    #   chg=1.5  → 25分
                    #   chg=-3   → ~12分
                    #   chg=-8   → ~1分
                    #   chg=8    → ~8分
                    if chg <= 1.5:
                        # 左侧：从 1.5% 往左线性下降，每降 1% 减 3 分
                        callback_raw = max(0, 25 - (1.5 - chg) * 3)
                    else:
                        # 右侧：从 1.5% 往右线性下降，每涨 1% 减 2.5 分
                        callback_raw = max(0, 25 - (chg - 1.5) * 2.5)

                    # 量比因子：缩量回调加分，放量杀跌减分
                    if vol_ratio is not None and vol_ratio > 0:
                        if vol_ratio < 0.8:
                            vol_factor = 1.2   # 缩量回调，放大得分
                        elif vol_ratio < 1.2:
                            vol_factor = 1.0   # 正常量能
                        elif vol_ratio < 2.0:
                            vol_factor = 0.75  # 放量，削弱得分
                        else:
                            vol_factor = 0.5   # 剧烈放量，大幅削弱
                    else:
                        vol_factor = 1.0  # 无量比数据时不调整

                    score += round(callback_raw * vol_factor, 1)
                else:
                    score += 10  # 无行情数据默认分

                # ===== 3. 连板溢价分（0-20分）=====
                cd = stock.get('consecutive_days', 0)
                consecutive_score = min(20, 8 + cd * 4)
                score += consecutive_score

                # 强度类型加成（微量补充）
                st = stock.get('strength_type', '')
                if st == '缩量板':
                    score += 2

                # ===== 4. 板块共振分（0-15分）=====
                industry = stock.get('industry', '')
                if industry:
                    cnt = ind_limit_count.get(industry, 0)
                    # 连续函数：每多1只同行业涨停加 5 分，封顶 15
                    resonance = min(15, cnt * 5)
                    score += resonance

                # ===== 5. 位置评估分（0-15分）=====
                amp = stock.get('amplitude_250')
                if amp is not None:
                    # 连续函数：振幅 1.0x→10分，3.0x→1分，线性插值
                    amp_clamped = _clamp(amp, 1.0, 3.0)
                    position_score = round(10 - (amp_clamped - 1.0) / 2.0 * 9, 1)
                    score += position_score
                else:
                    score += 4

                if stock.get('breakout_60') is True:
                    score += 5  # 突破60日平台加分

                return min(round(score), 100)

            # 优化查找效率
            t1_early_map = {s['code']: s for s in t1_early}
            t2_early_map = {s['code']: s for s in t2_early}

            # 组装结果（并行获取实时行情 + 计算强度指标 + 计算共振）
            result_stocks = []
            
            def worker(code):
                t1_info = t1_early_map.get(code)
                t2_info = t2_early_map.get(code)
                if not t1_info:
                    return None

                stock_data = {
                    'code': code,
                    'name': t1_info['name'],
                    't1_limit_time': t1_info['first_limit_time'],
                    't2_limit_time': t2_info['first_limit_time'] if t2_info else None,
                    'consecutive_days': t1_info.get('consecutive_days', 0),
                    'break_count': t1_info.get('break_count', 0),
                    'industry': t1_info.get('industry', ''),
                    'seal_capital': t1_info.get('seal_capital', 0),
                    'current_price': None,
                    'change_percent': None,
                    'volume': None,
                    'amount': None,
                    'strength_type': None,
                    'amplitude_250': None,
                    'breakout_60': None,
                    'volume_ratio': None,
                    'score': 0,
                }

                # 获取实时行情
                try:
                    realtime = get_realtime_data(code)
                    if realtime:
                        stock_data['current_price'] = realtime.get('current_price')
                        stock_data['change_percent'] = realtime.get('change_percent')
                        stock_data['volume'] = realtime.get('volume')
                        stock_data['amount'] = realtime.get('amount')
                except Exception as e:
                    print(f"[API] 获取 {code} 实时行情失败: {e}")

                # 用新浪日K线（get_daily_kline）计算强度类型/250日振幅/60日平台突破
                # 强势股策略中：T日=今天，T-1=最近涨停日(df.iloc[-2])，T-2=前一涨停日(df.iloc[-3])
                try:
                    df = get_daily_kline(code, count=300)
                    if df is not None and len(df) >= 10:
                        # 强度指标应基于 T-1 日（最近一个涨停日）
                        # iloc[-1] 是今天(T)，iloc[-2] 是昨天(T-1)，iloc[-3] 是前天(T-2)
                        t1_row = df.iloc[-2]
                        t2_row = df.iloc[-3]
                        
                        vol_shrink = t1_row['volume'] < t2_row['volume']
                        is_t_shape = (
                            t1_row['open'] == t1_row['high'] and
                            t1_row['close'] == t1_row['high'] and
                            t1_row['low'] < t1_row['high']
                        )
                        
                        if vol_shrink and is_t_shape:
                            stock_data['strength_type'] = 'T字缩量'
                        elif is_t_shape:
                            stock_data['strength_type'] = 'T字板'
                        elif vol_shrink:
                            stock_data['strength_type'] = '缩量板'
                        else:
                            stock_data['strength_type'] = '普通'

                        high_250 = df['high'].tail(250).max()
                        low_250 = df['low'].tail(250).min()
                        if low_250 > 0:
                            stock_data['amplitude_250'] = round(high_250 / low_250, 2)

                        # 是否突破60日平台（T-1日收盘 vs T-1之前60天最高点）
                        if len(df) >= 62:
                            platform_60 = df['high'].iloc[-62:-2].max()
                            stock_data['breakout_60'] = bool(t1_row['close'] > platform_60)

                        # 计算量比：T日成交量 / 过去5日平均成交量
                        if len(df) >= 7:
                            avg_vol_5d = df['volume'].iloc[-7:-2].mean()
                            t_vol = df['volume'].iloc[-1]
                            if avg_vol_5d > 0:
                                stock_data['volume_ratio'] = round(t_vol / avg_vol_5d, 2)
                except Exception as e:
                    print(f"[API] 计算 {code} 强度信息失败: {e}")
                    
                return stock_data

            with ThreadPoolExecutor(max_workers=10) as executor:
                futures = [executor.submit(worker, code) for code in result_codes]
                for future in as_completed(futures):
                    res = future.result()
                    if res:
                        result_stocks.append(res)

            # 计算综合评分并按评分降序排列
            for s in result_stocks:
                s['score'] = calc_score(s, industry_limit_count)
                # 评分仍按原始行业统计，返回时再补全展示名称。
                s['industry'] = full_industry_name(s['industry'])
            result_stocks.sort(key=lambda x: (-x['score'], -(x.get('change_percent') or 0), x['code']))

            print(f"[API] 返回强势股数据，共 {len(result_stocks)} 只，按评分降序+涨幅降序")
            
            return jsonify({
                'strategy': 'strong_stocks',
                'description': f'T-1和T-2日{limit_time}前涨停，T日未涨停',
                'params': {
                    'limit_time': limit_time,
                },
                'trade_dates': {
                    'T': t_date.strftime('%Y-%m-%d'),
                    'T-1': t1_date.strftime('%Y-%m-%d'),
                    'T-2': t2_date.strftime('%Y-%m-%d'),
                },
                'count': len(result_stocks),
                'stocks': result_stocks
            })
        
        except Exception as e:
            error_msg = str(e)
            print(f"[API] 筛选强势股失败: {error_msg}")
            import traceback
            print(f"[API] 错误堆栈: {traceback.format_exc()}")
            return jsonify({'error': '筛选强势股失败', 'message': error_msg}), 500

    @app.route('/api/strategy/nine_turn')
    def get_nine_turn_stocks():
        """9转策略选股（TD Sequential）- 扫描全市场寻找9转信号股票"""
        try:
            print("[API] 开始9转策略扫描...")

            # 1. 通过新浪API获取沪深主板行情快照
            SINA_HEADERS = {'User-Agent': 'Mozilla/5.0', 'Referer': 'http://finance.sina.com.cn'}
            SINA_NODE_URL = 'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
            PAGE_SIZE = 200  # 每页200条，减少请求次数

            def _fetch_sina_page(node, page):
                """获取新浪行情分页数据"""
                resp = requests.get(SINA_NODE_URL, params={
                    'page': page, 'num': PAGE_SIZE, 'sort': 'symbol', 'asc': 1,
                    'node': node, 'symbol': '', '_s_r_a': 'initlen',
                }, headers=SINA_HEADERS, timeout=10)
                resp.raise_for_status()
                return resp.json() if resp.text.strip() else []

            def _fetch_all_for_node(node):
                """拉取某个节点（sh_a/sz_a）的全部数据，直到数据拉完"""
                node_rows = []
                page = 1
                while page <= 60:  # 安全上限
                    try:
                        data = _fetch_sina_page(node, page)
                        if not data:
                            break
                        node_rows.extend(data)
                        if len(data) < PAGE_SIZE:
                            break
                        page += 1
                    except Exception:
                        break
                return node_rows

            # 沪深两市并行拉取，确保全部数据到齐后再进入扫描
            all_rows = []
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = {pool.submit(_fetch_all_for_node, node): node for node in ['sh_a', 'sz_a']}
                for fut in as_completed(futures):
                    try:
                        rows = fut.result()
                        all_rows.extend(rows)
                        print(f"[API] {futures[fut]} 拉取完成: {len(rows)} 只")
                    except Exception:
                        pass

            print(f"[API] 获取到沪深行情: {len(all_rows)} 只")

            # 2. 构建候选池
            candidates = []
            for row in all_rows:
                code = str(row.get('code', '')).strip().zfill(6)
                name = str(row.get('name', '')).strip()
                symbol = str(row.get('symbol', '')).strip()

                # 只保留沪深主板（60/00开头），排除创业板(30)、科创板(68)、北交所(bj)
                if not (code.startswith('60') or code.startswith('00')):
                    continue
                # 过滤ST、退市
                if 'ST' in name.upper() or '退' in name:
                    continue

                price = None
                try:
                    price = float(row.get('trade', 0))
                except:
                    continue
                if price < 2 or price > 200:
                    continue

                change_pct = None
                try:
                    change_pct = float(row.get('changepercent', 0))
                except:
                    pass

                candidates.append({
                    'code': code,
                    'name': name,
                    'current_price': price,
                    'change_percent': change_pct,
                    'industry': '',
                })

            print(f"[API] 候选股票池: {len(candidates)} 只")

            # 2. TD Sequential 计算函数
            def calc_td_count(closes):
                """计算TD序列计数，返回 (count, direction)
                direction: 'buy' = 连续下跌(买入信号), 'sell' = 连续上涨(卖出信号)
                """
                if len(closes) < 5:
                    return 0, None

                buy_count = 0
                sell_count = 0
                max_buy = 0
                max_sell = 0
                latest_buy = 0
                latest_sell = 0

                for i in range(4, len(closes)):
                    if closes[i] < closes[i - 4]:
                        buy_count += 1
                        sell_count = 0
                    elif closes[i] > closes[i - 4]:
                        sell_count += 1
                        buy_count = 0
                    else:
                        buy_count = 0
                        sell_count = 0

                    # TD Sequential 标准逻辑：计数到9后重置（通达信/同花顺）
                    if buy_count > 9:
                        buy_count = 1  # 完成9转后重新开始计数
                    if sell_count > 9:
                        sell_count = 1  # 完成9转后重新开始计数

                    if buy_count > max_buy:
                        max_buy = buy_count
                    if sell_count > max_sell:
                        max_sell = sell_count
                    latest_buy = buy_count
                    latest_sell = sell_count

                # 取当前正在进行的序列计数
                if latest_buy >= latest_sell and latest_buy > 0:
                    return latest_buy, 'buy'
                elif latest_sell > 0:
                    return latest_sell, 'sell'
                return 0, None

            # 3. 并行扫描
            results = []
            results_lock = threading.Lock()

            def scan_one(stock_info):
                code = stock_info['code']
                try:
                    df = get_daily_kline(code, count=30)
                    if df is None or len(df) < 13:
                        return None

                    closes = df['close'].tolist()
                    count, direction = calc_td_count(closes)

                    # 只保留 TD=9（刚完成9转信号）
                    if count == 9 and direction:
                        # 获取实时价格
                        realtime_price = stock_info.get('current_price')
                        if not realtime_price or realtime_price <= 0:
                            return None

                        # 只保留低9（买入信号），过滤高9
                        if direction == 'sell':
                            return None

                        # 静态MA5：前5个交易日收盘均价（不含今日）
                        ma5 = sum(closes[-5:]) / 5 if len(closes) >= 5 else 0

                        # 评分：当前价 >= MA5 → 90分“可关注”，否则 60分“低吸”
                        above_ma5 = realtime_price >= ma5
                        score = 90 if above_ma5 else 60
                        score_label = '可关注' if above_ma5 else '一般'

                        return {
                            'code': stock_info['code'],
                            'name': stock_info['name'],
                            'current_price': realtime_price,
                            'change_percent': stock_info['change_percent'],
                            'industry': stock_info['industry'],
                            'td_count': count,
                            'direction': direction,
                            'direction_label': '低9（买入信号）',
                            'ma5': round(ma5, 2),
                            'above_ma5': above_ma5,
                            'score': score,
                            'score_label': score_label,
                        }
                except Exception as e:
                    pass
                return None

            with ThreadPoolExecutor(max_workers=20) as executor:
                futures = {executor.submit(scan_one, s): s for s in candidates}
                for future in as_completed(futures):
                    try:
                        result = future.result()
                        if result:
                            results.append(result)
                    except Exception:
                        pass

            # 按评分降序，同分按涨幅降序
            results.sort(key=lambda x: (-x['score'], -(x['change_percent'] or 0), x['code']))

            print(f"[API] 9转扫描完成，候选{len(candidates)}只，命中{len(results)}只")

            return jsonify({
                'strategy': 'nine_turn',
                'description': 'TD Sequential 9转信号（仅显示TD=9的完成信号股票）',
                'params': {'filter': 'TD=9'},
                'count': len(results),
                'scanned': len(candidates),
                'stocks': results,
            })

        except Exception as e:
            import traceback
            print(f"[API] 9转策略扫描失败: {e}")
            print(f"[API] 错误堆栈: {traceback.format_exc()}")
            return jsonify({'error': '9转策略扫描失败', 'message': str(e)}), 500

    @app.route('/api/strategy/intraday_nine_turn')
    def get_intraday_nine_turn():
        """分时9序列策略 - 扫描自选股1分钟K线寻找9转信号（同花顺逻辑）"""
        try:
            print("[API] 开始分时9序列扫描...")
            results = scan_intraday_nine_turn()
            print(f"[API] 分时9序列扫描完成，命中{len(results)}只")
            return jsonify({
                'strategy': 'intraday_nine_turn',
                'description': '分时9序列（1分钟K线 TD Sequential，自选股）',
                'count': len(results),
                'stocks': results,
            })
        except Exception as e:
            import traceback
            print(f"[API] 分时9序列扫描失败: {e}")
            print(f"[API] 错误堆栈: {traceback.format_exc()}")
            return jsonify({'error': '分时9序列扫描失败', 'message': str(e)}), 500

    # ==================== 趋势跟踪策略 ====================
    @app.route('/api/strategy/trend_following')
    def get_trend_following():
        """趋势跟踪策略：均线多头排列 + 回调不破MA20 + MACD零轴上方"""
        try:
            print("[API] 开始趋势跟踪策略扫描...")

            # 1. 获取全市场行情快照
            SINA_HEADERS = {'User-Agent': 'Mozilla/5.0', 'Referer': 'http://finance.sina.com.cn'}
            SINA_URL = 'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
            PAGE_SIZE = 200

            def _fetch_node(node):
                rows = []
                page = 1
                while page <= 60:
                    try:
                        resp = requests.get(SINA_URL, params={
                            'page': page, 'num': PAGE_SIZE, 'sort': 'symbol', 'asc': 1,
                            'node': node, 'symbol': '', '_s_r_a': 'initlen',
                        }, headers=SINA_HEADERS, timeout=10)
                        resp.raise_for_status()
                        data = resp.json() if resp.text.strip() else []
                        if not data:
                            break
                        rows.extend(data)
                        if len(data) < PAGE_SIZE:
                            break
                        page += 1
                    except Exception:
                        break
                return rows

            all_rows = []
            with ThreadPoolExecutor(max_workers=3) as pool:
                futures = {pool.submit(_fetch_node, n): n for n in ['sh_a', 'sz_a', 'cyb']}
                for fut in as_completed(futures):
                    try:
                        all_rows.extend(fut.result())
                    except Exception:
                        pass
            print(f"[API] 趋势跟踪: 获取行情 {len(all_rows)} 只")

            # 2. 预过滤
            candidates = []
            for row in all_rows:
                code = str(row.get('code', '')).strip().zfill(6)
                name = str(row.get('name', '')).strip()
                if not (code.startswith('60') or code.startswith('00')):
                    continue
                if 'ST' in name.upper() or '退' in name:
                    continue
                try:
                    price = float(row.get('trade', 0))
                    chg = float(row.get('changepercent', 0))
                except Exception:
                    continue
                if price < 2 or price > 200:
                    continue
                if chg < -5:  # 排除暴跌股
                    continue
                candidates.append({'code': code, 'name': name, 'current_price': price, 'change_percent': chg})
            print(f"[API] 趋势跟踪: 候选池 {len(candidates)} 只")

            # 3. 并行扫描
            results = []

            def scan_trend(stock_info):
                code = stock_info['code']
                try:
                    df = get_daily_kline(code, count=80)
                    if df is None or len(df) < 62:
                        return None
                    closes = df['close'].tolist()
                    volumes = df['volume'].tolist()

                    # 计算均线
                    ma5 = sum(closes[-5:]) / 5
                    ma10 = sum(closes[-10:]) / 10
                    ma20 = sum(closes[-20:]) / 20
                    ma60 = sum(closes[-60:]) / 60

                    # 核心条件：均线多头排列
                    if not (ma5 > ma10 > ma20 > ma60):
                        return None
                    # 价格在MA20上方
                    if closes[-1] < ma20:
                        return None

                    # MA20斜率（近5日MA20方向）
                    ma20_5ago = sum(closes[-25:-5]) / 20
                    ma20_slope = (ma20 - ma20_5ago) / ma20_5ago * 100 if ma20_5ago > 0 else 0
                    if ma20_slope <= 0:
                        return None  # MA20必须向上

                    # MACD计算 (12,26,9)
                    ema12 = closes[0]
                    ema26 = closes[0]
                    dif_list = []
                    for c in closes:
                        ema12 = ema12 * (11/13) + c * (2/13)
                        ema26 = ema26 * (25/27) + c * (2/27)
                        dif_list.append(ema12 - ema26)
                    dea = dif_list[0]
                    for d in dif_list:
                        dea = dea * (8/10) + d * (2/10)
                    dif = dif_list[-1]
                    macd_ok = dif > dea and dif > 0  # DIF > DEA > 0

                    # 回调深度：价格离MA20的距离
                    pullback_pct = (closes[-1] - ma20) / ma20 * 100

                    # 量能：近5日均量 vs 近20日均量
                    vol_5 = sum(volumes[-5:]) / 5 if len(volumes) >= 5 else 0
                    vol_20 = sum(volumes[-20:]) / 20 if len(volumes) >= 20 else 0
                    vol_ratio = vol_5 / vol_20 if vol_20 > 0 else 1

                    # 评分 (0-100)
                    score = 0
                    # MA20斜率 (25分)
                    score += min(25, max(0, ma20_slope * 10))
                    # 回调深度 (25分) - 越贴近MA20越好
                    if pullback_pct <= 3:
                        score += 25
                    elif pullback_pct <= 6:
                        score += 18
                    elif pullback_pct <= 10:
                        score += 10
                    else:
                        score += 3
                    # MACD (20分)
                    score += 20 if macd_ok else 5
                    # 量能 (15分) - 缩量回调更好
                    if vol_ratio < 0.8:
                        score += 15
                    elif vol_ratio < 1.2:
                        score += 10
                    else:
                        score += 5
                    # 均线紧密度 (15分)
                    ma_spread = (ma5 - ma60) / ma60 * 100
                    if ma_spread < 5:
                        score += 15
                    elif ma_spread < 10:
                        score += 10
                    else:
                        score += 5

                    return {
                        'code': code,
                        'name': stock_info['name'],
                        'current_price': stock_info['current_price'],
                        'change_percent': stock_info['change_percent'],
                        'ma5': round(ma5, 2),
                        'ma10': round(ma10, 2),
                        'ma20': round(ma20, 2),
                        'ma60': round(ma60, 2),
                        'ma20_slope': round(ma20_slope, 2),
                        'pullback_pct': round(pullback_pct, 2),
                        'macd_ok': macd_ok,
                        'vol_ratio': round(vol_ratio, 2),
                        'score': round(score, 1),
                    }
                except Exception:
                    return None

            with ThreadPoolExecutor(max_workers=20) as executor:
                futures = {executor.submit(scan_trend, s): s for s in candidates}
                for future in as_completed(futures):
                    try:
                        result = future.result()
                        if result:
                            results.append(result)
                    except Exception:
                        pass

            results.sort(key=lambda x: (-x['score'], -(x['change_percent'] or 0), x['code']))
            print(f"[API] 趋势跟踪完成，候选{len(candidates)}只，命中{len(results)}只")

            return jsonify({
                'strategy': 'trend_following',
                'description': '趋势跟踪：均线多头排列 + 回调不破MA20 + MACD零轴上方',
                'count': len(results),
                'scanned': len(candidates),
                'stocks': results,
            })
        except Exception as e:
            import traceback
            print(f"[API] 趋势跟踪策略失败: {e}")
            traceback.print_exc()
            return jsonify({'error': '趋势跟踪策略失败', 'message': str(e)}), 500

    # ==================== N形启动策略 ====================
    @app.route('/api/strategy/n_shape_start')
    def get_n_shape_start():
        """N形启动：首板涨停，3–5日整理且不破首板最低价，二次启动涨幅达到5%。"""
        try:
            print("[API] 开始N形启动策略扫描...")
            sina_url = 'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
            headers = {'User-Agent': 'Mozilla/5.0', 'Referer': 'http://finance.sina.com.cn'}

            def fetch_node(node):
                rows, page = [], 1
                page_size = 100
                while page <= 60:
                    try:
                        resp = requests.get(sina_url, params={
                            'page': page, 'num': page_size, 'sort': 'symbol', 'asc': 1,
                            'node': node, 'symbol': '', '_s_r_a': 'initlen',
                        }, headers=headers, timeout=10)
                        resp.raise_for_status()
                        data = resp.json() if resp.text.strip() else []
                        if not data:
                            break
                        rows.extend(data)
                        if len(data) < page_size:
                            break
                        page += 1
                    except Exception:
                        break
                return rows

            rows = []
            with ThreadPoolExecutor(max_workers=3) as pool:
                futures = [pool.submit(fetch_node, node) for node in ('sh_a', 'sz_a', 'cyb')]
                for future in as_completed(futures):
                    try:
                        rows.extend(future.result())
                    except Exception:
                        pass

            # Nodes may overlap; de-duplicate by code before scanning.
            rows_by_code = {str(row.get('code', '')).strip().zfill(6): row for row in rows if row.get('code')}
            candidates = []
            for row in rows_by_code.values():
                code = str(row.get('code', '')).strip().zfill(6)
                name = str(row.get('name', '')).strip()
                if not (code.startswith(('60', '00', '30', '68'))) or '退' in name:
                    continue
                try:
                    price, change = float(row.get('trade', 0)), float(row.get('changepercent', 0))
                except (TypeError, ValueError):
                    continue
                if price > 0 and change >= 5:
                    candidates.append({'code': code, 'name': name, 'current_price': price, 'change_percent': change})

            results = []
            scan_diagnostics = {
                'no_daily_kline': 0,
                'no_recent_limit_up': 0,
                'middle_change_out_of_range': 0,
                'middle_low_below_first_limit_up': 0,
                'middle_volume_not_shrunk': 0,
                'scan_error': 0,
                'matched': 0,
            }
            diagnostics_lock = threading.Lock()

            def scan_n_shape(stock):
                try:
                    df = get_daily_kline(stock['code'], count=60)
                    if df is None or len(df) < 7:
                        with diagnostics_lock:
                            scan_diagnostics['no_daily_kline'] += 1
                        return None
                    closes = df['close'].astype(float).tolist()
                    highs = df['high'].astype(float).tolist()
                    lows = df['low'].astype(float).tolist()
                    volumes = df['volume'].astype(float).tolist()
                    n = len(closes)
                    # 二次启动使用实时涨幅；日K末尾若是当天不完整K线，不纳入中间整理日。
                    if stock['change_percent'] < 5:
                        return None
                    today = df['date'].iloc[-1].date() if 'date' in df.columns else None
                    market_today = datetime.now().date()
                    has_today_bar = today == market_today
                    second_idx = n - 1 if has_today_bar else n

                    # 依次匹配中间整理3、4、5个已完成交易日；按板块涨停幅度确认首板收盘封板。
                    from decimal import Decimal, ROUND_HALF_UP
                    if stock['code'].startswith(('30', '68')):
                        limit_ratios = [Decimal('0.20')]
                    elif 'ST' in stock['name'].upper():
                        # 当前 ST 标记不一定与历史首板日一致，两种主板涨停幅度都核对。
                        limit_ratios = [Decimal('0.05'), Decimal('0.10')]
                    else:
                        limit_ratios = [Decimal('0.10')]
                    saw_limit_up = False
                    saw_valid_middle_changes = False
                    saw_valid_middle_low = False
                    for middle_days in (3, 4, 5):
                        first_idx = second_idx - middle_days - 1
                        if first_idx < 1 or second_idx > n:
                            continue
                        first_change = (closes[first_idx] / closes[first_idx - 1] - 1) * 100 if closes[first_idx - 1] > 0 else 0
                        limit_prices = [
                            float((Decimal(str(closes[first_idx - 1])) * (Decimal('1') + ratio)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP))
                            for ratio in limit_ratios
                        ]
                        if not any(abs(closes[first_idx] - limit_price) <= 0.005 for limit_price in limit_prices):
                            continue
                        saw_limit_up = True

                        middle_changes = [
                            (closes[i] / closes[i - 1] - 1) * 100 if closes[i - 1] > 0 else 999
                            for i in range(first_idx + 1, second_idx)
                        ]
                        if len(middle_changes) != middle_days or any(change < -2.5 or change > 2.5 for change in middle_changes):
                            continue
                        saw_valid_middle_changes = True
                        middle_low = min(lows[first_idx + 1:second_idx])
                        if middle_low < lows[first_idx]:
                            continue
                        saw_valid_middle_low = True
                        middle_volumes = volumes[first_idx + 1:second_idx]
                        middle_avg_volume = sum(middle_volumes) / middle_days
                        if volumes[first_idx] <= 0 or any(volume >= volumes[first_idx] for volume in middle_volumes):
                            continue

                        with diagnostics_lock:
                            scan_diagnostics['matched'] += 1
                        return {
                            'code': stock['code'], 'name': stock['name'],
                            'current_price': stock['current_price'], 'change_percent': stock['change_percent'],
                            'first_limit_up_date': str(df['date'].iloc[first_idx].date()) if 'date' in df.columns else '',
                            'first_limit_up_pct': round(first_change, 2),
                            'middle_days': middle_days,
                            'middle_low': round(middle_low, 2),
                            'first_limit_up_low': round(lows[first_idx], 2),
                            'middle_volume_ratio': round(middle_avg_volume / volumes[first_idx], 2),
                            'second_start_pct': round(stock['change_percent'], 2),
                        }
                    reason = (
                        'middle_volume_not_shrunk' if saw_valid_middle_low else
                        'middle_low_below_first_limit_up' if saw_valid_middle_changes else
                        'middle_change_out_of_range' if saw_limit_up else
                        'no_recent_limit_up'
                    )
                    with diagnostics_lock:
                        scan_diagnostics[reason] += 1
                    return None
                except Exception:
                    with diagnostics_lock:
                        scan_diagnostics['scan_error'] += 1
                    return None

            with ThreadPoolExecutor(max_workers=20) as executor:
                futures = [executor.submit(scan_n_shape, stock) for stock in candidates]
                for future in as_completed(futures):
                    try:
                        result = future.result()
                        if result:
                            results.append(result)
                    except Exception:
                        pass

            results.sort(key=lambda item: (-item['second_start_pct'], -item['first_limit_up_pct'], item['code']))
            return jsonify({
                'strategy': 'n_shape_start',
                'description': '首板实际涨停；随后3–5个交易日缩量整理（每个整理日成交量均低于首板日），每日涨跌幅在-2.5%至+2.5%且最低价不低于首板最低价；第二次启动日涨幅达到5%',
                'count': len(results), 'market_rows': len(rows_by_code),
                'scanned': len(candidates), 'diagnostics': scan_diagnostics, 'stocks': results,
            })
        except Exception as e:
            import traceback
            print(f"[API] N形启动策略失败: {e}")
            traceback.print_exc()
            return jsonify({'error': 'N形启动策略失败', 'message': str(e)}), 500

    # ==================== 突破策略 ====================
    @app.route('/api/strategy/breakout')
    def get_breakout():
        """突破策略：平台突破 + 放量确认"""
        try:
            print("[API] 开始突破策略扫描...")

            SINA_HEADERS = {'User-Agent': 'Mozilla/5.0', 'Referer': 'http://finance.sina.com.cn'}
            SINA_URL = 'http://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData'
            PAGE_SIZE = 200

            def _fetch_node2(node):
                rows = []
                page = 1
                while page <= 60:
                    try:
                        resp = requests.get(SINA_URL, params={
                            'page': page, 'num': PAGE_SIZE, 'sort': 'symbol', 'asc': 1,
                            'node': node, 'symbol': '', '_s_r_a': 'initlen',
                        }, headers=SINA_HEADERS, timeout=10)
                        resp.raise_for_status()
                        data = resp.json() if resp.text.strip() else []
                        if not data:
                            break
                        rows.extend(data)
                        if len(data) < PAGE_SIZE:
                            break
                        page += 1
                    except Exception:
                        break
                return rows

            all_rows = []
            with ThreadPoolExecutor(max_workers=3) as pool:
                futures = {pool.submit(_fetch_node2, n): n for n in ['sh_a', 'sz_a', 'cyb']}
                for fut in as_completed(futures):
                    try:
                        all_rows.extend(fut.result())
                    except Exception:
                        pass
            print(f"[API] 突破策略: 获取行情 {len(all_rows)} 只")

            candidates = []
            for row in all_rows:
                code = str(row.get('code', '')).strip().zfill(6)
                name = str(row.get('name', '')).strip()
                if not (code.startswith('60') or code.startswith('00')):
                    continue
                if 'ST' in name.upper() or '退' in name:
                    continue
                try:
                    price = float(row.get('trade', 0))
                    chg = float(row.get('changepercent', 0))
                except Exception:
                    continue
                if price < 2 or price > 200:
                    continue
                if chg <= 0:  # 突破日必须上涨
                    continue
                candidates.append({'code': code, 'name': name, 'current_price': price, 'change_percent': chg})
            print(f"[API] 突破策略: 候选池 {len(candidates)} 只")

            results = []

            def scan_breakout(stock_info):
                code = stock_info['code']
                try:
                    df = get_daily_kline(code, count=80)
                    if df is None or len(df) < 25:
                        return None
                    closes = df['close'].tolist()
                    highs = df['high'].tolist()
                    lows = df['low'].tolist()
                    volumes = df['volume'].tolist()

                    # 20日平台识别（排除今日）
                    platform_highs = highs[-21:-1]
                    platform_lows = lows[-21:-1]
                    platform_vols = volumes[-21:-1]

                    if len(platform_highs) < 20:
                        return None

                    platform_high = max(platform_highs)
                    platform_low = min(platform_lows)
                    platform_avg_vol = sum(platform_vols) / len(platform_vols)

                    # 平台振幅
                    amplitude = (platform_high - platform_low) / platform_low * 100 if platform_low > 0 else 999

                    # 平台振幅必须 < 20%（紧凑平台）
                    if amplitude >= 20:
                        return None

                    # 今日收盘必须突破平台上沿
                    today_close = closes[-1]
                    if today_close <= platform_high:
                        return None

                    # 放量确认：今日成交量 / 平台均量 >= 1.3
                    today_vol = volumes[-1]
                    vol_surge = today_vol / platform_avg_vol if platform_avg_vol > 0 else 0
                    if vol_surge < 1.3:
                        return None

                    # MA20向上
                    ma20 = sum(closes[-20:]) / 20
                    ma20_prev = sum(closes[-25:-5]) / 20
                    ma20_up = ma20 > ma20_prev

                    # 突破幅度
                    breakout_pct = (today_close - platform_high) / platform_high * 100

                    # 评分 (0-100)
                    score = 0
                    # 放量程度 (30分)
                    if vol_surge >= 3:
                        score += 30
                    elif vol_surge >= 2:
                        score += 24
                    elif vol_surge >= 1.5:
                        score += 18
                    else:
                        score += 10
                    # 平台质量 (25分) - 振幅越小越好
                    if amplitude < 8:
                        score += 25
                    elif amplitude < 12:
                        score += 18
                    elif amplitude < 16:
                        score += 12
                    else:
                        score += 6
                    # 突破幅度 (20分)
                    if breakout_pct >= 5:
                        score += 20
                    elif breakout_pct >= 3:
                        score += 15
                    elif breakout_pct >= 1:
                        score += 10
                    else:
                        score += 5
                    # MA20方向 (15分)
                    score += 15 if ma20_up else 3
                    # 今日涨幅 (10分)
                    chg = stock_info['change_percent']
                    if chg >= 7:
                        score += 10
                    elif chg >= 4:
                        score += 7
                    elif chg >= 2:
                        score += 4
                    else:
                        score += 2

                    return {
                        'code': code,
                        'name': stock_info['name'],
                        'current_price': stock_info['current_price'],
                        'change_percent': stock_info['change_percent'],
                        'platform_high': round(platform_high, 2),
                        'platform_low': round(platform_low, 2),
                        'amplitude': round(amplitude, 1),
                        'breakout_pct': round(breakout_pct, 2),
                        'vol_surge': round(vol_surge, 2),
                        'ma20_up': ma20_up,
                        'score': round(score, 1),
                    }
                except Exception:
                    return None

            with ThreadPoolExecutor(max_workers=20) as executor:
                futures = {executor.submit(scan_breakout, s): s for s in candidates}
                for future in as_completed(futures):
                    try:
                        result = future.result()
                        if result:
                            results.append(result)
                    except Exception:
                        pass

            results.sort(key=lambda x: (-x['score'], -(x['change_percent'] or 0), x['code']))
            print(f"[API] 突破策略完成，候选{len(candidates)}只，命中{len(results)}只")

            return jsonify({
                'strategy': 'breakout',
                'description': '突破策略：20日平台突破 + 放量确认 + MA20向上',
                'count': len(results),
                'scanned': len(candidates),
                'stocks': results,
            })
        except Exception as e:
            import traceback
            print(f"[API] 突破策略失败: {e}")
            traceback.print_exc()
            return jsonify({'error': '突破策略失败', 'message': str(e)}), 500

    @app.route('/api/auction/sectors')
    def get_auction_sectors():
        """获取板块强度数据"""
        from auction_scanner import get_auction_sector_data
        try:
            sectors = get_auction_sector_data()
            response = jsonify({
                'success': True,
                'data': sectors,
                'count': len(sectors)
            })
            response.headers['Content-Type'] = 'application/json; charset=utf-8'
            return response
        except Exception as e:
            print(f"获取板块强度数据失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500

    # ==================== 策略全局配置 API (MySQL: qmt_duanxian_global) ====================

    QMT_MYSQL_CONFIG = {
        'host': 'rm-2zez2e4kkna47c7jhho.mysql.rds.aliyuncs.com',
        'port': 3306,
        'user': 'root',
        'password': 'Aa@360wmlssw',
        'database': 'qmt_strategy',
        'charset': 'utf8mb4',
        'cursorclass': pymysql.cursors.DictCursor,
        'connect_timeout': 5,
    }

    def get_qmt_mysql_conn():
        """获取 QMT MySQL 连接"""
        return pymysql.connect(**QMT_MYSQL_CONFIG)

    @app.route('/api/strategy-global-config', methods=['GET'])
    def get_strategy_global_config():
        """获取所有策略全局配置项"""
        conn = None
        try:
            conn = get_qmt_mysql_conn()
            with conn.cursor() as cursor:
                cursor.execute(
                    "SELECT cfg_key, cfg_value, description FROM qmt_duanxian_global ORDER BY cfg_key"
                )
                rows = cursor.fetchall()
            return jsonify({'success': True, 'data': rows})
        except Exception as e:
            print(f"[API] 获取策略全局配置失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            if conn:
                conn.close()

    @app.route('/api/strategy-global-config/<cfg_key>', methods=['PUT'])
    def update_strategy_global_config(cfg_key):
        """更新指定 cfg_key 的 cfg_value"""
        conn = None
        try:
            body = request.get_json(force=True)
            cfg_value = body.get('cfg_value', '')
            conn = get_qmt_mysql_conn()
            with conn.cursor() as cursor:
                affected = cursor.execute(
                    "UPDATE qmt_duanxian_global SET cfg_value = %s WHERE cfg_key = %s",
                    (cfg_value, cfg_key)
                )
            conn.commit()
            if affected == 0:
                return jsonify({'success': False, 'error': f'cfg_key [{cfg_key}] 不存在'}), 404
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 更新策略全局配置失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            if conn:
                conn.close()

    # ==================== 股票策略启停配置 API (MySQL: qmt_stock_config) ====================

    @app.route('/api/strategy-stock-config', methods=['GET'])
    def get_strategy_stock_config():
        """获取所有股票策略配置"""
        conn = None
        try:
            conn = get_qmt_mysql_conn()
            with conn.cursor() as cursor:
                cursor.execute(
                    "SELECT id, stock_code, strategy_type, stock_name, strategy_enabled, paused, updated_at FROM qmt_stock_config ORDER BY updated_at DESC, id DESC"
                )
                rows = cursor.fetchall()
            return jsonify({'success': True, 'data': rows})
        except Exception as e:
            print(f"[API] 获取股票策略配置失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            if conn:
                conn.close()

    @app.route('/api/strategy-stock-config', methods=['POST'])
    def add_strategy_stock_config():
        """新增股票策略配置"""
        conn = None
        try:
            body = request.get_json(force=True)
            stock_code = body.get('stock_code')
            strategy_type = body.get('strategy_type', 'short')
            stock_name = body.get('stock_name', '')
            strategy_enabled = int(body.get('strategy_enabled', 1))
            paused = int(body.get('paused', 0))

            if not stock_code:
                return jsonify({'success': False, 'error': 'stock_code 不能为空'}), 400

            conn = get_qmt_mysql_conn()
            with conn.cursor() as cursor:
                cursor.execute(
                    """
                    INSERT INTO qmt_stock_config 
                    (stock_code, strategy_type, stock_name, strategy_enabled, paused, updated_at) 
                    VALUES (%s, %s, %s, %s, %s, NOW())
                    """,
                    (stock_code, strategy_type, stock_name, strategy_enabled, paused)
                )
            conn.commit()
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 新增股票策略配置失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            if conn:
                conn.close()

    @app.route('/api/strategy-stock-config/<int:item_id>', methods=['PUT'])
    def update_strategy_stock_config(item_id):
        """更新股票策略配置"""
        conn = None
        try:
            body = request.get_json(force=True)
            # Only update fields that are provided
            update_fields = []
            update_values = []
            
            if 'strategy_enabled' in body:
                update_fields.append("strategy_enabled = %s")
                update_values.append(int(body['strategy_enabled']))
            if 'paused' in body:
                update_fields.append("paused = %s")
                update_values.append(int(body['paused']))
            if 'strategy_type' in body:
                update_fields.append("strategy_type = %s")
                update_values.append(body['strategy_type'])
            if 'stock_name' in body:
                update_fields.append("stock_name = %s")
                update_values.append(body['stock_name'])
                
            if not update_fields:
                return jsonify({'success': False, 'error': '没有提供更新字段'}), 400

            update_fields.append("updated_at = NOW()")
            update_values.append(item_id)

            sql = f"UPDATE qmt_stock_config SET {', '.join(update_fields)} WHERE id = %s"
            
            conn = get_qmt_mysql_conn()
            with conn.cursor() as cursor:
                affected = cursor.execute(sql, tuple(update_values))
            conn.commit()
            if affected == 0:
                return jsonify({'success': False, 'error': f'id [{item_id}] 不存在'}), 404
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 更新股票策略配置失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            if conn:
                conn.close()

    @app.route('/api/strategy-stock-config/<int:item_id>', methods=['DELETE'])
    def delete_strategy_stock_config(item_id):
        """删除股票策略配置"""
        conn = None
        try:
            conn = get_qmt_mysql_conn()
            with conn.cursor() as cursor:
                affected = cursor.execute("DELETE FROM qmt_stock_config WHERE id = %s", (item_id,))
            conn.commit()
            if affected == 0:
                return jsonify({'success': False, 'error': f'id [{item_id}] 不存在'}), 404
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 删除股票策略配置失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            if conn:
                conn.close()

    # ==================== 交易日志 API ====================

    # --- 数据迁移：为旧记录生成 TradeAction ---
    def _migrate_trading_logs():
        """一次性迁移：为每条已有 TradingLog 生成对应的 TradeAction"""
        db = SessionLocal()
        try:
            from models import TradeAction as TA
            logs = db.query(models.TradingLog).all()
            for log in logs:
                existing = db.query(TA).filter(TA.log_id == log.id).count()
                if existing > 0:
                    continue  # 已有 action，跳过
                # 创建买入 action
                from utils import calculate_trading_fee as calc_fee
                fee_info = calc_fee(log.buy_price, log.buy_quantity, 'buy')
                buy_action = TA(
                    log_id=log.id,
                    action_type='buy',
                    action_time=log.buy_time,
                    price=log.buy_price,
                    quantity=log.buy_quantity,
                    fee=fee_info['total'],
                    fee_detail=json.dumps(fee_info, ensure_ascii=False),
                    logic=log.buy_logic
                )
                db.add(buy_action)
                # 更新汇总字段
                log.total_fee = fee_info['total']
                log.holding_quantity = log.buy_quantity
                # 如果有卖出信息，创建卖出 action
                if log.sell_price is not None and log.sell_quantity is not None:
                    sell_fee_info = calc_fee(log.sell_price, log.sell_quantity, 'sell')
                    sell_action = TA(
                        log_id=log.id,
                        action_type='sell',
                        action_time=log.sell_time or log.buy_time,
                        price=log.sell_price,
                        quantity=log.sell_quantity,
                        fee=sell_fee_info['total'],
                        fee_detail=json.dumps(sell_fee_info, ensure_ascii=False),
                        logic=log.sell_logic
                    )
                    db.add(sell_action)
                    log.total_fee = round(fee_info['total'] + sell_fee_info['total'], 2)
                    log.holding_quantity = log.buy_quantity - log.sell_quantity
                log.updated_at = datetime.now()
            db.commit()
            print("[Migration] 交易日志 TradeAction 迁移完成")
        except Exception as e:
            print(f"[Migration] 交易日志迁移失败: {e}")
            db.rollback()
        finally:
            db.close()

    _migrate_trading_logs()

    @app.route('/api/trading-logs', methods=['GET'])
    def list_trading_logs():
        """查询交易日志列表"""
        db = next(get_db())
        try:
            status = request.args.get('status')
            code = request.args.get('code')
            date_from = request.args.get('date_from')
            date_to = request.args.get('date_to')
            tag_id = request.args.get('tag_id', type=int)
            page = int(request.args.get('page', 1))
            per_page = int(request.args.get('per_page', 50))
            items, total = get_trading_logs(db, status=status, code=code,
                                            date_from=date_from, date_to=date_to,
                                            tag_id=tag_id, page=page, per_page=per_page)
            result = []
            for item in items:
                profit_amount = None
                profit_percent = None
                net_profit = None
                if item.sell_price is not None and item.sell_quantity is not None:
                    profit_amount = round((item.sell_price - item.buy_price) * item.sell_quantity, 2)
                    profit_percent = round((item.sell_price - item.buy_price) / item.buy_price * 100, 2) if item.buy_price else 0
                    net_profit = round(profit_amount - (item.total_fee or 0), 2)
                # 获取标签
                tags = get_log_tags(db, item.id)
                result.append({
                    'id': item.id,
                    'code': item.code,
                    'name': item.name,
                    'buy_time': item.buy_time.strftime('%Y-%m-%d %H:%M:%S') if item.buy_time else None,
                    'buy_price': item.buy_price,
                    'buy_quantity': item.buy_quantity,
                    'buy_logic': item.buy_logic,
                    'sell_time': item.sell_time.strftime('%Y-%m-%d %H:%M:%S') if item.sell_time else None,
                    'sell_price': item.sell_price,
                    'sell_quantity': item.sell_quantity,
                    'sell_logic': item.sell_logic,
                    'status': item.status,
                    'profit_amount': profit_amount,
                    'profit_percent': profit_percent,
                    'net_profit': net_profit,
                    'total_fee': item.total_fee or 0,
                    'holding_quantity': item.holding_quantity if item.holding_quantity is not None else item.buy_quantity,
                    'tags': [{'id': t.id, 'name': t.name, 'color': t.color} for t in tags],
                    'created_at': item.created_at.strftime('%Y-%m-%d %H:%M:%S') if item.created_at else None,
                    'updated_at': item.updated_at.strftime('%Y-%m-%d %H:%M:%S') if item.updated_at else None,
                })
            return jsonify({'items': result, 'total': total, 'page': page, 'per_page': per_page})
        finally:
            db.close()

    @app.route('/api/trading-logs', methods=['POST'])
    def create_trading_log_api():
        """新建交易记录（买入）"""
        db = next(get_db())
        try:
            data = request.get_json()
            if not data or not data.get('code') or not data.get('buy_time') or data.get('buy_price') is None or not data.get('buy_quantity'):
                return jsonify({'success': False, 'error': '缺少必填字段：code, buy_time, buy_price, buy_quantity'}), 400
            # 支持 datetime-local 格式和标准格式
            bt_str = data['buy_time']
            try:
                buy_time = datetime.strptime(bt_str, '%Y-%m-%dT%H:%M')
            except ValueError:
                buy_time = datetime.strptime(bt_str, '%Y-%m-%d %H:%M:%S')
            log = create_trading_log(
                db,
                code=data['code'],
                name=data.get('name', ''),
                buy_time=buy_time,
                buy_price=float(data['buy_price']),
                buy_quantity=int(data['buy_quantity']),
                buy_logic=data.get('buy_logic')
            )
            return jsonify({'success': True, 'id': log.id})
        except Exception as e:
            print(f"[API] 创建交易记录失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    @app.route('/api/trading-logs/<int:log_id>', methods=['PUT'])
    def update_trading_log_api(log_id):
        """更新交易记录（补录卖出等）"""
        db = next(get_db())
        try:
            data = request.get_json()
            if not data:
                return jsonify({'success': False, 'error': '缺少更新数据'}), 400
            update_data = {}
            for field in ['name', 'buy_time', 'buy_price', 'buy_quantity', 'buy_logic',
                          'sell_time', 'sell_price', 'sell_quantity', 'sell_logic', 'status']:
                if field in data:
                    if field in ('buy_time', 'sell_time') and data[field]:
                        try:
                            update_data[field] = datetime.strptime(data[field], '%Y-%m-%dT%H:%M')
                        except ValueError:
                            update_data[field] = datetime.strptime(data[field], '%Y-%m-%d %H:%M:%S')
                    elif field in ('buy_price', 'sell_price') and data[field] is not None:
                        update_data[field] = float(data[field])
                    elif field in ('buy_quantity', 'sell_quantity') and data[field] is not None:
                        update_data[field] = int(data[field])
                    else:
                        update_data[field] = data[field]
            log = update_trading_log(db, log_id, **update_data)
            if not log:
                return jsonify({'success': False, 'error': '记录不存在'}), 404
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 更新交易记录失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    @app.route('/api/trading-logs/<int:log_id>', methods=['DELETE'])
    def delete_trading_log_api(log_id):
        """删除交易记录"""
        db = next(get_db())
        try:
            ok = delete_trading_log(db, log_id)
            if not ok:
                return jsonify({'success': False, 'error': '记录不存在'}), 404
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 删除交易记录失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    # ==================== 交易统计 API ====================

    @app.route('/api/trading-logs/statistics', methods=['GET'])
    def trading_logs_statistics():
        """获取交易统计指标"""
        db = next(get_db())
        try:
            date_from = request.args.get('date_from')
            date_to = request.args.get('date_to')
            tag_id = request.args.get('tag_id', type=int)
            stats = get_trading_log_statistics(db, date_from=date_from, date_to=date_to, tag_id=tag_id)
            return jsonify(stats)
        finally:
            db.close()

    # ==================== 交易动作 API ====================

    @app.route('/api/trading-logs/<int:log_id>/actions', methods=['GET'])
    def list_trade_actions(log_id):
        """获取某笔交易的所有操作明细"""
        db = next(get_db())
        try:
            actions = get_trade_actions(db, log_id)
            result = []
            for a in actions:
                result.append({
                    'id': a.id,
                    'log_id': a.log_id,
                    'action_type': a.action_type,
                    'action_time': a.action_time.strftime('%Y-%m-%d %H:%M:%S') if a.action_time else None,
                    'price': a.price,
                    'quantity': a.quantity,
                    'fee': a.fee,
                    'fee_detail': json.loads(a.fee_detail) if a.fee_detail else None,
                    'logic': a.logic,
                    'created_at': a.created_at.strftime('%Y-%m-%d %H:%M:%S') if a.created_at else None,
                })
            return jsonify(result)
        finally:
            db.close()

    @app.route('/api/trading-logs/<int:log_id>/actions', methods=['POST'])
    def add_trade_action(log_id):
        """为某笔交易新增一次买/卖操作"""
        db = next(get_db())
        try:
            data = request.get_json()
            if not data or not data.get('action_type') or not data.get('action_time') or data.get('price') is None or not data.get('quantity'):
                return jsonify({'success': False, 'error': '缺少必填字段：action_type, action_time, price, quantity'}), 400
            # 支持 datetime-local 和标准格式
            at_str = data['action_time']
            try:
                action_time = datetime.strptime(at_str, '%Y-%m-%dT%H:%M')
            except ValueError:
                action_time = datetime.strptime(at_str, '%Y-%m-%d %H:%M:%S')
            action, err = create_trade_action(
                db,
                log_id=log_id,
                action_type=data['action_type'],
                action_time=action_time,
                price=float(data['price']),
                quantity=int(data['quantity']),
                logic=data.get('logic')
            )
            if err:
                return jsonify({'success': False, 'error': err}), 400
            return jsonify({'success': True, 'id': action.id})
        except Exception as e:
            print(f"[API] 新增交易动作失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    @app.route('/api/trading-logs/<int:log_id>/actions/<int:action_id>', methods=['DELETE'])
    def remove_trade_action(log_id, action_id):
        """删除某次操作并重算汇总"""
        db = next(get_db())
        try:
            ok = delete_trade_action(db, action_id)
            if not ok:
                return jsonify({'success': False, 'error': '操作不存在'}), 404
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 删除交易动作失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    # ==================== 交易标签 API ====================

    @app.route('/api/trade-tags', methods=['GET'])
    def list_trade_tags():
        """获取所有交易标签"""
        db = next(get_db())
        try:
            tags = get_trade_tags(db)
            return jsonify([{'id': t.id, 'name': t.name, 'color': t.color} for t in tags])
        finally:
            db.close()

    @app.route('/api/trade-tags', methods=['POST'])
    def create_trade_tag_api():
        """创建交易标签"""
        db = next(get_db())
        try:
            data = request.get_json()
            if not data or not data.get('name'):
                return jsonify({'success': False, 'error': '标签名称不能为空'}), 400
            tag, is_new = create_trade_tag(db, name=data['name'], color=data.get('color', '#6366f1'))
            if not is_new:
                return jsonify({'success': False, 'error': '标签已存在'}), 400
            return jsonify({'success': True, 'id': tag.id, 'name': tag.name, 'color': tag.color})
        except Exception as e:
            print(f"[API] 创建标签失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    @app.route('/api/trade-tags/<int:tag_id>', methods=['DELETE'])
    def delete_trade_tag_api(tag_id):
        """删除交易标签"""
        db = next(get_db())
        try:
            ok = delete_trade_tag(db, tag_id)
            if not ok:
                return jsonify({'success': False, 'error': '标签不存在'}), 404
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 删除标签失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    @app.route('/api/trading-logs/<int:log_id>/tags/<int:tag_id>', methods=['POST'])
    def add_tag_to_log(log_id, tag_id):
        """给交易记录添加标签"""
        db = next(get_db())
        try:
            add_log_tag(db, log_id, tag_id)
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 添加标签失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    @app.route('/api/trading-logs/<int:log_id>/tags/<int:tag_id>', methods=['DELETE'])
    def remove_tag_from_log(log_id, tag_id):
        """移除交易记录的标签"""
        db = next(get_db())
        try:
            remove_log_tag(db, log_id, tag_id)
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 移除标签失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    @app.route('/api/trading-logs/<int:log_id>/tags', methods=['GET'])
    def get_log_tags_api(log_id):
        """获取交易记录的所有标签"""
        db = next(get_db())
        try:
            tags = get_log_tags(db, log_id)
            return jsonify([{'id': t.id, 'name': t.name, 'color': t.color} for t in tags])
        finally:
            db.close()

    # ==================== 每日手记（盘前计划 / 盘后总结） ====================

    JOURNAL_TYPES = {'plan', 'review'}
    JOURNAL_MAX_LEN = 500

    def _valid_journal_date(d):
        from datetime import datetime as _dt
        try:
            _dt.strptime(d, '%Y-%m-%d')
            return True
        except (ValueError, TypeError):
            return False

    def _journal_to_dict(j):
        return {
            'id': j.id,
            'journal_type': j.journal_type,
            'date': j.date,
            'content': j.content or '',
            'created_at': j.created_at.strftime('%Y-%m-%d %H:%M:%S') if j.created_at else None,
            'updated_at': j.updated_at.strftime('%Y-%m-%d %H:%M:%S') if j.updated_at else None,
        }

    @app.route('/api/journals', methods=['GET'])
    def list_journals_api():
        """分页查询手记历史，按日期倒序"""
        db = next(get_db())
        try:
            journal_type = request.args.get('type')
            if journal_type and journal_type not in JOURNAL_TYPES:
                return jsonify({'success': False, 'error': 'type 只能是 plan 或 review'}), 400
            try:
                page = max(1, int(request.args.get('page', 1)))
                per_page = min(100, max(1, int(request.args.get('per_page', 30))))
            except ValueError:
                return jsonify({'success': False, 'error': 'page / per_page 必须是整数'}), 400
            items, total = list_journals(db, journal_type=journal_type,
                                         page=page, per_page=per_page)
            return jsonify({
                'items': [_journal_to_dict(i) for i in items],
                'total': total, 'page': page, 'per_page': per_page
            })
        finally:
            db.close()

    @app.route('/api/journals/<journal_type>/<date>', methods=['GET'])
    def get_journal_api(journal_type, date):
        """获取某天某类型的手记，不存在则返回空草稿"""
        if journal_type not in JOURNAL_TYPES:
            return jsonify({'success': False, 'error': 'type 只能是 plan 或 review'}), 400
        if not _valid_journal_date(date):
            return jsonify({'success': False, 'error': 'date 格式必须是 YYYY-MM-DD'}), 400
        db = next(get_db())
        try:
            j = get_journal(db, journal_type, date)
            if j:
                data = _journal_to_dict(j)
                data['exists'] = True
            else:
                data = {'journal_type': journal_type, 'date': date,
                        'content': '', 'exists': False}
            return jsonify({'success': True, 'data': data})
        finally:
            db.close()

    @app.route('/api/journals/<journal_type>/<date>', methods=['PUT'])
    def save_journal_api(journal_type, date):
        """保存手记，同 (type, date) 已存在则更新"""
        if journal_type not in JOURNAL_TYPES:
            return jsonify({'success': False, 'error': 'type 只能是 plan 或 review'}), 400
        if not _valid_journal_date(date):
            return jsonify({'success': False, 'error': 'date 格式必须是 YYYY-MM-DD'}), 400
        data = request.get_json(silent=True)
        # 解析失败或缺 content 字段时直接报错，避免把已有内容静默清空
        # （content 允许为空字符串，那是用户主动清空，与请求畸形是两回事）
        if not isinstance(data, dict) or 'content' not in data:
            return jsonify({'success': False,
                            'error': '请求体必须是包含 content 字段的 JSON'}), 400
        content = (data.get('content') or '').strip()
        if len(content) > JOURNAL_MAX_LEN:
            return jsonify({'success': False,
                            'error': f'内容不能超过 {JOURNAL_MAX_LEN} 字'}), 400
        db = next(get_db())
        try:
            j = upsert_journal(db, journal_type, date, content)
            return jsonify({'success': True, 'data': _journal_to_dict(j)})
        except Exception as e:
            print(f"[API] 保存手记失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()

    @app.route('/api/journals/<int:journal_id>', methods=['DELETE'])
    def delete_journal_api(journal_id):
        """删除手记"""
        db = next(get_db())
        try:
            if not delete_journal(db, journal_id):
                return jsonify({'success': False, 'error': '手记不存在'}), 404
            return jsonify({'success': True})
        except Exception as e:
            print(f"[API] 删除手记失败: {e}")
            return jsonify({'success': False, 'error': str(e)}), 500
        finally:
            db.close()
