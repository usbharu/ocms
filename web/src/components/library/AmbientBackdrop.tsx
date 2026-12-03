import { useEffect, useRef } from 'react';

// A small texture is enough: the browser smooths it while stretching it to the
// viewer. Keeping it small also bounds the cost of the edge sampling.
const maxTextureSide = 240;
const edgeSample = 2;
const edgeFade = 64;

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

// Keep the image-edge layer opaque next to the media, then fade it into the
// wider blurred copy so the transition has no hard boundary.
function featherEdges(
  source: HTMLCanvasElement,
  x: number,
  y: number,
  width: number,
  height: number,
  fade: number,
) {
  const context = source.getContext('2d');
  const mask = makeCanvas(source.width, source.height);
  if (!context || !mask) return;
  const image = mask.context.createImageData(source.width, source.height);
  const left = x;
  const right = x + width;
  const top = y;
  const bottom = y + height;
  for (let py = 0; py < source.height; py++) {
    const dy = py < top ? top - py : py > bottom ? py - bottom : 0;
    for (let px = 0; px < source.width; px++) {
      const dx = px < left ? left - px : px > right ? px - right : 0;
      const distance = Math.hypot(dx, dy);
      if (distance >= fade) continue;
      image.data[(py * source.width + px) * 4 + 3] = Math.round(
        (1 - distance / fade) * 255,
      );
    }
  }
  mask.context.putImageData(image, 0, 0);
  context.globalCompositeOperation = 'destination-in';
  context.drawImage(mask.canvas, 0, 0);
  context.globalCompositeOperation = 'source-over';
}

// Extend the image's edge pixels outward for the immediate boundary, then let
// a heavily blurred cover copy fill the rest of the viewer with image color.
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

      const scene = makeCanvas(textureWidth, textureHeight);
      const edge = makeCanvas(textureWidth, textureHeight);
      if (!scene || !edge) return;
      drawCover(source, scene.context, textureWidth, textureHeight);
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
      featherEdges(
        edge.canvas,
        x,
        y,
        drawnWidth,
        drawnHeight,
        Math.max(1, edgeFade * (textureWidth / width)),
      );
      scene.context.drawImage(edge.canvas, 0, 0);

      const baseBlur = Math.max(
        2,
        (width <= 600 ? 28 : 48) * (textureWidth / width),
      );
      const blurred = blurCanvas(scene.canvas, baseBlur);
      if (!blurred) return;

      if (element.width !== textureWidth) element.width = textureWidth;
      if (element.height !== textureHeight) element.height = textureHeight;
      context.clearRect(0, 0, textureWidth, textureHeight);
      context.drawImage(blurred, 0, 0);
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
