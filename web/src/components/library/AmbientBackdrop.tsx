import { useEffect, useRef } from 'react';

// A small texture is enough: the browser smooths it while stretching it to the
// viewer. Keeping it small also bounds the cost of the edge sampling.
const maxTextureSide = 240;
const edgeSample = 2;
const overlayFade = 120;

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext('2d');
  return context ? { canvas, context } : null;
}

function extendEdges(
  source: HTMLCanvasElement,
  target: CanvasRenderingContext2D,
  padding: number,
) {
  const width = source.width;
  const height = source.height;
  target.drawImage(source, padding, padding);
  target.drawImage(source, 0, 0, width, 1, padding, 0, width, padding);
  target.drawImage(
    source,
    0,
    height - 1,
    width,
    1,
    padding,
    padding + height,
    width,
    padding,
  );
  target.drawImage(source, 0, 0, 1, height, 0, padding, padding, height);
  target.drawImage(
    source,
    width - 1,
    0,
    1,
    height,
    padding + width,
    padding,
    padding,
    height,
  );
  target.drawImage(source, 0, 0, 1, 1, 0, 0, padding, padding);
  target.drawImage(
    source,
    width - 1,
    0,
    1,
    1,
    padding + width,
    0,
    padding,
    padding,
  );
  target.drawImage(
    source,
    0,
    height - 1,
    1,
    1,
    0,
    padding + height,
    padding,
    padding,
  );
  target.drawImage(
    source,
    width - 1,
    height - 1,
    1,
    1,
    padding + width,
    padding + height,
    padding,
    padding,
  );
}

function blurCanvas(source: HTMLCanvasElement, blur: number) {
  const padding = Math.ceil(blur * 3);
  const padded = makeCanvas(
    source.width + padding * 2,
    source.height + padding * 2,
  );
  if (!padded) return null;
  extendEdges(source, padded.context, padding);
  const blurred = makeCanvas(padded.canvas.width, padded.canvas.height);
  if (!blurred) return null;
  blurred.context.filter = `blur(${blur}px)`;
  blurred.context.drawImage(padded.canvas, 0, 0);
  const result = makeCanvas(source.width, source.height);
  if (!result) return null;
  result.context.drawImage(
    blurred.canvas,
    padding,
    padding,
    source.width,
    source.height,
    0,
    0,
    source.width,
    source.height,
  );
  return result.canvas;
}

function drawEdgeScene(
  source: HTMLImageElement,
  context: CanvasRenderingContext2D,
  textureWidth: number,
  textureHeight: number,
  x: number,
  y: number,
  drawnWidth: number,
  drawnHeight: number,
) {
  context.drawImage(source, x, y, drawnWidth, drawnHeight);

  const sampleX = Math.min(edgeSample, source.naturalWidth);
  const sampleY = Math.min(edgeSample, source.naturalHeight);
  if (y > 0)
    context.drawImage(
      source,
      0,
      0,
      source.naturalWidth,
      sampleY,
      x,
      0,
      drawnWidth,
      y,
    );
  if (y + drawnHeight < textureHeight)
    context.drawImage(
      source,
      0,
      source.naturalHeight - sampleY,
      source.naturalWidth,
      sampleY,
      x,
      y + drawnHeight,
      drawnWidth,
      textureHeight - y - drawnHeight,
    );
  if (x > 0)
    context.drawImage(
      source,
      0,
      0,
      sampleX,
      source.naturalHeight,
      0,
      y,
      x,
      drawnHeight,
    );
  if (x + drawnWidth < textureWidth)
    context.drawImage(
      source,
      source.naturalWidth - sampleX,
      0,
      sampleX,
      source.naturalHeight,
      x + drawnWidth,
      y,
      textureWidth - x - drawnWidth,
      drawnHeight,
    );
  if (x > 0 && y > 0)
    context.drawImage(source, 0, 0, sampleX, sampleY, 0, 0, x, y);
  if (textureWidth > x + drawnWidth && y > 0)
    context.drawImage(
      source,
      source.naturalWidth - sampleX,
      0,
      sampleX,
      sampleY,
      x + drawnWidth,
      0,
      textureWidth - x - drawnWidth,
      y,
    );
  if (x > 0 && textureHeight > y + drawnHeight)
    context.drawImage(
      source,
      0,
      source.naturalHeight - sampleY,
      sampleX,
      sampleY,
      0,
      y + drawnHeight,
      x,
      textureHeight - y - drawnHeight,
    );
  if (textureWidth > x + drawnWidth && textureHeight > y + drawnHeight)
    context.drawImage(
      source,
      source.naturalWidth - sampleX,
      source.naturalHeight - sampleY,
      sampleX,
      sampleY,
      x + drawnWidth,
      y + drawnHeight,
      textureWidth - x - drawnWidth,
      textureHeight - y - drawnHeight,
    );
}

// Fade the ambient toward the viewer frame so the color change starts at the
// screen edge and reaches the image edge without a hard boundary.
function addEdgeGradient(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
  fade: number,
) {
  const image = context.getImageData(0, 0, width, height);
  const edgeRange = Math.max(1, Math.min(width, height) * 0.42);
  for (let py = 0; py < height; py++) {
    const dy = py < top ? top - py : py > bottom ? py - bottom : 0;
    for (let px = 0; px < width; px++) {
      const edgeDistance = Math.min(px, py, width - 1 - px, height - 1 - py);
      const edgeFactor = Math.max(0, 1 - edgeDistance / edgeRange);
      if (edgeFactor <= 0) continue;
      const dx = px < left ? left - px : px > right ? px - right : 0;
      const distance = Math.hypot(dx, dy);
      const mediaFactor = Math.min(1, distance / fade);
      const alpha = 0.8 * edgeFactor * mediaFactor;
      if (alpha <= 0) continue;
      const index = (py * width + px) * 4;
      image.data[index] = Math.round(
        image.data[index] * (1 - alpha) + 16 * alpha,
      );
      image.data[index + 1] = Math.round(
        image.data[index + 1] * (1 - alpha) + 19 * alpha,
      );
      image.data[index + 2] = Math.round(
        image.data[index + 2] * (1 - alpha) + 17 * alpha,
      );
    }
  }
  context.putImageData(image, 0, 0);
}

// Extend the image's edge colors outward, soften them, then fade the result
// into the viewer edges as a smooth color gradient.
export function AmbientBackdrop({ url }: { url: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const layer = element?.parentElement;
    const anchor = layer?.parentElement;
    const viewer = element?.closest<HTMLElement>('.asset-viewer') ?? anchor;
    const context = element?.getContext('2d');
    if (!element || !anchor || !viewer || !context) return;

    let image: HTMLImageElement | null = null;
    let frame = 0;
    let active = true;
    context.clearRect(0, 0, element.width, element.height);

    function render(source: HTMLImageElement) {
      if (!element || !anchor || !viewer || !context) return;
      const viewerRect = viewer.getBoundingClientRect();
      const areaRect = anchor.getBoundingClientRect();
      const width = viewerRect.width;
      const height = viewerRect.height;
      if (width < 1 || height < 1 || areaRect.width < 1 || areaRect.height < 1)
        return;
      const scale = Math.min(1, maxTextureSide / Math.max(width, height));
      const textureWidth = Math.max(1, Math.round(width * scale));
      const textureHeight = Math.max(1, Math.round(height * scale));
      const areaX = ((areaRect.left - viewerRect.left) / width) * textureWidth;
      const areaY = ((areaRect.top - viewerRect.top) / height) * textureHeight;
      const areaWidth = (areaRect.width / width) * textureWidth;
      const areaHeight = (areaRect.height / height) * textureHeight;
      const imageAspect = source.naturalWidth / source.naturalHeight;
      const areaAspect = areaWidth / areaHeight;
      const drawnWidth =
        imageAspect > areaAspect ? areaWidth : areaHeight * imageAspect;
      const drawnHeight =
        imageAspect > areaAspect ? areaWidth / imageAspect : areaHeight;
      const x = areaX + (areaWidth - drawnWidth) / 2;
      const y = areaY + (areaHeight - drawnHeight) / 2;

      const edge = makeCanvas(textureWidth, textureHeight);
      if (!edge) return;
      drawEdgeScene(
        source,
        edge.context,
        textureWidth,
        textureHeight,
        x,
        y,
        drawnWidth,
        drawnHeight,
      );

      const blur = Math.max(
        2,
        (width <= 600 ? 28 : 48) * (textureWidth / width),
      );
      const blurred = blurCanvas(edge.canvas, blur);
      if (!blurred) return;

      if (element.width !== textureWidth) element.width = textureWidth;
      if (element.height !== textureHeight) element.height = textureHeight;
      context.clearRect(0, 0, textureWidth, textureHeight);
      context.drawImage(blurred, 0, 0);
      addEdgeGradient(
        context,
        textureWidth,
        textureHeight,
        x,
        y,
        x + drawnWidth,
        y + drawnHeight,
        Math.max(1, overlayFade * (textureWidth / width)),
      );
    }

    function update() {
      frame = 0;
      if (image) render(image);
    }

    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    });
    observer.observe(anchor);
    if (viewer !== anchor) observer.observe(viewer);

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
