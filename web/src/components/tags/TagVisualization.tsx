import cloud from 'd3-cloud';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../ui/button';
import { NativeSelect } from '../ui/native-select';
import type { Tag, TagData } from './TagsPage';

const TagGraph = lazy(() => import('./TagGraph'));

type Word = cloud.Word & { text: string; count: number };

function WordCloud({
  tags,
  label,
  onOpen,
}: {
  tags: Tag[];
  label: string;
  onOpen: (name: string) => void;
}) {
  const container = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ width: 0, height: 440 });
  const [words, setWords] = useState<Word[]>([]);
  const [complete, setComplete] = useState(false);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: Math.floor(entry.contentRect.width),
        height: Math.floor(entry.contentRect.height),
      }),
    );
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!size.width) return;
    setComplete(false);
    setWords([]);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    const family =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--font-body')
        .trim() || 'sans-serif';
    context.font = `100px ${family}`;
    const max = Math.max(1, ...tags.map((tag) => tag.asset_count));
    const layout = cloud<Word>()
      .size([size.width, size.height])
      .words(tags.map((tag) => ({ text: tag.name, count: tag.asset_count })))
      .padding(5)
      .rotate(0)
      .font(family)
      .fontSize((word) =>
        Math.min(
          16 + 48 * Math.sqrt(word.count / max),
          ((size.width - 32) /
            Math.max(1, context.measureText(word.text).width)) *
            100,
        ),
      )
      .timeInterval(12)
      .on('end', (placed) => {
        setWords(placed);
        setComplete(true);
      });
    layout.start();
    return () => {
      layout.stop();
    };
  }, [size, tags]);
  return (
    <>
      <section
        className={`tag-cloud${tags.length <= 2 ? ' is-sparse' : ''}`}
        ref={container}
        aria-label={`${label}のワードクラウド`}
        aria-busy={!complete}
      >
        <svg
          width={size.width}
          height={size.height}
          aria-label={`ファイル件数に応じた${label}の配置`}
        >
          <g transform={`translate(${size.width / 2},${size.height / 2})`}>
            {words.map((word) => (
              // biome-ignore lint/a11y/useSemanticElements: SVG text needs button semantics for keyboard activation.
              <text
                key={word.text}
                role="button"
                tabIndex={0}
                textAnchor="middle"
                transform={`translate(${word.x},${word.y})`}
                style={{ fontSize: word.size, fontFamily: 'var(--font-body)' }}
                aria-label={`${word.text}：${word.count}件`}
                onClick={() => onOpen(word.text)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onOpen(word.text);
                  }
                }}
              >
                <title>
                  {word.text}：{word.count}件
                </title>
                {word.text}
              </text>
            ))}
          </g>
        </svg>
      </section>
      {complete && words.length < tags.length && (
        <p className="tag-hint">
          配置できなかった{label}は一覧から確認できます。
        </p>
      )}
    </>
  );
}

export default function TagVisualization({
  data,
  label = 'タグ',
  view,
  onOpen,
}: {
  data: TagData;
  label?: string;
  view: 'cloud' | 'graph';
  onOpen: (name: string) => void;
}) {
  const [selected, setSelected] = useState('');
  // The API selects graph nodes by backlink count and C collation. Mirror that
  // here even when the list itself is ordered by Asset addition.
  const graphTags = useMemo(
    () =>
      [...data.tags]
        .sort(
          (a, b) =>
            b.asset_count - a.asset_count ||
            (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
        )
        .slice(0, 60),
    [data.tags],
  );
  const tags = view === 'graph' ? graphTags : data.tags;
  const active = tags.find((tag) => tag.name === selected);
  const neighbors = data.links.filter(
    (link) => link.source === selected || link.target === selected,
  ).length;
  return (
    <>
      {view === 'cloud' ? (
        <WordCloud label={label} tags={data.tags} onOpen={onOpen} />
      ) : (
        <Suspense
          fallback={
            <div className="empty" role="status">
              読み込み中…
            </div>
          }
        >
          <TagGraph
            data={data}
            label={label}
            tags={tags}
            selected={selected}
            onSelect={setSelected}
          />
        </Suspense>
      )}
      <div className="tag-selection">
        <NativeSelect
          aria-label={`${label}を選択`}
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          <option value="">{label}を選択</option>
          {tags.map((tag) => (
            <option key={tag.name} value={tag.name}>
              {tag.name}：{tag.asset_count}件
            </option>
          ))}
        </NativeSelect>
        {active && (
          <span aria-live="polite">
            {active.asset_count}件のファイル
            {view === 'graph' ? `、関連${label} ${neighbors}件` : ''}
          </span>
        )}
        {active && (
          <Button variant="ghost" onClick={() => setSelected('')}>
            選択を解除
          </Button>
        )}
        <Button disabled={!active} onClick={() => onOpen(selected)}>
          ファイルを表示
        </Button>
      </div>
      {view === 'graph' && data.tags.length > 60 && (
        <p className="tag-hint">
          グラフは被リンク数の上位60{label}
          を表示しています。検索で絞り込めます。
        </p>
      )}
    </>
  );
}
