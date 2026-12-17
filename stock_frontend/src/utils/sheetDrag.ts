type Point = { clientX: number; clientY: number };

export function bindSheetDrag(sheet: HTMLDialogElement, dismiss: () => void) {
  const controller = new AbortController();
  const { signal } = controller;
  let drag: { x: number; y: number; started: number; distance: number; active: boolean; fromHeader: boolean } | undefined;
  let motion: Animation | undefined;

  function start(target: EventTarget | null, point: Point) {
    if (motion || !(target instanceof Element) || target === sheet) return;
    const fromHeader = Boolean(target.closest('.stock-sheet .m-sheet-header'));
    if (!fromHeader && sheet.scrollTop > 0) return;
    if (target.closest('button, a, input, select, textarea, [contenteditable], canvas, .fixed')) return;
    drag = { x: point.clientX, y: point.clientY, started: performance.now(), distance: 0, active: false, fromHeader };
  }

  function move(point: Point, event: Event) {
    if (!drag) return;
    const dy = point.clientY - drag.y;
    if (!drag.active) {
      const dx = Math.abs(point.clientX - drag.x);
      if (dy <= 0 || dx >= dy || (!drag.fromHeader && sheet.scrollTop > 0) || !event.cancelable) {
        drag = undefined;
        return;
      }
      drag.active = true;
      sheet.classList.add('is-dragging');
    }
    event.preventDefault();
    drag.distance = Math.max(0, dy);
    sheet.style.transform = `translateY(${drag.distance}px)`;
  }

  function finish(cancelled = false) {
    const gesture = drag;
    drag = undefined;
    if (!gesture?.active) return;
    const { distance, started } = gesture;
    const threshold = Math.min(120, Math.max(72, sheet.offsetHeight * 0.2));
    const fastSwipe = distance >= 36 && distance / Math.max(1, performance.now() - started) >= 0.6;
    const close = !cancelled && (distance >= threshold || fastSwipe);
    sheet.classList.remove('is-dragging');
    const from = sheet.style.transform;
    sheet.style.removeProperty('transform');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (close) dismiss();
      return;
    }
    motion = sheet.animate(
      [{ transform: from }, { transform: close ? 'translateY(105%)' : 'translateY(0)' }],
      { duration: close ? 170 : 200, easing: 'cubic-bezier(.2,.75,.3,1)', fill: 'forwards' }
    );
    motion.onfinish = () => {
      if (close) dismiss();
      else {
        motion?.cancel();
        motion = undefined;
      }
    };
  }

  // iOS needs a non-passive move listener to cancel the native overscroll only on a downward drag.
  sheet.addEventListener('touchstart', e => {
    if (e.touches.length === 1) start(e.target, e.touches[0]);
    else finish(true);
  }, { signal, passive: true });
  sheet.addEventListener('touchmove', e => {
    if (e.touches.length === 1) move(e.touches[0], e);
    else finish(true);
  }, { signal, passive: false });
  sheet.addEventListener('touchend', () => finish(), { signal });
  sheet.addEventListener('touchcancel', () => finish(true), { signal });

  // Also allow dragging in the desktop phone preview.
  sheet.addEventListener('mousedown', e => {
    if (e.button === 0) start(e.target, e);
  }, { signal });
  window.addEventListener('mousemove', e => { if (e.buttons === 1) move(e, e); }, { signal });
  window.addEventListener('mouseup', () => finish(), { signal });
  window.addEventListener('blur', () => finish(true), { signal });
  return () => {
    controller.abort();
    motion?.cancel();
  };
}
