/**
 * The atlas reuses the collector's design tokens instead of copying them, so a
 * palette change in src/renderer/index.css reaches this page too. Only the
 * `:root` block is lifted; the layout rules below are the atlas's own.
 */

export function extractRootTokens(css) {
  if (typeof css !== 'string') throw new TypeError('MISSING_DESIGN_TOKENS: index.css 必须是字符串');
  const start = css.indexOf(':root {');
  if (start === -1) throw new Error('MISSING_DESIGN_TOKENS: src/renderer/index.css 里找不到 :root 令牌块');
  const end = css.indexOf('}', start);
  if (end === -1) throw new Error('MISSING_DESIGN_TOKENS: :root 令牌块没有闭合');
  const block = css.slice(start, end + 1);
  // font-family / color / background on :root belong to the Electron shell.
  return block
    .split('\n')
    .filter((line) => !/^\s*(font-family|color|background):/u.test(line))
    .join('\n');
}

const LAYOUT = `
* { box-sizing: border-box; }
body {
  margin: 0; padding: 0 0 64px;
  font-family: var(--font-sans);
  color: var(--sand-800); background: var(--sand-50);
  font-size: 14px; line-height: 1.55;
}
a { color: var(--pine-700); }
code, .mono { font-family: var(--font-mono); font-size: 12px; }
h1, h2, h3, p, ul, ol { margin: 0; }

.page { max-width: 1360px; margin: 0 auto; padding: 0 28px; }
header.masthead { padding: 26px 0 18px; border-bottom: 1px solid var(--sand-200); margin-bottom: 22px; }
.eyebrow { color: var(--sand-600); font: 600 10px var(--font-mono); letter-spacing: .14em; text-transform: uppercase; }
h1 { margin-top: 6px; font: 700 26px var(--font-display); letter-spacing: -.02em; }
.masthead p.lede { margin-top: 8px; max-width: 76ch; color: var(--sand-700); }
.meta { margin-top: 12px; display: flex; flex-wrap: wrap; gap: 6px 14px; color: var(--sand-600); font: 400 11px var(--font-mono); }
.boundary { margin-top: 12px; display: inline-block; padding: 5px 10px; border: 1px solid var(--sand-300); border-left: 3px solid var(--pine-600); border-radius: 6px; background: var(--pine-50); color: var(--pine-800); font-size: 12px; }

nav.jump { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 24px; }
nav.jump a { padding: 4px 11px; border: 1px solid var(--sand-300); border-radius: 999px; background: #fff; color: var(--sand-700); text-decoration: none; font-size: 12px; }
nav.jump a:hover { border-color: var(--pine-600); color: var(--pine-700); }

section { margin-bottom: 34px; scroll-margin-top: 16px; }
section > h2 { font: 650 17px var(--font-display); letter-spacing: -.01em; }
section > p.note { margin-top: 5px; max-width: 88ch; color: var(--sand-600); font-size: 12.5px; }

.gap-cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-top: 14px; }
.gap-card { padding: 16px 17px 15px; border: 1px solid var(--sand-200); border-radius: 14px; background: #fff; box-shadow: 0 3px 14px rgba(46,42,35,.04); }
.gap-card h3 { font: 650 13px var(--font-display); color: var(--sand-700); }
.gap-figure { margin-top: 9px; display: flex; align-items: baseline; gap: 6px; font-family: var(--font-display); }
.gap-done { font-size: 34px; font-weight: 700; line-height: 1; }
.gap-total { font-size: 17px; color: var(--sand-600); }
.gap-card.empty .gap-done { color: var(--amber-700); }
.gap-card.partial .gap-done { color: var(--amber-700); }
.gap-card.complete .gap-done { color: var(--pine-700); }
.gap-bar { position: relative; height: 12px; margin-top: 12px; border: 1px solid var(--sand-300); border-radius: 4px; overflow: hidden;
  background-image: repeating-linear-gradient(135deg, var(--amber-100) 0 7px, #fff 7px 14px); }
.gap-bar i { position: absolute; inset: 0 auto 0 0; display: block; background: var(--pine-600); }
.gap-remaining { margin-top: 9px; color: var(--amber-700); font-size: 12px; font-weight: 650; }
.gap-detail { margin-top: 7px; color: var(--sand-600); font-size: 11.5px; }

table { width: 100%; border-collapse: collapse; margin-top: 12px; background: #fff; border: 1px solid var(--sand-200); border-radius: 12px; overflow: hidden; }
th, td { padding: 7px 10px; text-align: left; vertical-align: top; border-bottom: 1px solid var(--sand-200); font-size: 12.5px; }
th { background: var(--sand-100); color: var(--sand-700); font: 650 11px var(--font-mono); letter-spacing: .04em; white-space: nowrap; }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: var(--sand-50); }

.tag { display: inline-block; padding: 1px 7px; border-radius: 999px; font: 650 10.5px var(--font-mono); white-space: nowrap; }
.tag.yes { background: var(--pine-100); color: var(--pine-800); }
.tag.no { background: var(--red-100); color: var(--red-700); }
.tag.unknown { background: var(--amber-100); color: var(--amber-700); }
.tag.plain { background: var(--sand-100); color: var(--sand-700); }
.undeclared { color: var(--amber-700); font-weight: 650; }
.anchors { color: var(--sand-600); }

.matrix-legend { display: flex; flex-wrap: wrap; gap: 8px 18px; margin-top: 12px; font-size: 12px; }
.matrix-legend span { display: inline-flex; align-items: center; gap: 6px; }
.swatch { width: 15px; height: 15px; border: 1px solid var(--sand-300); border-radius: 3px; display: inline-block; }
.swatch.yes { background: var(--pine-600); }
.swatch.no { background: #d8b1ac; }
.swatch.unknown { background-image: repeating-linear-gradient(135deg, var(--amber-100) 0 5px, #fff 5px 10px); }
.swatch.self { background: var(--sand-200); }

.matrix-wrap { margin-top: 12px; overflow: auto; border: 1px solid var(--sand-200); border-radius: 12px; background: #fff; }
table.matrix { width: auto; border: 0; margin: 0; border-radius: 0; }
table.matrix th, table.matrix td { padding: 0; border: 0; }
table.matrix th.rowhead { padding: 2px 8px; font: 500 11px var(--font-mono); background: #fff; color: var(--sand-700); white-space: nowrap; border-right: 1px solid var(--sand-200); }
table.matrix th.colhead { width: 22px; height: 74px; background: #fff; border-bottom: 1px solid var(--sand-200); }
table.matrix th.colhead span { display: block; transform: rotate(180deg); writing-mode: vertical-rl; font: 500 10px var(--font-mono); color: var(--sand-600); }
table.matrix th.corner { background: #fff; border-right: 1px solid var(--sand-200); border-bottom: 1px solid var(--sand-200); }
table.matrix td.cell { width: 22px; height: 22px; text-align: center; font: 650 11px var(--font-mono); border-right: 1px solid var(--sand-100); border-bottom: 1px solid var(--sand-100); }
td.cell.yes { background: var(--pine-600); color: #fff; }
td.cell.no { background: #d8b1ac; color: var(--red-700); }
td.cell.unknown { background-image: repeating-linear-gradient(135deg, var(--amber-100) 0 5px, #fff 5px 10px); color: var(--amber-700); }
td.cell.self { background: var(--sand-200); color: var(--sand-600); }

.campaign { margin-top: 14px; border: 1px solid var(--sand-200); border-radius: 14px; background: #fff; overflow: hidden; }
.campaign > header { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; padding: 12px 16px; border-bottom: 1px solid var(--sand-200); background: var(--sand-100); }
.campaign h3 { font: 650 14px var(--font-display); }
.campaign .score { font: 650 12px var(--font-mono); }
.campaign .score.blocked { color: var(--amber-700); }
.campaign .score.ready { color: var(--pine-700); }
.campaign ol { margin: 0; padding: 10px 16px 14px 16px; list-style: none; counter-reset: step; }
.campaign li { display: grid; grid-template-columns: 26px 250px 1fr; gap: 10px; align-items: baseline; padding: 4px 0; border-bottom: 1px dashed var(--sand-200); }
.campaign li:last-child { border-bottom: 0; }
.campaign li .idx { color: var(--sand-600); font: 500 11px var(--font-mono); }
.campaign li .oid { font: 600 12px var(--font-mono); }
.campaign li.missing .oid { color: var(--amber-700); text-decoration: underline wavy var(--amber-500) 1px; text-underline-offset: 3px; }
.campaign li .step-note { color: var(--sand-600); font-size: 12px; }
.campaign li .step-note b { color: var(--amber-700); font-weight: 650; }

.fixture-panel { margin-top: 12px; border: 1px solid var(--sand-200); border-radius: 14px; background: #fff; padding: 15px 16px; }
.fixture-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 7px 0; border-bottom: 1px dashed var(--sand-200); }
.fixture-row:last-of-type { border-bottom: 0; }
.fixture-row button { padding: 4px 12px; border: 1px solid var(--pine-600); border-radius: 8px; background: var(--pine-700); color: #f0f6f2; font: 650 12px var(--font-sans); cursor: pointer; }
.fixture-row button:disabled { opacity: .5; cursor: default; }
.fixture-out { margin-top: 10px; padding: 11px 12px; border: 1px solid var(--sand-200); border-radius: 10px; background: var(--sand-50); font: 12px/1.5 var(--font-mono); white-space: pre-wrap; word-break: break-word; }
.drift { margin-top: 11px; padding: 11px 13px; border: 1px solid var(--sand-300); border-left: 3px solid var(--amber-500); border-radius: 8px; background: var(--amber-100); color: var(--amber-700); font-size: 12.5px; }
.drift ul { margin: 6px 0 0; padding-left: 18px; }
.empty-state { margin-top: 12px; padding: 22px; border: 1px dashed var(--sand-300); border-radius: 12px; background: repeating-linear-gradient(135deg, var(--sand-100) 0 8px, var(--sand-50) 8px 16px); color: var(--sand-600); font-size: 12.5px; }
`;

export function atlasStylesheet(indexCss) {
  return `${extractRootTokens(indexCss)}\n${LAYOUT}`;
}
