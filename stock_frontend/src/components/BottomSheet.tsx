import { useEffectEvent, useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { bindSheetDrag } from '../utils/sheetDrag';
import { useModalDialog } from '../utils/useModalDialog';

export default function BottomSheet({ title, onClose, children, className = '', busy = false }: {
  title: string; onClose: () => void; children: ReactNode; className?: string; busy?: boolean;
}) {
  const { dialogRef, titleProps } = useModalDialog();
  const dismiss = useEffectEvent(onClose);
  useLayoutEffect(() => {
    if (!busy) return bindSheetDrag(dialogRef.current!, () => dismiss());
  }, [dialogRef, busy]);

  return createPortal(
    <dialog ref={dialogRef} className={'m-sheet ' + className} aria-labelledby={titleProps.id}
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
      onClick={e => { if (!busy && e.target === e.currentTarget) onClose(); }}>
      <div className="m-sheet-body">
        <div className="m-between m-sheet-header">
          <h2 {...titleProps} className="outline-none">{title}</h2>
          <button type="button" aria-label="关闭" className="m-close" disabled={busy} onClick={onClose}>
            <svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>
        {children}
      </div>
    </dialog>, document.body
  );
}
