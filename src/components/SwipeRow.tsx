import { useEffect, useRef, useState } from 'react';
import type { RowGesture } from './ReorderableList';

const LONG_PRESS_MS = 450;
const MOVE_CANCEL_THRESHOLD = 10;

type Mode = 'idle' | 'pending' | 'swipe' | 'reorder';

// A single row that supports three gestures without stepping on each other:
//  - a plain tap/click passes straight through to whatever's inside (a Link)
//  - a horizontal drag reveals action buttons parked behind the row (iOS-style
//    swipe actions), so rename/move/delete don't have to sit visible full-time
//  - a long press (no meaningful movement for LONG_PRESS_MS) hands off to the
//    parent ReorderableList to start a drag-to-reorder
// Which one wins is decided lazily: we wait for either a big-enough
// horizontal move (-> swipe) or the long-press timer (-> reorder); a tap that
// does neither just falls through as a normal click.
//
// Move/up tracking is done via window-level listeners rather than
// setPointerCapture: capturing the pointer on this row (an ancestor of the
// Link inside it) retargets the native click event to the capturing element
// too, and since click only bubbles up from its target rather than down into
// descendants, the Link's own click handler would never fire — breaking
// ordinary tap-to-navigate. Window listeners track the gesture just as
// reliably without touching capture.
//
// The listeners themselves need a stable function identity (so
// removeEventListener actually matches what was added), but must still see
// this render's `gesture` prop and latest refs — so each is a tiny stable
// trampoline (frozen once via useRef) that delegates to an implementation
// re-assigned fresh on every render.
export function SwipeRow({
  children,
  actions,
  revealWidth = 128,
  gesture,
  isDragging,
  dragOffset,
}: {
  children: React.ReactNode;
  actions: React.ReactNode;
  revealWidth?: number;
  gesture: RowGesture;
  isDragging: boolean;
  dragOffset: { x: number; y: number };
}) {
  const [open, setOpen] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [transitioning, setTransitioning] = useState(false);

  const modeRef = useRef<Mode>('idle');
  const startRef = useRef({ x: 0, y: 0 });
  const openRef = useRef(false);
  const dragXRef = useRef(0);
  const longPressTimer = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const activePointerId = useRef<number | null>(null);

  const row = useRef<HTMLDivElement>(null);

  // Native panning can cancel the pointer stream before the drop. Intercept
  // touch movement only after the long press wins, leaving normal scroll free.
  useEffect(() => {
    const element = row.current!;
    function preventDragScroll(event: TouchEvent) {
      if (modeRef.current === 'reorder' && event.cancelable) event.preventDefault();
    }
    element.addEventListener('touchmove', preventDragScroll, { passive: false });
    return () => element.removeEventListener('touchmove', preventDragScroll);
  }, []);

  function clearLongPress() {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  function finishSwipe(cancelled: boolean) {
    setTransitioning(true);
    const shouldOpen = cancelled ? openRef.current : dragXRef.current < -revealWidth / 2;
    openRef.current = shouldOpen;
    setOpen(shouldOpen);
    setDragX(shouldOpen ? -revealWidth : 0);
  }

  function endGesture(cancelled: boolean) {
    clearLongPress();
    if (modeRef.current === 'reorder') {
      if (cancelled) gesture.cancelDrag();
      else gesture.endDrag();
    } else if (modeRef.current === 'swipe') {
      finishSwipe(cancelled);
    }
    modeRef.current = 'idle';
    window.removeEventListener('pointermove', stableMove);
    window.removeEventListener('pointerup', stableUp);
    window.removeEventListener('pointercancel', stableUp);
    activePointerId.current = null;
  }

  function onWindowPointerMove(e: PointerEvent) {
    if (e.pointerId !== activePointerId.current) return;
    if (modeRef.current === 'idle') return;
    const dx = e.clientX - startRef.current.x;
    const dy = e.clientY - startRef.current.y;

    if (modeRef.current === 'reorder') {
      e.preventDefault();
      gesture.updateDrag(e.clientX, e.clientY);
      return;
    }

    if (modeRef.current === 'pending') {
      if (Math.abs(dy) > MOVE_CANCEL_THRESHOLD && Math.abs(dy) > Math.abs(dx)) {
        clearLongPress();
        modeRef.current = 'idle';
        return;
      }
      if (Math.abs(dx) > MOVE_CANCEL_THRESHOLD) {
        clearLongPress();
        modeRef.current = 'swipe';
        suppressClickRef.current = true;
      } else {
        return;
      }
    }

    e.preventDefault();
    const base = openRef.current ? -revealWidth : 0;
    const next = Math.min(0, Math.max(-revealWidth, base + dx));
    dragXRef.current = next;
    setDragX(next);
  }

  function onWindowPointerUp(e: PointerEvent) {
    if (e.pointerId !== activePointerId.current) return;
    endGesture(e.type === 'pointercancel');
  }

  // Frozen once; always delegates to this render's onWindowPointerMove/Up so
  // add/removeEventListener keep matching the same function reference.
  const implRef = useRef({ move: onWindowPointerMove, up: onWindowPointerUp });
  implRef.current.move = onWindowPointerMove;
  implRef.current.up = onWindowPointerUp;
  const stableMove = useRef((e: PointerEvent) => implRef.current.move(e)).current;
  const stableUp = useRef((e: PointerEvent) => implRef.current.up(e)).current;

  function handlePointerDown(e: React.PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!e.isPrimary || activePointerId.current !== null) return;
    suppressClickRef.current = false;
    startRef.current = { x: e.clientX, y: e.clientY };
    modeRef.current = 'pending';
    activePointerId.current = e.pointerId;
    setTransitioning(false);
    window.addEventListener('pointermove', stableMove, { passive: false });
    window.addEventListener('pointerup', stableUp);
    window.addEventListener('pointercancel', stableUp);
    const { clientX, clientY } = e;
    longPressTimer.current = window.setTimeout(() => {
      if (modeRef.current !== 'pending') return;
      modeRef.current = 'reorder';
      suppressClickRef.current = true;
      openRef.current = false;
      setOpen(false);
      gesture.startDrag(clientX, clientY);
    }, LONG_PRESS_MS);
  }

  function closeActions() {
    openRef.current = false;
    setOpen(false);
    dragXRef.current = 0;
    setDragX(0);
  }

  function handleClickCapture(e: React.MouseEvent) {
    // Keyboard and assistive activation must reach the focused link even
    // if a previous touch left the swipe panel open or suppressed a click.
    if (e.detail === 0) return;
    // Any gesture that actually engaged (swipe or reorder) must swallow the
    // click that follows pointerup, or the Link underneath would navigate
    // right after a drag.
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // A tap while actions are revealed just closes them again, rather than
    // following the link/button underneath.
    if (open) {
      e.preventDefault();
      e.stopPropagation();
      setTransitioning(true);
      closeActions();
    }
  }

  const translateX = open ? -revealWidth : dragX;

  return (
    <div
      className="relative overflow-hidden rounded-lg"
      onFocusCapture={event => {
        if (event.target.matches(':focus-visible')) {
          setTransitioning(false);
          closeActions();
        }
      }}
      style={
        isDragging
          ? { transform: `translate(${dragOffset.x}px, ${dragOffset.y}px)` }
          : undefined
      }
    >
      {/* Keep the dog visible under keyboard actions. Leaving the action
          group automatically returns it behind the unshifted card. */}
      <div
        className="absolute inset-y-0 right-0 flex items-stretch has-[:focus-visible]:static has-[:focus-visible]:min-h-11 has-[:focus-visible]:mx-auto [&_button:focus-visible]:outline-2 [&_button:focus-visible]:-outline-offset-4"
        style={{ width: revealWidth }}
        onClick={closeActions}
      >
        {actions}
      </div>
      <div
        ref={row}
        onPointerDown={handlePointerDown}
        onClickCapture={handleClickCapture}
        onContextMenu={(e) => e.preventDefault()}
        // Links are natively draggable in every browser; a press-hold-then-
        // move gesture on one can otherwise be interpreted as the start of a
        // native HTML5 drag, which fires a real `dragstart` and cancels our
        // pointer sequence mid-gesture (breaking reorder after one move).
        onDragStart={(e) => e.preventDefault()}
        className="relative select-none bg-white dark:bg-gray-900"
        style={{
          transform: `translateX(${translateX}px)`,
          transition: transitioning ? 'transform 200ms ease' : 'none',
          touchAction: 'pan-y',
          WebkitTouchCallout: 'none',
        }}
      >
        {children}
      </div>
    </div>
  );
}
