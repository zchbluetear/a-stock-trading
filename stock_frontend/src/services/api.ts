/**
 * API服务 - 与后端通信
 */

// 动态获取当前主机名，这样无论是本地调试(localhost)还是云服务器部署(公网IP)，都不需要手动修改
export interface MoverStock {
  code: string; name: string; price: number; change_percent: number;
  amount: number | null; industry: string; concepts: string[];
  limit_up: boolean; limit_known: boolean; quote_time: string;
}
export interface MarketMoversResponse {
  snapshot: {
    stocks: MoverStock[]; total: number; invalid_count: number;
    limit_unknown_count: number; quote_dates: string[]; quote_time: string;
    limit_up_count: number; gainer_count: number; fetched_at: string;
  } | null;
  refreshing: boolean; error: string | null; stale: boolean;
  interval_seconds: number; last_attempt: string | null; scan_seconds: number | null;
}

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || `${window.location.protocol}//${window.location.hostname}:5001`;

export interface StockRealtime {
  date?: string;
  time?: string;
  code: string;
  name: string;
  current_price: number;
  change_percent: number;
  volume: number;
  amount: number;
  high: number;
  low: number;
  open: number;
  yesterday_close: number;
  turnover_rate?: number | null; // 换手率
}

export interface StockComprehensive {
  code: string;
  realtime: StockRealtime;
  daily_count: number;
  daily?: Record<string, string | number | null>[];
  indicators?: any;
  money_flow?: any;
  fundamental?: any;
  industry_comparison?: any;
}

export interface WatchlistItem {
  id: number;
  code: string;
  name: string;
  sort_order: number;
}

export interface Agent {
  id: number;
  name: string;
  type: 'default' | 'intraday_t' | 'review';
  prompt: string;
  enabled: boolean;
  ai_provider: string | null;
  model: string | null;
  sort_order: number;
}

export interface AnalysisResult {
  analysis: string;
  agent_name: string;
  agent_type: string;
  timestamp: string;
  recommendation?: {
    buy_price: number;
    sell_price: number;
  };
}

export interface DebateStep {
  phase: 'analysis' | 'debate';
  round: number;
  agent_id: number;
  agent_name: string;
  content: string;
  timestamp: string;
}

export interface DebateResult {
  steps: DebateStep[];
  report_md: string;
  analysis_rounds: number;
  debate_rounds: number;
}

export interface DebateJobStatus {
  job_id: string;
  code: string;
  name: string;
  agent_ids: number[];
  analysis_rounds: number;
  debate_rounds: number;
  meta?: {
    mode?: string;
    codes?: string[];
    decision_agent_id?: number;
  };
  status: 'queued' | 'running' | 'completed' | 'failed' | 'canceled';
  progress: number;
  steps: DebateStep[];
  report_md: string;
  error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TradeTag {
  id: number;
  name: string;
  color: string;
}

export interface TradeAction {
  id: number;
  log_id: number;
  action_type: 'buy' | 'sell';
  action_time: string;
  price: number;
  quantity: number;
  fee: number;
  fee_detail: { commission: number; stamp_duty: number; transfer_fee: number } | null;
  logic: string | null;
  created_at: string;
}

export interface TradingLogStatistics {
  total_trades: number;
  open_trades: number;
  closed_trades: number;
  total_profit: number;
  total_fee: number;
  net_profit: number;
  win_count: number;
  loss_count: number;
  win_rate: number;
  avg_profit: number;
  avg_loss: number;
  profit_loss_ratio: number;
  max_single_profit: number;
  max_single_profit_name: string;
  max_single_loss: number;
  max_single_loss_name: string;
  avg_holding_days: number;
}

export interface TradingLog {
  id: number;
  code: string;
  name: string;
  buy_time: string;
  buy_price: number;
  buy_quantity: number;
  buy_logic: string | null;
  sell_time: string | null;
  sell_price: number | null;
  sell_quantity: number | null;
  sell_logic: string | null;
  status: 'open' | 'closed';
  profit_amount: number | null;
  profit_percent: number | null;
  net_profit: number | null;
  total_fee: number;
  holding_quantity: number;
  tags: TradeTag[];
  created_at: string;
  updated_at: string;
}

export type JournalType = 'plan' | 'review';

export interface Journal {
  id?: number;
  journal_type: JournalType;
  date: string;
  content: string;
  exists?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
}

/** 手记内容字数上限，与后端 api_routes.py 的 JOURNAL_MAX_LEN 保持一致 */
export const JOURNAL_MAX_LEN = 500;

export interface SentimentData {
  summary: {
    date: string;
    level: string;
    level_color: string;
    sentiment_score: number;
    sentiment_smooth: number;
    metrics: {
      limit_down_count: number;
      limit_up_count: number;
      net_limit: number;
      next_day_premium: number;
      seal_rate: number;
      two_to_three_rate: number;
      up_down_ratio: number;
    }
  };
  history: Array<{
    placeholder?: boolean;
    date: string;
    score: number;
    smooth_score: number;
    level: string;
    color: string;
  }>;
}

export interface StrategyGlobalConfigItem {
  cfg_key: string;
  cfg_value: string;
  description: string | null;
}

export interface StrategyStockConfigItem {
  id: number;
  stock_code: string;
  strategy_type: string;
  stock_name: string;
  strategy_enabled: number;
  paused: number;
  updated_at: string;
}

class StockAPI {
  private baseURL: string;

  constructor(baseURL: string = API_BASE_URL) {
    this.baseURL = baseURL;
  }

  getBaseURL() {
    return this.baseURL;
  }

  setBaseURL(url: string) {
    this.baseURL = url;
  }

  private async request<T>(endpoint: string, options?: RequestInit): Promise<T> {
    const response = await fetch(`${this.baseURL}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });

    if (!response.ok) {
      throw new Error(`API Error: ${response.statusText}`);
    }

    return response.json();
  }

  // 数据获取API
  async getMarketSentiment(days: number = 30, validOnly = false): Promise<SentimentData> {
    const data = await this.request<SentimentData>(`/api/market/sentiment?days=${days}${validOnly ? '&valid_only=1' : ''}`);
    return {
      summary: data.summary,
      history: data.history
    };
  }

  async getRealtime(code: string): Promise<StockRealtime> {
    const response = await this.request<any>(`/api/sina/realtime/${code}`);
    // 后端返回格式可能是 { data: {...} } 或直接返回数据
    return response.data || response;
  }

  async getCirculatingShares(code: string, signal: AbortSignal): Promise<number> {
    const { circulating_shares } = await this.request<{ circulating_shares: number | null }>(
      `/api/sina/fundamental/${encodeURIComponent(code)}`, { signal }
    );
    if (circulating_shares == null || !Number.isFinite(circulating_shares) || circulating_shares <= 0) {
      throw new Error('暂无流通股本');
    }
    return circulating_shares * 1e8; // 接口单位为亿股，实时成交量单位为股
  }

  async getMinuteBars(code: string, signal: AbortSignal) {
    const result = await this.request<{ data: {
      datetime: string; open: number; high: number; low: number; close: number;
    }[] }>(`/api/sina/minute/${encodeURIComponent(code)}?scale=1&datalen=240`, { signal });
    const day = result.data?.at(-1)?.datetime?.slice(0, 10);
    if (!day) throw new Error('暂无分钟 K 线');
    return result.data.filter(row => row.datetime.startsWith(day));
  }

  async getIntradayCloses(code: string, date: string, signal: AbortSignal) {
    const result = await this.request<{ date: string; data: (number | null)[]; count: number }>(
      `/api/sina/minute/${encodeURIComponent(code)}?scale=1&datalen=240&fields=close`, { signal }
    );
    // A failed refresh must not replace the last successful series in React Query.
    if (result.date !== date || result.data?.length !== 240 || !result.count) {
      throw new Error('该交易日暂无分时数据');
    }
    return result;
  }

  async getComprehensive(code: string): Promise<StockComprehensive> {
    const response = await this.request<any>(`/api/sina/comprehensive_with_indicators/${code}`);
    // 后端返回格式可能是 { data: {...} } 或直接返回数据
    return response.data || response;
  }

  async getSentiment(code: string, days: number = 7): Promise<any> {
    return this.request(`/api/sentiment/all/${code}?days=${days}&latest=10&hot=10`);
  }

  // 自选股API
  async getWatchlist(): Promise<WatchlistItem[]> {
    const data = await this.request<{ success: boolean; data: WatchlistItem[] }>('/api/watchlist');
    return data.data;
  }

  async addWatchlist(code: string, name?: string): Promise<WatchlistItem> {
    const data = await this.request<{ success: boolean; data: WatchlistItem }>('/api/watchlist', {
      method: 'POST',
      body: JSON.stringify({ code, name }),
    });
    return data.data;
  }

  async removeWatchlist(code: string): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/watchlist/${code}`, {
      method: 'DELETE',
    });
    return data.success;
  }

  async updateWatchlistOrder(orders: Array<{ code: string; sort_order: number }>): Promise<boolean> {
    const data = await this.request<{ success: boolean }>('/api/watchlist/order', {
      method: 'POST',
      body: JSON.stringify({ orders }),
    });
    return data.success;
  }

  /** 手动触发：重新计算今日全部自选股成交量预测（9:45 自动任务的补跑） */
  async refreshVolumePrediction(): Promise<{ date?: string; count?: number; success?: number; failed?: number }> {
    const data = await this.request<{ success: boolean; result?: any }>('/api/watchlist/volume_predict', {
      method: 'POST',
    });
    return data.result || {};
  }

  /** 手动触发：重新计算单只自选股今日成交量预测（秒级返回） */
  async refreshSingleVolumePrediction(code: string): Promise<any> {
    const data = await this.request<{ success: boolean; result?: any }>(`/api/watchlist/${code}/volume_predict`, {
      method: 'POST',
    });
    return data.result || null;
  }

  // 配置API
  async getConfig(key: string): Promise<string | null> {
    const data = await this.request<{ success: boolean; data: Record<string, string> }>(`/api/config/${key}`);
    return data.data[key] || null;
  }

  async getAllConfigs(): Promise<Record<string, string>> {
    const data = await this.request<{ success: boolean; data: Record<string, string> }>('/api/config');
    return data.data;
  }

  async setConfig(key: string, value: string): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/config/${key}`, {
      method: 'POST',
      body: JSON.stringify({ value }),
    });
    return data.success;
  }

  // Agent API
  async getAgents(enabledOnly: boolean = false): Promise<Agent[]> {
    const data = await this.request<{ success: boolean; data: Agent[] }>(
      `/api/agents?enabled_only=${enabledOnly}`
    );
    return data.data;
  }

  async createAgent(agent: Partial<Agent>): Promise<number> {
    const data = await this.request<{ success: boolean; data: { id: number } }>('/api/agents', {
      method: 'POST',
      body: JSON.stringify(agent),
    });
    return data.data.id;
  }

  async updateAgent(id: number, updates: Partial<Agent>): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/agents/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
    return data.success;
  }

  async deleteAgent(id: number): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/agents/${id}`, {
      method: 'DELETE',
    });
    return data.success;
  }

  // AI分析API
  async analyzeStock(code: string, agentId: number, useCache: boolean = true): Promise<AnalysisResult> {
    const data = await this.request<{ success: boolean; data: AnalysisResult }>(`/api/ai/analyze/${code}`, {
      method: 'POST',
      body: JSON.stringify({ agent_id: agentId, use_cache: useCache }),
    });
    return data.data;
  }

  async debateStock(
    code: string,
    agentIds: number[],
    analysisRounds: number = 3,
    debateRounds: number = 3
  ): Promise<DebateResult> {
    const data = await this.request<{ success: boolean; data: DebateResult }>(`/api/ai/debate/${code}`, {
      method: 'POST',
      body: JSON.stringify({
        agent_ids: agentIds,
        analysis_rounds: analysisRounds,
        debate_rounds: debateRounds,
      }),
    });
    return data.data;
  }

  async startDebateJob(
    code: string,
    agentIds: number[],
    analysisRounds: number = 3,
    debateRounds: number = 3
  ): Promise<{ job_id: string; name: string }> {
    const data = await this.request<{ success: boolean; data: { job_id: string; name: string } }>(`/api/ai/debate/start/${code}`, {
      method: 'POST',
      body: JSON.stringify({
        agent_ids: agentIds,
        analysis_rounds: analysisRounds,
        debate_rounds: debateRounds,
      }),
    });
    return data.data;
  }

  async getDebateJobStatus(jobId: string): Promise<DebateJobStatus> {
    const data = await this.request<{ success: boolean; data: DebateJobStatus }>(`/api/ai/debate/status/${jobId}`);
    return data.data;
  }

  async listDebateJobs(status?: string, limit: number = 50): Promise<DebateJobStatus[]> {
    const params = new URLSearchParams();
    if (status) params.append('status', status);
    params.append('limit', String(limit));
    const data = await this.request<{ success: boolean; data: DebateJobStatus[] }>(`/api/ai/debate/jobs?${params.toString()}`);
    return data.data;
  }

  async startMultiSelectDebate(
    codes: string[],
    agentIds: number[],
    analysisRounds: number = 2,
    debateRounds: number = 1
  ): Promise<{ job_id: string; name: string }> {
    const data = await this.request<{ success: boolean; data: { job_id: string; name: string } }>('/api/ai/debate/start_multi', {
      method: 'POST',
      body: JSON.stringify({
        codes,
        agent_ids: agentIds,
        analysis_rounds: analysisRounds,
        debate_rounds: debateRounds,
      }),
    });
    return data.data;
  }

  async getStrongStocks(limitTime: string): Promise<any> {
    return this.request(`/api/strategy/strong_stocks?limit_time=${encodeURIComponent(limitTime)}`);
  }

  async getNineTurnStocks(): Promise<any> {
    return this.request(`/api/strategy/nine_turn`);
  }

  async getTrendFollowing(): Promise<any> {
    return this.request(`/api/strategy/trend_following`);
  }

  async getBreakout(): Promise<any> {
    return this.request(`/api/strategy/breakout`);
  }

  async getNShapeStart(): Promise<any> {
    return this.request(`/api/strategy/n_shape_start`);
  }

  async getIntradayNineTurn(): Promise<any> {
    return this.request(`/api/strategy/intraday_nine_turn`);
  }

  async stopDebateJob(jobId: string): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/ai/debate/stop/${jobId}`, {
      method: 'POST',
    });
    return data.success;
  }

  async deleteDebateJob(jobId: string): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/ai/debate/delete/${jobId}`, {
      method: 'DELETE',
    });
    return data.success;
  }

  // AI服务工具API
  async getAIModels(provider: string, apiKey?: string): Promise<string[]> {
    const params = new URLSearchParams({ provider });
    if (apiKey) {
      params.append('api_key', apiKey);
    }
    const data = await this.request<{ success: boolean; data: string[] }>(`/api/ai/models?${params.toString()}`);
    return data.data;
  }

  async testAIConnection(provider: string, apiKey: string, model?: string): Promise<{ success: boolean; message: string; response?: string }> {
    const data = await this.request<{ success: boolean; message: string; response?: string }>('/api/ai/test', {
      method: 'POST',
      body: JSON.stringify({ provider, api_key: apiKey, model }),
    });
    return data;
  }



  async getMarketMovers(): Promise<MarketMoversResponse> {
    return this.request<MarketMoversResponse>('/api/market/movers');
  }

  // 板块强度API
  async getAuctionSectors(): Promise<any[]> {
    const data = await this.request<{ success: boolean; data: any[] }>('/api/auction/sectors');
    return data.data;
  }

  // 策略全局配置 API (qmt_duanxian_global)
  async getStrategyGlobalConfigs(): Promise<StrategyGlobalConfigItem[]> {
    const data = await this.request<{ success: boolean; data: StrategyGlobalConfigItem[] }>('/api/strategy-global-config');
    return data.data;
  }

  async updateStrategyGlobalConfig(cfgKey: string, cfgValue: string): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/strategy-global-config/${encodeURIComponent(cfgKey)}`, {
      method: 'PUT',
      body: JSON.stringify({ cfg_value: cfgValue }),
    });
    return data.success;
  }

  // 股票策略启停配置 API (qmt_stock_config)
  async getStrategyStockConfigs(): Promise<StrategyStockConfigItem[]> {
    const data = await this.request<{ success: boolean; data: StrategyStockConfigItem[] }>('/api/strategy-stock-config');
    return data.data;
  }

  async addStrategyStockConfig(item: Omit<StrategyStockConfigItem, 'id' | 'updated_at'>): Promise<boolean> {
    const data = await this.request<{ success: boolean }>('/api/strategy-stock-config', {
      method: 'POST',
      body: JSON.stringify(item),
    });
    return data.success;
  }

  async updateStrategyStockConfig(id: number, updates: Partial<StrategyStockConfigItem>): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/strategy-stock-config/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
    return data.success;
  }

  async deleteStrategyStockConfig(id: number): Promise<boolean> {
    const data = await this.request<{ success: boolean }>(`/api/strategy-stock-config/${id}`, {
      method: 'DELETE',
    });
    return data.success;
  }

  // ==================== 交易日志 API ====================

  async getTradingLogs(params?: {
    status?: string;
    code?: string;
    date_from?: string;
    date_to?: string;
    tag_id?: number;
    page?: number;
    per_page?: number;
  }): Promise<{ items: TradingLog[]; total: number; page: number; per_page: number }> {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.code) query.set('code', params.code);
    if (params?.date_from) query.set('date_from', params.date_from);
    if (params?.date_to) query.set('date_to', params.date_to);
    if (params?.tag_id) query.set('tag_id', String(params.tag_id));
    if (params?.page) query.set('page', String(params.page));
    if (params?.per_page) query.set('per_page', String(params.per_page));
    return this.request(`/api/trading-logs?${query.toString()}`);
  }

  async createTradingLog(data: {
    code: string;
    name?: string;
    buy_time: string;
    buy_price: number;
    buy_quantity: number;
    buy_logic?: string;
  }): Promise<{ success: boolean; id: number }> {
    return this.request('/api/trading-logs', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateTradingLog(id: number, data: Record<string, any>): Promise<{ success: boolean }> {
    return this.request(`/api/trading-logs/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deleteTradingLog(id: number): Promise<{ success: boolean }> {
    return this.request(`/api/trading-logs/${id}`, {
      method: 'DELETE',
    });
  }

  // ==================== 交易统计 API ====================

  async getTradingStatistics(params?: {
    date_from?: string;
    date_to?: string;
    tag_id?: number;
  }): Promise<TradingLogStatistics> {
    const query = new URLSearchParams();
    if (params?.date_from) query.set('date_from', params.date_from);
    if (params?.date_to) query.set('date_to', params.date_to);
    if (params?.tag_id) query.set('tag_id', String(params.tag_id));
    return this.request(`/api/trading-logs/statistics?${query.toString()}`);
  }

  // ==================== 交易动作 API ====================

  async getTradeActions(logId: number): Promise<TradeAction[]> {
    return this.request(`/api/trading-logs/${logId}/actions`);
  }

  async addTradeAction(logId: number, data: {
    action_type: 'buy' | 'sell';
    action_time: string;
    price: number;
    quantity: number;
    logic?: string;
  }): Promise<{ success: boolean; id: number }> {
    return this.request(`/api/trading-logs/${logId}/actions`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteTradeAction(logId: number, actionId: number): Promise<{ success: boolean }> {
    return this.request(`/api/trading-logs/${logId}/actions/${actionId}`, {
      method: 'DELETE',
    });
  }

  // ==================== 交易标签 API ====================

  async getTradeTags(): Promise<TradeTag[]> {
    return this.request('/api/trade-tags');
  }

  async createTradeTag(data: { name: string; color?: string }): Promise<{ success: boolean; id: number; name: string; color: string }> {
    return this.request('/api/trade-tags', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteTradeTag(id: number): Promise<{ success: boolean }> {
    return this.request(`/api/trade-tags/${id}`, {
      method: 'DELETE',
    });
  }

  async addLogTag(logId: number, tagId: number): Promise<{ success: boolean }> {
    return this.request(`/api/trading-logs/${logId}/tags/${tagId}`, {
      method: 'POST',
    });
  }

  async removeLogTag(logId: number, tagId: number): Promise<{ success: boolean }> {
    return this.request(`/api/trading-logs/${logId}/tags/${tagId}`, {
      method: 'DELETE',
    });
  }

  async getLogTags(logId: number): Promise<TradeTag[]> {
    return this.request(`/api/trading-logs/${logId}/tags`);
  }

  // ==================== 每日手记（盘前计划 / 盘后总结） ====================

  async getJournal(type: JournalType, date: string): Promise<Journal> {
    const data = await this.request<{ success: boolean; data: Journal }>(
      `/api/journals/${type}/${date}`
    );
    return data.data;
  }

  async saveJournal(type: JournalType, date: string, content: string): Promise<Journal> {
    const data = await this.request<{ success: boolean; data: Journal; error?: string }>(
      `/api/journals/${type}/${date}`,
      { method: 'PUT', body: JSON.stringify({ content }) }
    );
    if (!data.success) throw new Error(data.error || '保存失败');
    return data.data;
  }

  async listJournals(
    type?: JournalType,
    page = 1,
    perPage = 30
  ): Promise<{ items: Journal[]; total: number; page: number; per_page: number }> {
    const params = new URLSearchParams({ page: String(page), per_page: String(perPage) });
    if (type) params.set('type', type);
    return this.request(`/api/journals?${params.toString()}`);
  }

  async deleteJournal(id: number): Promise<{ success: boolean }> {
    return this.request(`/api/journals/${id}`, { method: 'DELETE' });
  }
}

export const stockAPI = new StockAPI();
