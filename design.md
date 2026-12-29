# Design: OCMS

The locked system for the OCMS media library. Every screen reads it; change it on purpose.

## System
- Genre: modern-minimal
- Shape of the first page: app screen, not a marketing page
- Theme: brand (the nested-diamond mark and the green primary, read from `web/public/icons/icon-192.png` and `web/src/style.css`)
- Axes: system light/dark (with an explicit light/dark override) / grotesk-sans / chromatic-green · posture: restrained
- Idea: an archive workbench where every file is a numbered frame on a contact sheet and the representative face is the character's frame.

## Tokens
`web/src/tokens.css` is the source of truth. Colour roles are declared once with
`light-dark()` so the same token names resolve for the system preference and for
an explicit theme choice. The roles:
```css
:root {
  --color-paper: oklch(96.8% 0.008 150); --color-paper-2: oklch(99% 0.004 150); --color-paper-3: oklch(93% 0.012 150);
  --color-ink: oklch(23% 0.022 158); --color-ink-2: oklch(35% 0.018 158); --color-muted: oklch(48% 0.016 158); --color-rule: oklch(86% 0.014 150);
  --color-brand: #15803d; --color-brand-ink: #ffffff; --color-favorite: #eab308; --color-focus: oklch(42% 0.13 155);
  --font-body: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Yu Gothic", "Noto Sans JP", system-ui, sans-serif;
  --font-mono: "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace;
  --radius-control: 4px; --radius-panel: 6px; --radius-frame: 2px; --rule-hair: 1px; --shadow-card: none;
}
```
The spacing scale (4px), the fixed app type scale, the easings and the durations are in the same file.

## Controls
- Primary: brand `#15803d`, white text, 4px radius, 36px high; 32px in toolbars, 40px for the query line.
- Secondary: outline on `--color-rule-strong`, same height; text links for tertiary actions.
- Fields: 1px `--color-input` (the muted ink, 3:1), paper-2 fill, 4px radius; focus is an inset outline.
- One filled primary recipe; the star is a state (ink seal, yellow glyph), not an action.

## Motion
- Character: calm. One 1.2s loading rule on a busy collection; hover and press at 120ms on background, colour and transform only.
- No entrance reveals. Under reduced motion the loading rule is a still bar.

## Theme
The product follows `prefers-color-scheme` by default. The header switch offers
system / light / dark; the choice is stored in `localStorage` under `ocms.theme`
and applied as `data-theme` on `<html>`. The viewer stays dark in both themes.

## Screens
- A single top bar: nested-diamond mark, seven underlined workspace tabs, theme
  switch, upload and logout at the edge. No sidebar.
- Collection screen: query line, kind tabs, rating row, numbered contact sheet (list, grid, detailed grid), inspector panel on the right.
- Detail inspector: preview, metadata, groups, fold-open EXIF/metadata viewer, processing and renditions.
- EXIF/metadata viewer (inside the detail inspector, not the dark file viewer): exposure gauges, focal field-of-view wedge, setting chips, facts, GPS card, VRChat/VRCX world and player card, and ComfyUI/A1111 generation meters and prompt blocks.
- Tags and characters: search, three views (list, word cloud, graph), the face crop carried into list and graph.
- Groups, series and recommendations use the same table, frame and form language.
- Viewer: deep pine ground, framed media, compact control groups; it is the only always-dark surface in the product.

## Exports
`web/src/tokens.css` in this project. Tailwind and shadcn variables are aliased from it in `web/src/style.css`.
