import { useEffect, useRef, type MouseEvent, type PointerEvent, type TouchEvent } from 'react';

const LONG_PRESS_MS = 500;
/** Le doigt qui glisse de plus que ça fait défiler, il n'appuie pas. */
const SLOP_PX = 10;

/**
 * Appui long au doigt ou au stylet (jamais à la souris) : les écouteurs à poser sur
 * l'élément. Le menu du navigateur (image, sélection) ne s'ouvre pas par-dessus, et le
 * doigt qui se relève ne clique pas sur ce que l'appui vient d'ouvrir sous lui.
 */
export function useLongPress(run: (() => void) | undefined) {
  const timer = useRef(0);
  const down = useRef({ x: 0, y: 0, touch: false, fired: false });
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);
  if (!run) return {};
  return {
    onPointerDown: (e: PointerEvent) => {
      const press = { x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse', fired: false };
      down.current = press;
      stop();
      if (press.touch)
        timer.current = window.setTimeout(() => {
          press.fired = true;
          run();
        }, LONG_PRESS_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > SLOP_PX) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onTouchEnd: (e: TouchEvent) => {
      if (down.current.fired) e.preventDefault();
    },
    onContextMenu: (e: MouseEvent) => {
      if (down.current.touch) e.preventDefault();
    },
  };
}
