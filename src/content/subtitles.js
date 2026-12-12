/* Subtitle parsing. Every parser returns cues: [{ start, end, lines: string[], text: string }] sorted by start. */
/* global MP */
'use strict';

MP.subs = {};

/** Attribute value by local name (namespace-agnostic), or null. */
function mpAttr(el, localName) {
  for (const a of el.attributes) if (a.localName === localName) return a.value;
  return null;
}

/** Languages written right to left (by primary subtag). */
const MP_RTL_LANGS = new Set(['ar', 'he', 'iw', 'fa', 'ur', 'yi', 'ps', 'ckb', 'dv', 'sd', 'ug']);

/** True if a language code (e.g. "ar", "he-IL") is written right to left. */
MP.subs.isRtl = function isRtl(lang) {
  return MP_RTL_LANGS.has(String(lang || '').toLowerCase().split('-')[0]);
};

// Set by parseAny for the duration of one (synchronous) parse: keep direction marks for RTL tracks.
let mpKeepBidi = false;

/** Languages written without spaces between words (by primary subtag). */
const MP_NO_SPACE_LANGS = new Set(['ja', 'zh', 'yue', 'th', 'lo', 'my', 'km']);

// Set by parseAny for the duration of one parse: the track's language is written without spaces.
let mpNoSpaces = false;

// Set by parseAny for the duration of one parse: what separates a subtitle's lines in its text. Japanese and
// Chinese use a full-width space, as between subtitles (ui.js `_cueJoiner`); other languages a normal one.
let mpLineGap = ' ';

/**
 * Tidy a subtitle line: drop zero-width characters and collapse whitespace. Invisible direction marks are
 * dropped too (Netflix sprinkles them into Japanese subtitles), except when `keepBidi` is set: right-to-left
 * languages need them to place punctuation and embedded Latin/numbers correctly. Inline furigana such as
 * 石田（いしだ） is kept on purpose: it's there because the kanji (usually a name) isn't guessable.
 */
MP.subs.cleanLine = function cleanLine(s, keepBidi = false) {
  return s
    .replace(keepBidi ? /[​﻿]/g : /[​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/[ \t\r\n]+/g, ' ')
    .trim();
};

/** Build a cue from timing and raw lines, joining the lines with `joiner`; returns null if it has no text. */
function mpMakeCue(start, end, rawLines, joiner = ' ') {
  const lines = rawLines.map((l) => MP.subs.cleanLine(l, mpKeepBidi)).filter(Boolean);
  if (!lines.length || !(end > start)) return null;
  return { start, end, lines, text: lines.join(joiner) };
}

/** Sort cues and drop exact duplicates (same time + text). */
function mpFinish(cues) {
  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const c of cues) {
    const prev = out[out.length - 1];
    if (prev && prev.start === c.start && prev.end === c.end && prev.text === c.text) continue;
    out.push(c);
  }
  return out;
}

/** Parse a TTML/IMSC time expression into seconds. */
function mpTtmlTime(v, tickRate, frameRate) {
  if (!v) return NaN;
  v = v.trim();
  let m;
  if ((m = /^(\d+(?:\.\d+)?)t$/.exec(v))) return parseFloat(m[1]) / tickRate;
  if ((m = /^(\d+(?:\.\d+)?)ms$/.exec(v))) return parseFloat(m[1]) / 1000;
  if ((m = /^(\d+(?:\.\d+)?)s$/.exec(v))) return parseFloat(m[1]);
  if ((m = /^(\d+(?:\.\d+)?)m$/.exec(v))) return parseFloat(m[1]) * 60;
  if ((m = /^(\d+(?:\.\d+)?)h$/.exec(v))) return parseFloat(m[1]) * 3600;
  if ((m = /^(\d+(?:\.\d+)?)f$/.exec(v))) return parseFloat(m[1]) / frameRate;
  if ((m = /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(v))) return +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]);
  if ((m = /^(\d+):(\d{2}):(\d{2}):(\d+(?:\.\d+)?)$/.exec(v))) {
    return +m[1] * 3600 + +m[2] * 60 + +m[3] + parseFloat(m[4]) / frameRate;
  }
  return NaN;
}

/** Parse Netflix IMSC 1.1 / TTML. Ruby readings (tts:ruby="text") are dropped so only the base text remains. */
MP.subs.parseTtml = function parseTtml(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Subtitle XML could not be parsed');
  const root = doc.documentElement;
  const tickRate = parseFloat(mpAttr(root, 'tickRate')) || 10000000;
  const frameRate = parseFloat(mpAttr(root, 'frameRate')) || 30;

  const styles = new Map();
  for (const s of doc.getElementsByTagNameNS('*', 'style')) {
    const id = mpAttr(s, 'id');
    if (id) styles.set(id, s);
  }

  /** Resolve an element's tts:ruby role, following style references. */
  function rubyRole(el, depth = 0) {
    const own = mpAttr(el, 'ruby');
    if (own) return own;
    const refs = (el.getAttribute('style') || '').split(/\s+/).filter(Boolean);
    for (const r of refs) {
      const s = styles.get(r);
      if (s && depth < 5) {
        const v = rubyRole(s, depth + 1);
        if (v) return v;
      }
    }
    return null;
  }

  /** Append an element's visible text to lines, splitting on <br>. */
  function collect(node, lines) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        lines[lines.length - 1] += child.nodeValue.replace(/[\r\n\t]+/g, '');
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.localName === 'br') { lines.push(''); continue; }
        const role = rubyRole(child);
        if (role === 'text' || role === 'textContainer' || role === 'delimiter') continue;
        collect(child, lines);
      }
    }
  }

  const cues = [];
  for (const p of doc.getElementsByTagNameNS('*', 'p')) {
    const start = mpTtmlTime(mpAttr(p, 'begin'), tickRate, frameRate);
    let end = mpTtmlTime(mpAttr(p, 'end'), tickRate, frameRate);
    if (Number.isNaN(end)) end = start + (mpTtmlTime(mpAttr(p, 'dur'), tickRate, frameRate) || 0);
    if (Number.isNaN(start)) continue;
    const lines = [''];
    collect(p, lines);
    const cue = mpMakeCue(start, end, lines, mpLineGap);
    if (cue) cues.push(cue);
  }
  return mpFinish(cues);
};

/** Decode HTML entities and strip tags from a WebVTT/srv3 text line. */
function mpStripTags(s) {
  const noRuby = s.replace(/<rt>[\s\S]*?<\/rt>/g, '').replace(/<rp>[\s\S]*?<\/rp>/g, '');
  const doc = new DOMParser().parseFromString(`<body>${noRuby.replace(/<[^>]*>/g, '')}</body>`, 'text/html');
  return doc.body.textContent || '';
}

/** Parse WebVTT. */
MP.subs.parseVtt = function parseVtt(text) {
  const cues = [];
  const blocks = text.replace(/\r/g, '').split(/\n\n+/);
  /** Parse a VTT timestamp into seconds. */
  const toSec = (t) => {
    const parts = t.trim().split(':');
    let s = 0;
    for (const p of parts) s = s * 60 + parseFloat(p.replace(',', '.'));
    return s;
  };
  for (const block of blocks) {
    const lines = block.split('\n');
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const [a, b] = lines[ti].split('-->');
    const start = toSec(a);
    const end = toSec(b.trim().split(/\s+/)[0]);
    const cue = mpMakeCue(start, end, lines.slice(ti + 1).map(mpStripTags));
    if (cue) cues.push(cue);
  }
  return mpFinish(cues);
};

/**
 * The caption windows of a YouTube json3 file, read the way YouTube's player reads them. A window is declared by
 * an event with an `id`, with a position (wpWinPositions, which holds the row count rcRows) and a style
 * (wsWinStyles; mhModeHint 2 makes it a roll-up window, which is what auto-captions use). Entries of both tables
 * can inherit from a parent entry. Returns a Map: window id -> { rollUp, rows }.
 */
function mpYtJson3Windows(data) {
  /** Resolve a json3 table whose entries may name a parent entry (by index) to inherit from. */
  const table = (list, parentKey) => {
    const out = [];
    for (const e of list || []) out.push({ ...(e[parentKey] ? out[e[parentKey]] : null), ...e });
    return out;
  };
  const positions = table(data.wpWinPositions, 'wpParentId');
  const styles = table(data.wsWinStyles, 'wsParentId');
  const windows = new Map();
  for (const ev of data.events || []) {
    if (!ev.id) continue;
    const pos = (ev.wpWinPosId && positions[ev.wpWinPosId]) || {};
    const style = (ev.wsWinStyleId && styles[ev.wsWinStyleId]) || {};
    // Vertical text swaps rows and columns, as in YouTube's player.
    const vertical = style.pdPrintDir === 2 || style.pdPrintDir === 3;
    const rows = vertical ? (ev.ccColCount ?? pos.ccCols) : (ev.rcRowCount ?? pos.rcRows);
    windows.set(String(ev.id), { rollUp: style.mhModeHint === 2, rows: rows > 0 ? rows : 0 });
  }
  return windows;
}

/**
 * Parse YouTube json3 captions. isAuto: auto-generated captions overlap, so ends are clamped to the next start.
 * A cue from a roll-up window with a row limit gets `win` (the window's id) and `rows` (the limit), which
 * `shownAt` uses to show only that window's newest rows, as YouTube does.
 */
MP.subs.parseYtJson3 = function parseYtJson3(text, isAuto) {
  const data = JSON.parse(text);
  const windows = mpYtJson3Windows(data);
  const cues = [];
  let anon = 0;
  for (const ev of data.events || []) {
    if (ev.id || !ev.segs || ev.aAppend) continue; // window declarations; appended line breaks
    const winId = ev.wWinId ? String(ev.wWinId) : `_${anon++}`; // no window: YouTube makes a fresh one
    const win = windows.get(winId) || { rollUp: false, rows: 0 };
    // A roll-up window ignores a bare "\n" segment unless it opens the event, as YouTube's player does.
    const segs = win.rollUp ? ev.segs.filter((s, k) => k === 0 || s.utf8 !== '\n') : ev.segs;
    const raw = segs.map((s) => s.utf8 || '').join('');
    const start = (ev.tStartMs || 0) / 1000;
    const end = start + (ev.dDurationMs || 0) / 1000;
    // A roll-up window's rows are just where the text wrapped (in Japanese often mid-word), so in a language
    // written without spaces they join with nothing.
    const cue = mpMakeCue(start, end, raw.split('\n'), win.rollUp && mpNoSpaces ? '' : ' ');
    if (!cue) continue;
    if (win.rollUp && win.rows) Object.assign(cue, { win: winId, rows: win.rows });
    cues.push(cue);
  }
  return mpTrimRolling(mpFinish(cues), isAuto);
};

/**
 * YouTube auto-captions roll: each line stays on screen while the next one appears beneath it. For selecting
 * and recording, a line ends where the next begins (`end`); `showEnd` keeps the original end so the overlay
 * can still show earlier lines like YouTube does (a word split across lines stays readable). How many lines a
 * roll-up window shows at once is up to its row limit (see `shownAt`), not the cues' timing.
 */
function mpTrimRolling(out, isAuto) {
  if (!isAuto) return out;
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].end > out[i + 1].start && out[i + 1].start > out[i].start) {
      out[i].showEnd = out[i].end;
      out[i].end = out[i + 1].start;
    }
  }
  return out;
}

/** Parse YouTube srv3 XML captions (<timedtext><body><p t= d=>). */
MP.subs.parseYtSrv3 = function parseYtSrv3(text, isAuto) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const cues = [];
  for (const p of doc.getElementsByTagName('p')) {
    const start = (parseFloat(p.getAttribute('t')) || 0) / 1000;
    const end = start + (parseFloat(p.getAttribute('d')) || 0) / 1000;
    const cue = mpMakeCue(start, end, (p.textContent || '').split('\n'));
    if (cue) cues.push(cue);
  }
  return mpTrimRolling(mpFinish(cues), isAuto);
};

/** Detect the format of a subtitle file and parse it. `lang` is the track's language (keeps RTL marks). */
MP.subs.parseAny = function parseAny(text, { isAuto = false, lang = '' } = {}) {
  const t = text.trimStart();
  mpKeepBidi = MP.subs.isRtl(lang);
  const primary = String(lang || '').toLowerCase().split('-')[0];
  mpNoSpaces = MP_NO_SPACE_LANGS.has(primary);
  mpLineGap = primary === 'ja' || primary === 'zh' ? '　' : ' ';
  try {
    if (t.startsWith('{')) return MP.subs.parseYtJson3(t, isAuto);
    if (t.startsWith('WEBVTT')) return MP.subs.parseVtt(t);
    if (t.startsWith('<')) {
      if (/<timedtext[\s>]/.test(t.slice(0, 500))) return MP.subs.parseYtSrv3(t, isAuto);
      return MP.subs.parseTtml(t);
    }
    throw new Error('Unknown subtitle format');
  } finally {
    mpKeepBidi = false;
    mpNoSpaces = false;
    mpLineGap = ' ';
  }
};

/** Index of the cue to treat as "current" at time t: an active cue, else the most recent one that started. */
MP.subs.cueAt = function cueAt(cues, t) {
  let lo = 0;
  let hi = cues.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return idx;
};

/** Indices of all cues active at time t. */
MP.subs.activeAt = function activeAt(cues, t) {
  const out = [];
  for (let i = MP.subs.cueAt(cues, t); i >= 0 && t - cues[i].start < 30; i--) {
    if (cues[i].end > t) out.unshift(i);
  }
  return out;
};

/** Indices of all cues on screen at time t: like activeAt, but rolling auto-captions keep their original end. */
MP.subs.visibleAt = function visibleAt(cues, t) {
  const out = [];
  for (let i = MP.subs.cueAt(cues, t); i >= 0 && t - cues[i].start < 30; i--) {
    if ((cues[i].showEnd || cues[i].end) > t) out.unshift(i);
  }
  return out;
};

/**
 * What the overlay shows at time t: the visible cues, except that a roll-up window with a row limit (YouTube's
 * auto-captions) shows only its newest `rows` lines. YouTube's player scrolls older rows out of such a window
 * however long their cues last; other windows show everything that is visible. Returns [{ i, from }]: a cue
 * index and the first of its lines to show.
 */
MP.subs.shownAt = function shownAt(cues, t) {
  const visible = MP.subs.visibleAt(cues, t);
  const used = new Map(); // window -> lines already shown, counting from the newest cue
  const out = [];
  for (let k = visible.length - 1; k >= 0; k--) {
    const i = visible[k];
    const c = cues[i];
    if (!c.rows) { out.unshift({ i, from: 0 }); continue; }
    const room = c.rows - (used.get(c.win) || 0);
    if (room <= 0) continue;
    const from = Math.max(0, c.lines.length - room);
    used.set(c.win, (used.get(c.win) || 0) + c.lines.length - from);
    out.unshift({ i, from });
  }
  return out;
};
