import type { TradingLog } from '../services/api';

export function profitLabel(log: TradingLog) {
  return log.status === 'closed' ? '净盈亏' : '已实现净盈亏';
}

export function signedAmount(value: number | null) {
  if (value == null) return '—';
  return (value > 0 ? '+' : '') + value.toFixed(2);
}

export function tradeStatus(log: TradingLog) {
  if (log.status === 'closed') return '已清仓';
  return log.sell_quantity ? '部分卖出' : '持仓中';
}

// 日期快捷选项
export const getDateRange = (key: string): { from: string; to: string } => {
  const now = new Date();
  // 使用本地时间格式化，避免 UTC 时区偏移问题
  const fmt = (d: Date) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };
  const today = fmt(now);
  switch (key) {
    case 'week': {
      const d = new Date(now); d.setDate(d.getDate() - (d.getDay() + 6) % 7);
      return { from: fmt(d), to: today };
    }
    case 'month': return { from: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`, to: today };
    case '3month': {
      const d = new Date(now); d.setMonth(d.getMonth() - 3);
      return { from: fmt(d), to: today };
    }
    case 'year': return { from: `${now.getFullYear()}-01-01`, to: today };
    default: return { from: '', to: '' };
  }
};
