import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { stockAPI, JOURNAL_MAX_LEN } from '../services/api';
import BottomSheet from '../components/BottomSheet';
import { useMobile } from '../utils/useMobile';
import '../components/MobileTrades.css';
import type { JournalType } from '../services/api';
import { useRemoval } from '../components/useRemoval';

interface JournalPageProps {
  type: JournalType;
  title: string;
  placeholder: string;
  hint: string;
}

function todayStr(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const PAGE_SIZE = 5;

function EyeIcon({ closed }: { closed: boolean }) {
  return (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
      {closed ? (
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88"
        />
      ) : (
        <>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"
          />
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </>
      )}
    </svg>
  );
}

const inputClass =
  'min-w-0 max-w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm ' +
  'text-gray-900 outline-none focus:ring-2 focus:ring-blue-500 ' +
  'dark:border-gray-600 dark:bg-gray-700 dark:text-white';

export default function JournalPage({ type, title, placeholder, hint }: JournalPageProps) {
  const mobile = useMobile();
  const { askRemoval, confirmation } = useRemoval();
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(todayStr());
  // 当前撑开查看全文的记录 id，null 表示全部收起
  const [expandedId, setExpandedId] = useState<number | null>(null);
  // 按日期暂存本次页面内的输入，误滑关闭后重新打开可继续填写。
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const queryClient = useQueryClient();

  const { data: journal, isLoading, isError, refetch } = useQuery({
    enabled: editing,
    queryKey: ['journal', type, date],
    queryFn: () => stockAPI.getJournal(type, date),
  });

  const {
    data: history,
    isLoading: historyLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['journals', type],
    queryFn: ({ pageParam }) => stockAPI.listJournals(type, pageParam, PAGE_SIZE),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((n, p) => n + p.items.length, 0);
      return loaded < lastPage.total ? allPages.length + 1 : undefined;
    },
  });
  const historyItems = history?.pages.flatMap((p) => p.items) ?? [];
  const historyTotal = history?.pages[0]?.total ?? 0;

  const flash = (text: string) => {
    setMsg(text);
    setTimeout(() => setMsg(''), 2500);
  };

  const clearDraft = (day: string) => setDrafts(prev => {
    const next = { ...prev };
    delete next[day];
    return next;
  });

  const content = drafts[date] ?? journal?.content ?? '';
  const save = useMutation({
    mutationFn: () => stockAPI.saveJournal(type, date, content),
    onSuccess: saved => {
      queryClient.setQueryData(['journal', type, date], { ...saved, exists: true });
      queryClient.invalidateQueries({ queryKey: ['journals', type] });
      clearDraft(date);
      setEditing(false);
      flash('已保存');
    },
  });
  const openEditor = (day: string) => {
    save.reset();
    setDate(day);
    setEditing(true);
  };

  const remove = useMutation({
    mutationFn: async ({ id }: { id: number; day: string }) => {
      if (!(await stockAPI.deleteJournal(id)).success) throw new Error('删除失败');
    },
    onSuccess: (_, { day }) => {
      flash('已删除');
      queryClient.invalidateQueries({ queryKey: ['journals', type] });
      queryClient.removeQueries({ queryKey: ['journal', type, day], exact: true });
      clearDraft(day);
      if (day === date) setEditing(false);
    },
  });

  const handleDelete = (id: number | undefined, day: string) => {
    if (!id) return;
    askRemoval({ title: `删除${title}？`, name: day, detail: title, action: () => remove.mutateAsync({ id, day }) });
  };

  const editor = (
    <form id="journal-form" onSubmit={e => {
      e.preventDefault();
      if (journal && !save.isPending) save.mutate();
    }}>
      <p className={mobile ? 'm-sub my-3' : 'mb-3 text-sm text-gray-500 dark:text-gray-400'}>{hint}</p>
      <div className="flex items-center gap-2">
        <label className="shrink-0 text-sm" htmlFor={`journal-date-${type}`}>日期</label>
        <input
          id={`journal-date-${type}`} type="date" value={date} max={todayStr()}
          disabled={save.isPending}
          onChange={e => e.target.value && openEditor(e.target.value)}
          className={mobile ? 'flex-1' : inputClass}
        />
        <button type="button" disabled={save.isPending} onClick={() => openEditor(todayStr())}
          className={mobile ? 'm-action shrink-0' : 'shrink-0 rounded-lg bg-gray-100 px-4 py-2 text-sm dark:bg-gray-700'}>
          今天
        </button>
      </div>
      {isLoading ? (
        <p className="py-6 text-center text-sm text-gray-400">加载中…</p>
      ) : isError && !journal ? (
        <button type="button" className="min-h-11 w-full text-sm text-blue-500" onClick={() => refetch()}>读取失败，点击重试</button>
      ) : (
        <>
          <textarea
            value={content}
            onChange={e => {
              const value = e.target.value;
              setDrafts(prev => ({ ...prev, [date]: value }));
            }}
            disabled={save.isPending}
            maxLength={JOURNAL_MAX_LEN}
            rows={mobile ? 8 : 10}
            placeholder={placeholder}
            aria-label="内容"
            className={mobile ? 'mt-3 block resize-none' : `${inputClass} mt-3 block w-full resize-y text-base leading-relaxed`}
          />
          <div className="mt-2 flex items-center justify-between gap-2 text-sm text-gray-500 dark:text-gray-400">
            <span className="truncate">
              {content !== (journal?.content ?? '') ? '尚未保存' : journal?.updated_at ? `上次保存 ${journal.updated_at}` : '这一天还没有记录'}
            </span>
            <span className={JOURNAL_MAX_LEN - content.length <= 50 ? 'text-red-500' : ''}>{content.length}/{JOURNAL_MAX_LEN}</span>
          </div>
          {save.isError && <p role="alert" className="mt-2 text-sm text-red-500">{save.error.message || '保存失败，请重试'}</p>}
          <div className={mobile ? 'm-actions tr-footer' : 'mt-3'}>
            {mobile && <button type="button" className="m-action" disabled={save.isPending}
              onClick={() => { clearDraft(date); setEditing(false); }}>取消</button>}
            <button type="submit" disabled={save.isPending} className="m-primary">
              {save.isPending ? '保存中…' : '保存'}
            </button>
          </div>
        </>
      )}
    </form>
  );

  return (
    <div className="space-y-4">
      {confirmation}
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-base font-semibold text-gray-900 dark:text-white lg:text-xl">
          <span className="lg:hidden">最近记录</span>
          <span className="hidden lg:inline">{title}</span>
          {history && <span className="ml-2 text-sm font-normal text-gray-500 dark:text-gray-400">共 {historyTotal} 条</span>}
        </h1>
        <button
          aria-expanded={editing}
          aria-haspopup={mobile ? 'dialog' : undefined}
          aria-controls={editing ? 'journal-form' : undefined}
          disabled={save.isPending}
          onClick={() => editing ? setEditing(false) : openEditor(todayStr())}
          className={mobile ? 'm-action' : 'inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700'}
        >
          {editing && !mobile ? '收起' : <><span aria-hidden="true">＋&nbsp;</span>新增</>}
        </button>
      </div>

      {msg && (
        <div role="status" className="fixed right-4 top-4 z-50 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm text-green-700 shadow-lg dark:border-green-700 dark:bg-green-900/90 dark:text-green-300">
          {msg}
        </div>
      )}

      {editing && (mobile ? (
        <BottomSheet className="tr-sheet" title={`${journal?.exists ? '编辑' : '新增'}${title}`}
          busy={save.isPending} onClose={() => setEditing(false)}>
          {editor}
        </BottomSheet>
      ) : (
        <div className="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">{editor}</div>
      ))}

      <div className="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        {historyLoading ? (
          <p className="py-6 text-center text-sm text-gray-400">加载中...</p>
        ) : historyItems.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-400 dark:text-gray-500">暂无记录</p>
        ) : (
          <>
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {historyItems.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-2 py-3">
                  <button
                    disabled={save.isPending}
                    onClick={() => {
                      openEditor(item.date);
                      if (!mobile) window.scrollTo(0, 0);
                    }}
                    className="min-w-0 flex-1 text-left"
                    title={expandedId === item.id ? undefined : item.content || undefined}
                  >
                    <span className={`block text-sm font-medium ${editing && item.date === date
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-gray-900 hover:text-blue-600 dark:text-white dark:hover:text-blue-400'
                      }`}>
                      {item.date}
                    </span>
                    {/* 保留换行并截真实的前两行；撑开时取消截断显示全文 */}
                    <span className={`mt-0.5 break-words whitespace-pre-line text-sm text-gray-500 dark:text-gray-400 ${expandedId === item.id ? '' : 'line-clamp-2'
                      }`}>
                      {item.content || '（空）'}
                    </span>
                  </button>
                  <div className="grid shrink-0 grid-cols-[auto_auto] items-center justify-items-end gap-x-1">
                    <button
                      onClick={() => setExpandedId(expandedId === item.id ? null : item.id)}
                      aria-label={expandedId === item.id ? '收起全文' : '查看全文'}
                      aria-expanded={expandedId === item.id}
                      className="flex min-h-11 items-center justify-center rounded-lg px-2 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700 dark:hover:text-gray-200 sm:min-h-0 sm:py-2"
                    >
                      <EyeIcon closed={expandedId === item.id} />
                    </button>
                    <button
                      onClick={() => handleDelete(item.id, item.date)}
                      disabled={remove.isPending || save.isPending}
                      aria-label={`删除 ${item.date} 的记录`}
                      className="min-h-11 shrink-0 rounded-lg px-3 text-sm text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-900/20 sm:min-h-0 sm:py-2"
                    >
                      删除
                    </button>
                    {item.updated_at && (
                      <time
                        dateTime={item.updated_at.replace(' ', 'T')}
                        title={`更新时间 ${item.updated_at}`}
                        className="col-span-2 mr-3 whitespace-nowrap text-xs tabular-nums text-gray-500 dark:text-gray-400"
                      >
                        {item.updated_at.slice(5, 16).replace('-', '/')}
                      </time>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {hasNextPage && (
              <button
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
                className="mt-3 flex min-h-11 w-full items-center justify-center rounded-lg bg-gray-100 px-4 text-sm text-gray-700 transition-colors hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
              >
                {isFetchingNextPage ? '加载中...' : `加载更多（已显示 ${historyItems.length}/${historyTotal}）`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
