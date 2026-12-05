'use strict';
// Render a grid of terminal cells to PDF with pdfkit.

const PDFDocument = require('pdfkit');
const { isBox, drawBox, blockOf, lineSet } = require('./boxdraw');
const { placeholder, drawImages } = require('./image');

const MM = 72 / 25.4;
const PAPER = {
  a3: [841.89, 1190.55], a4: [595.28, 841.89], a5: [419.53, 595.28],
  b4: [728.5, 1031.81], b5: [515.91, 728.5], letter: [612, 792], legal: [612, 1008],
};

// A paper name may end with the orientation, as a4p, a4l or letter-l.
// A known name is taken as it is, so that legal is not lega in landscape.
// Parameters of the paper may follow a colon, each with a letter for
// what it is: m for the margin in mm, as a4p:m5.  More of them would be
// separated by commas.
const PAPER_PARAMS = { m: 'margin' };

// The shape of a display, as 16x9 or 1920x1080, makes a sheet of that
// shape to show on the whole screen.  The long side is that of A4, so
// that the margin and the font size feel as on A4.  The orientation is
// that of the numbers.
const DISPLAY = /^(\d+)x(\d+)$/;

// [short side, long side] in points
function paperSize(name) {
  const size = String(name || 'a4').toLowerCase();
  const px = size.match(DISPLAY);
  if (px) {
    const [s, l] = [Number(px[1]), Number(px[2])].sort((a, b) => a - b);
    const long = PAPER.a4[1];
    return [long * (s / l), long];
  }
  return PAPER[size] ?? PAPER.a4;
}
function parsePaper(name) {
  const [size, params, ...rest] = String(name).toLowerCase().split(':');
  if (rest.length) return null;
  const spec = { paper: size, landscape: undefined, margin: undefined };
  const px = size.match(DISPLAY);
  if (px) {
    const [w, h] = [Number(px[1]), Number(px[2])];
    if (!w || !h) return null;
    if (w !== h) spec.landscape = w > h;
  } else if (!PAPER[size]) {
    const m = size.match(/^(.+?)-?([pl])$/);
    if (!m || !PAPER[m[1]]) return null;
    spec.paper = m[1];
    spec.landscape = m[2] === 'l';
  }
  for (const p of params === undefined ? [] : params.split(',')) {
    const m = p.match(/^([a-z])(\d+(?:\.\d+)?)$/);
    if (!m || !PAPER_PARAMS[m[1]]) return null;
    spec[PAPER_PARAMS[m[1]]] = Number(m[2]);
  }
  return spec;
}

// xterm.js default palette for the 16 colors
const ANSI16 = [
  '#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf',
  '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec',
];
const PAPER_COLOR = '#ffffff';
const INK_COLOR = '#000000';

const hex = (n) => '#' + n.toString(16).padStart(6, '0');

function paletteColor(n) {
  if (n < 16) return ANSI16[n];
  if (n < 232) {
    const lv = [0, 95, 135, 175, 215, 255];
    n -= 16;
    return hex((lv[Math.floor(n / 36)] << 16) | (lv[Math.floor(n / 6) % 6] << 8) | lv[n % 6]);
  }
  const g = 8 + (n - 232) * 10;
  return hex((g << 16) | (g << 8) | g);
}

function resolve(c) {
  if (!c) return null;
  return c.mode === 'rgb' ? hex(c.value) : paletteColor(c.value);
}

function mix(a, b, t) {
  const p = (s) => [1, 3, 5].map((i) => parseInt(s.substr(i, 2), 16));
  const [x, y] = [p(a), p(b)];
  return hex(x.map((v, i) => Math.round(v * (1 - t) + y[i] * t)).reduce((s, v) => (s << 8) | v, 0));
}

// foreground and background colors of a cell, taking inverse and dim into account
function colors(cell) {
  let fg = resolve(cell.fg) ?? INK_COLOR;
  let bg = resolve(cell.bg);
  if (cell.inverse) [fg, bg] = [bg ?? PAPER_COLOR, fg];
  if (cell.dim) fg = mix(fg, bg ?? PAPER_COLOR, 0.5);
  return { fg, bg };
}

// Logical pages on a sheet, given as "C" or "C,R": C columns and R rows.
function parsePane(v) {
  const m = /^(\d+)(?:,(\d+))?$/.exec(String(v));
  const [c, r] = m ? [Number(m[1]), Number(m[2] ?? 1)] : [0, 0];
  if (!(c >= 1 && r >= 1)) throw new Error(`bad pane: ${v}`);
  return [c, r];
}

// The sheet is landscape when there are more columns than rows.
function sheetLayout(opt) {
  const [gc, gr] = parsePane(opt.pane ?? 1);
  const land = opt.landscape ?? gc > gr;
  let [w, h] = paperSize(opt.paper);
  if (land) [w, h] = [h, w];
  return { gc, gr, size: [w, h] };
}

// Compute the font size, the cell size and the position of each logical page.
//
// The font size (fontSize), the lines per page (lines) and the columns of a
// line (width) depend on each other, as the shape of a character is fixed.
// The ones that are given are kept, and the others follow them to fill the
// logical page:
//   lines            the font size to fit the lines, and the columns that fit
//   width            the font size to fit the columns, and the lines that fit
//   lines and width  the font size to fit both
//   fontSize         the lines and the columns that fit
// With none of them, the lines are DEFAULT_LINES.
const DEFAULT_LINES = 60;
const DEFAULT_MARGIN = 5;  // mm

function layout(doc, opt) {
  const { gc, gr, size: [pw, ph] } = sheetLayout(opt);
  const margin = (opt.margin ?? DEFAULT_MARGIN) * MM;
  const gap = (opt.gap ?? 6) * MM;
  const pad = opt.border ? (opt.padding ?? 2) * MM : 0;
  const lineHeight = opt.lineHeight ?? 1.2;

  // slot: area of one logical page, including its header and border
  const slotW = (pw - margin * 2 - gap * (gc - 1)) / gc;
  const slotH = (ph - margin * 2 - gap * (gr - 1)) / gr;
  const headerFs = opt.header ? Math.min(10, Math.max(6, slotH / 60)) : 0;
  const headerH = opt.header ? headerFs * 1.8 : 0;
  // text area inside the border
  const textW = slotW - pad * 2, textH = slotH - headerH - pad * 2;

  doc.font('R').fontSize(1000);
  const half = doc.widthOfString('M') / 1000;
  const { ascender, descender } = doc._font;

  const lines = opt.lines || (opt.width || opt.fontSize ? undefined : DEFAULT_LINES);
  const fs = opt.fontSize || Math.min(
    lines ? textH / (lines * lineHeight) : Infinity,
    opt.width ? textW / (opt.width * half) : Infinity,
  );
  const cw = fs * half, ch = fs * lineHeight;
  const cols = opt.width || Math.max(1, Math.floor(textW / cw + 1e-6));
  const perPage = lines || Math.max(1, Math.floor(textH / ch + 1e-6));
  const boxH = (ascender - descender) * fs / 1000;

  const slots = [];
  for (let r = 0; r < gr; r++) {
    for (let c = 0; c < gc; c++) {
      const x = margin + c * (slotW + gap), y = margin + r * (slotH + gap);
      // the border is the whole slot, like a page reduced by a printer driver;
      // smaller text leaves space inside it
      const bw = Math.max(slotW, cols * cw + pad * 2);
      const bh = Math.max(slotH - headerH, perPage * ch + pad * 2);
      slots.push({
        header: { x, y, w: bw, h: headerH, fs: headerFs },
        border: { x, y: y + headerH, w: bw, h: bh },
        text: { x: x + pad, y: y + headerH + pad },
      });
    }
  }
  return {
    size: [pw, ph], slots, fs, cw, ch, cols, perPage,
    // lines keep the thickness to the characters, also when zoomed in
    lw: fs * 0.07,
    base: (ch - boxH) / 2 + ascender * fs / 1000,     // baseline offset in a cell
  };
}

// Register a font given as a file name, or as { src, family } for a font
// in a collection.
function register(doc, name, font) {
  if (typeof font === 'string') doc.registerFont(name, font);
  else doc.registerFont(name, font.src, font.family);
}

// columns and lines of a logical page, to run the terminal emulator with
function geometry(opt) {
  const doc = new PDFDocument({ autoFirstPage: false });
  register(doc, 'R', opt.font);
  const L = layout(doc, opt);
  return { cols: L.cols, lines: L.perPage, lineWidth: L.lw };
}

// Choose the font for a character: the main font if it has the glyph,
// otherwise the first fallback font that has it.  Characters that no font
// has are counted in `missing` and drawn with the main font.
function fontPicker(doc, fallbacks = []) {
  const names = fallbacks.map((f, i) => {
    doc.registerFont(`F${i}`, f.src, f.family);
    return `F${i}`;
  });
  const has = (name, cps) => {
    doc.font(name);
    return cps.every((cp) => doc._font.font.hasGlyphForCodePoint(cp));
  };
  const cache = new Map(), missing = new Map();
  return {
    missing,
    pick(text, bold) {
      const main = bold ? 'B' : 'R', key = main + text;
      if (!cache.has(key)) {
        // variation selectors and joiners are not glyphs to look for
        const cps = [...text].map((c) => c.codePointAt(0))
          .filter((cp) => !(cp >= 0xfe00 && cp <= 0xfe0f)
            && !(cp >= 0xe0100 && cp <= 0xe01ef) && cp !== 0x200d);
        cache.set(key, has(main, cps) ? main : names.find((n) => has(n, cps)) ?? null);
      }
      const name = cache.get(key);
      if (name === null) missing.set(text, (missing.get(text) ?? 0) + 1);
      return name ?? main;
    },
  };
}

// Split lines into pages of perPage lines, also at page breaks (form feeds).
function paginate(screen, perPage) {
  const lines = screen.lines.length ? screen.lines : [[]];
  const starts = [0, ...(screen.breaks ?? []), lines.length];
  const pages = [];
  for (let i = 0; i < starts.length - 1; i++) {
    const part = lines.slice(starts[i], starts[i + 1]);
    for (let p = 0; p < part.length; p += perPage) pages.push(part.slice(p, p + perPage));
    if (!part.length) pages.push([]);      // consecutive form feeds make a blank page
  }
  return pages;
}

function render(screen, out, opt = {}) {
  const doc = new PDFDocument({ margin: 0, autoFirstPage: false });
  doc.pipe(out);
  register(doc, 'R', opt.font);
  register(doc, 'B', opt.boldFont || opt.font);
  const fonts = fontPicker(doc, opt.fallbackFonts);

  const L = layout(doc, opt);
  L.fonts = fonts;
  L.images = screen.images ?? new Map();
  const pages = paginate(screen, L.perPage);
  const total = pages.length;
  for (let n = 0; n < total; n++) {
    const slot = L.slots[n % L.slots.length];
    if (n % L.slots.length === 0) doc.addPage({ size: L.size, margin: 0 });
    drawPage(doc, pages[n], slot.text, L);
    if (opt.border) {
      const b = slot.border;
      doc.save().lineWidth(Math.max(0.5, L.lw)).strokeColor(INK_COLOR)
        .rect(b.x, b.y, b.w, b.h).stroke().restore();
    }
    if (opt.header) drawHeader(doc, slot.header, opt.title ?? '', `${n + 1} / ${total}`);
  }
  doc.end();
  return {
    fontSize: L.fs, linesPerPage: L.perPage, pages: total,
    sheets: Math.ceil(total / L.slots.length),
    missing: fonts.missing,
  };
}

// Rectangles to fill for a row of cells, as [x, y, w, h], added to two maps
// by color: the backgrounds, and the block elements to paint over them.
// Block elements are filled as rectangles, as terminals do, since the font
// glyphs of them do not fill the cell.  A block in a cell without a
// background goes with the backgrounds of its color, to be in the same path
// as what it adjoins: a border of half blocks around a board of the same
// color, as --green-board of nup draws, shows a seam when painted apart.
function fills(cells, row, origin, L, backgrounds = new Map(), blocks = new Map()) {
  const add = (map, color, r) => (map.get(color) ?? map.set(color, []).get(color)).push(r);
  const y = origin.y + row * L.ch;
  let run = null;
  const flush = () => {
    if (run?.bg) add(backgrounds, run.bg, [origin.x + run.start * L.cw, y,
                                          (run.end - run.start) * L.cw + 0.1, L.ch + 0.1]);
  };
  cells.forEach((cell, col) => {
    if (cell.width === 0) return;
    const { fg, bg } = colors(cell);
    if (run && run.bg === bg && run.end === col) {
      run.end = col + cell.width;
    } else {
      flush();
      run = { bg, start: col, end: col + cell.width };
    }
    const b = !cell.invisible && blockOf(cell.ch);
    if (!b) return;
    const solid = b.shade === 1;
    const color = solid ? fg : mix(bg ?? PAPER_COLOR, fg, b.shade);
    const x = origin.x + col * L.cw, w = L.cw * cell.width;
    // extend edges on the cell boundary a little, to join the next cell
    for (const [x0, y0, x1, y1] of b.rects) {
      add(solid && !bg ? backgrounds : blocks, color,
          [x + x0 * w, y + y0 * L.ch, (x1 - x0) * w + (x1 === 1 ? 0.1 : 0),
           (y1 - y0) * L.ch + (y1 === 1 ? 0.1 : 0)]);
    }
  });
  flush();
  return { backgrounds, blocks };
}

// The cells of a page, as [row, column], in the order their text is
// drawn.  The text order of a PDF is the order a viewer selects and
// copies it in, so the text of the panes whose starts ansicolumn
// --pane-osc marks is drawn pane by pane: a row of panes after another,
// and in a row of panes, the panes from the left.  A pane is the cells
// from its start to the start of the next pane on the same line, and
// down to the next row of panes; the cells before the first ones (the
// borders) come first.  Without the starts, line by line.
function readingOrder(page) {
  const starts = [];
  page.forEach((cells, r) => cells.forEach((c, x) => { if (c.paneStart) starts.push([r, x]); }));
  // the first lines of the rows of panes, and the first columns of
  // the panes in each
  const paneRows = [...new Set(starts.map(([r]) => r))];
  const paneCols = paneRows.map((pr) => starts.filter(([r]) => r === pr).map(([, x]) => x));
  // the index of the last item not greater than v, or -1
  const at = (list, v) => list.reduce((i, w, j) => (w <= v ? j : i), -1);
  const panes = new Map();
  page.forEach((cells, r) => cells.forEach((_, x) => {
    const pr = at(paneRows, r);
    const pc = pr < 0 ? -1 : at(paneCols[pr], x);
    const key = `${pr},${pc}`;
    (panes.get(key) ?? panes.set(key, { pr, pc, cells: [] }).get(key)).cells.push([r, x]);
  }));
  return [...panes.values()]
    .sort((a, b) => a.pr - b.pr || a.pc - b.pc)
    .flatMap((p) => p.cells);
}

function drawPage(doc, page, origin, L) {
  const m = { fs: L.fs, ch: L.ch, lw: L.lw, base: L.base, fonts: L.fonts };
  // Backgrounds first, so that glyphs and lines are drawn over them, then
  // the block elements that are on a background.  Each color is filled as
  // one path: filling cells one by one leaves faint seams between them in
  // reduced views.
  const backgrounds = new Map(), blocks = new Map();
  page.forEach((cells, row) => fills(cells, row, origin, L, backgrounds, blocks));
  for (const map of [backgrounds, blocks]) {
    for (const [color, list] of map) {
      for (const r of list) doc.rect(...r);
      doc.fill(color);
    }
  }
  // images over the backgrounds; their cells are not drawn as text
  drawImages(doc, page, L.images, origin, L);
  m.lines = lineSet();
  m.glyphs = [];
  m.rules = [];
  for (const [row, col] of readingOrder(page)) {
    const cells = page[row], cell = cells[col];
    if (cell.width === 0 || placeholder(cell)) continue;
    // A glyph wider than its cell may extend over a no-break space next to
    // it, which keeps the room for an ambiguous-width character (as the
    // widen theme of mdee does).
    const next = cells[col + cell.width];
    const room = next && next.width === 1 && next.ch === '\u00a0' ? L.cw : 0;
    drawCell(doc, cell, origin.x + col * L.cw, origin.y + row * L.ch, L.cw * cell.width, m, room,
             row, col);
  }
  m.text = textWriter(doc);
  for (const run of glyphRuns(m.glyphs, spaceFits(doc, m))) drawRun(doc, run, m);
  m.text.end();
  for (const u of joinUnderlines(m.rules)) drawUnderline(doc, u.style, u.x, u.y, u.w, m.lw, u.color);
  m.lines.draw(doc);
}

function drawHeader(doc, h, left, right) {
  const y = h.y + (h.h - h.fs) / 2;
  doc.save().font('B').fontSize(h.fs).fillColor(INK_COLOR);
  doc.text(left, h.x, y, { lineBreak: false });
  doc.font('R').text(right, h.x + h.w - doc.widthOfString(right), y, { lineBreak: false });
  doc.restore();
}

// The glyph of a cell is not drawn here but put in m.glyphs, to be drawn
// in strings with the glyphs next to it (see glyphRuns), and the lines
// over the cell (underline, strikethrough and overline) are put in
// m.rules, to be drawn over the text joined with those next to them.
// Strikethrough and overline are single lines.  A blank cell is put in
// m.glyphs as a space, which a string may have between its glyphs.
function drawCell(doc, cell, x, y, w, m, room, row, col) {
  const { fg } = colors(cell);
  const text = cell.ch;
  if (!text || text === ' ' || cell.invisible) {
    if (cell.width === 1) m.glyphs.push({ row, col, width: 1, text: ' ', x, y, w, space: true });
  } else if (!blockOf(text)) {
    if (!(isBox(text) && drawBox(doc, text, x, y, w, m.ch, m.lw, fg, m.lines))) {
      m.glyphs.push(placeGlyph(doc, cell, text, x, y, w, m, fg, room, row, col));
    }
  }
  if (cell.underline) {
    const color = resolve(cell.ulcolor) ?? fg;
    m.rules.push({ style: cell.underline, color, x, y: y + m.base + m.fs * 0.15, w });
  }
  if (cell.strike) m.rules.push({ style: 1, color: fg, x, y: y + m.base - m.fs * 0.3, w });
  if (cell.overline) m.rules.push({ style: 1, color: fg, x, y: y + m.lw, w });
}

// Glyphs narrower than this ratio of the room are shrunk keeping the shape,
// to this ratio of the room in width.
const MIN_SQUEEZE = 0.75;
const OVERFLOW = 1.2;

// How to place the glyph of a cell.  A glyph that fits the cell, or is a
// little wider, is drawn in a string with the glyphs next to it: one as
// wide as the cell is put as it is, one narrower has the difference added
// after it as the character spacing (tc), and is moved by the half of it
// to the middle of the cell (as drawGlyph does), and one a little wider is
// put from the left of the cell with a negative tc, or squeezed
// horizontally to the cell (sx).  The glyphs of a string have the same
// sx and tc, so each of them comes to its cell.  Others are drawn one by
// one (single): a glyph much wider than the cell, one that may extend
// over the room next to it, a cell of more than one character, and a
// character that no font has, whose glyph (.notdef) pdfkit gives a wrong
// width in the PDF, which would move the glyphs after it in a string.
function placeGlyph(doc, cell, text, x, y, w, m, fg, room, row, col) {
  const font = m.fonts.pick(text, cell.bold);
  const g = { row, col, width: cell.width, cell, text, font, fg, italic: !!cell.italic,
              x, y, w, room, sx: 1, tc: 0, single: false };
  if (room || [...text].length !== 1) g.single = true;
  else Object.assign(g, placing(doc, font, text, w, m));
  if (!g.single && doc._font.layout(text).glyphs.some((glyph) => glyph.id === 0)) g.single = true;
  return g;
}

function placing(doc, font, text, w, m) {
  doc.font(font).fontSize(m.fs);
  const adv = doc.widthOfString(text);
  if (adv <= w * 1.01) return { sx: 1, tc: w - adv, single: false };
  if (adv * MIN_SQUEEZE <= w) return { sx: w / adv, tc: 0, single: false };
  return { sx: 1, tc: 0, single: true };
}

// Whether a space in a cell of width w can be in a string of the glyph
// head: the font has a space, which is placed as the glyph is.
function spaceFits(doc, m) {
  const cache = new Map();
  return (space, head) => {
    const key = `${head.font} ${space.w}`;
    if (!cache.has(key)) {
      doc.font(head.font);
      cache.set(key, doc._font.font.hasGlyphForCodePoint(0x20)
        ? placing(doc, head.font, ' ', space.w, m) : { single: true });
    }
    const p = cache.get(key);
    return !p.single && Math.abs(p.sx - head.sx) < EPS && Math.abs(p.tc - head.tc) < EPS;
  };
}

// Group glyphs, given in the order of drawing, into strings: the ones
// next to each other in a line, with the same font, color, slant and
// placing (sx and tc).  A wide and a narrow glyph may be in a string when
// their tc is the same, as it is when they fit their cells exactly.
// Spaces are put in a string between its glyphs, when they are placed in
// its font as its glyphs are (fits), so that a line of words is a
// string; they are not drawn otherwise.
const EPS = 1e-6;
function glyphRuns(glyphs, fits = () => true) {
  const runs = [];
  let run = null;
  const trim = () => { while (run?.[run.length - 1].space) run.pop(); };
  for (const g of glyphs) {
    const h = run?.[0], p = run?.[run.length - 1];
    if (p && !h.single && !g.single && p.row === g.row && p.col + p.width === g.col
        && (g.space ? fits(g, h)
          : h.font === g.font && h.fg === g.fg && h.italic === g.italic
            && Math.abs(h.sx - g.sx) < EPS && Math.abs(h.tc - g.tc) < EPS)) {
      run.push(g);
    } else {
      trim();
      run = g.space ? null : [g];
      if (run) runs.push(run);
    }
  }
  trim();
  return runs;
}

// Whether the glyphs of a string are shaped as each of them alone: the
// same glyphs, without kerning or offsets.  A ligature or a contextual
// form would not keep the glyphs in their cells.
function shapedAlone(doc, run) {
  if (run.length === 1) return true;
  doc.font(run[0].font).fontSize(1000);
  const font = doc._font;
  const { glyphs, positions } = font.layout(run.map((g) => g.text).join(''));
  if (glyphs.length !== run.length) return false;
  return glyphs.every((glyph, i) => {
    const p = positions[i];
    return !p.xOffset && !p.yOffset && Math.abs(p.xAdvance - p.advanceWidth) < EPS
      && glyph.id === font.layout(run[i].text).glyphs[0]?.id;
  });
}

function drawRun(doc, run, m) {
  const g = run[0];
  if (g.single) {
    m.text.end();
    drawGlyph(doc, g.cell, g.text, g.x, g.y, g.w, m, g.fg, g.room, g.font);
    return;
  }
  if (!shapedAlone(doc, run)) {
    for (const one of run) if (!one.space) drawRun(doc, [one], m);
    return;
  }
  const skew = g.italic ? 0.2 : 0;
  // origin at the baseline, a narrow glyph in the middle of the cell; the
  // y axis of the page goes down, and that of the text up
  m.text.put(g.font, m.fs, g.fg, Math.abs(g.tc) < EPS ? 0 : g.tc,
             [g.sx, 0, skew, -1, g.x + Math.max(0, g.tc) * g.sx / 2, g.y + m.base],
             run.map((r) => r.text).join(''));
}

// Strings written in the content of the page directly, not by doc.text:
// one text object for the strings in a row, with the font, the color
// and the character spacing set only when they change, and each string
// placed by its text matrix.  doc.text puts each string in its own text
// object with these set, which makes the most of the size of a page.
// The glyphs are encoded by the font of pdfkit, which keeps them for the
// subset and the text to be copied.  The text object is in q and Q, so
// the state set here does not remain for others.
function textWriter(doc) {
  const num = (v, d = 5) => String(+v.toFixed(d));
  let open = false, font, size, color, tc;
  return {
    put(name, fs, fg, spacing, matrix, text) {
      if (!open) {
        doc.addContent('q BT');
        open = true;
        font = size = color = tc = undefined;
      }
      doc.font(name).fontSize(fs);
      const f = doc._font;
      if (doc.page.fonts[f.id] == null) doc.page.fonts[f.id] = f.ref();
      if (f.id !== font || fs !== size) doc.addContent(`/${f.id} ${num(fs, 6)} Tf`);
      if (fg !== color) doc.addContent(`${doc._normalizeColor(fg).map((c) => num(c)).join(' ')} rg`);
      if (spacing !== tc) doc.addContent(`${num(spacing, 6)} Tc`);
      [font, size, color, tc] = [f.id, fs, fg, spacing];
      doc.addContent(`${matrix.map((v) => num(v)).join(' ')} Tm`);
      doc.addContent(`<${f.encode(text)[0].join('')}> Tj`);
    },
    end() {
      if (open) doc.addContent('ET Q');
      open = false;
    },
  };
}

function drawGlyph(doc, cell, text, x, y, w, m, fg, room = 0,
                   font = m.fonts.pick(text, cell.bold)) {
  doc.font(font).fontSize(m.fs).fillColor(fg);
  const adv = doc.widthOfString(text);
  const avail = w + room;
  const skew = cell.italic ? 0.2 : 0;
  doc.save();
  if (adv <= avail * 1.01) {
    // origin at the baseline, a glyph narrower than the cell in the middle
    // of it, as in a string (the room is not for a narrow glyph)
    doc.transform(1, 0, -skew, 1, x + Math.max(0, w - adv) / 2, y + m.base);
  } else if (adv * MIN_SQUEEZE <= avail) {
    // a little wider than the room: squeeze horizontally
    doc.transform(avail / adv, 0, -skew, 1, x, y + m.base);
  } else {
    // much wider, such as a full-width glyph in one cell: shrink in both
    // directions to keep the shape, centered on the line; it may extend a
    // little over the cells on both sides not to be too small
    // around the middle of the capital height, to line up with letters
    const s = avail * OVERFLOW / adv;
    const mid = (doc._font.capHeight || 700) * m.fs / 1000 / 2;
    doc.transform(s, 0, -skew * s, s, x + avail * (1 - OVERFLOW) / 2,
                  y + m.base - mid * (1 - s));
  }
  doc.text(text, 0, 0, { lineBreak: false, baseline: 'alphabetic' });
  doc.restore();
}

// Join the underlines (and the other rules) of the same style and color
// that touch each other in a line, to draw them as one: a dotted, dashed or curly line keeps
// its pattern over the cells, and the line is drawn once.
function joinUnderlines(list) {
  const groups = new Map();
  for (const u of list) {
    const key = `${u.style} ${u.color} ${u.y.toFixed(4)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(u);
  }
  const out = [];
  for (const g of groups.values()) {
    g.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const u of g) {
      if (cur && u.x <= cur.x + cur.w + EPS) cur.w = Math.max(cur.w, u.x + u.w - cur.x);
      else out.push(cur = { ...u });
    }
  }
  return out;
}

// style: 1 single, 2 double, 3 curly, 4 dotted, 5 dashed
function drawUnderline(doc, style, x, y, w, lw, color) {
  doc.save().lineWidth(lw).strokeColor(color);
  if (style === 2) {
    doc.moveTo(x, y - lw).lineTo(x + w, y - lw).stroke();
    doc.moveTo(x, y + lw).lineTo(x + w, y + lw).stroke();
  } else if (style === 3) {
    const n = Math.max(1, Math.round(w / (lw * 8))), step = w / n, a = lw * 1.5;
    doc.moveTo(x, y);
    for (let i = 0; i < n; i++) {
      const x0 = x + i * step;
      doc.bezierCurveTo(x0 + step / 3, y - a, x0 + step * 2 / 3, y + a, x0 + step, y);
    }
    doc.stroke();
  } else {
    if (style === 4) doc.dash(lw, { space: lw * 1.5 });
    if (style === 5) doc.dash(lw * 4, { space: lw * 2 });
    doc.moveTo(x, y).lineTo(x + w, y).stroke();
  }
  doc.restore();
}

module.exports = {
  render, geometry, parsePaper, paperSize, PAPER, fills, readingOrder, glyphRuns, joinUnderlines,
};
