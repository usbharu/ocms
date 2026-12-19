import cytoscape, { type Core, type Layouts } from 'cytoscape';
import cola from 'cytoscape-cola';
import { useEffect, useRef, useState } from 'react';
import { useResolvedTheme } from '../../lib/theme';
import { Button } from '../ui/button';
import type { Tag, TagData } from './TagsPage';

cytoscape.use(cola);

type GraphColors = {
  paper2: string;
  paper3: string;
  ink2: string;
  ruleStrong: string;
  brand: string;
  body: string;
};

// Cytoscape draws to canvas and cannot resolve CSS custom properties. Read the
// resolved design tokens through a canvas so the graph follows both the system
// preference and an explicit theme choice.
function readGraphColors(): GraphColors {
  const token = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const color = (name: string) => {
    const raw = token(name);
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return raw;
    context.fillStyle = raw;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return a === 255
      ? `rgb(${r}, ${g}, ${b})`
      : `rgba(${r}, ${g}, ${b}, ${a / 255})`;
  };
  return {
    paper2: color('--color-paper-2'),
    paper3: color('--color-paper-3'),
    ink2: color('--color-ink-2'),
    ruleStrong: color('--color-rule-strong'),
    brand: color('--color-brand'),
    body: token('--font-body'),
  };
}

function graphStyle(colors: GraphColors): cytoscape.StylesheetJsonBlock[] {
  return [
    {
      selector: 'node',
      style: {
        width: 'data(diameter)',
        height: 'data(diameter)',
        label: 'data(label)',
        'background-color': colors.paper3,
        'border-color': colors.ruleStrong,
        'border-width': 1,
        color: colors.ink2,
        'font-family': colors.body,
        'font-size': 12,
        'min-zoomed-font-size': 8,
        'text-wrap': 'wrap',
        'text-valign': 'bottom',
        'text-margin-y': 8,
        'text-max-width': '120px',
        'text-background-color': colors.paper2,
        'text-background-opacity': 0.86,
        'text-background-padding': '3px',
      },
    },
    {
      selector: 'edge',
      style: {
        width: 'data(weight)',
        'line-color': colors.ruleStrong,
        'curve-style': 'bezier',
        opacity: 0.4,
      },
    },
    {
      selector: 'node[icon]',
      style: {
        'background-image': 'data(icon)',
        'background-fit': 'cover',
        'background-image-opacity': 1,
        'background-color': colors.paper3,
      },
    },
    { selector: '.dimmed', style: { opacity: 0.12 } },
    {
      selector: 'node.highlighted',
      style: {
        label: 'data(name)',
        opacity: 1,
        'min-zoomed-font-size': 0,
        'font-weight': 'bold',
        'z-index': 999,
      },
    },
    {
      selector: ':selected',
      style: {
        'background-color': colors.brand,
        'border-color': colors.brand,
        'border-width': 3,
      },
    },
  ];
}

export default function TagGraph({
  data,
  label,
  tags,
  selected,
  onSelect,
}: {
  data: TagData;
  label: string;
  tags: Tag[];
  selected: string;
  onSelect: (name: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const graph = useRef<Core | null>(null);
  const fitZoom = useRef(1);
  const rearrange = useRef<(() => void) | null>(null);
  const [arranging, setArranging] = useState(false);
  const toggleMotion = useRef<(() => void) | null>(null);
  const [moving, setMoving] = useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [zoom, setZoom] = useState(100);
  const resolvedTheme = useResolvedTheme();
  const graphTags = tags;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  useEffect(() => {
    if (!container.current) return;
    const ids = new Map(graphTags.map((tag, i) => [tag.name, `tag-${i}`]));
    const max = Math.max(1, ...graphTags.map((tag) => tag.asset_count));
    const cy = cytoscape({
      container: container.current,
      elements: [
        ...graphTags.map((tag) => ({
          data: {
            id: ids.get(tag.name),
            name: tag.name,
            label: `${Array.from(tag.name).length > 14 ? `${Array.from(tag.name).slice(0, 14).join('')}…` : tag.name}`,
            diameter: tag.icon_asset_id
              ? 24 + 36 * Math.sqrt(tag.asset_count / max)
              : 8 + 50 * Math.sqrt(tag.asset_count / max),
            ...(tag.icon_asset_id
              ? {
                  icon: `/api/v1/assets/${tag.icon_asset_id}/preview?face=1`,
                }
              : {}),
          },
        })),
        ...data.links
          .filter((link) => ids.has(link.source) && ids.has(link.target))
          .map((link, i) => ({
            data: {
              id: `edge-${i}`,
              source: ids.get(link.source),
              target: ids.get(link.target),
              weight: Math.min(2, 0.5 + Math.log2(1 + link.asset_count) / 4),
            },
          })),
      ],
      style: graphStyle(readGraphColors()),
      layout: { name: 'circle', fit: false, spacingFactor: 1.8 },
      minZoom: 0.1,
      maxZoom: 4,
      wheelSensitivity: 0.3,
    });
    graph.current = cy;
    const fitGraph = () => {
      cy.resize();
      cy.fit(undefined, 45);
      fitZoom.current = cy.zoom();
      setZoom(100);
    };
    fitGraph();
    let layout: Layouts | null = null;
    let generation = 0;
    let motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setMoving(motion);
    let fitAfterLayout = true;
    let fitting = false;
    const preserveViewport = () => {
      if (!fitting) fitAfterLayout = false;
    };
    cy.on('zoom pan', preserveViewport);
    const runLayout = (fitWhenDone: boolean, live = false) => {
      const version = ++generation;
      layout?.stop();
      fitAfterLayout = fitWhenDone;
      setArranging(!live);
      const options = {
        name: 'cola',
        animate: motion,
        infinite: false,
        centerGraph: !live,
        refresh: 2,
        maxSimulationTime: live ? 3000 : 2400,
        fit: false,
        randomize: fitWhenDone,
        avoidOverlap: true,
        handleDisconnected: true,
        nodeDimensionsIncludeLabels: true,
        nodeSpacing: () => 28,
        edgeLength: 180,
        convergenceThreshold: 0.01,
        stop: () => {
          if (version !== generation) return;
          setArranging(false);
          if (fitAfterLayout) {
            fitting = true;
            fitGraph();
            fitting = false;
          }
        },
      };
      layout = cy.layout(options);
      layout.run();
    };
    rearrange.current = () => runLayout(true);
    runLayout(true);
    toggleMotion.current = () => {
      motion = !motion;
      setMoving(motion);
      if (motion) runLayout(false, true);
      else {
        ++generation;
        layout?.stop();
        setArranging(false);
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        ++generation;
        layout?.stop();
        setArranging(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    const updateHighlightedLabels = () => {
      cy.nodes('.highlighted').style({
        'font-size': `${Math.max(12, 16 / cy.zoom())}px`,
        'text-max-width': `${Math.max(120, 240 / cy.zoom())}px`,
      });
    };
    cy.on('mouseover', 'node', (event) => {
      event.target.addClass('highlighted');
      updateHighlightedLabels();
    });
    cy.on('mouseout', 'node', (event) => {
      if (!event.target.selected()) {
        event.target.removeClass('highlighted');
        event.target.removeStyle('font-size text-max-width');
      }
    });
    cy.on('tap', 'node', (event) => {
      const name = event.target.data('name');
      onSelectRef.current(selectedRef.current === name ? '' : name);
    });
    cy.on('tap', (event) => {
      if (event.target === cy) onSelectRef.current('');
    });
    cy.on('zoom', () => {
      setZoom(Math.round((cy.zoom() / fitZoom.current) * 100));
      updateHighlightedLabels();
    });
    cy.on('select', 'node', updateHighlightedLabels);
    cy.on('dragfree', 'node', () => {
      if (motion && !document.hidden) runLayout(false, true);
    });
    const observer = new ResizeObserver(() => {
      fitting = true;
      fitGraph();
      fitting = false;
    });
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      toggleMotion.current = null;
      ++generation;
      layout?.stop();
      rearrange.current = null;
      graph.current = null;
      cy.destroy();
    };
  }, [data, graphTags]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Re-read the resolved design tokens when the theme changes.
  useEffect(() => {
    const cy = graph.current;
    if (!cy) return;
    cy.style(graphStyle(readGraphColors()));
  }, [resolvedTheme]);
  useEffect(() => {
    const cy = graph.current;
    if (!cy) return;
    cy.nodes().removeStyle('font-size text-max-width');
    cy.elements().removeClass('dimmed highlighted');
    cy.nodes().unselect();
    if (!selected) return;
    const node = cy.nodes().filter((item) => item.data('name') === selected);
    node.addClass('highlighted').select();
    cy.elements().difference(node.closedNeighborhood()).addClass('dimmed');
    const viewport = {
      center: { eles: node },
      zoom: Math.max(cy.zoom(), 0.85),
    };
    cy.stop();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cy.center(node);
      cy.zoom(viewport.zoom);
    } else {
      cy.animate(viewport, { duration: 250 });
    }
  }, [selected]);
  function changeZoom(factor: number) {
    const cy = graph.current;
    cy?.stop();
    if (cy)
      cy.zoom({
        level: Math.min(
          cy.maxZoom(),
          Math.max(cy.minZoom(), cy.zoom() * factor),
        ),
        renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
      });
  }
  return (
    <>
      <div className="tag-graph-toolbar">
        <span>線：同じファイルに付いた{label}</span>
        <Button
          variant="ghost"
          onClick={() => rearrange.current?.()}
          disabled={arranging}
        >
          再配置
        </Button>
        <Button
          variant="ghost"
          onClick={() => toggleMotion.current?.()}
          disabled={arranging}
        >
          {moving ? '動きを停止' : '動きを再開'}
        </Button>
        <fieldset className="tag-controls" aria-label="グラフの拡大率">
          <Button
            variant="ghost"
            onClick={() => changeZoom(1 / 1.5)}
            aria-label="縮小"
          >
            −
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              const cy = graph.current;
              if (cy) {
                cy.stop();
                cy.fit(undefined, 45);
                fitZoom.current = cy.zoom();
                setZoom(100);
              }
            }}
            aria-label="全体を表示"
          >
            {zoom}%
          </Button>
          <Button
            variant="ghost"
            onClick={() => changeZoom(1.5)}
            aria-label="拡大"
          >
            ＋
          </Button>
        </fieldset>
      </div>
      <div
        ref={container}
        className="tag-graph"
        role="img"
        aria-busy={arranging}
        aria-label={`${label}の関係グラフ：${tags.length}${label}、${data.links.length}本の線`}
      />
    </>
  );
}
