import { useEffect, useRef } from 'react';

// Ambient Mode works best with a very low-resolution copy: downscaling keeps
// the dominant colors, while the upscale turns them into a smooth gradient.
const lowResolutionSide = 24;
const textureSide = 240;

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext('2d');
  return context ? { canvas, context } : null;
}

function drawCover(
  source: HTMLImageElement,
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
) {
  const imageAspect = source.naturalWidth / source.naturalHeight;
  const viewerAspect = width / height;
  const drawnWidth = imageAspect > viewerAspect ? height * imageAspect : width;
  const drawnHeight = imageAspect > viewerAspect ? height : width / imageAspect;
  context.drawImage(
    source,
    (width - drawnWidth) / 2,
    (height - drawnHeight) / 2,
    drawnWidth,
    drawnHeight,
  );
}

// Downscale the preview to a handful of pixels, then paint it back at low
// opacity and add an edge falloff. This is the same dominant-color approach
// used by YouTube's ambient mode.
export function AmbientBackdrop({ url }: { url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const layer = element?.parentElement;
    const viewer = element?.closest<HTMLElement>('.asset-viewer');
    const context = element?.getContext('2d');
    if (!element || !layer || !viewer || !context) return;

    let image: HTMLImageElement | null = null;
    let frame = 0;
    let active = true;
    const veil =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--color-viewer-bg')
        .trim() || 'oklch(17% 0.012 158)';
    const veilWithAlpha = (alpha: number) =>
      veil.endsWith(')') ? `${veil.slice(0, -1)} / ${alpha})` : veil;
    context.clearRect(0, 0, element.width, element.height);

    function render(source: HTMLImageElement) {
      if (!element || !context || !viewer) return;
      const width = viewer.clientWidth;
      const height = viewer.clientHeight;
      if (width < 1 || height < 1) return;
      const textureScale = Math.min(1, textureSide / Math.max(width, height));
      const textureWidth = Math.max(1, Math.round(width * textureScale));
      const textureHeight = Math.max(1, Math.round(height * textureScale));
      const lowScale = Math.min(1, lowResolutionSide / Math.max(width, height));
      const lowWidth = Math.max(1, Math.round(width * lowScale));
      const lowHeight = Math.max(1, Math.round(height * lowScale));
      const low = makeCanvas(lowWidth, lowHeight);
      if (!low) return;
      drawCover(source, low.context, lowWidth, lowHeight);

      if (element.width !== textureWidth) element.width = textureWidth;
      if (element.height !== textureHeight) element.height = textureHeight;
      context.clearRect(0, 0, textureWidth, textureHeight);
      context.fillStyle = veilWithAlpha(1);
      context.fillRect(0, 0, textureWidth, textureHeight);
      context.globalAlpha = 0.62;
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.filter = 'blur(5px)';
      context.drawImage(
        low.canvas,
        0,
        0,
        lowWidth,
        lowHeight,
        0,
        0,
        textureWidth,
        textureHeight,
      );
      context.filter = 'none';
      context.globalAlpha = 1;

      // A smooth falloff from the viewer frame keeps the controls readable and
      // turns the dominant colors into an edge-to-center gradient.
      const vignette = context.createRadialGradient(
        textureWidth / 2,
        textureHeight / 2,
        Math.min(textureWidth, textureHeight) * 0.18,
        textureWidth / 2,
        textureHeight / 2,
        Math.hypot(textureWidth, textureHeight) / 2,
      );
      vignette.addColorStop(0, veilWithAlpha(0));
      vignette.addColorStop(0.55, veilWithAlpha(0.28));
      vignette.addColorStop(1, veilWithAlpha(0.78));
      context.fillStyle = vignette;
      context.fillRect(0, 0, textureWidth, textureHeight);
    }

    function update() {
      frame = 0;
      if (image) render(image);
    }

    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    });
    observer.observe(viewer);

    const pending = new Image();
    pending.decoding = 'async';
    pending.onload = () => {
      if (!active) return;
      image = pending;
      render(pending);
    };
    pending.src = url;

    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      pending.onload = null;
    };
  }, [url]);

  return (
    <div className="viewer-ambient-layer" aria-hidden="true">
      <canvas ref={canvas} className="viewer-ambient" data-src={url} />
    </div>
  );
}
