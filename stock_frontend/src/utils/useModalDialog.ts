import { useId, useLayoutEffect, useRef } from 'react';

// Mount this hook with the dialog, so close() runs before React removes it.
export function useModalDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const title = titleRef.current!;
    // Set the native autofocus target before showModal chooses the first button.
    title.autofocus = true;
    dialog.showModal();
    if (document.activeElement !== title) title.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  return { dialogRef, titleProps: { id: titleId, ref: titleRef, tabIndex: -1 } };
}
