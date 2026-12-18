import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useModalDialog } from '../utils/useModalDialog';

export default function AnalysisDialog({ title, children, onClose, dismissOnBackdrop = false }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  dismissOnBackdrop?: boolean;
}) {
  const { dialogRef, titleProps } = useModalDialog();
  return createPortal(
    <dialog ref={dialogRef} aria-labelledby={titleProps.id}
      onCancel={event => { event.stopPropagation(); onClose(); }}
      onClick={event => { if (dismissOnBackdrop && event.target === event.currentTarget) onClose(); }}
      className="analysis-dialog fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-2xl max-h-[90dvh] overflow-hidden rounded-2xl border-0 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-black/50 dark:bg-gray-800 dark:text-white">
      <div className="flex max-h-[90dvh] flex-col">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-4 py-2 dark:border-gray-700 sm:px-6 sm:py-4">
          <h2 {...titleProps} className="text-lg font-bold outline-none sm:text-2xl">{title}</h2>
          <button type="button" aria-label="关闭 AI 分析" onClick={onClose}
            className="-mr-2 grid h-11 w-11 shrink-0 place-items-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {children}
        </div>
      </div>
    </dialog>, document.body
  );
}
