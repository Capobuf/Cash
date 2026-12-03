import { useEffect, useRef, useState } from 'react';

const RAMP = ' .·:-=+*#%@';
const LOGO_RAMP = '#%@&$8B';
const CELL_WIDTH = 8;
const CELL_HEIGHT = 13;
// The field covers most of the screen: 30 fps keeps it light.
const FRAME_MS = 33;
// The logo uses a finer grid so its letters stay readable.
const LOGO_CELL_WIDTH = 4;
const LOGO_CELL_HEIGHT = 6;
/** Fired by the launch intro once its logo has landed. */
export const INTRO_END_EVENT = 'cash-intro-end';

/** Dashboard branding: ASCII field lit by the pointer, with the logo woven from the same glyphs (DEV-21). */
export function AsciiHero() {
  const heroRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logoRef = useRef<HTMLSpanElement>(null);
  // The intro lands on a solid logo here, which then dissolves into the glyph version.
  const [solidLogo, setSolidLogo] = useState(true);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const hero = heroRef.current;
    const canvas = canvasRef.current;
    const anchor = logoRef.current;
    const ctx = canvas?.getContext('2d');
    const layer = document.createElement('canvas');
    const layerContext = layer.getContext('2d');
    if (!hero || !canvas || !anchor || !ctx || !layerContext) {
      setFallback(true);
      return;
    }
    const style = getComputedStyle(hero);
    const olive = style.getPropertyValue('--primary').trim();
    const ivory = style.getPropertyValue('--foreground').trim();
    const mono = style.getPropertyValue('--font-mono').trim() || 'monospace';
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, strength: 0, on: 0 };
    const start = performance.now();
    const logo = new Image();
    logo.src = 'assets/logo-dark.svg';
    let mask: Uint8ClampedArray | undefined;
    let columns = 0;
    const box = { left: 0, top: 0, size: 0 };
    let logoMix = document.querySelector('.cash-intro') ? 0 : 1;
    let mixStart: number | undefined;
    let width = 0;
    let height = 0;
    let ratio = 1;
    let visible = true;
    let frame = 0;
    let lastDraw = 0;

    const gauss = (dx: number, dy: number, radius: number) =>
      Math.exp(-(dx * dx + dy * dy) / (2 * radius * radius));

    // Field cells touched by the logo stay empty: one pixel of `mask` per field cell.
    const buildMask = () => {
      if (!logo.complete || !logo.naturalWidth || !width) return;
      const heroRect = hero.getBoundingClientRect();
      const logoRect = anchor.getBoundingClientRect();
      box.left = logoRect.left - heroRect.left;
      box.top = logoRect.top - heroRect.top;
      box.size = logoRect.width;
      layer.width = Math.round(box.size * ratio);
      layer.height = Math.round(box.size * ratio);
      layerContext.setTransform(ratio, 0, 0, ratio, 0, 0);
      columns = Math.ceil(width / CELL_WIDTH);
      const grid = document.createElement('canvas');
      grid.width = columns;
      grid.height = Math.ceil(height / CELL_HEIGHT);
      const gridContext = grid.getContext('2d');
      if (!gridContext) return;
      gridContext.drawImage(
        logo,
        box.left / CELL_WIDTH,
        box.top / CELL_HEIGHT,
        box.size / CELL_WIDTH,
        box.size / CELL_HEIGHT,
      );
      mask = gridContext.getImageData(0, 0, grid.width, grid.height).data;
    };

    // Dense ivory glyphs clipped to the exact logo outline: crisp letters, glyph texture.
    const drawLogo = (time: number) => {
      const size = box.size;
      layerContext.globalCompositeOperation = 'source-over';
      layerContext.clearRect(0, 0, size, size);
      layerContext.font = `${LOGO_CELL_HEIGHT + 1}px ${mono}`;
      layerContext.textBaseline = 'top';
      layerContext.fillStyle = ivory;
      // Faint solid base: keeps the letters bright where glyphs leave gaps.
      layerContext.globalAlpha = 0.22;
      layerContext.fillRect(0, 0, size, size);
      for (let row = 0, y = 0; y < size; row++, y += LOGO_CELL_HEIGHT)
        for (let column = 0, x = 0; x < size; column++, x += LOGO_CELL_WIDTH) {
          const light =
            gauss(box.left + x - pointer.x, box.top + y - pointer.y, 60) *
            pointer.strength;
          // Shimmer slowly, faster under the pointer.
          const phase = column * 1.7 + row * 2.3 + time * (1.2 + light * 6);
          layerContext.globalAlpha = 0.8 + 0.2 * Math.sin(phase * 0.7);
          layerContext.fillText(
            LOGO_RAMP[
              Math.floor((Math.sin(phase) + 1) * 3.5) % LOGO_RAMP.length
            ]!,
            x,
            y,
          );
        }
      layerContext.globalAlpha = 1;
      layerContext.globalCompositeOperation = 'destination-in';
      layerContext.drawImage(logo, 0, 0, size, size);
      ctx.globalAlpha = logoMix;
      ctx.drawImage(layer, box.left, box.top, size, size);
      ctx.globalAlpha = 1;
    };

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.font = `${CELL_HEIGHT}px ${mono}`;
      ctx.textBaseline = 'top';
      const centerX = width / 2;
      const centerY = height / 2;
      const logoX = box.left + box.size / 2;
      const logoY = box.top + box.size / 2;
      const fadeWidth = width * 0.55;
      const fadeHeight = height * 0.95;
      // Two slow light sources drifting around the logo.
      const ax = centerX + Math.sin(time * 0.21) * width * 0.22;
      const ay = centerY + Math.cos(time * 0.17) * height * 0.25;
      const bx = centerX + Math.cos(time * 0.13) * width * 0.3;
      const by = centerY + Math.sin(time * 0.19) * height * 0.2;
      for (let row = 0, y = 0; y < height; row++, y += CELL_HEIGHT)
        for (let column = 0, x = 0; x < width; column++, x += CELL_WIDTH) {
          if (mask && mask[(row * columns + column) * 4 + 3]! > 8) continue;
          const wave =
            0.5 +
            0.25 *
              Math.sin(x * 0.018 + time * 0.6) *
              Math.cos(y * 0.05 - time * 0.4) +
            0.25 * Math.sin((x + y) * 0.011 - time * 0.3);
          const ambient = Math.min(
            1,
            0.55 * gauss(x - ax, y - ay, width * 0.16) +
              0.45 * gauss(x - bx, y - by, width * 0.2),
          );
          const light =
            gauss(x - pointer.x, y - pointer.y, 70) * pointer.strength;
          // A darker halo keeps the logo readable against the field.
          const halo = box.size
            ? 1 - 0.75 * gauss(x - logoX, y - logoY, box.size * 0.45)
            : 1;
          // Strongest around the logo, dissolving progressively towards every edge.
          const fade = Math.max(
            0,
            1 - Math.hypot((x - centerX) / fadeWidth, (y - logoY) / fadeHeight),
          );
          const level = Math.min(
            1,
            wave * 0.55 * (0.35 + ambient) * halo * Math.min(1, fade * 1.6) +
              light * 0.8,
          );
          const char =
            RAMP[Math.min(RAMP.length - 1, Math.floor(level * RAMP.length))]!;
          if (char === ' ') continue;
          ctx.fillStyle = light > 0.25 ? ivory : olive;
          ctx.globalAlpha = 0.25 + level * 0.75;
          ctx.fillText(char, x, y);
        }
      ctx.globalAlpha = 1;
      if (mask) drawLogo(time);
    };

    const loop = (now: number) => {
      if (!visible || document.hidden) {
        frame = 0;
        return;
      }
      pointer.x += (pointer.targetX - pointer.x) * 0.12;
      pointer.y += (pointer.targetY - pointer.y) * 0.12;
      pointer.strength += (pointer.on - pointer.strength) * 0.06;
      if (mixStart !== undefined) logoMix = Math.min(1, (now - mixStart) / 700);
      if (now - lastDraw >= FRAME_MS) {
        lastDraw = now;
        draw((now - start) / 1000);
      }
      frame = requestAnimationFrame(loop);
    };
    const wake = () => {
      if (!reduced && !frame && visible && !document.hidden)
        frame = requestAnimationFrame(loop);
    };

    const resize = () => {
      const rect = hero.getBoundingClientRect();
      ratio = Math.min(2, devicePixelRatio || 1);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      buildMask();
      // Reduced motion: one static frame, redrawn only when the size changes.
      if (reduced) draw(4);
    };
    const onMove = (event: PointerEvent) => {
      // Touch and pen keep the ambient motion only.
      if (reduced || event.pointerType !== 'mouse') return;
      const rect = hero.getBoundingClientRect();
      pointer.targetX = event.clientX - rect.left;
      pointer.targetY = event.clientY - rect.top;
      if (
        pointer.targetX < 0 ||
        pointer.targetY < 0 ||
        pointer.targetX > rect.width ||
        pointer.targetY > rect.height
      ) {
        pointer.on = 0;
        return;
      }
      if (pointer.strength < 0.01) {
        pointer.x = pointer.targetX;
        pointer.y = pointer.targetY;
      }
      pointer.on = 1;
    };
    const onLeave = () => {
      pointer.on = 0;
    };
    const onIntroEnd = () => {
      mixStart = performance.now();
      if (reduced) {
        logoMix = 1;
        draw(4);
      }
      setSolidLogo(false);
    };
    if (logoMix === 1) setSolidLogo(false);

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(hero);
    const intersectionObserver = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      wake();
    });
    intersectionObserver.observe(hero);
    // The field sits behind the cards: follow the pointer over the whole window.
    window.addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('pointerleave', onLeave);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener(INTRO_END_EVENT, onIntroEnd, { once: true });
    // The logo and the mono web font may arrive after the first frame.
    void Promise.all([logo.decode(), document.fonts.ready])
      .then(() => {
        buildMask();
        if (reduced) draw(4);
      })
      .catch(() => setFallback(true));
    wake();
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener(INTRO_END_EVENT, onIntroEnd);
    };
  }, []);

  return (
    <>
      {/* Behind the whole first screen of the dashboard (positioned by its parent), under the cards. */}
      <div
        ref={heroRef}
        aria-hidden="true"
        className="ascii-hero absolute -inset-x-6 -top-6 -z-10 h-svh"
      >
        <canvas ref={canvasRef} className="absolute inset-0 size-full" />
      </div>
      <div aria-hidden="true" className="relative h-56">
        {/* Logo slot: the launch intro lands on it, the canvas draws the glyph logo in it. */}
        <span
          ref={logoRef}
          className="ascii-hero-logo pointer-events-none absolute top-1/2 left-1/2 size-44 -translate-1/2"
        >
          <img
            src="assets/logo-dark.svg"
            alt=""
            className={`size-full transition-opacity duration-700 motion-reduce:transition-none ${solidLogo || fallback ? '' : 'opacity-0'}`}
          />
        </span>
      </div>
    </>
  );
}
