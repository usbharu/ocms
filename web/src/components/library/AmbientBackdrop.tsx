import { useEffect, useRef } from 'react';

// A small texture is enough: the browser smooths it while stretching it to the
// viewer. Keeping it small also bounds the cost of the edge sampling.
const maxTextureSide = 240;
const edgeSample = 2;

// Extend the image's edge pixels outward and blur the result so the backdrop
// starts with the same colors as the image it sits behind.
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
      if (element.width !== textureWidth) element.width = textureWidth;
      if (element.height !== textureHeight) element.height = textureHeight;
      context.clearRect(0, 0, textureWidth, textureHeight);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';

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

      // Blur the composite, not each strip, so the seams between the extended
      // edges disappear. The scene is padded with its own edges first so the
      // blur does not fade the backdrop near the viewer frame.
      const blur = Math.max(2, Math.max(textureWidth, textureHeight) / 36);
      const padding = Math.ceil(blur * 3);
      const padded = document.createElement('canvas');
      padded.width = textureWidth + padding * 2;
      padded.height = textureHeight + padding * 2;
      const paddedContext = padded.getContext('2d');
      if (!paddedContext) return;
      paddedContext.drawImage(element, padding, padding);
      paddedContext.drawImage(
        element,
        0,
        0,
        textureWidth,
        1,
        padding,
        0,
        textureWidth,
        padding,
      );
      paddedContext.drawImage(
        element,
        0,
        textureHeight - 1,
        textureWidth,
        1,
        padding,
        padding + textureHeight,
        textureWidth,
        padding,
      );
      paddedContext.drawImage(
        element,
        0,
        0,
        1,
        textureHeight,
        0,
        padding,
        padding,
        textureHeight,
      );
      paddedContext.drawImage(
        element,
        textureWidth - 1,
        0,
        1,
        textureHeight,
        padding + textureWidth,
        padding,
        padding,
        textureHeight,
      );
      paddedContext.drawImage(element, 0, 0, 1, 1, 0, 0, padding, padding);
      paddedContext.drawImage(
        element,
        textureWidth - 1,
        0,
        1,
        1,
        padding + textureWidth,
        0,
        padding,
        padding,
      );
      paddedContext.drawImage(
        element,
        0,
        textureHeight - 1,
        1,
        1,
        0,
        padding + textureHeight,
        padding,
        padding,
      );
      paddedContext.drawImage(
        element,
        textureWidth - 1,
        textureHeight - 1,
        1,
        1,
        padding + textureWidth,
        padding + textureHeight,
        padding,
        padding,
      );

      const blurred = document.createElement('canvas');
      blurred.width = padded.width;
      blurred.height = padded.height;
      const blurContext = blurred.getContext('2d');
      if (!blurContext) return;
      blurContext.filter = `blur(${blur}px)`;
      blurContext.drawImage(padded, 0, 0);
      context.clearRect(0, 0, textureWidth, textureHeight);
      context.drawImage(
        blurred,
        padding,
        padding,
        textureWidth,
        textureHeight,
        0,
        0,
        textureWidth,
        textureHeight,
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
