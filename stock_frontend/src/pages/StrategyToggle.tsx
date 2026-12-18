import { useState, useEffect, useCallback } from 'react';
import { stockAPI } from '../services/api';
import StrategyRefreshButton from '../components/StrategyRefreshButton';
import BottomSheet from '../components/BottomSheet';
import { useRemoval } from '../components/useRemoval';
import { useMobile } from '../utils/useMobile';
import type { StrategyStockConfigItem } from '../services/api';

const switches = [
  { field: 'strategy_enabled', label: '策略开启', activeClass: 'bg-green-500' },
  { field: 'paused', label: '临时暂停', activeClass: 'bg-yellow-500' },
] as const;

const initialConfig = {
  stock_code: '',
  stock_name: '',
  strategy_type: 'short',
  strategy_enabled: 1,
  paused: 0,
};

const configFields = [
  { key: 'stock_code', label: '股票代码', placeholder: '如 600519.SH' },
  { key: 'stock_name', label: '股票名称', placeholder: '如 贵州茅台' },
  { key: 'strategy_type', label: '策略类型', placeholder: 'short' },
] as const;

export default function StrategyToggle() {
  const { askRemoval, confirmation } = useRemoval();
  const mobile = useMobile();
  const [configs, setConfigs] = useState<StrategyStockConfigItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // State for adding new config
  const [isAdding, setIsAdding] = useState(false);
  const [newConfig, setNewConfig] = useState(initialConfig);
  const [addError, setAddError] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editStockName, setEditStockName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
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

  const handleDelete = (item: StrategyStockConfigItem) => askRemoval({
    title: '删除策略配置？',
    name: item.stock_name || '未命名',
    detail: [item.stock_code, item.strategy_type].filter(Boolean).join(' · '),
    action: async () => {
      if (!await stockAPI.deleteStrategyStockConfig(item.id)) throw new Error('删除失败');
      setConfigs(prev => prev.filter(c => c.id !== item.id));
      if (editingId === item.id) handleCancelEdit();
      showMsg(true, '删除成功');
    },
  });

  const handleStartEdit = (item: StrategyStockConfigItem) => {
    setEditError('');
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
      const message = `更新失败: ${(e as Error).message}`;
      if (mobile) setEditError(message);
      else showMsg(false, message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAdd = async () => {
    if (saving) return;
    const stock_code = newConfig.stock_code.trim();
    if (!stock_code) {
      setAddError('请输入股票代码');
      return;
    }
    setAddError('');
    setSaving(true);
    try {
      const added = await stockAPI.addStrategyStockConfig({ ...newConfig, stock_code });
      if (!added) {
        setAddError('添加失败，请重试');
        return;
      }
      showMsg(true, '添加成功');
      setIsAdding(false);
      setNewConfig(initialConfig);
      void load();
    } catch (e) {
      setAddError(`添加失败，请检查配置后重试（${(e as Error).message}）`);
    } finally {
      setSaving(false);
    }
  };

  const editing = configs.find(item => item.id === editingId);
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

  const addForm = isAdding && (
    <form onSubmit={event => { event.preventDefault(); void handleAdd(); }}>
      {mobile && <p className="m-sub">保存后默认开启策略。</p>}
      <div className={mobile ? undefined : 'grid grid-cols-4 gap-4'}>
        {configFields.map(({ key, label, placeholder }) => (
          <label key={key} className={mobile ? undefined : 'block text-xs text-gray-500 dark:text-gray-400'}>
            {label}{key === 'stock_code' && <span aria-hidden="true" className="text-red-500"> *</span>}
            <input
              type="text"
              aria-required={key === 'stock_code'}
              disabled={saving}
              value={newConfig[key]}
              onChange={e => {
                setAddError('');
                setNewConfig({ ...newConfig, [key]: e.target.value });
              }}
              className={mobile ? undefined : 'mt-1 w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white'}
              placeholder={placeholder}
            />
          </label>
        ))}
        {addError && <p role="alert" className="order-last col-span-full break-words text-sm text-red-500">{addError}</p>}
        <div className={mobile ? 'm-actions' : 'flex items-end gap-2'}>
          <button type="button" disabled={saving}
            onClick={() => { setNewConfig(initialConfig); setIsAdding(false); }}
            className={mobile ? 'm-action' : 'order-last px-4 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-sm rounded hover:bg-gray-300 dark:hover:bg-gray-600'}>
            取消
          </button>
          <button type="submit" disabled={saving}
            className={mobile ? 'm-primary' : 'px-4 py-1.5 bg-blue-600 text-white text-sm rounded hover:bg-blue-700 disabled:opacity-50'}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className="space-y-4 strategy-switch-page">
      {/* 顶部工具栏 */}
      <div className="switch-tools flex flex-nowrap items-center gap-2 sm:gap-3">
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
          onClick={() => { setAddError(''); setIsAdding(!isAdding); }}
          disabled={saving}
          aria-haspopup={mobile ? 'dialog' : undefined}
          aria-expanded={isAdding}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-blue-600 px-2 py-2 text-sm text-white hover:bg-blue-700 sm:gap-1.5 sm:px-3"
        >
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          {mobile ? '新增' : '新增配置'}
        </button>
        <span className="hidden whitespace-nowrap text-sm text-gray-500 dark:text-gray-400 lg:inline">共 {configs.length} 项</span>
      </div>

      {isAdding && (mobile ? (
        <BottomSheet title="新增策略配置" className="switch-editor" busy={saving} onClose={() => setIsAdding(false)}>
          {addForm}
        </BottomSheet>
      ) : (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-4 border border-blue-100 dark:border-blue-900">
          <h3 className="font-medium text-gray-900 dark:text-white mb-3">新增股票策略</h3>
          {addForm}
        </div>
      ))}

      {/* 提示信息 */}
      {saveMsg && (
        <div role="status" className={`switch-feedback px-4 py-2 rounded-lg text-sm ${saveMsg.ok
          ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-700'
          : 'bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-700'
          }`}>
          {saveMsg.ok ? '✓ ' : '✗ '}{saveMsg.text}
        </div>
      )}

      {/* 表格 */}
      <div className={mobile ? 'm-switches m-stack m-card m-results' : 'overflow-hidden rounded-lg border border-gray-200 bg-white shadow dark:border-gray-700 dark:bg-gray-800'}>
        <div className="overflow-x-auto" role="region" aria-label="股票策略配置">
          <table className="w-full min-w-[760px] whitespace-nowrap divide-y divide-gray-200 text-sm dark:divide-gray-700">
            <thead className={mobile ? 'm-labels' : 'bg-gray-50 dark:bg-gray-900'}>
              <tr>
                <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">{mobile ? '股票' : '股票名称'}</th>
                {switches.map(({ field, label }) => (
                  <th key={field} className="px-4 py-3 text-center text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">{label}</th>
                ))}
                {!mobile && <>
                  <th className="px-4 py-3 text-left text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">策略类型</th>
                  <th className="px-4 py-3 text-right text-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">更新时间</th>
                </>}
                <th className={mobile ? 'text-center' : 'w-36 px-4 py-3 text-right text-sm font-medium text-gray-500 dark:text-gray-400'}>操作</th>
            </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-gray-800">
            {filtered.length === 0 ? (mobile ? null : (
              <tr>
                  <td colSpan={6} className="py-12 text-center text-gray-400 dark:text-gray-500">{search ? '未找到匹配的股票' : '暂无策略配置'}</td>
              </tr>
            )) : filtered.map((item) => (
              <tr
                key={item.id}
                className={mobile ? 'm-stock' : 'transition-colors hover:bg-gray-50 dark:hover:bg-gray-700/50'}
              >
                <td className={mobile ? 'm-name' : 'px-4 py-4 text-sm text-gray-900 dark:text-white'}>
                  {mobile ? <>
                    <b>{item.stock_name || '未命名'}
                      {item.strategy_type && <span className="switch-type">{item.strategy_type}</span>}
                    </b>
                    <small>{item.stock_code}</small>
                  </> : <div className="flex flex-wrap items-center gap-2">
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
                    <span className="font-bold">（{item.stock_code}）</span>
                  </div>}
                </td>
                {switches.map(({ field, label, activeClass }) => {
                  const active = item[field] === 1;
                  return <td key={field} className="px-4 py-4 text-center text-sm">
                    <button type="button" aria-label={item.stock_code + ' ' + label} aria-pressed={active}
                      onClick={() => handleToggle(item.id, field, item[field])}
                      className={mobile ? 'switch-control' : `relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${active ? activeClass : 'bg-gray-300 dark:bg-gray-600'}`}>
                      <span className={mobile ? undefined : `inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${active ? 'translate-x-5' : 'translate-x-1'}`} />
                    </button>
                  </td>;
                })}
                {mobile ? <td className="switch-actions">
                  <button type="button" aria-haspopup="dialog" aria-label={`编辑 ${item.stock_name || item.stock_code}`}
                    onClick={() => handleStartEdit(item)}>
                    编辑
                  </button>
                  {item.updated_at && <time dateTime={item.updated_at}>
                    <span className="sr-only">更新时间</span>
                    {new Date(item.updated_at).toLocaleString('zh-CN', {
                      timeZone: 'UTC', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
                    })}
                  </time>}
                </td> : <>
                <td className="px-4 py-4 text-sm text-gray-500 dark:text-gray-400">
                  <span className="px-2 py-0.5 bg-gray-100 dark:bg-gray-800 rounded">
                    {item.strategy_type}
                  </span>
                </td>
                <td className="px-4 py-4 text-right text-sm text-gray-500 dark:text-gray-400">
                  {item.updated_at ? (
                    <time dateTime={item.updated_at}>
                      {new Date(item.updated_at).toLocaleString('zh-CN', {
                        timeZone: 'UTC', hour12: false,
                      })}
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
                      编辑
                    </button>
                  )}
                  <button
                    onClick={() => handleDelete(item)}
                    aria-label={`删除 ${item.stock_name || item.stock_code} 的策略配置`}
                    className="text-gray-400 hover:text-red-500 transition-colors"
                    title="删除"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                </td>
                </>}
              </tr>
            ))}
            </tbody>
          </table>
          {mobile && filtered.length === 0 && (
            <p className="m-empty">{search ? '未找到匹配的股票' : '暂无策略配置'}</p>
          )}
        </div>
      </div>
      {mobile && editing && (
        <BottomSheet title="编辑策略配置" onClose={handleCancelEdit} className="switch-editor">
          <p className="m-sub">{editing.stock_code} · {editing.strategy_type}</p>
          <form onSubmit={event => {
            event.preventDefault();
            if (!savingEdit) void handleSaveEdit(editing.id);
          }}>
            <label>股票名称
              <input value={editStockName} onChange={event => setEditStockName(event.target.value)}
                placeholder="输入股票名称" disabled={savingEdit} />
            </label>
            {editError && <p role="alert">{editError}</p>}
            <div className="m-actions">
              <button type="button" className="m-action" disabled={savingEdit} onClick={handleCancelEdit}>取消</button>
              <button type="submit" className="m-primary" disabled={savingEdit}>保存</button>
            </div>
            <button type="button" className="switch-delete" disabled={savingEdit}
              onClick={() => handleDelete(editing)}>删除此配置</button>
          </form>
        </BottomSheet>
      )}
      {confirmation}
    </div>
  );
}
