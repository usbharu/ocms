import { useState } from 'react';

export function CharacterIcon({
  assetId,
  name,
  className = '',
  lazy = false,
}: {
  assetId?: string | null;
  name: string;
  className?: string;
  lazy?: boolean;
}) {
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const initial = Array.from(name)[0]?.toUpperCase() ?? '?';
  const showImage = Boolean(assetId) && failedFor !== assetId;
  return (
    <span className={`character-icon ${className}`.trim()} aria-hidden="true">
      {assetId && showImage ? (
        <img
          src={`/api/v1/assets/${assetId}/preview?face=1`}
          alt=""
          width={96}
          height={96}
          loading={lazy ? 'lazy' : 'eager'}
          onError={() => setFailedFor(assetId)}
        />
      ) : (
        <span className="character-icon-fallback">{initial}</span>
      )}
    </span>
  );
}
