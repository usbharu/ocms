import { useEffect, useState } from 'react';
import type { Asset } from '../../lib/assets';
import {
  colorSpaceLabel,
  describeVrcInstance,
  type ExifData,
  exposureModeLabel,
  exposureProgramLabel,
  fieldOfViewDegrees,
  flashLabel,
  formatAltitude,
  formatAperture,
  formatCoordinates,
  formatExifDate,
  formatExposureBias,
  formatFocal,
  formatIso,
  formatNumber,
  formatShutter,
  type GenerationMetadata,
  type ImageMetadata,
  loadImageMetadata,
  type MetadataText,
  meteringModeLabel,
  orientationLabel,
  resolutionUnitLabel,
  supportsMetadata,
  type VrcMetadata,
  whiteBalanceLabel,
} from '../../lib/exif';
import { Button } from '../ui/button';

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: ImageMetadata | null };

const recordGroupLabels = [
  ['image', '画像'],
  ['exposure', '撮影'],
  ['gps', '位置情報'],
  ['other', 'その他'],
] as const;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function polar(cx: number, cy: number, radius: number, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(radians),
    y: cy + radius * Math.sin(radians),
  };
}

function ApertureGraphic({ fNumber }: { fNumber?: number }) {
  const valid = fNumber !== undefined && fNumber > 0;
  const opening = valid ? clamp((1.4 / fNumber) ** 0.55, 0.18, 0.94) : 0;
  const radius = 27 * opening;
  const points = Array.from({ length: 6 }, (_, index) => {
    const angle = index * 60 - 90;
    return polar(40, 40, radius, angle);
  });
  return (
    <svg viewBox="0 0 80 80" aria-hidden="true">
      <circle
        cx="40"
        cy="40"
        r="34"
        fill="none"
        stroke="var(--exif-rule)"
        strokeWidth="1.5"
      />
      {valid ? (
        <>
          <polygon
            points={points
              .map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`)
              .join(' ')}
            fill="var(--exif-accent-soft)"
            stroke="var(--exif-accent)"
            strokeWidth="1.5"
          />
          {points.map((point, index) => {
            const outer = polar(40, 40, 34, index * 60 - 20);
            return (
              <line
                key={`${point.x.toFixed(1)}-${point.y.toFixed(1)}`}
                x1={point.x}
                y1={point.y}
                x2={outer.x}
                y2={outer.y}
                stroke="var(--exif-rule)"
                strokeWidth="1"
              />
            );
          })}
        </>
      ) : (
        <circle
          cx="40"
          cy="40"
          r="17"
          fill="none"
          stroke="var(--exif-rule)"
          strokeDasharray="3 4"
        />
      )}
    </svg>
  );
}

function ShutterGraphic({ seconds }: { seconds?: number }) {
  const start = 150;
  const sweep = 240;
  const valid = seconds !== undefined && seconds > 0;
  const normalized = valid ? clamp((Math.log2(seconds) + 13) / 18, 0, 1) : 0.5;
  const angle = start + normalized * sweep;
  const arcStart = polar(40, 44, 30, start);
  const arcEnd = polar(40, 44, 30, start + sweep);
  const marker = polar(40, 44, 31, angle);
  const markerInner = polar(40, 44, 21, angle);
  const ticks = [150, 190, 230, 270, 310, 350, 390].map((tick) => ({
    tick,
    from: polar(40, 44, 30, tick),
    to: polar(40, 44, 34, tick),
  }));
  return (
    <svg viewBox="0 0 80 80" aria-hidden="true">
      <path
        d={`M ${arcStart.x.toFixed(2)} ${arcStart.y.toFixed(2)} A 30 30 0 1 1 ${arcEnd.x.toFixed(2)} ${arcEnd.y.toFixed(2)}`}
        fill="none"
        stroke="var(--exif-rule)"
        strokeWidth="1.5"
      />
      {ticks.map(({ tick, from, to }) => (
        <line
          key={tick}
          x1={from.x}
          y1={from.y}
          x2={to.x}
          y2={to.y}
          stroke="var(--exif-rule)"
          strokeWidth="1"
        />
      ))}
      <line
        x1={markerInner.x}
        y1={markerInner.y}
        x2={marker.x}
        y2={marker.y}
        stroke="var(--exif-accent)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle
        cx="40"
        cy="44"
        r="3"
        fill={valid ? 'var(--exif-accent)' : 'var(--exif-rule)'}
      />
    </svg>
  );
}

function IsoGraphic({ iso }: { iso?: number }) {
  const valid = iso !== undefined && iso > 0;
  const normalized = valid
    ? clamp(Math.log2(iso / 50) / Math.log2(102400 / 50), 0, 1)
    : 0;
  const active = valid ? clamp(Math.round(normalized * 8), 1, 8) : 0;
  const bars = Array.from({ length: 8 }, (_, index) => {
    const x = 6 + index * 8.7;
    const height = 12 + index * 6;
    return { x, height, y: 66 - height };
  });
  return (
    <svg viewBox="0 0 80 80" aria-hidden="true">
      {bars.map((bar, index) => (
        <rect
          key={bar.x}
          x={bar.x}
          y={bar.y}
          width="5.5"
          height={bar.height}
          rx="1"
          fill={index < active ? 'var(--exif-accent)' : 'var(--exif-rule)'}
          opacity={index < active ? 1 : 0.55}
        />
      ))}
      <line
        x1="4"
        y1="67"
        x2="76"
        y2="67"
        stroke="var(--exif-rule)"
        strokeWidth="1"
      />
    </svg>
  );
}

function BiasGraphic({ ev }: { ev: number }) {
  const value = clamp(ev, -3, 3);
  const x = 80 + (value / 3) * 58;
  const ticks = [-3, -2, -1, 0, 1, 2, 3].map((tick) => ({
    tick,
    x: 80 + (tick / 3) * 58,
  }));
  return (
    <svg viewBox="0 0 160 28" aria-hidden="true">
      <line
        x1="20"
        y1="14"
        x2="140"
        y2="14"
        stroke="var(--exif-rule)"
        strokeWidth="1.5"
      />
      {ticks.map(({ tick, x: tickX }) => (
        <line
          key={tick}
          x1={tickX}
          y1={tick === 0 ? 7 : 10}
          x2={tickX}
          y2={tick === 0 ? 21 : 18}
          stroke="var(--exif-rule)"
          strokeWidth="1"
        />
      ))}
      <circle cx={x} cy="14" r="4" fill="var(--exif-accent)" />
    </svg>
  );
}

function FovGraphic({ degrees }: { degrees?: number }) {
  const half = clamp((degrees ?? 50) / 2, 4, 70);
  const length = 126;
  const apex = { x: 16, y: 32 };
  const upper = polar(apex.x, apex.y, length, -half);
  const lower = polar(apex.x, apex.y, length, half);
  const arcRadius = 96;
  const arcStart = polar(apex.x, apex.y, arcRadius, -half);
  const arcEnd = polar(apex.x, apex.y, arcRadius, half);
  return (
    <svg viewBox="0 0 160 64" aria-hidden="true">
      <polygon
        points={`${apex.x},${apex.y} ${upper.x.toFixed(2)},${upper.y.toFixed(2)} ${lower.x.toFixed(2)},${lower.y.toFixed(2)}`}
        fill="var(--exif-accent-soft)"
      />
      <line
        x1={apex.x}
        y1={apex.y}
        x2={upper.x}
        y2={upper.y}
        stroke="var(--exif-accent)"
        strokeWidth="1.5"
      />
      <line
        x1={apex.x}
        y1={apex.y}
        x2={lower.x}
        y2={lower.y}
        stroke="var(--exif-accent)"
        strokeWidth="1.5"
      />
      <path
        d={`M ${arcStart.x.toFixed(2)} ${arcStart.y.toFixed(2)} A ${arcRadius} ${arcRadius} 0 0 1 ${arcEnd.x.toFixed(2)} ${arcEnd.y.toFixed(2)}`}
        fill="none"
        stroke="var(--exif-accent)"
        strokeWidth="1"
        strokeDasharray="2 3"
      />
      <circle cx={apex.x} cy={apex.y} r="2.5" fill="var(--exif-accent)" />
    </svg>
  );
}

function GpsGraphic({ direction }: { direction?: number }) {
  const arrowAngle = direction ?? 0;
  const arrowHead = polar(40, 38, 15, arrowAngle - 90);
  const arrowTail = polar(40, 38, 15, arrowAngle + 90);
  const arrowLeft = polar(40, 38, 4, arrowAngle - 90);
  const arrowRight = polar(40, 38, 4, arrowAngle + 90);
  return (
    <svg viewBox="0 0 80 80" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="76"
        height="76"
        rx="4"
        fill="var(--exif-surface)"
        stroke="var(--exif-rule)"
        strokeWidth="1"
      />
      {[20, 40, 60].map((position) => (
        <g key={position}>
          <line
            x1={position}
            y1="3"
            x2={position}
            y2="77"
            stroke="var(--exif-rule)"
            strokeWidth="0.75"
            opacity="0.6"
          />
          <line
            x1="3"
            y1={position}
            x2="77"
            y2={position}
            stroke="var(--exif-rule)"
            strokeWidth="0.75"
            opacity="0.6"
          />
        </g>
      ))}
      {direction !== undefined ? (
        <polygon
          points={`${arrowHead.x.toFixed(2)},${arrowHead.y.toFixed(2)} ${arrowLeft.x.toFixed(2)},${arrowLeft.y.toFixed(2)} 40,38 ${arrowRight.x.toFixed(2)},${arrowRight.y.toFixed(2)} ${arrowTail.x.toFixed(2)},${arrowTail.y.toFixed(2)}`}
          fill="var(--exif-accent-soft)"
          stroke="var(--exif-accent)"
          strokeWidth="1"
        />
      ) : null}
      <circle
        cx="40"
        cy="38"
        r="4"
        fill="var(--exif-accent)"
        stroke="var(--exif-bg)"
        strokeWidth="1.5"
      />
      <text
        x="40"
        y="13"
        textAnchor="middle"
        fontSize="8"
        fontFamily="var(--font-mono)"
        fill="var(--exif-muted)"
      >
        N
      </text>
    </svg>
  );
}

function ExifContent({ data }: { data: ExifData }) {
  const camera = data.model || data.make || 'カメラ情報なし';
  const brand =
    data.make && data.make.toUpperCase() !== camera.toUpperCase()
      ? data.make
      : undefined;
  const lens = (() => {
    if (data.lensModel) {
      if (
        data.lensMake &&
        !data.lensModel.toUpperCase().startsWith(data.lensMake.toUpperCase())
      )
        return `${data.lensMake} ${data.lensModel}`;
      return data.lensModel;
    }
    return data.lensMake;
  })();
  const date = formatExifDate(data.dateTimeOriginal);
  const showHero = Boolean(
    data.make || data.model || data.lensModel || data.lensMake || date,
  );
  const hasExposure =
    data.fNumber !== undefined ||
    data.exposureTime !== undefined ||
    data.iso !== undefined;
  const fov = fieldOfViewDegrees(data.focalLength35);
  const hasFocal =
    data.focalLength !== undefined || data.focalLength35 !== undefined;
  const focalMain =
    data.focalLength !== undefined
      ? formatFocal(data.focalLength)
      : formatFocal(data.focalLength35);
  const focalEqual =
    data.focalLength !== undefined &&
    data.focalLength35 !== undefined &&
    Math.abs(data.focalLength - data.focalLength35) < 0.5;
  const focalDetail =
    fov === undefined
      ? ''
      : data.focalLength35 === undefined
        ? ''
        : focalEqual
          ? `（画角 約${Math.round(fov)}°）`
          : data.focalLength === undefined
            ? `（35mm換算・画角 約${Math.round(fov)}°）`
            : `（35mm換算 ${formatFocal(data.focalLength35)}・画角 約${Math.round(fov)}°）`;
  const chips = [
    ['露出プログラム', exposureProgramLabel(data.exposureProgram)],
    ['測光', meteringModeLabel(data.meteringMode)],
    ['ホワイトバランス', whiteBalanceLabel(data.whiteBalance)],
    ['フラッシュ', flashLabel(data.flash)],
    ['露出モード', exposureModeLabel(data.exposureMode)],
    ['色空間', colorSpaceLabel(data.colorSpace)],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));
  const facts: [string, string][] = [];
  if (data.imageWidth && data.imageHeight)
    facts.push(['解像度', `${data.imageWidth} × ${data.imageHeight} px`]);
  const orientation = orientationLabel(data.orientation);
  if (orientation) facts.push(['向き', orientation]);
  if (data.xResolution !== undefined && data.yResolution !== undefined) {
    const unit = resolutionUnitLabel(data.resolutionUnit) ?? '';
    facts.push([
      '解像度密度',
      `${formatNumber(data.xResolution)} × ${formatNumber(data.yResolution)} ${unit === 'インチ' ? 'dpi' : unit === 'センチメートル' ? 'dpcm' : ''}`.trim(),
    ]);
  }
  if (data.software) facts.push(['ソフトウェア', data.software]);
  if (data.artist) facts.push(['作者', data.artist]);
  if (data.copyright) facts.push(['著作権', data.copyright]);
  if (data.bodySerial) facts.push(['ボディシリアル', data.bodySerial]);
  if (data.lensSerial) facts.push(['レンズシリアル', data.lensSerial]);

  const gps = data.gps;
  const hasGps = Boolean(
    gps &&
      (gps.latitude !== undefined ||
        gps.longitude !== undefined ||
        gps.altitude !== undefined),
  );
  const hasCoordinates =
    gps?.latitude !== undefined && gps.longitude !== undefined;
  const coordinates = hasCoordinates
    ? formatCoordinates(gps.latitude as number, gps.longitude as number)
    : undefined;
  const mapURL = hasCoordinates
    ? `https://www.openstreetmap.org/?mlat=${gps.latitude?.toFixed(6)}&mlon=${gps.longitude?.toFixed(6)}#map=15/${gps.latitude?.toFixed(5)}/${gps.longitude?.toFixed(5)}`
    : undefined;
  const groupedRecords = recordGroupLabels
    .map(([group, label]) => ({
      group,
      label,
      records: data.records.filter((record) => record.group === group),
    }))
    .filter((group) => group.records.length > 0);

  return (
    <>
      {showHero && (
        <header className="exif-hero">
          <p className="exif-kicker">{brand ?? 'CAMERA'}</p>
          <h3>{camera}</h3>
          {lens && <p className="exif-lens">{lens}</p>}
          {date && (
            <p className="exif-date">
              <span>{date.date}</span>
              <span className="exif-date-meta">
                {date.weekday} {date.time}
                {data.offsetTimeOriginal ? ` ${data.offsetTimeOriginal}` : ''}
              </span>
            </p>
          )}
        </header>
      )}
      {hasExposure && (
        <section className="exif-block" aria-label="露出">
          <h4>露出</h4>
          <div className="exif-gauges">
            <div className="exif-gauge">
              <span className="exif-gauge-label">絞り</span>
              <ApertureGraphic fNumber={data.fNumber} />
              <span className="exif-gauge-value">
                {formatAperture(data.fNumber)}
              </span>
            </div>
            <div className="exif-gauge">
              <span className="exif-gauge-label">シャッター</span>
              <ShutterGraphic seconds={data.exposureTime} />
              <span className="exif-gauge-value">
                {formatShutter(data.exposureTime)}
              </span>
            </div>
            <div className="exif-gauge">
              <span className="exif-gauge-label">感度</span>
              <IsoGraphic iso={data.iso} />
              <span className="exif-gauge-value">{formatIso(data.iso)}</span>
            </div>
          </div>
        </section>
      )}
      {(data.exposureBias !== undefined || hasFocal) && (
        <section className="exif-block" aria-label="露出補正と焦点距離">
          <div className="exif-extra">
            {data.exposureBias !== undefined && (
              <div className="exif-extra-item">
                <h5>露出補正</h5>
                <BiasGraphic ev={data.exposureBias} />
                <span className="exif-measure">
                  {formatExposureBias(data.exposureBias)}
                </span>
              </div>
            )}
            {hasFocal && (
              <div className="exif-extra-item">
                <h5>焦点距離</h5>
                {fov !== undefined ? (
                  <FovGraphic degrees={fov} />
                ) : (
                  <p className="exif-muted">35mm換算値なし</p>
                )}
                <span className="exif-measure">
                  {focalMain}
                  {focalDetail}
                </span>
              </div>
            )}
          </div>
        </section>
      )}
      {chips.length > 0 && (
        <section className="exif-block" aria-label="撮影設定">
          <ul className="exif-chips">
            {chips.map(([label, value]) => (
              <li className="exif-chip" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      {hasGps && gps && (
        <section className="exif-block" aria-label="位置情報">
          <h4>位置情報</h4>
          <div className="exif-gps">
            <GpsGraphic direction={gps.direction} />
            <div className="exif-gps-body">
              {coordinates && <p className="exif-gps-coords">{coordinates}</p>}
              <p className="exif-gps-meta">
                {gps.altitude !== undefined
                  ? `標高 ${formatAltitude(gps.altitude)}`
                  : '標高なし'}
                {gps.direction !== undefined
                  ? `・方角 ${Math.round(gps.direction)}°`
                  : ''}
                {gps.timestamp ? `・${gps.timestamp} UTC` : ''}
              </p>
              {mapURL && (
                <a href={mapURL} target="_blank" rel="noreferrer">
                  OpenStreetMapで開く
                </a>
              )}
            </div>
          </div>
        </section>
      )}
      {facts.length > 0 && (
        <section className="exif-block" aria-label="画像情報">
          <h4>画像情報</h4>
          <dl className="exif-facts">
            {facts.map(([label, value]) => (
              <div className="exif-fact" key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {groupedRecords.length > 0 && (
        <details className="exif-records">
          <summary>
            すべてのタグ <span className="count">{data.records.length}</span>
          </summary>
          <div className="exif-record-groups">
            {groupedRecords.map((group) => (
              <div className="exif-record-group" key={group.group}>
                <h5>{group.label}</h5>
                <dl>
                  {group.records.map((record) => (
                    <div className="exif-record" key={record.label}>
                      <dt>{record.label}</dt>
                      <dd>{record.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

function WorldGraphic() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle
        cx="24"
        cy="24"
        r="20"
        fill="var(--exif-accent-soft)"
        stroke="var(--exif-accent)"
        strokeWidth="1.5"
      />
      <ellipse
        cx="24"
        cy="24"
        rx="9"
        ry="20"
        fill="none"
        stroke="var(--exif-accent)"
        strokeWidth="1"
        opacity="0.7"
      />
      <line
        x1="4"
        y1="24"
        x2="44"
        y2="24"
        stroke="var(--exif-accent)"
        strokeWidth="1"
        opacity="0.7"
      />
      <line
        x1="5.7"
        y1="16"
        x2="42.3"
        y2="16"
        stroke="var(--exif-accent)"
        strokeWidth="1"
        opacity="0.45"
      />
      <line
        x1="5.7"
        y1="32"
        x2="42.3"
        y2="32"
        stroke="var(--exif-accent)"
        strokeWidth="1"
        opacity="0.45"
      />
    </svg>
  );
}

function vrcDate(raw?: string) {
  if (!raw) return null;
  const match = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/,
  );
  if (!match) return null;
  const parsed = formatExifDate(
    `${match[1]}:${match[2]}:${match[3]} ${match[4]}:${match[5]}${match[6] ? `:${match[6]}` : ''}`,
  );
  if (!parsed) return null;
  const zone = raw.match(/([+-]\d{2}:\d{2}|Z)$/)?.[1];
  return {
    date: parsed.date,
    time: `${parsed.weekday} ${parsed.time}${zone ? ` ${zone}` : ''}`,
  };
}

function initialOf(name: string) {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?';
}

function VrcSection({ vrc }: { vrc: VrcMetadata }) {
  const instance = describeVrcInstance(vrc.instanceId);
  const createdAt = vrcDate(vrc.createdAt);
  const sourceLabel =
    vrc.source === 'both'
      ? 'VRCX + VRChat'
      : vrc.source === 'vrcx'
        ? 'VRCX'
        : 'VRChat';
  const worldName = vrc.worldName ?? 'ワールド情報なし';
  const authorName = vrc.authorName ?? '撮影者不明';
  const worldURL = vrc.worldId
    ? `https://vrchat.com/home/world/${encodeURIComponent(vrc.worldId)}`
    : undefined;
  const authorURL = vrc.authorId
    ? `https://vrchat.com/home/user/${encodeURIComponent(vrc.authorId)}`
    : undefined;
  const seen = new Map<string, number>();
  const players = vrc.players.map((player) => {
    const base = player.id ?? player.displayName ?? 'player';
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return { ...player, key: `${base}-${count}` };
  });
  return (
    <section className="exif-block exif-vrc" aria-label="VRChat情報">
      <div className="exif-section-head">
        <h4>VRChat</h4>
        <span className="exif-badge">{sourceLabel}</span>
      </div>
      <div className="exif-world">
        <div className="exif-world-mark">
          <WorldGraphic />
        </div>
        <div className="exif-world-body">
          <p className="exif-kicker">WORLD</p>
          <h5 className="exif-world-name">{worldName}</h5>
          {vrc.worldId && <p className="exif-mono exif-muted">{vrc.worldId}</p>}
          {worldURL && (
            <a href={worldURL} target="_blank" rel="noreferrer">
              VRChatでワールドを開く
            </a>
          )}
        </div>
      </div>
      {(instance || createdAt || vrc.creatorTool) && (
        <ul className="exif-chips">
          {instance && (
            <li className="exif-chip">
              <span>インスタンス</span>
              <strong>{instance.access}</strong>
            </li>
          )}
          {instance?.groupAccess && (
            <li className="exif-chip">
              <span>グループ</span>
              <strong>{instance.groupAccess}</strong>
            </li>
          )}
          {instance?.region && (
            <li className="exif-chip">
              <span>リージョン</span>
              <strong>{instance.region}</strong>
            </li>
          )}
          {instance?.ageGate && (
            <li className="exif-chip">
              <strong>18歳以上</strong>
            </li>
          )}
          {instance?.canRequestInvite && (
            <li className="exif-chip">
              <strong>招待リクエスト可</strong>
            </li>
          )}
          {createdAt && (
            <li className="exif-chip">
              <span>撮影</span>
              <strong>
                {createdAt.date} {createdAt.time}
              </strong>
            </li>
          )}
          {vrc.creatorTool && !createdAt && (
            <li className="exif-chip">
              <span>ツール</span>
              <strong>{vrc.creatorTool}</strong>
            </li>
          )}
        </ul>
      )}
      <div className="exif-vrc-people">
        <div className="exif-author">
          <span className="exif-avatar" aria-hidden="true">
            {initialOf(authorName)}
          </span>
          <div className="exif-person">
            <span className="exif-kicker">撮影者</span>
            <strong>{authorName}</strong>
            {vrc.authorId && (
              <span className="exif-mono exif-muted">{vrc.authorId}</span>
            )}
          </div>
          {authorURL && (
            <a href={authorURL} target="_blank" rel="noreferrer">
              VRChat
            </a>
          )}
        </div>
        <div className="exif-players">
          <div className="exif-section-head">
            <h5>プレイヤー</h5>
            <span className="count">{players.length}</span>
          </div>
          {players.length === 0 ? (
            <p className="exif-muted">プレイヤー情報なし</p>
          ) : (
            <ul className="exif-player-list">
              {players.map((player) => {
                const name = player.displayName ?? player.id ?? '不明';
                const playerURL = player.id
                  ? `https://vrchat.com/home/user/${encodeURIComponent(player.id)}`
                  : undefined;
                return (
                  <li className="exif-player" key={player.key}>
                    <span
                      className="exif-avatar exif-avatar-small"
                      aria-hidden="true"
                    >
                      {initialOf(name)}
                    </span>
                    <span className="exif-player-name">{name}</span>
                    {playerURL && (
                      <a
                        href={playerURL}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`${name}のプロフィールを開く`}
                      >
                        VRChat
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      {vrc.instanceId && (
        <p className="exif-instance-id exif-mono exif-muted">
          {vrc.instanceId}
        </p>
      )}
    </section>
  );
}

function Meter({
  label,
  value,
  ratio,
}: {
  label: string;
  value: string;
  ratio: number;
}) {
  return (
    <div className="exif-meter">
      <div className="exif-meter-head">
        <span>{label}</span>
        <strong className="exif-mono">{value}</strong>
      </div>
      <div className="exif-meter-track" aria-hidden="true">
        <span style={{ width: `${Math.round(clamp(ratio, 0, 1) * 100)}%` }} />
      </div>
    </div>
  );
}

function SizeGraphic({ width, height }: { width: number; height: number }) {
  let boxWidth = 32;
  let boxHeight = 32;
  if (width >= height) boxHeight = 32 / (width / height);
  else boxWidth = 32 * (width / height);
  boxWidth = Math.max(6, boxWidth);
  boxHeight = Math.max(6, boxHeight);
  return (
    <svg viewBox="0 0 40 36" aria-hidden="true">
      <rect
        x={(40 - boxWidth) / 2}
        y={(36 - boxHeight) / 2}
        width={boxWidth}
        height={boxHeight}
        rx="1"
        fill="var(--exif-accent-soft)"
        stroke="var(--exif-accent)"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function GenerationSection({ generation }: { generation: GenerationMetadata }) {
  const chips: [string, string][] = [];
  if (generation.sampler) chips.push(['Sampler', generation.sampler]);
  if (generation.scheduler) chips.push(['Scheduler', generation.scheduler]);
  if (generation.denoise !== undefined)
    chips.push(['Denoise', formatNumber(generation.denoise)]);
  for (const extra of generation.extras) chips.push([extra.label, extra.value]);
  const models = generation.models.slice(0, 12);
  const hasDims = Boolean(generation.width && generation.height);
  const hasGrid =
    generation.steps !== undefined ||
    generation.cfg !== undefined ||
    generation.seed ||
    hasDims;
  return (
    <section className="exif-block exif-generation" aria-label="生成情報">
      <div className="exif-section-head">
        <h4>生成情報</h4>
        <span className="exif-badge">{generation.label}</span>
      </div>
      {(models.length > 0 || generation.model) && (
        <ul className="exif-models" aria-label="モデル">
          {(models.length > 0 ? models : [generation.model]).map((model) => (
            <li
              className={`exif-model-chip${model === generation.model ? ' is-primary' : ''}`}
              key={model}
            >
              {model}
            </li>
          ))}
          {generation.models.length > models.length && (
            <li className="exif-model-chip exif-muted">
              +{generation.models.length - models.length}
            </li>
          )}
        </ul>
      )}
      {hasGrid && (
        <div className="exif-gen-grid">
          {generation.steps !== undefined && (
            <Meter
              label="Steps"
              value={String(generation.steps)}
              ratio={generation.steps / 100}
            />
          )}
          {generation.cfg !== undefined && (
            <Meter
              label="CFG"
              value={formatNumber(generation.cfg)}
              ratio={generation.cfg / 20}
            />
          )}
          {generation.seed && (
            <div className="exif-gen-fact">
              <span className="exif-kicker">SEED</span>
              <strong className="exif-mono exif-seed">{generation.seed}</strong>
            </div>
          )}
          {hasDims && generation.width && generation.height && (
            <div className="exif-gen-fact">
              <span className="exif-kicker">SIZE</span>
              <div className="exif-size">
                <SizeGraphic
                  width={generation.width}
                  height={generation.height}
                />
                <strong className="exif-mono">
                  {generation.width} × {generation.height}
                </strong>
              </div>
            </div>
          )}
        </div>
      )}
      {chips.length > 0 && (
        <ul className="exif-chips">
          {chips.map(([label, value]) => (
            <li className="exif-chip" key={`${label}:${value}`}>
              <span>{label}</span>
              <strong>{value}</strong>
            </li>
          ))}
        </ul>
      )}
      {generation.prompt && (
        <div className="exif-prompt">
          <h5>プロンプト</h5>
          <p>{generation.prompt}</p>
        </div>
      )}
      {generation.negativePrompt && (
        <details className="exif-negative">
          <summary>ネガティブプロンプト</summary>
          <p>{generation.negativePrompt}</p>
        </details>
      )}
      {generation.nodes && generation.nodes.total > 0 && (
        <div className="exif-pipeline">
          <div className="exif-section-head">
            <h5>ノード構成</h5>
            <span className="count">
              {generation.nodes.total} ノード · {generation.nodes.types.length}{' '}
              種類
            </span>
          </div>
          <ul className="exif-node-list" aria-label="使用ノード">
            {generation.nodes.types.slice(0, 40).map((type) => (
              <li className="exif-node" key={type}>
                {type}
              </li>
            ))}
            {generation.nodes.types.length > 40 && (
              <li className="exif-node exif-muted">
                +{generation.nodes.types.length - 40}
              </li>
            )}
          </ul>
        </div>
      )}
      {generation.raw.length > 0 && (
        <details className="exif-raw">
          <summary>
            埋め込みデータ{' '}
            <span className="count">{generation.raw.length}</span>
          </summary>
          {generation.raw.map((item) => (
            <div className="exif-raw-item" key={item.label}>
              <h6>{item.label}</h6>
              <pre>{item.text}</pre>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function TextRecordsSection({ text }: { text: MetadataText[] }) {
  return (
    <details className="exif-records exif-text-records">
      <summary>
        その他の埋め込みテキスト <span className="count">{text.length}</span>
      </summary>
      <div className="exif-record-groups">
        {text.map((item) => (
          <div className="exif-record-group" key={item.keyword}>
            <h5>{item.keyword}</h5>
            <p className="exif-text-value">{item.text}</p>
          </div>
        ))}
      </div>
    </details>
  );
}

function hasExifDetails(data: ExifData | null) {
  if (!data) return false;
  return Boolean(
    data.make ||
      data.model ||
      data.lensMake ||
      data.lensModel ||
      data.dateTimeOriginal ||
      data.software ||
      data.artist ||
      data.copyright ||
      data.exposureTime !== undefined ||
      data.fNumber !== undefined ||
      data.iso !== undefined ||
      data.focalLength !== undefined ||
      data.focalLength35 !== undefined ||
      data.gps ||
      data.imageWidth ||
      data.imageHeight ||
      data.orientation !== undefined ||
      data.records.length > 0,
  );
}

function hasImageMetadata(data: ImageMetadata) {
  return Boolean(
    hasExifDetails(data.exif) ||
      data.vrc ||
      data.generation ||
      data.text.length > 0,
  );
}

function MetadataContent({ data }: { data: ImageMetadata }) {
  return (
    <div className="exif-viewer">
      {data.vrc && <VrcSection vrc={data.vrc} />}
      {data.generation && <GenerationSection generation={data.generation} />}
      {data.exif && hasExifDetails(data.exif) && (
        <ExifContent data={data.exif} />
      )}
      {data.text.length > 0 && <TextRecordsSection text={data.text} />}
    </div>
  );
}

export function ExifViewer({ asset }: { asset: Asset }) {
  const supported = supportsMetadata(asset.mime_type);
  const [state, setState] = useState<LoadState>(() =>
    supported ? { status: 'loading' } : { status: 'ready', data: null },
  );
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry explicitly restarts the load.
  useEffect(() => {
    if (!supported) {
      setState({ status: 'ready', data: null });
      return;
    }
    const controller = new AbortController();
    setState({ status: 'loading' });
    loadImageMetadata(asset.asset_id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ status: 'ready', data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' });
      });
    return () => controller.abort();
  }, [asset.asset_id, supported, attempt]);

  if (state.status === 'loading')
    return (
      <div className="exif-viewer exif-state" role="status" aria-busy="true">
        <span className="exif-loading-rule" aria-hidden="true" />
        <p>メタデータを読み込み中…</p>
      </div>
    );
  if (state.status === 'error')
    return (
      <div className="exif-viewer exif-state" role="alert">
        <p>メタデータを読み込めませんでした。</p>
        <Button
          variant="outline"
          type="button"
          onClick={() => setAttempt((value) => value + 1)}
        >
          再試行
        </Button>
      </div>
    );
  if (!state.data || !hasImageMetadata(state.data))
    return (
      <div className="exif-viewer exif-state">
        <p className="exif-empty-title">
          EXIF・メタデータは見つかりませんでした
        </p>
        <p className="exif-muted">
          {supported
            ? 'この画像には撮影情報や埋め込みメタデータが含まれていないか、読み取れる項目がありません。'
            : 'この形式の画像はメタデータの表示に対応していません。'}
        </p>
      </div>
    );
  return <MetadataContent data={state.data} />;
}
