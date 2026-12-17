import { useEffectEvent, useLayoutEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { bindSheetDrag } from '../utils/sheetDrag';

export default function BottomSheet({ title, onClose, children, className = '' }: {
  title: string; onClose: () => void; children: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const dismiss = useEffectEvent(onClose);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const unbind = bindSheetDrag(dialog, () => dismiss());
    return () => {
      unbind();
      dialog.close();
    };
  }, []);

  return createPortal(
    <dialog ref={ref} className={'m-sheet ' + className} aria-labelledby={heading}
      onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="m-sheet-body">
        <div className="m-between m-sheet-header">
          <h2 id={heading}>{title}</h2>
          <button type="button" aria-label="关闭" className="m-close" onClick={onClose}>
            <svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>
        {children}
      </div>
    </dialog>, document.body
  );
}
