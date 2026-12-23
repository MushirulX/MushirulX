// Draws every card (light and dark) into profile/cards/ and writes README.md.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const here = new URL('./', import.meta.url);
const require = createRequire(import.meta.url);
const cfg = JSON.parse(await readFile(new URL('config.json', here), 'utf8'));

// ---------- helpers ----------
const r2 = (n) => +n.toFixed(2);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => n.toLocaleString('en-US');
const plural = (n, word) => `${fmt(n)} ${word}${n === 1 ? '' : 's'}`;
const niceDate = (iso, year = true) => new Date(`${iso}T00:00:00Z`)
  .toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }), timeZone: 'UTC' });
const range = (a, b) => (a === b ? niceDate(a) : `${niceDate(a, a.slice(0, 4) !== b.slice(0, 4))} - ${niceDate(b)}`);
const CHAR = 0.6; // JetBrains Mono: every glyph is 0.6em wide
const fit = (s, size, max) => Math.min(size, r2(max / (String(s).length * CHAR)));
const linkId = (l) => `link-${l.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

// Seeded, so the same input always gives the same files and the workflow only commits real changes.
function rng(seed) {
  let a = createHash('sha1').update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const fontFiles = Object.fromEntries(await Promise.all([400, 700].map(async (w) =>
  [w, await readFile(require.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${w}-normal.woff2`))])));

// Hidden states. The visible state is the element's own, unanimated style.
const HIDDEN = {
  pop: 'opacity:0;transform:scale(.2)',
  fade: 'opacity:0',
  rise: 'opacity:0;transform:translateY(10px)',
  drop: 'opacity:0;transform:translateY(-70px)',
  flip: 'opacity:0;transform:scaleX(0)',
};
const SHOWN = 'opacity:1;transform:none';

class Card {
  constructor(id, theme, w, h, cycle, title) {
    Object.assign(this, { id, theme, w, h, cycle, title });
    this.c = cfg.colors[theme];
    this.accent = this.c.squares[theme === 'dark' ? 4 : 3];
    this.chars = { 400: new Set(), 700: new Set() };
    this.frames = new Map();
    this.body = [];
    this.defs = [];
  }

  add(...s) { this.body.push(...s); }

  // Class for an element that appears at `at` seconds, holds, and clears at the end of the cycle.
  at(at, type = 'pop', dur = 0.35) {
    at = Math.round(at / 0.05) * 0.05;
    const key = `${type}${Math.round(at * 100)}_${Math.round(dur * 100)}`;
    if (!this.frames.has(key)) {
      const p = (t) => `${r2((t / this.cycle) * 100)}%`;
      const clear = this.cycle - 1.1 + 0.4 * Math.min(1, at / (this.cycle / 2));
      this.frames.set(key, `@keyframes ${key}{0%,${p(at)}{${HIDDEN[type]}}${p(at + dur)},${p(clear)}{${SHOWN}}${p(clear + 0.35)},100%{${HIDDEN[type]}}}.${key}{animation-name:${key}}`);
    }
    return `a ${key}`;
  }

  custom(name, frames) {
    this.frames.set(name, `@keyframes ${name}{${frames}}.${name}{animation-name:${name}}`);
    return `a ${name}`;
  }

  text(s, x, y, size, { fill = this.c.text, bold = false, anchor = 'start', cls = '' } = {}) {
    for (const ch of String(s)) this.chars[bold ? 700 : 400].add(ch);
    return `<text x="${r2(x)}" y="${r2(y)}" font-size="${size}" fill="${fill}"${bold ? ' font-weight="700"' : ''}${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}${cls ? ` class="${cls}"` : ''}>${esc(s)}</text>`;
  }

  sq(x, y, s, fill, cls = '', extra = '') {
    return `<rect x="${r2(x)}" y="${r2(y)}" width="${s}" height="${s}" rx="${r2(s * 0.22)}" fill="${fill}"${cls ? ` class="${cls}"` : ''}${extra}/>`;
  }

  heading(s, x = 32, y = 50) {
    this.add(this.sq(x, y - 17, 18, this.c.squares[3]), this.text(s, x + 32, y, 24, { bold: true }));
  }

  sample() {
    if (!isSample) return;
    this.add(
      `<rect x="${this.w - 176}" y="26" width="148" height="32" rx="6" fill="${this.c.squares[0]}" stroke="${this.c.border}"/>`,
      this.text('Sample data', this.w - 102, 48, 18, { fill: this.c.secondary, anchor: 'middle' }),
    );
  }

  async save() {
    let css = '';
    for (const w of [400, 700]) {
      if (!this.chars[w].size) continue;
      const font = await subsetFont(fontFiles[w], [...this.chars[w]].sort().join(''), { targetFormat: 'woff2' });
      css += `@font-face{font-family:JBM;font-weight:${w};src:url(data:font/woff2;base64,${font.toString('base64')}) format("woff2")}`;
    }
    css += 'text{font-family:JBM,ui-monospace,Menlo,Consolas,monospace;white-space:pre}';
    css += `@media (prefers-reduced-motion:no-preference){.a{transform-box:fill-box;transform-origin:center;animation:${this.cycle}s ease-out infinite}${[...this.frames.values()].join('')}}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-label="${esc(this.title)}"><title>${esc(this.title)}</title><style>${css}</style>`
      + (this.defs.length ? `<defs>${this.defs.join('')}</defs>` : '')
      + `<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="14" fill="${this.c.card}" stroke="${this.c.border}" stroke-width="2"/>`
      + `${this.body.join('')}</svg>\n`;
    await writeFile(new URL(`cards/${this.id}-${this.theme}.svg`, here), svg);
  }
}

// One path for many same-coloured squares: thousands of separate animations would make the page lag.
const squarePath = (cells, s) => {
  const r = r2(s * 0.22), l = r2(s - 2 * r);
  return cells.map(([x, y]) =>
    `M${r2(x + r)} ${r2(y)}h${l}q${r} 0 ${r} ${r}v${l}q0 ${r}-${r} ${r}h-${l}q-${r} 0-${r}-${r}v-${l}q0-${r} ${r}-${r}z`).join('');
};
const groupBy = (items, key) => {
  const m = new Map();
  for (const it of items) {
    const k = key(it);
    if (m.has(k)) m.get(k).push(it); else m.set(k, [it]);
  }
  return m;
};

// ---------- logos ----------
const LINE_ICONS = {
  aws: '<path d="M7 14.5h10a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 7 6.6a4 4 0 0 0 0 7.9z"/><path d="M4 18.5c5 3 11 3 16 0M17.5 18l2.7.3-.5 2.6"/>',
  azure: '<path d="M9.500 3.500h5L21 20.500H11l5-3-4.500-6L7.500 20.500H3z"/>',
  dbt: '<path d="M4 4l8 4 8-4-4 8 4 8-8-4-8 4 4-8z"/><circle cx="12" cy="12" r="1.500"/>',
  linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7.500 10.500v6M7.500 7.300v.1M11.500 16.500v-6M11.500 13a2.500 2.500 0 0 1 5 0v3.500"/>',
  email: '<rect x="2.500" y="5" width="19" height="14" rx="2"/><path d="M3 6.500l9 7 9-7"/>',
  other: '<path d="M8.500 7L3.500 12l5 5M15.500 7l5 5-5 5"/>',
};
const ALIASES = { spark: 'apachespark', airflow: 'apacheairflow', kafka: 'apachekafka', flink: 'apacheflink' };
const iconBySlug = new Map(Object.values(simpleIcons).filter((i) => i?.slug).map((i) => [i.slug, i]));
function logo(name, x, y, size, color) {
  const key = name.toLowerCase();
  const slug = ALIASES[key] ?? key.replace(/\+/g, 'plus').replace(/#/g, 'sharp').replace(/\./g, 'dot').replace(/[^a-z0-9]/g, '');
  const t = `transform="translate(${r2(x)} ${r2(y)}) scale(${r2(size / 24)})"`;
  const icon = LINE_ICONS[key] ? null : iconBySlug.get(slug);
  return icon
    ? `<path ${t} fill="${color}" d="${icon.path}"/>`
    : `<g ${t} fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${LINE_ICONS[key] ?? LINE_ICONS.other}</g>`;
}

// ---------- data ----------
function sampleData() {
  const rand = rng('sample');
  const days = [];
  const end = Date.UTC(2025, 5, 28);
  for (let i = 370; i >= 0; i--) {
    const level = (i > 100 && i < 118) || i < 4 ? 1 + Math.floor(rand() * 4) : Math.max(0, Math.floor(rand() * 7) - 2);
    days.push({ date: new Date(end - i * 864e5).toISOString().slice(0, 10), count: level * 2, level });
  }
  return {
    commits: 420, pullRequests: 36, issues: 12, stars: 58, repos: 14, followers: 20,
    totalContributions: days.reduce((n, d) => n + d.count, 0),
    days,
    languages: [{ repo: 'sample', sizes: { Python: 46, TypeScript: 24, SQL: 14, Shell: 9, HTML: 7 } }],
  };
}
let data, isSample = false;
try {
  data = JSON.parse(await readFile(new URL('data/github.json', here), 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  data = sampleData();
  isSample = true;
}

function streaks(days) {
  let run = [], longest = [];
  for (const d of days) {
    run = d.count > 0 ? [...run, d] : [];
    if (run.length && run.length >= longest.length) longest = run; // on a tie, the most recent wins
  }
  // Today may simply not have a contribution yet, so it doesn't end the current streak.
  const upTo = days.at(-1)?.count === 0 ? days.slice(0, -1) : days;
  const current = [];
  for (let i = upTo.length - 1; i >= 0 && upTo[i].count > 0; i--) current.unshift(upTo[i]);
  return { longest, current };
}

// Whole percentages that always add up to 100 (largest remainder).
function languageShares() {
  const sizes = {};
  for (const { repo, sizes: s } of data.languages) {
    if (cfg.excludeFromLanguages?.includes(repo)) continue;
    for (const [k, v] of Object.entries(s)) sizes[k] = (sizes[k] ?? 0) + v;
  }
  const all = Object.entries(sizes).sort((a, b) => b[1] - a[1]);
  const total = all.reduce((n, [, v]) => n + v, 0);
  if (!total) return [];
  const top = all.length > 6 ? [...all.slice(0, 5), ['Other', all.slice(5).reduce((n, [, v]) => n + v, 0)]] : all;
  const out = top.map(([name, v]) => ({ name, exact: (v / total) * 100, pct: Math.floor((v / total) * 100) }));
  let left = 100 - out.reduce((n, l) => n + l.pct, 0);
  for (const l of [...out].sort((a, b) => (b.exact - b.pct) - (a.exact - a.pct))) if (left-- > 0) l.pct++;
  return out;
}

// ---------- photo ----------
const FACE = 40;
async function readFace() {
  const px = await sharp(await readFile(new URL(cfg.photo, here))).rotate()
    .resize(FACE, FACE, { fit: 'cover' }).toColourspace('srgb').ensureAlpha().raw().toBuffer();
  const at = (i) => px.subarray(i * 4, i * 4 + 4);
  const bg = Array.from({ length: FACE * FACE }, (_, i) => at(i)[3] < 128);
  if (!bg.some(Boolean)) {
    // No transparency: everything connected to the top edge with a similar colour is background.
    const queue = Array.from({ length: FACE }, (_, i) => i);
    for (const i of queue) bg[i] = true;
    while (queue.length) {
      const i = queue.pop(), x = i % FACE;
      for (const j of [i - FACE, i + FACE, x > 0 ? i - 1 : -1, x < FACE - 1 ? i + 1 : -1]) {
        if (j < 0 || j >= bg.length || bg[j]) continue;
        const a = at(i), b = at(j);
        if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 26) { bg[j] = true; queue.push(j); }
      }
    }
  }
  const lum = bg.map((_, i) => { const p = at(i); return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; });
  const sorted = lum.filter((_, i) => !bg[i]).sort((a, b) => a - b);
  if (!sorted.length) throw new Error(`Couldn't find a face in ${cfg.photo}: everything looks like background.`);
  const lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)];
  // Mix brightness with rank so all 7 shades get used, without flattening the features.
  return lum.map((v, i) => {
    if (bg[i]) return -1;
    const linear = Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1)));
    const rank = sorted.findIndex((s) => s >= v) / sorted.length;
    return Math.min(6, Math.floor((linear * 0.6 + rank * 0.4) * 7));
  });
}
const face = await readFace();

// ---------- 5x7 pixel font ----------
const GLYPHS = Object.fromEntries(Object.entries({
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01110 10001 10000 10000 10000 10001 01110', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01110', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '11111 00100 00100 00100 00100 00100 11111', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00110 01000 10000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '01110 10000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00001 01110',
  '-': '00000 00000 00000 11111 00000 00000 00000', '.': '00000 00000 00000 00000 00000 00000 00100',
}).map(([k, v]) => [k, v.split(' ')]));

// ---------- cards ----------
const alts = {};
const make = (id, theme, w, h, cycle, alt) => { alts[id] = alt; return new Card(id, theme, w, h, cycle, alt); };
const sampleNote = isSample ? ' (sample data)' : '';

function header(theme) {
  const k = make('header', theme, 1280, 420, 13, [cfg.fullName, cfg.role, cfg.location].filter(Boolean).join(', '));
  const { c } = k;

  const pitch = 9, s = 7.6, fx = 32, fy = 30;
  const cell = ({ i }) => [fx + (i % FACE) * pitch, fy + Math.floor(i / FACE) * pitch];
  const all = face.map((level, i) => ({ level, i }));
  k.add(`<path fill="${c.squares[0]}" d="${squarePath(all.map(cell), s)}"/>`);
  const rand = rng('face');
  const lit = all.filter((o) => o.level >= 0).map((o) => {
    const diagonal = (o.i % FACE + Math.floor(o.i / FACE)) / (2 * FACE);
    return { ...o, t: Math.round((0.1 + diagonal * 1.7 + rand() * 0.5) / 0.05) };
  });
  for (const [t, cells] of [...groupBy(lit, (o) => o.t)].sort((a, b) => a[0] - b[0])) {
    k.add(`<g class="${k.at(t * 0.05, 'fade', 0.2)}">`);
    for (const [level, same] of groupBy(cells, (o) => o.level)) k.add(`<path fill="${c.face[level]}" d="${squarePath(same.map(cell), s)}"/>`);
    k.add('</g>');
  }

  const name = cfg.name.toUpperCase().slice(0, 8);
  const nameCols = name.length * 6 - 1;
  const cols = 53, rows = 13, gx = 432, gw = 816;
  const p = gw / cols, q = r2(p * 0.82), gy = 48;
  const x0 = Math.floor((cols - nameCols) / 2), y0 = 3;
  const isName = (x, y) => x >= x0 && GLYPHS[name[Math.floor((x - x0) / 6)]]?.[y - y0]?.[(x - x0) % 6] === '1';
  const nr = rng(name), cells = [];
  for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) cells.push({ x, y, on: isName(x, y), noise: Math.max(0, Math.floor(nr() * 7) - 2) });
  const pos = ({ x, y }) => [gx + x * p, gy + y * p];
  k.add(`<path fill="${c.squares[0]}" d="${squarePath(cells.map(pos), q)}"/>`);
  const tName = (x) => 1 + (x / cols) * 1.8;
  const pc = (t) => `${r2((t / k.cycle) * 100)}%`;
  // The random contribution graph the card starts from; it fades as the name lights up.
  for (const [band, group] of groupBy(cells.filter((o) => o.noise), (o) => Math.floor(o.x / 3))) {
    const t = tName(band * 3);
    const cls = k.custom(`n${band}`, `0%,${pc(t)}{opacity:1}${pc(t + 0.5)},${pc(k.cycle - 0.7)}{opacity:0}100%{opacity:1}`);
    k.add(`<g opacity="0" class="${cls}">`);
    for (const [level, same] of groupBy(group, (o) => o.noise)) k.add(`<path fill="${c.squares[level]}" d="${squarePath(same.map(pos), q)}"/>`);
    k.add('</g>');
  }
  const nameCells = cells.filter((o) => o.on);
  for (const o of nameCells) k.add(k.sq(...pos(o), q, c.squares[3], k.at(tName(o.x) + 0.05 * (o.y - y0), 'pop', 0.3)));
  k.defs.push(
    `<clipPath id="n"><path d="${squarePath(nameCells.map(pos), q)}"/></clipPath>`,
    '<linearGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>',
  );
  const sweep = k.custom('sweep', `0%,${pc(3.6)}{opacity:1;transform:translateX(0)}${pc(5.4)},100%{opacity:1;transform:translateX(${gw + 240}px)}`);
  k.add(`<g clip-path="url(#n)"><rect x="${gx - 220}" y="${gy}" width="200" height="${r2(rows * p)}" fill="url(#g)" opacity="0" class="${sweep}"/></g>`);

  const ty = cfg.location ? 318 : 334;
  k.add(k.text(cfg.role, gx, ty, fit(cfg.role, 34, gw), { bold: true, cls: k.at(2.6, 'rise', 0.5) }));
  if (cfg.location) k.add(k.text(cfg.location, gx, ty + 42, fit(cfg.location, 24, gw), { fill: c.secondary, cls: k.at(2.9, 'rise', 0.5) }));
  return k;
}

function about(theme) {
  const rowH = 62, top = 116;
  const k = make('about', theme, 1280, top + cfg.about.length * rowH - 14, 12, `About me: ${cfg.about.map((a) => `${a.message} (${a.date})`).join('; ')}`);
  const { c } = k;
  k.heading('git log --graph');
  cfg.about.forEach((a, i) => {
    const y = top + i * rowH, t = 0.3 + i * 0.6;
    if (i < cfg.about.length - 1) {
      for (let j = 1; j <= 3; j++) k.add(k.sq(47, y + 3 + j * 12, 8, c.squares[2], k.at(t + j * 0.15, 'pop', 0.2)));
    }
    k.add(k.sq(40, y - 11, 22, i ? c.squares[3] : c.squares[4], k.at(t)));
    const hash = createHash('sha1').update(a.message).digest('hex').slice(0, 7);
    let x = 92;
    k.add(`<g class="${k.at(t + 0.1, 'rise')}">`, k.text(hash, x, y + 8, 22, { fill: k.accent }));
    x += 8.5 * 22 * CHAR;
    if (i === 0) {
      k.add(k.text('(HEAD -> main)', x, y + 8, 22, { fill: c.squares[4], bold: true }));
      x += 15.5 * 22 * CHAR;
    }
    const right = 1240 - a.date.length * 22 * CHAR;
    k.add(k.text(a.message, x, y + 8, fit(a.message, 24, right - x - 24)), k.text(a.date, 1240, y + 8, 22, { fill: c.secondary, anchor: 'end' }), '</g>');
  });
  return k;
}

function stack(theme) {
  const tools = cfg.stack.slice(0, 16), tile = 139, gap = 14.8;
  const k = make('stack', theme, 1280, Math.round(82 + Math.ceil(tools.length / 8) * (tile + gap) + 14), 12, `Stack: ${tools.join(', ')}`);
  const { c } = k;
  k.heading('Stack');
  tools.forEach((t, i) => {
    const x = 32 + (i % 8) * (tile + gap), y = 80 + Math.floor(i / 8) * (tile + gap);
    k.add(`<g class="${k.at(0.2 + i * 0.12, 'flip', 0.4)}">`,
      `<rect x="${r2(x)}" y="${r2(y)}" width="${tile}" height="${tile}" rx="12" fill="${c.squares[0]}" stroke="${c.border}" stroke-width="1.5"/>`,
      logo(t, x + tile / 2 - 27, y + 26, 54, k.accent),
      k.text(t, x + tile / 2, y + 115, fit(t, 20, tile - 14), { anchor: 'middle' }), '</g>');
  });
  return k;
}

function stats(theme) {
  const items = [['Commits', data.commits], ['PRs', data.pullRequests], ['Issues', data.issues], ['Stars', data.stars], ['Repos', data.repos]];
  const k = make('stats', theme, 630, 420, 12, `GitHub stats${sampleNote}: ${items.map(([l, v]) => `${l} ${fmt(v)}`).join(', ')}`);
  const { c } = k;
  k.heading('Stats');
  k.sample();
  const max = Math.max(10, ...items.map(([, v]) => v)), base = 360, block = 22, pitch = 26, n = 9, w = 84;
  items.forEach(([label, v], i) => {
    const cx = 74 + i * 120.5;
    const h = v ? Math.max(1, Math.round((n * Math.log10(1 + v)) / Math.log10(1 + max))) : 0;
    const rect = (j, attrs) => `<rect x="${r2(cx - w / 2)}" y="${base - (j + 1) * pitch}" width="${w}" height="${block}" rx="5" ${attrs}/>`;
    if (!h) k.add(rect(0, `fill="none" stroke="${c.secondary}" stroke-width="1.5" stroke-dasharray="5 5" opacity=".6"`));
    for (let j = 0; j < h; j++) k.add(rect(j, `fill="${c.squares[1 + Math.floor((j / n) * 4)]}" class="${k.at(0.2 + i * 0.2 + j * 0.14, 'drop', 0.3)}"`));
    const value = v >= 1e4 ? `${Math.floor(v / 100) / 10}k` : fmt(v);
    k.add(k.text(value, cx, base - Math.max(1, h) * pitch - 10, 26, { bold: true, anchor: 'middle', cls: k.at(0.4 + i * 0.2 + h * 0.14, 'fade') }),
      k.text(label, cx, base + 28, 20, { fill: c.secondary, anchor: 'middle' }));
  });
  return k;
}

function languages(theme) {
  const langs = languageShares();
  const pct = (l) => `${l.pct || '<1'}%`;
  const k = make('languages', theme, 630, 420, 13, langs.length ? `Languages${sampleNote}: ${langs.map((l) => `${l.name} ${pct(l)}`).join(', ')}` : 'Languages: no public code yet');
  const { c } = k;
  k.heading('Languages');
  k.sample();
  const shades = [c.squares[3], c.squares[2], c.squares[4], c.squares[1], c.secondary, c.text];
  const owners = langs.flatMap((l, i) => Array(l.pct).fill(i));
  for (let i = 0; i < 100; i++) {
    const x = 32 + (i % 10) * 31, y = 82 + Math.floor(i / 10) * 31;
    k.add(k.sq(x, y, 26, c.squares[0]));
    if (owners[i] !== undefined) k.add(k.sq(x, y, 26, shades[owners[i]], k.at(0.2 + i * 0.025, 'pop', 0.3)));
  }
  let filled = 0;
  langs.forEach((l, i) => {
    const y = 106 + i * 50, cls = k.at(0.3 + filled * 0.025, 'rise');
    filled += l.pct;
    k.add(`<g class="${cls}">`, k.sq(372, y - 16, 20, shades[i]), k.text(l.name.replace('Jupyter Notebook', 'Jupyter'), 404, y, fit(l.name.replace('Jupyter Notebook', 'Jupyter'), 20, 146)),
      k.text(pct(l), 598, y, 20, { fill: c.secondary, anchor: 'end' }), '</g>');
  });
  if (!langs.length) k.add(k.text('No public code yet', 372, 106, 20, { fill: c.secondary }));
  return k;
}

function streak(theme) {
  const { longest, current } = streaks(data.days);
  const span = (d) => (d.length ? range(d[0].date, d.at(-1).date) : 'None right now');
  const items = [
    ['Contributions, past year', fmt(data.totalContributions), range(data.days[0].date, data.days.at(-1).date)],
    ['Current streak', plural(current.length, 'day'), span(current)],
    ['Longest streak, past year', plural(longest.length, 'day'), span(longest)],
  ];
  const k = make('streak', theme, 1280, 330, 14, `Contribution graph${sampleNote}. ${items.map(([l, v, d]) => `${l}: ${v} (${d})`).join('. ')}`);
  const { c } = k;
  k.heading('Streak');
  k.sample();
  const p = 16.4, s = 13.4, gx = 32, gy = 124;
  const offset = new Date(`${data.days[0].date}T00:00:00Z`).getUTCDay();
  const cells = data.days.map((d, i) => ({ ...d, col: Math.floor((i + offset) / 7), row: (i + offset) % 7 }));
  const pos = (o) => [gx + o.col * p, gy + o.row * p];
  for (const o of cells) {
    if (o.date.endsWith('-01') && o.col <= 50) k.add(k.text(niceDate(o.date).slice(0, 3), pos(o)[0], gy - 12, 18, { fill: c.secondary }));
  }
  k.add(`<path fill="${c.squares[0]}" d="${squarePath(cells.map(pos), s)}"/>`);
  for (const o of cells) if (o.level) k.add(k.sq(...pos(o), s, c.squares[o.level], k.at(0.2 + (o.col + o.row) * 0.03, 'pop', 0.3)));
  const inLongest = new Set(longest.map((d) => d.date));
  const step = Math.min(0.35, 2.5 / Math.max(1, longest.length));
  const ring = ` stroke="${c.text}" stroke-width="2"`;
  cells.filter((o) => inLongest.has(o.date)).forEach((o, n) => {
    const [x, y] = pos(o);
    k.add(k.sq(x, y, s, k.accent, k.at(2.3 + n * step, 'pop', 0.3), ring));
  });
  const ly = gy + 7 * p + 34, lx = gx + 53 * p;
  k.add(k.sq(gx + 1, ly - 14, 14, k.accent, '', ring), k.text('Longest streak', gx + 26, ly, 18, { fill: c.secondary }),
    k.text('More', lx, ly, 18, { fill: c.secondary, anchor: 'end' }), k.text('Less', lx - 152, ly, 18, { fill: c.secondary, anchor: 'end' }));
  c.squares.forEach((f, i) => k.add(k.sq(lx - 52 - (5 - i) * 18, ly - 13, 14, f)));
  items.forEach(([label, value, dates], i) => {
    const y = isSample ? 88 + i * 84 : 62 + i * 92;
    k.add(k.text(label, 944, y, 18, { fill: c.secondary }), k.text(value, 944, y + 30, 28, { bold: true, cls: k.at(0.6 + i * 0.5, 'rise') }),
      k.text(dates, 944, y + 53, fit(dates, 18, 304), { fill: c.secondary }));
  });
  return k;
}

function sectionHeading(theme, title) {
  const id = title.toLowerCase();
  const k = make(id, theme, 1280, 84, 12, title);
  k.heading(title);
  const rand = rng(id);
  // Squares are placed from the right edge, filling whatever space the title leaves.
  const n = Math.floor((1247 - (64 + title.length * 24 * CHAR + 48)) / 21.3) + 1;
  for (let i = 0; i < n; i++) k.add(k.sq(1231 - (n - 1 - i) * 21.3, 34, 16, k.c.squares[Math.floor(rand() * 5)], k.at(0.1 + i * 0.03)));
  return k;
}

// Three to a row, unless that would leave one card alone on the last row.
const certs = cfg.certifications ?? [];
const certsPerRow = certs.length % 3 === 1 ? 2 : 3;
function certification(theme, ct, i) {
  const wide = certsPerRow === 2, w = wide ? 630 : 420;
  const k = make(`certification-${i + 1}`, theme, w, wide ? 222 : 250, 12, `${ct.name}, ${ct.issuer}. Issued ${ct.issued}, expires ${ct.expires}. View credential.`);
  const { c } = k, t = i * 0.25;
  k.add(`<g class="${k.at(0.1 + t, 'flip', 0.4)}">`, `<rect x="28" y="28" width="56" height="56" rx="10" fill="${c.squares[0]}" stroke="${c.border}" stroke-width="1.5"/>`, logo(ct.logo, 40, 40, 32, k.accent), '</g>',
    k.text(ct.issuer, 100, 63, fit(ct.issuer, 20, w - 128), { fill: c.secondary, cls: k.at(0.3 + t, 'rise') }));
  wrap(ct.name, wide ? 47 : 30, 3).forEach((line, j) => k.add(k.text(line, 28, 122 + j * 28, 20, { bold: true, cls: k.at(0.5 + t + j * 0.15, 'rise') })));
  const y = wide ? 192 : 220;
  k.add(k.sq(28, y - 14, 16, c.squares[3], k.at(0.9 + t)), k.text(`${ct.issued} - ${ct.expires}`, 54, y, 18, { fill: c.secondary, cls: k.at(1 + t, 'rise') }));
  return k;
}

const LANGUAGE_COLORS = {
  Python: '#3572A5', 'Jupyter Notebook': '#DA5B0B', TypeScript: '#3178C6', JavaScript: '#F1E05A', 'Power BI': '#F2C811',
  HTML: '#E34C26', CSS: '#663399', Shell: '#89E051', Go: '#00ADD8', Rust: '#DEA584', Java: '#B07219', PLpgSQL: '#336790', SQL: '#E38C00',
};
function wrap(s, max, lines) {
  const out = [''];
  for (const word of s.split(' ')) {
    const next = out.at(-1) ? `${out.at(-1)} ${word}` : word;
    if (next.length <= max) out[out.length - 1] = next; else out.push(word);
  }
  if (out.length > lines) { out.length = lines; out[lines - 1] = `${out[lines - 1].slice(0, max - 3)}...`; }
  return out;
}
function project(theme, pr, i) {
  const k = make(`project-${i + 1}`, theme, 630, 232, 12, `${pr.name}: ${pr.description}${pr.language ? ` ${pr.language}.` : ''}`);
  const { c } = k;
  k.add(k.sq(28, 32, 18, c.squares[3], k.at(0.1)), k.text(pr.name, 60, 50, fit(pr.name, 26, 540), { bold: true, cls: k.at(0.2, 'rise') }));
  wrap(pr.description, 47, 3).forEach((line, j) => k.add(k.text(line, 28, 90 + j * 28, 20, { fill: c.secondary, cls: k.at(0.4 + j * 0.15, 'rise') })));
  let x = 28;
  if (pr.language) {
    k.add(`<g class="${k.at(0.8)}">`, k.sq(x, 185, 16, LANGUAGE_COLORS[pr.language] ?? c.secondary), k.text(pr.language, x + 25, 199, 18), '</g>');
    x += 25 + pr.language.length * 18 * CHAR + 20;
  }
  pr.tags.slice(0, 3).forEach((t, j) => {
    const w = t.length * 18 * CHAR + 20;
    if (x + w > 610) return;
    k.add(`<g class="${k.at(1 + j * 0.15)}">`, `<rect x="${r2(x)}" y="177" width="${r2(w)}" height="32" rx="6" fill="${c.squares[0]}" stroke="${c.border}"/>`, k.text(t, x + 10, 199, 18), '</g>');
    x += w + 10;
  });
  return k;
}

function link(theme, l) {
  const k = make(linkId(l), theme, 300, 84, 12, l.label);
  const w = l.label.length * 22 * CHAR, x = (300 - 44 - w) / 2;
  k.add(`<g class="${k.at(0.2)}">`, logo(l.label, x, 27, 30, k.accent), '</g>', k.text(l.label, x + 44, 50, 22, { bold: true, cls: k.at(0.4, 'rise') }));
  return k;
}

function footer(theme) {
  const k = make('footer', theme, 1280, 176, 11, 'git push origin main: Everything up-to-date');
  const { c } = k;
  k.add(k.text('$', 32, 52, 24, { fill: k.accent, bold: true }), k.text('git push origin main', 62, 52, 24, { cls: k.at(0.1, 'fade') }));
  const n = 50, p = 1216 / n;
  for (let i = 0; i < n; i++) {
    const x = 34 + i * p;
    k.add(k.sq(x, 78, 20, c.squares[0]), k.sq(x, 78, 20, c.squares[1 + Math.floor((i / n) * 4)], k.at(0.5 + i * 0.045, 'pop', 0.25)));
  }
  k.add(k.text('Everything up-to-date', 32, 142, 24, { fill: c.secondary, cls: k.at(3, 'fade') }));
  return k;
}

// ---------- write ----------
const cardsDir = new URL('cards/', here);
await mkdir(cardsDir, { recursive: true });
for (const f of await readdir(cardsDir)) if (f.endsWith('.svg')) await rm(new URL(f, cardsDir));

const links = cfg.links.filter((l) => l.url);
const projects = cfg.projects.slice(0, 4);
const cards = ['light', 'dark'].flatMap((t) => [
  header(t), about(t), stack(t), stats(t), languages(t), streak(t),
  ...(certs.length ? [sectionHeading(t, 'Certifications')] : []), ...certs.map((x, i) => certification(t, x, i)), sectionHeading(t, 'Projects'),
  ...projects.map((p, i) => project(t, p, i)), ...links.map((l) => link(t, l)), footer(t),
]);
await Promise.all(cards.map((k) => k.save()));

const pic = (id, width) => `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${id}-dark.svg"><source media="(prefers-color-scheme: light)" srcset="profile/cards/${id}-light.svg"><img src="profile/cards/${id}-light.svg" width="${width}" alt="${esc(alts[id])}"></picture>`;
const linked = (url, s) => `<a href="${esc(url)}">${s}</a>`;
const row = (...items) => `<p align="center">\n${items.map((i) => `  ${i}`).join('\n')}\n</p>\n`;
const certCards = certs.map((x, i) => linked(x.url, pic(`certification-${i + 1}`, certsPerRow === 2 ? '49%' : '32%')));
const projectCards = projects.map((p, i) => linked(p.url, pic(`project-${i + 1}`, '49%')));
await writeFile(new URL('../README.md', here), [
  '<!-- Written by profile/render.mjs. Edit profile/config.json instead of this file. -->\n',
  row(pic('header', '100%')),
  row(pic('about', '100%')),
  row(pic('stack', '100%')),
  ...(certs.length ? [row(pic('certifications', '100%'))] : []),
  ...Array.from({ length: Math.ceil(certCards.length / certsPerRow) }, (_, i) => row(...certCards.slice(i * certsPerRow, (i + 1) * certsPerRow))),
  row(pic('stats', '49%'), pic('languages', '49%')),
  row(pic('streak', '100%')),
  row(pic('projects', '100%')),
  ...Array.from({ length: Math.ceil(projectCards.length / 2) }, (_, i) => row(...projectCards.slice(i * 2, i * 2 + 2))),
  ...(links.length ? [row(...links.map((l) => linked(l.url, pic(linkId(l), '23%'))))] : []),
  row(pic('footer', '100%')),
].join('\n'));
console.log(`Drew ${cards.length} cards with ${isSample ? 'sample' : 'real'} data and wrote README.md.`);
