import { useState, useEffect, useCallback } from 'react';
import { stockAPI } from '../services/api';
import StrategyRefreshButton from '../components/StrategyRefreshButton';
import type { StrategyStockConfigItem } from '../services/api';

export default function StrategyToggle() {
  const [configs, setConfigs] = useState<StrategyStockConfigItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // State for adding new config
  const [isAdding, setIsAdding] = useState(false);
  const [newConfig, setNewConfig] = useState({
    stock_code: '',
    stock_name: '',
    strategy_type: 'short',
    strategy_enabled: 1,
    paused: 0
  });
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editStockName, setEditStockName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await stockAPI.getStrategyStockConfigs();
      setConfigs(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const showMsg = (ok: boolean, text: string) => {
    setSaveMsg({ ok, text });
    setTimeout(() => setSaveMsg(null), 3000);
  };

  const handleToggle = async (id: number, field: 'strategy_enabled' | 'paused', currentValue: number) => {
    try {
      const newValue = currentValue === 1 ? 0 : 1;
      await stockAPI.updateStrategyStockConfig(id, { [field]: newValue });
      setConfigs(prev => prev.map(c => c.id === id ? { ...c, [field]: newValue } : c));
      showMsg(true, '状态已更新');
    } catch (e) {
      showMsg(false, `更新失败: ${(e as Error).message}`);
    }
  };

  const handleDelete = async (id: number, code: string) => {
    if (!window.confirm(`确定要删除股票 ${code} 的策略配置吗？`)) return;
    try {
      await stockAPI.deleteStrategyStockConfig(id);
      setConfigs(prev => prev.filter(c => c.id !== id));
      showMsg(true, '删除成功');
    } catch (e) {
      showMsg(false, `删除失败: ${(e as Error).message}`);
    }
  };

  const handleStartEdit = (item: StrategyStockConfigItem) => {
    setEditingId(item.id);
    setEditStockName(item.stock_name ?? '');
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditStockName('');
  };

  const handleSaveEdit = async (id: number) => {
    setSavingEdit(true);
    const stockName = editStockName.trim();
    try {
      await stockAPI.updateStrategyStockConfig(id, { stock_name: stockName });
      setConfigs(prev => prev.map(c => c.id === id ? { ...c, stock_name: stockName } : c));
      handleCancelEdit();
      showMsg(true, '股票名称已更新');
    } catch (e) {
      showMsg(false, `更新失败: ${(e as Error).message}`);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAdd = async () => {
    if (!newConfig.stock_code.trim()) {
      showMsg(false, '股票代码不能为空');
      return;
    }
    setSaving(true);
    try {
      await stockAPI.addStrategyStockConfig(newConfig);
      showMsg(true, '添加成功');
      setIsAdding(false);
      setNewConfig({
        stock_code: '',
        stock_name: '',
        strategy_type: 'short',
        strategy_enabled: 1,
        paused: 0
      });
      load();
    } catch (e) {
      showMsg(false, `添加失败: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const filtered = configs.filter(c =>
    !search ||
    c.stock_code.toLowerCase().includes(search.toLowerCase()) ||
    (c.stock_name ?? '').toLowerCase().includes(search.toLowerCase())
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-gray-500 dark:text-gray-400">
        <svg className="animate-spin h-6 w-6 mr-3" viewBox="0 0 24 24" fill="none">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
        </svg>
        加载策略配置中...
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 p-4 sm:p-6">
        <p className="font-semibold text-red-700 dark:text-red-400 mb-1">加载失败</p>
        <p className="text-sm text-red-600 dark:text-red-300">{error}</p>
        <button
          onClick={() => { setLoading(true); void load(); }}
          className="mt-4 px-4 py-2 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700"
        >
          重试
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 strategy-switch-page">
      {/* 顶部工具栏 */}
      <div className="flex flex-nowrap items-center gap-2 sm:gap-3">
        <span className="switch-count lg:hidden" role="status">共 {filtered.length} 只</span>
        <div className="switch-search relative min-w-0 flex-1 sm:w-48 sm:flex-none">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
          aria-label="搜索代码或名称"
          placeholder="代码 / 名称"
            className="w-full pl-9 pr-4 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
          />
        </div>
        <StrategyRefreshButton onRefresh={load} compact disabled={saving || savingEdit} />
        <button
          onClick={() => setIsAdding(!isAdding)}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-blue-600 px-2 py-2 text-sm text-white hover:bg-blue-700 sm:gap-1.5 sm:px-3"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          新增配置
        </button>
        <span className="hidden whitespace-nowrap text-sm text-gray-500 dark:text-gray-400 lg:inline">共 {configs.length} 项</span>
      </div>

      {/* 新增配置表单 */}
      {isAdding && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 border border-blue-100 dark:border-blue-900">
          <h3 className="font-medium text-gray-900 dark:text-white mb-3">新增股票策略</h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">股票代码*</label>
              <input
                type="text"
                value={newConfig.stock_code}
                onChange={e => setNewConfig({ ...newConfig, stock_code: e.target.value })}
                className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white"
                placeholder="如: 600519.SH"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">股票名称</label>
              <input
                type="text"
                value={newConfig.stock_name}
                onChange={e => setNewConfig({ ...newConfig, stock_name: e.target.value })}
                className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white"
                placeholder="如: 贵州茅台"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">策略类型</label>
              <input
                type="text"
                value={newConfig.strategy_type}
                onChange={e => setNewConfig({ ...newConfig, strategy_type: e.target.value })}
                className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 dark:text-white"
                placeholder="short"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                onClick={handleAdd}
                disabled={saving}
                className="px-4 py-1.5 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? '保存中' : '保存'}
              </button>
              <button
                onClick={() => setIsAdding(false)}
                className="px-4 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-sm rounded hover:bg-gray-300 dark:hover:bg-gray-600"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 提示信息 */}
      {saveMsg && (
        <div className={`px-4 py-2 rounded-lg text-sm ${saveMsg.ok
          ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-700'
          : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-700'
          }`}>
          {saveMsg.ok ? '✓ ' : '✗ '}{saveMsg.text}
        </div>
      )}

      {/* 表格 */}
      <div className="m-switches overflow-hidden rounded-lg border border-gray-200 bg-white shadow dark:border-gray-700 dark:bg-gray-800">
        <div className="overflow-x-auto" role="region" aria-label="股票策略配置">
          <table className="w-full min-w-[760px] whitespace-nowrap divide-y divide-gray-200 text-sm dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">股票名称</th>
                <th className="px-4 py-3 text-center text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">策略开启</th>
                <th className="px-4 py-3 text-center text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">临时暂停</th>
                <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">策略类型</th>
                <th className="px-4 py-3 text-right text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">更新时间</th>
                <th className="w-36 px-4 py-3 text-right text-sm font-medium text-gray-500 dark:text-gray-400">操作</th>
            </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-gray-800">
            {filtered.length === 0 ? (
              <tr>
                  <td colSpan={6} className="py-12 text-center text-gray-400 dark:text-gray-500">暂无数据</td>
              </tr>
            ) : filtered.map((item) => (
              <tr
                key={item.id}
                className="transition-colors lg:hover:bg-gray-50 lg:dark:hover:bg-gray-700/50"
              >
                <td className="px-4 py-4 text-sm text-gray-900 dark:text-white">
                  <div className="flex flex-wrap items-center gap-2">
                    {editingId === item.id ? (
                      <input
                        type="text"
                        value={editStockName}
                        onChange={e => setEditStockName(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') handleSaveEdit(item.id);
                          if (e.key === 'Escape') handleCancelEdit();
                        }}
                        disabled={savingEdit}
                        autoFocus
                        aria-label={`修改 ${item.stock_code} 的股票名称`}
                        className="w-40 rounded border border-gray-300 bg-white px-2 py-1 font-normal text-gray-900 outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      />
                    ) : (
                      <span className="font-bold">{item.stock_name || '未命名'}</span>
                    )}
                    {item.strategy_type && <span className="switch-type lg:hidden">{item.strategy_type}</span>}
                    <span className="hidden font-bold lg:inline">（{item.stock_code}）</span>
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--m-sub)] lg:hidden">{item.stock_code}</div>
                </td>
                <td className="px-4 py-4 text-center text-sm">
                  <button
                    aria-label={item.stock_code + ' 策略开启'}
                    aria-pressed={item.strategy_enabled === 1}
                    onClick={() => handleToggle(item.id, 'strategy_enabled', item.strategy_enabled)}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none ${item.strategy_enabled === 1 ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-600'
                      }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${item.strategy_enabled === 1 ? 'translate-x-5' : 'translate-x-1'
                        }`}
                    />
                  </button>
                </td>
                <td className="px-4 py-4 text-center text-sm">
                  <button
                    aria-label={item.stock_code + ' 临时暂停'}
                    aria-pressed={item.paused === 1}
                    onClick={() => handleToggle(item.id, 'paused', item.paused)}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none ${item.paused === 1 ? 'bg-yellow-500' : 'bg-gray-300 dark:bg-gray-600'
                      }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${item.paused === 1 ? 'translate-x-5' : 'translate-x-1'
                        }`}
                    />
                  </button>
                </td>
                <td className="px-4 py-4 text-sm text-gray-500 dark:text-gray-400">
                  <span className="px-2 py-0.5 bg-gray-100 dark:bg-gray-800 rounded">
                    {item.strategy_type}
                  </span>
                </td>
                <td className="px-4 py-4 text-right text-sm text-gray-500 dark:text-gray-400">
                  {item.updated_at ? (
                    <time dateTime={item.updated_at}>
                      <span className="lg:hidden"><span className="sr-only">更新时间</span>{new Date(item.updated_at).toLocaleString('zh-CN', {
                        timeZone: 'UTC', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
                      })}</span>
                      <span className="hidden lg:inline">{new Date(item.updated_at).toLocaleString('zh-CN', {
                        timeZone: 'UTC', hour12: false,
                      })}</span>
                    </time>
                  ) : '-'}
                </td>
                <td className="px-4 py-4 text-right text-sm">
                  {editingId === item.id ? (
                    <>
                      <button
                        onClick={() => handleSaveEdit(item.id)}
                        disabled={savingEdit}
                        className="mr-3 text-blue-600 hover:text-blue-700 disabled:opacity-50 dark:text-blue-400"
                      >
                        {savingEdit ? '保存中' : '保存'}
                      </button>
                      <button
                        onClick={handleCancelEdit}
                        disabled={savingEdit}
                        className="mr-3 text-gray-500 hover:text-gray-700 disabled:opacity-50 dark:text-gray-400"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => handleStartEdit(item)}
                      aria-label={`编辑 ${item.stock_name || item.stock_code}`}
                      className="mr-3 text-blue-600 hover:text-blue-700 dark:text-blue-400"
                    >
                      <span className="hidden lg:inline">编辑</span>
                      <svg aria-hidden="true" className="lg:hidden" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m15 5 4 4M4 20l4.5-1 12-12a2.83 2.83 0 0 0-4-4l-12 12L4 20Z" />
                      </svg>
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(item.id, item.stock_code)}
                    aria-label={`删除 ${item.stock_name || item.stock_code} 的策略配置`}
                    className="text-gray-400 hover:text-red-500 transition-colors"
                    title="删除"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                </td>
              </tr>
            ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
