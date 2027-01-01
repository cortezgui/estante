import { useEffect, useRef, type RefObject } from 'react';
import type { GestureSettings } from '../../types';
import { clamp } from '../../lib/utils';

interface ReaderGestureOptions {
  gestures: GestureSettings;
  /** Zoom atual (1 = ajuste normal). */
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  /** Permite arrastar a página quando ampliada e usar pinça. */
  zoomEnabled?: boolean;
  /** No modo de rolagem vertical contínua, o deslize horizontal não vira página. */
  swipeEnabled?: boolean;
  tapNavigationEnabled?: boolean;
  onZoom: (nextZoom: number) => void;
  onNavigate: (direction: 'prev' | 'next') => void;
  onTapCenter: () => void;
}

interface TapRecord {
  x: number;
  y: number;
  time: number;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'button, input, textarea, select, a, label, [role="button"], [data-no-gesture]',
    ),
  );
}

function hasTextSelection(): boolean {
  const selection = typeof window !== 'undefined' ? window.getSelection?.() : null;
  return Boolean(selection && !selection.isCollapsed && String(selection).trim().length > 0);
}

/**
 * Gestos de toque para leitores de página (PDF e quadrinhos):
 * pinça para zoom, toque duplo para alternar zoom, arrasto da página ampliada,
 * toque lateral para navegar, toque central para ocultar controles e swipe.
 */
export function useReaderGestures(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  options: ReaderGestureOptions,
): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const element = containerRef.current;
    if (!element || !active) return;
    const minZoom = optionsRef.current.minZoom ?? 1;
    const maxZoom = optionsRef.current.maxZoom ?? 3;

    let pinchActive = false;
    let pinchStartDistance = 1;
    let pinchStartZoom = 1;
    let lastPinchApply = 0;

    let single: { x: number; y: number; time: number; lastX: number; lastY: number } | null = null;
    let moved = false;
    let dragging = false;
    let lastTap: TapRecord | null = null;
    let tapTimer: number | null = null;
    let ignoreDblClickUntil = 0;

    const clearTapTimer = () => {
      if (tapTimer !== null) {
        window.clearTimeout(tapTimer);
        tapTimer = null;
      }
    };

    const performSingleTap = (x: number) => {
      const opts = optionsRef.current;
      if (!opts.gestures.enabled) return;
      const rect = element.getBoundingClientRect();
      const relX = x - rect.left;
      const width = rect.width || window.innerWidth || 1;
      const ratio = relX / width;
      const canTapNav = opts.gestures.tapNavigation && (opts.tapNavigationEnabled ?? true);
      if (ratio < 0.28) {
        if (canTapNav) opts.onNavigate('prev');
        return;
      }
      if (ratio > 0.72) {
        if (canTapNav) opts.onNavigate('next');
        return;
      }
      if (opts.gestures.tapCenterControls) opts.onTapCenter();
    };

    const handleTap = (x: number, y: number) => {
      const opts = optionsRef.current;
      const now = performance.now();
      if (
        opts.gestures.enabled &&
        opts.gestures.doubleTapZoom &&
        (opts.zoomEnabled ?? true) &&
        lastTap &&
        now - lastTap.time < 320 &&
        Math.abs(x - lastTap.x) < 36 &&
        Math.abs(y - lastTap.y) < 36
      ) {
        clearTapTimer();
        lastTap = null;
        const next = opts.zoom > 1.05 ? 1 : 2;
        opts.onZoom(clamp(next, minZoom, maxZoom));
        ignoreDblClickUntil = now + 500;
        return;
      }
      lastTap = { x, y, time: now };
      clearTapTimer();
      tapTimer = window.setTimeout(() => {
        tapTimer = null;
        performSingleTap(x);
      }, 240);
    };

    const distance = (touches: TouchList): number => {
      const a = touches[0];
      const b = touches[1];
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
    };

    const onTouchStart = (event: TouchEvent) => {
      if (isInteractiveTarget(event.target)) return;
      const opts = optionsRef.current;
      if (!opts.gestures.enabled) return;
      if (event.touches.length >= 2 && opts.gestures.pinchZoom && (opts.zoomEnabled ?? true)) {
        pinchActive = true;
        pinchStartDistance = distance(event.touches);
        pinchStartZoom = opts.zoom;
        single = null;
        clearTapTimer();
        event.preventDefault();
        return;
      }
      if (event.touches.length === 1) {
        pinchActive = false;
        const touch = event.touches[0];
        single = {
          x: touch.clientX,
          y: touch.clientY,
          time: performance.now(),
          lastX: touch.clientX,
          lastY: touch.clientY,
        };
        moved = false;
        dragging = false;
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      const opts = optionsRef.current;
      if (!opts.gestures.enabled) return;
      if (pinchActive && event.touches.length >= 2 && opts.gestures.pinchZoom && (opts.zoomEnabled ?? true)) {
        event.preventDefault();
        const ratio = distance(event.touches) / pinchStartDistance;
        const next = clamp(Math.round(pinchStartZoom * ratio * 100) / 100, minZoom, maxZoom);
        const now = performance.now();
        if (now - lastPinchApply > 50) {
          lastPinchApply = now;
          opts.onZoom(next);
        }
        return;
      }
      if (!single || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const totalDx = touch.clientX - single.x;
      const totalDy = touch.clientY - single.y;
      if (Math.hypot(totalDx, totalDy) > 10) moved = true;

      // Página ampliada: arrastar move a área visível em vez de trocar de página.
      if (opts.zoom > 1.05 && (opts.zoomEnabled ?? true)) {
        const dx = touch.clientX - single.lastX;
        const dy = touch.clientY - single.lastY;
        const canScrollX = element.scrollWidth > element.clientWidth + 1;
        const canScrollY = element.scrollHeight > element.clientHeight + 1;
        if (canScrollX || canScrollY) {
          event.preventDefault();
          dragging = true;
          if (canScrollX) element.scrollLeft -= dx;
          if (canScrollY) element.scrollTop -= dy;
        }
      }
      single.lastX = touch.clientX;
      single.lastY = touch.clientY;
    };

    const onTouchEnd = (event: TouchEvent) => {
      const opts = optionsRef.current;
      if (!opts.gestures.enabled) {
        single = null;
        pinchActive = false;
        return;
      }
      if (pinchActive) {
        if (event.touches.length < 2) {
          pinchActive = false;
          single = null;
          if (event.touches.length === 0) {
            // Evita que o fim da pinça seja interpretado como toque.
            ignoreDblClickUntil = performance.now() + 350;
          }
        }
        return;
      }
      if (!single) return;
      const touch = event.changedTouches?.[0];
      const start = single;
      single = null;
      if (!touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      const elapsed = performance.now() - start.time;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (absX > 55 && absX > absY * 1.3 && elapsed < 900 && opts.zoom <= 1.05) {
        if (opts.gestures.swipeNavigation && (opts.swipeEnabled ?? true)) {
          opts.onNavigate(dx < 0 ? 'next' : 'prev');
          ignoreDblClickUntil = performance.now() + 350;
          return;
        }
      }
      if (dragging) return;
      if (!moved && elapsed < 450 && absX < 12 && absY < 12 && !hasTextSelection()) {
        handleTap(touch.clientX, touch.clientY);
      }
    };

    const onTouchCancel = () => {
      single = null;
      pinchActive = false;
      dragging = false;
    };

    const onDblClick = (event: MouseEvent) => {
      if (performance.now() < ignoreDblClickUntil) return;
      if (isInteractiveTarget(event.target) || hasTextSelection()) return;
      const opts = optionsRef.current;
      if (!opts.gestures.enabled || !opts.gestures.doubleTapZoom || !(opts.zoomEnabled ?? true)) return;
      event.preventDefault();
      const next = opts.zoom > 1.05 ? 1 : 2;
      opts.onZoom(clamp(next, minZoom, maxZoom));
    };

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      const opts = optionsRef.current;
      if (!opts.gestures.enabled || !opts.gestures.pinchZoom || !(opts.zoomEnabled ?? true)) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.15 : -0.15;
      opts.onZoom(clamp(Math.round((opts.zoom + delta) * 100) / 100, minZoom, maxZoom));
    };

    element.addEventListener('touchstart', onTouchStart, { passive: false });
    element.addEventListener('touchmove', onTouchMove, { passive: false });
    element.addEventListener('touchend', onTouchEnd, { passive: true });
    element.addEventListener('touchcancel', onTouchCancel, { passive: true });
    element.addEventListener('dblclick', onDblClick);
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      clearTapTimer();
      element.removeEventListener('touchstart', onTouchStart);
      element.removeEventListener('touchmove', onTouchMove);
      element.removeEventListener('touchend', onTouchEnd);
      element.removeEventListener('touchcancel', onTouchCancel);
      element.removeEventListener('dblclick', onDblClick);
      element.removeEventListener('wheel', onWheel);
    };
  }, [containerRef, active]);
}
