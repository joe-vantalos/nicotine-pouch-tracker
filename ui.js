// ---- Screens and interaction ------------------------------------------------
// Each screen is a function that returns HTML for the current state. Clicks are
// handled in one place through data-act attributes.

let entries = [];      // { inTs, outTs, mg, productId?, tag? }, sorted by inTs
let settings = null;
let cravings = [];     // { ts, tag?, outcome? }
let dataLoaded = false;
let overlay = null;    // the open sheet or panel, with its form state
let ui = { range: 'week', scoreOpen: 0, phaseOpen: null, readTs: null, learnOpen: null, zoom: 24, bodyOpen: null, pick: 'none', coachOpen: false, planWhy: false, whatIfWhy: false };
let toastTimer = null, cravingTimer = null;
let lastFlip = 0;      // when a pouch last went in or out, to ignore a double tap

const $view = document.getElementById('view');
const $overlay = document.getElementById('overlay');
const $toast = document.getElementById('toast');
const $tabs = document.getElementById('tabs');
const $importFile = document.getElementById('importFile');

const APP_VERSION = '2.0.0-rc.6';
const TAGS = ['Work', 'After food', 'Drinking', 'Stress', 'Boredom', 'Habit'];
const ICON_BACK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
const ICON_CLOSE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>';
function chevron(open) { return '<span style="display:inline-flex;flex:none;transition:none;transform:rotate(' + (open ? 90 : 0) + 'deg)">' + ICON_NEXT + '</span>'; }
const ICON_NEXT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

// ---- Helpers ----

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function errText(e) { return e && e.message ? e.message : String(e); }
// Problems go to the toast, which sits above any open sheet. Routine saves need no message.
function showError(text) { toast(text.charAt(0).toUpperCase() + text.slice(1) + '.', null, true); }

function persist() {
  try {
    store.save(entries);
    store.saveSettings(settings);
    store.saveCravings(cravings);
    return true;
  } catch (e) {
    showError('could not save: ' + errText(e));
    return false;
  }
}
function snapshot() { return JSON.stringify({ entries, settings, cravings }); }
function restore(snap) { const s = JSON.parse(snap); entries = s.entries; settings = s.settings; cravings = s.cravings; persist(); render(); }

function toast(text, undoSnap, isError, adjustIn) {
  clearTimeout(toastTimer);
  $toast.innerHTML = '<div class="toast' + (isError ? ' error' : '') + '"><span>' + esc(text) + '</span>' + (undoSnap ? '<button data-act="undo">Undo</button>' : '') + (adjustIn ? '<button class="quiet" data-act="openEdit" data-in="' + adjustIn + '">Adjust</button>' : '') + '</div>';
  $toast.dataset.snap = undoSnap || '';
  toastTimer = setTimeout(() => { $toast.innerHTML = ''; }, isError ? 9000 : 6000);
}

function ring(frac, color, size, stroke) {
  const C = 2 * Math.PI * 15, f = Math.max(0, Math.min(1, frac || 0));
  return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 36 36" aria-hidden="true">' +
    '<circle cx="18" cy="18" r="15" fill="none" stroke="var(--track)" stroke-width="' + stroke + '"/>' +
    (f > 0 ? '<circle cx="18" cy="18" r="15" fill="none" stroke="' + color + '" stroke-width="' + stroke + '" stroke-linecap="round" stroke-dasharray="' + (f * C).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 18 18)"/>' : '') +
    '</svg>';
}
// Strength is plain: colour is kept for moving away from nicotine (mint) and for over (amber).
function mgColor(mg) { return mg > 6 ? 'var(--text)' : 'var(--soft)'; }

// Rises in white, falls in mint: each pouch is the white stem, and the level leaving you the green.
function trendPaths(pts, path, attrs) {
  let out = '', run = [pts[0]], rising = null;
  const flush = () => { if (run.length > 1) out += '<path d="' + path(run) + '" fill="none" stroke="' + (rising ? '#F4F5F6' : '#7DF7C8') + '" ' + attrs + '/>'; };
  for (let i = 1; i < pts.length; i++) {
    const up = pts[i][1] > pts[i - 1][1] + 0.01;
    if (rising === null) rising = up;
    if (up !== rising) { flush(); run = [pts[i - 1]]; rising = up; }
    run.push(pts[i]);
  }
  flush();
  return out;
}
const AVATAR = '<a class="avatar" href="#profile" aria-label="Profile">J</a>';
function header(title, sub, back) {
  const titles = '<div><div class="h1" role="heading" aria-level="1">' + esc(title) + '</div>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>';
  if (back) return '<a class="back" href="#' + back + '" aria-label="Back">' + ICON_BACK + 'Back</a>' + titles;
  return '<div class="head">' + titles + AVATAR + '</div>';
}
// Now opens on the logo, not a heading: the day and time are what you need here.
function headerNow(line, sub) {
  return '<div class="head"><div class="head-main"><img class="mark" src="icons/logo.svg?v=3" alt="Pouch Tracker" width="40" height="40"><div><div class="strong" role="heading" aria-level="1">' + esc(line) + '</div><div class="sub" style="margin-top:0">' + esc(sub) + '</div></div></div>' + AVATAR + '</div>';
}

// ---- Shared state for one render ----

function context() {
  const now = Date.now(), today = dayStart(now);
  const active = entries.find(e => e.outTs === null) || null;
  const plan = planState(entries, settings, now);
  const c = {
    now, today, active, plan,
    base: baselineInfo(entries, settings, now),
    todayStats: dayStats(entries, settings, today, now),
    usual: usualProduct(settings),
    usualMin: usualMinutes(entries),
    after: aftercareState(entries, settings, now)
  };
  c.tip = coachTip({ entries, settings, now, plan, active, today: c.todayStats });
  return c;
}

// Entries as they will be if the active pouch comes out at its usual time.
function projected(c) {
  if (!c.active) return entries;
  return entries.map(e => e === c.active ? { ...e, outTs: Math.max(c.now, e.inTs + c.usualMin * MIN) } : e);
}

// ---- Now ----

function viewFirstRun(c) {
  return headerNow(fmtDay(c.now) + ' · ' + fmtTime(c.now), 'Getting started') +
    '<div class="hero">' + tailDial(c, { empty: true, center: '<div class="strong dial-first" role="heading" aria-level="1">Log your first pouch.</div><div class="small">One tap in, one tap out.</div>' }) +
    logButtons(c) + '</div>' + baselineCard(c);
}

function viewNow(c) {
  if (!entries.length) return viewFirstRun(c);
  if (c.after) return viewAftercare(c);
  const sub = c.plan ? 'Plan week ' + c.plan.week : c.base.complete ? 'Baseline ready' : 'Baseline day ' + c.base.day + ' of 7';
  return headerNow(fmtDay(c.now) + ' · ' + fmtTime(c.now), sub) + pouchCard(c) + doseNote(c) + backupCard(c) + (c.plan ? '' : baselineCard(c)) + weekStrip(c) + longestLine(c) +
    (c.plan ? planCard(c) : '') +
    '<div class="row section"><div class="label">Today\'s log</div><div class="small">' +
    (c.todayStats.gaps.length ? 'Longest gap ' + fmtMin(Math.max(...c.todayStats.gaps)) : '') +
    (pricesKnown(settings) ? ' · ' + fmtMoney(c.todayStats.spend) : '') + '</div></div>' +
    logList(c.todayStats.list, c);
}

// ---- The tail ----
// The app's own picture, from the logo's fade: the nicotine in you, leaving. It runs round a
// 12-hour clock from the time now. Its width is the estimated level at that moment, so it
// thins as the level halves, and it ends where the level reaches close to none. It rises
// in white while a pouch is releasing and falls in mint. It assumes no more pouches, and says so.
const TAIL = { size: 340, mid: 170, inner: 112, rim: 153, perNg: 1.4, maxW: 36, reach: 11.75 * HOUR };
const TAIL_FADE = [[0, [125, 247, 200]], [0.4, [94, 224, 176]], [0.75, [30, 184, 137]], [1, [12, 112, 83]]];

function tailColour(t) {
  let i = 1;
  while (i < TAIL_FADE.length - 1 && t > TAIL_FADE[i][0]) i++;
  const [t0, a] = TAIL_FADE[i - 1], [t1, b] = TAIL_FADE[i], k = clamp((t - t0) / (t1 - t0), 0, 1);
  return 'rgb(' + a.map((v, n) => Math.round(v + (b[n] - v) * k)).join(' ') + ')';
}
function tailAngle(ts) {
  const d = new Date(ts);
  return (d.getHours() % 12 + d.getMinutes() / 60 + d.getSeconds() / 3600) / 12 * 2 * Math.PI;
}
function tailPoint(r, a) { return (TAIL.mid + r * Math.sin(a)).toFixed(1) + ' ' + (TAIL.mid - r * Math.cos(a)).toFixed(1); }
function tailArc(r, a0, a1) {
  const sweep = a1 - a0;
  if (sweep >= 2 * Math.PI - 0.01) return 'M' + tailPoint(r, 0) + 'A' + r + ' ' + r + ' 0 1 1 ' + tailPoint(r, Math.PI) + 'A' + r + ' ' + r + ' 0 1 1 ' + tailPoint(r, 0);
  return 'M' + tailPoint(r, a0) + 'A' + r + ' ' + r + ' 0 ' + (sweep > Math.PI ? 1 : 0) + ' 1 ' + tailPoint(r, a1);
}

// The level from now on, or from the pouch going in, and the times it passes the two marks.
function tailData(c) {
  const base = projected(c), head = c.active ? c.active.inTs : c.now;
  const series = levelSeries(base, head, head + 36 * HOUR, c.now, settings);
  const cur = levelNow(base, c.now, 'mid');
  let peak = 0;
  series.forEach((p, i) => { if (p[1] > series[peak][1]) peak = i; });
  const after = series.slice(peak).filter(p => p[0] >= c.now);
  const below = lim => { const p = after.find(q => q[1] < lim); return p ? p[0] : null; };
  const next = series.find(p => p[0] > c.now);
  return { head, series, cur, peak, rising: !!next && next[1] > cur + 0.01, lowTs: cur >= LOW_NGML || (c.active && series[peak][1] >= LOW_NGML) ? below(LOW_NGML) : null, clearTs: below(0.5) };
}

function tailDial(c, opt) {
  const { size, mid, inner, rim, perNg, maxW, reach } = TAIL, d = tailData(c);
  // On What if: the level with one more pouch, whose extra shows in white beyond the mint.
  const over = opt.adds ? levelSeries(projected(c).concat([opt.adds]), d.head, d.head + 36 * HOUR, c.now, settings) : null;
  // One scale for everyday levels, so tails compare from day to day. It only narrows for a level too wide to fit.
  const top = Math.max(...d.series.concat(over || []).filter(p => p[0] <= d.head + reach).map(p => p[1]), 1);
  const scale = Math.min(perNg, maxW / top), width = v => Math.max(v * scale, 1.5);
  const key = (opt.tag || '') + (opt.empty ? 'e' : c.after ? 'a' : c.active ? 'i' + c.active.inTs : 'o' + (entries.at(-1) || {}).outTs);
  const animate = ui.tailKey !== key;
  ui.tailKey = key;
  const pts = d.series.filter(p => p[0] <= d.head + reach && (p[0] <= (d.clearTs || Infinity) || p[0] <= c.now));
  const a0 = tailAngle(d.head), angleOf = ts => a0 + (ts - d.head) / (12 * HOUR) * 2 * Math.PI;
  let tail = '', glow = '';
  const showTail = !opt.empty && (over || (pts.length > 1 && (c.active || d.cur >= 0.5)));
  if (showTail) {
    const fall0 = d.series[d.peak][0], fall1 = pts.at(-1)[0];
    const band = run => 'M' + run.map(p => tailPoint(inner + width(p[1]), angleOf(p[0]))).concat(run.map(p => tailPoint(inner, angleOf(p[0]))).reverse()).join('L') + 'Z';
    if (over) {
      const inReach = over.filter(p => p[0] <= d.head + reach), end = inReach.reduce((n, p, i) => p[1] >= 0.5 ? i : n, 0);
      tail += '<path d="' + band(inReach.slice(0, end + 2)) + '" fill="var(--text)"/>';
    }
    const rise = pts.slice(0, Math.max(0, pts.findIndex(p => p[0] === fall0)) + 1);
    if (rise.length > 1) tail += '<path d="' + band(rise) + '" fill="var(--text)"/>';
    const fall = pts.slice(Math.max(0, rise.length - 1));
    fall.slice(1).forEach((p, i) => {
      const q = fall[i], a = angleOf(q[0]), b = angleOf(p[0]) + 0.012;
      const shape = 'M' + tailPoint(inner, a) + 'L' + tailPoint(inner + width(q[1]), a) + 'L' + tailPoint(inner + width(p[1]), b) + 'L' + tailPoint(inner, b) + 'Z';
      const fade = clamp((fall1 - p[0]) / (0.2 * (fall1 - fall0)), 0.15, 1);
      tail += '<path d="' + shape + '" fill="' + tailColour((p[0] - fall0) / Math.max(1, fall1 - fall0)) + '"' + (fade < 1 ? ' opacity="' + fade.toFixed(2) + '"' : '') + (animate ? ' style="animation-delay:' + (i * 5) + 'ms"' : '') + '/>';
    });
    const out = pts.map(p => tailPoint(inner + width(p[1]), angleOf(p[0]))), back = pts.map(p => tailPoint(inner, angleOf(p[0]))).reverse();
    glow = '<svg class="dial-glow" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true"><path d="M' + out.concat(back).join('L') + 'Z"/></svg>';
  } else if (opt.empty) {
    tail = '<circle class="dial-rim" cx="' + mid + '" cy="' + mid + '" r="' + (inner + 1) + '"/>';
  } else {
    // Close to none: the tail has run out, and only the thin ring is left.
    tail = '<circle class="dial-clear" cx="' + mid + '" cy="' + mid + '" r="' + (inner + 1) + '"/>';
    glow = '<svg class="dial-glow" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true"><circle cx="' + mid + '" cy="' + mid + '" r="' + (inner + 2) + '" fill="none" stroke-width="14"/></svg>';
  }
  let ticks = '';
  for (let h = 0; h < 12; h++) {
    const a = h / 12 * 2 * Math.PI, major = h % 3 === 0;
    if (major) ticks += '<text class="dial-hour" x="' + (mid + 163 * Math.sin(a)).toFixed(1) + '" y="' + (mid - 163 * Math.cos(a) + 4).toFixed(1) + '">' + (h || 12) + '</text>';
    else ticks += '<path class="dial-tick" d="M' + tailPoint(rim + 6, a) + 'L' + tailPoint(rim + 11, a) + '"/>';
  }
  // The clock you are on: the gap you are waiting out, or the time this pouch has been in.
  let line = '';
  if (opt.rim) {
    const from = tailAngle(opt.rim.from), to = from + Math.min((opt.rim.to - opt.rim.from) / (12 * HOUR), 0.99) * 2 * Math.PI, at = from + clamp((c.now - opt.rim.from) / (12 * HOUR), 0, 0.99) * 2 * Math.PI;
    line = '<path class="dial-rim" d="' + tailArc(rim, from, to) + '"/>' + '<path class="dial-rim on" style="stroke:' + opt.rim.colour + '" d="' + tailArc(rim, from, Math.max(from + 0.01, opt.rim.past ? at : Math.min(at, to))) + '"/>';
  }
  // Aftercare: the rim fills over the first 3 months, so the dial moves with the days.
  if (opt.fill !== undefined) line = '<path class="dial-rim" d="' + tailArc(rim, 0, 2 * Math.PI) + '"/><path class="dial-rim on" style="stroke:var(--mint-hot)" d="' + tailArc(rim, 0, Math.max(0.02, opt.fill * 2 * Math.PI)) + '"/>';
  const hand = !showTail || c.active ? '' : '<path class="dial-now" d="M' + tailPoint(inner - 5, tailAngle(c.now)) + 'L' + tailPoint(inner + maxW + 1, tailAngle(c.now)) + '"/>';
  return '<div class="dial' + (opt.compact ? ' compact' : '') + '">' + glow + '<svg class="dial-face' + (animate ? ' draw' : '') + '" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + esc(opt.label || 'The nicotine in you, leaving') + '">' + ticks + line + tail + hand + '</svg>' +
    '<div class="dial-center">' + opt.center + '</div>' + (opt.corners && showTail ? tailCorners(over ? tailCrossings(over, c.now) : d) : '') + '</div>';
}

// When a series last falls past each mark, for a tail that may rise again first.
function tailCrossings(series, now) {
  const ahead = series.filter(p => p[0] >= now);
  const cross = lim => { const i = ahead.reduce((n, p, k) => p[1] >= lim ? k : n, -1); return i >= 0 && ahead[i + 1] ? ahead[i + 1][0] : null; };
  return { lowTs: cross(LOW_NGML), clearTs: cross(0.5) };
}

// The two times the tail passes, in the dial's corners, and what they assume, underneath.
function tailCorners(d) {
  const mark = (side, text, ts) => ts ? '<div class="dial-mark ' + side + '"><span>' + text + '</span><b>' + fmtTime(ts) + '</b></div>' : '';
  return mark('l', 'Below ' + LOW_NGML + ' ng/mL', d.lowTs) + mark('r', 'Close to none', d.clearTs);
}
function tailWords(c) {
  const d = tailData(c), usual = usualLevel(entries, settings, c.now);
  if (d.cur < 0.5 && !c.active) return 'Close to none in your blood.';
  const state = [d.rising ? 'Rising.' : null, usual ? vsUsual(d.cur, usual) + '.' : null].filter(Boolean).join(' ');
  return (state ? state + ' ' : '') + 'Times are an estimate, if ' + (c.active ? 'this is' : 'that was') + ' the last one.';
}
function tailLevel(c) {
  const cur = tailData(c).cur;
  return cur < 0.5 ? 'Close to none' : 'About ' + fmtNg(cur) + ' ng/mL';
}
function tailLink(c, dial) {
  return '<a class="dial-link" href="#nicotine">' + dial + '<div class="dial-words"><span>' + esc(tailWords(c)) + '</span>' + ICON_NEXT + '</div></a>';
}

function doseNote(c) {
  if (!doubledUp(entries, c.active)) return '';
  return '<div class="card dashed"><div class="strong" style="font-size:14px">This roughly doubles the dose.</div>' +
    '<div class="small" style="margin-top:4px">This pouch went in within an hour of the last one. Most of the last one is still in your blood, because it halves only about every 2 hours.</div></div>';
}

// A day's ring: hours below the low level, with a number inside.
function dayRing(hours, num, over) {
  return '<span class="dayring">' + ring(hours / 24, 'var(--mint-hot)', 36, 2.8) + (num === null ? '' : '<span class="daynum"' + (over ? ' style="color:var(--warn)"' : '') + '>' + num + '</span>') + '</span>';
}

// Each ring is time spent below the low level that day, so a pouch-free day is the fullest.
// The number is the day's pouches, amber when over target. Days before logging began are blank.
function weekStrip(c) {
  const first = entries.length ? dayStart(entries[0].inTs) : null;
  let s = '<div class="card week-card"><div class="week">';
  for (let i = 6; i >= 0; i--) {
    const d = addDays(c.today, -i), st = dayStats(entries, settings, d, c.now);
    const t = c.plan && d >= c.plan.start ? targetOn(c.plan, d) : null;
    const ref = t ? (c.plan.mode === 'count' ? t.count : t.mg) : null;
    const val = c.plan && c.plan.mode === 'strength' ? st.mg : st.count;
    const over = ref !== null && val > ref;
    const tracked = first !== null && d >= first;
    const hours = tracked ? hoursBelow(levelSeries(entries, d, Math.min(addDays(d, 1), c.now), c.now, settings), LOW_NGML) : 0;
    const label = new Date(d).toLocaleDateString('en-GB', { weekday: 'short' })[0];
    s += '<button data-act="openDay" data-day="' + d + '" class="' + (i === 0 ? 'today' : '') + '" aria-label="' + esc(fmtDay(d)) + ', ' + st.count + ' pouches' + (over ? ', over target' : '') + (tracked ? ', ' + fmtMin(hours * 60) + ' below ' + LOW_NGML + ' ng/mL' : '') + '">' +
      dayRing(hours, tracked ? st.count : null, over) + label + '</button>';
  }
  return s + '</div>' + (first === null ? '' : '<div class="small" style="text-align:center;margin-top:6px">Ring: hours below ' + LOW_NGML + ' ng/mL. Number: pouches.</div>') + '</div>';
}

// The two ways to log, side by side and the same size. Whichever moment you remember, one tap.
function logButtons(c) {
  const off = dataLoaded ? '' : ' disabled';
  return '<div class="row log-row"><button class="btn primary log-btn" data-act="putIn"' + off + '><span>Put in</span><span class="log-sub">' + esc(c.usual.name) + '</span></button>' +
    '<button class="btn outline log-btn" data-act="tookOut"' + off + '><span>Took one out</span><span class="log-sub">Counts as ' + c.usualMin + 'm in</span></button></div>';
}

function pouchCard(c) {
  const level = '<div class="dial-level">' + esc(tailLevel(c)) + '</div>';
  if (c.active) {
    const el = (c.now - c.active.inTs) / MIN, long = el > c.usualMin * 2;
    const center = '<div class="row dial-state" style="gap:6px"><span style="width:8px;height:8px;border-radius:4px;background:var(--text)"></span><span class="label" style="color:var(--text)">Pouch in</span></div>' +
      '<div class="hero-num">' + fmtMin(el) + '</div><div class="small">of your usual ' + c.usualMin + 'm</div>' + level;
    const dial = tailDial(c, { center, corners: true, label: 'The nicotine in you, rising with this pouch and then falling', rim: { from: c.active.inTs, to: c.active.inTs + (long ? el : c.usualMin) * MIN, colour: long ? 'var(--warn)' : 'var(--text)' } });
    return '<div class="hero">' + tailLink(c, dial) +
      coachLine(c) +
      '<div class="row" style="margin-top:12px"><button class="btn primary flex" data-act="takeOut"' + (dataLoaded ? '' : ' disabled') + '>Take out</button>' +
      '<button class="btn outline" data-act="openEdit" data-in="' + c.active.inTs + '">Edit</button></div></div>';
  }
  const last = [...entries].reverse().find(e => e.outTs);
  const since = last ? fmtMin((c.now - last.outTs) / MIN) : '–';
  // The gap fills while you wait, so the thing that grows here is time away from nicotine.
  // Hidden from the target on: a filled rim would read as good news when the day's plan is used up.
  const reached = c.plan && (c.plan.mode === 'count' ? c.todayStats.count >= c.plan.targets.count : c.todayStats.mg >= c.plan.targets.mg);
  let rim = null, label = 'The nicotine in you, leaving';
  if (c.plan && last && !reached) {
    const gap = c.plan.targets.gap * MIN, left = last.outTs + gap - c.now;
    if (left > 0) { rim = { from: last.outTs, to: last.outTs + gap, colour: 'var(--mint-hot)' }; label += '. ' + fmtMin(left / MIN) + ' of this week\'s gap to go'; }
  }
  const center = '<div class="label dial-state">No pouch in</div><div class="hero-num">' + since + '</div><div class="small">since the last one</div>' + level;
  return '<div class="hero">' + tailLink(c, tailDial(c, { center, corners: true, label, rim })) +
    coachLine(c) +
    logButtons(c) + '<button class="btn outline accent-line craving-btn" data-act="openCraving">I\'m craving</button></div>';
}

function baselineCard(c) {
  if (!c.base.complete) {
    let dots = '';
    for (let i = 1; i <= 7; i++) dots += '<div style="height:8px;border-radius:4px;background:' + (i < c.base.day ? 'var(--accent)' : i === c.base.day ? 'var(--text)' : 'var(--track)') + '"></div>';
    return '<div class="card"><div class="label">Baseline · day ' + c.base.day + ' of 7</div>' +
      '<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px;margin-top:12px">' + dots + '</div>' +
      '<div class="strong" style="font-size:20px;margin-top:14px;line-height:1.3">Use pouches as you normally would, and log every one.</div>' +
      '<div class="body" style="margin-top:8px">No targets yet. The app needs to see your normal before it can help you change it. Your plan starts after day 7.</div></div>';
  }
  const B = periodStats(entries, settings, c.base.start, c.base.end, c.now);
  return '<div class="card coach"><div class="label accent">Baseline ready</div>' +
    '<div class="strong" style="font-size:20px;margin-top:8px;line-height:1.3">Your normal: ' + B.avgCount.toFixed(1) + ' pouches and ' + Math.round(B.avgMg) + ' mg a day.</div>' +
    '<div class="body" style="margin-top:8px">Average gap ' + fmtMin(B.avgGap) + ', first pouch ' + fmtMin(B.avgFirst) + ' after waking. Start a plan to step down from here to zero.</div>' +
    '<div class="row" style="margin-top:14px"><button class="btn accent flex" data-act="startPlan">Start my plan</button><a class="btn outline" href="#plan">Options</a></div></div>';
}

// Estimated level now, at the low or high end of the likely range or in the middle.
function levelNow(base, now, band) {
  return levelSeries(base, now - 10 * MIN, now, now, settings, band).at(-1)[1];
}

function fmtNg(v) { return v < 0.5 ? '0' : String(Math.round(v)); }

// A level against your own usual daytime level.
function vsUsual(ng, usual) {
  if (ng < 0.5) return 'Close to none';
  if (!usual) return 'Your usual level shows after a day of logging';
  const r = ng / usual;
  if (r > 1.15) return 'About ' + (Math.round(r * 10) / 10) + ' times your usual daytime level';
  if (r >= 0.85) return 'About your usual daytime level';
  return 'About ' + Math.max(5, Math.round(r * 20) * 5) + '% of your usual daytime level';
}

// What the level means in the body right now.
function inYourBody(ng, rising) {
  if (ng < 0.5) return 'Close to no nicotine in your blood, and few receptors filled.';
  const rec = ' About ' + Math.round(receptorShare(ng) * 100) + '% of your main nicotine receptors are filled.';
  const high = ng > 50 ? ' Above the usual range for daily smokers.' : '';
  if (rising) return 'Rising while the pouch is in. Heart rate and blood pressure go up within about 5 minutes.' + rec + high;
  if (ng < LOW_NGML) return 'Low and falling: the time cravings and withdrawal can start.' + rec;
  return 'Falling, halving about every 2 hours.' + rec + high;
}

// Pouches as one tick each: white up to the target, amber past it. Mg as a plain bar.
function planCard(c) {
  const t = c.plan.targets, n = c.todayStats.count, mg = c.todayStats.mg;
  let ticks = '';
  for (let i = 0; i < Math.max(n, t.count); i++) {
    ticks += '<span style="flex:1;height:8px;border-radius:2px;background:' + (i >= t.count ? 'var(--warn)' : i < n ? 'var(--text)' : 'var(--track)') + '"></span>';
  }
  const line = (label, val, max, unit) => '<div class="row" style="font-size:12px;font-weight:600"><span>' + label + '</span><span' + (val > max ? ' style="color:var(--warn)"' : '') + '>' + val + ' / ' + max + unit + '</span></div>';
  return '<a class="card" href="#plan"><div class="label">Today vs plan</div><div class="stack" style="margin-top:10px;gap:10px">' +
    '<div>' + line('Pouches', n, t.count, '') + (ticks ? '<div style="display:flex;gap:3px;margin-top:6px">' + ticks + '</div>' : '') + '</div>' +
    '<div>' + line('Nicotine', mg, t.mg, ' mg') + '<div class="track" style="margin-top:6px"><div style="width:' + (t.mg ? Math.min(100, mg / t.mg * 100) : (mg ? 100 : 0)) + '%;background:' + (mg > t.mg ? 'var(--warn)' : 'var(--text)') + '"></div></div></div>' +
    '</div></a>';
}

// The coach's sentence, on the one solid colour on the page: mint, or amber when over.
// It is part of the status block so it is seen on opening. The reason is one tap away.
function coachLine(c) {
  if (!c.tip) return '';
  const over = !c.active && c.plan && (c.plan.mode === 'count' ? c.todayStats.count > c.plan.targets.count : c.todayStats.mg > c.plan.targets.mg);
  return '<div class="coach-tile' + (over ? ' over' : '') + '"><button class="coach-main" data-act="coachWhy" aria-expanded="' + !!ui.coachOpen + '"><span class="coach-title">' + esc(c.tip.title) + '</span>' +
    '<span class="coach-benefit">' + esc(c.tip.benefit) + '</span>' +
    '<span class="coach-why">' + (ui.coachOpen ? 'Less' : 'Why') + chevron(ui.coachOpen) + '</span></button>' +
    (ui.coachOpen ? '<div class="coach-more">' + esc(c.tip.why) + ' <a href="#whatif">What if</a></div>' : '') + '</div>';
}

// A fact that outlasts a slip: shown once a stretch of a day or more exists.
function longestLine(c) {
  const g = longestGap(entries);
  if (g < DAY) return '';
  const d = Math.floor(g / DAY);
  return '<div class="small" style="text-align:center;margin-top:-6px">Longest without a pouch: ' + d + ' day' + (d === 1 ? '' : 's') + '.</div>';
}

function logList(list, c) {
  if (!list.length) return '<div class="card"><div class="body" style="text-align:center">Nothing logged.</div></div>';
  let s = '<div class="list">';
  [...list].reverse().forEach(e => {
    const p = productFor(e, settings), i = entries.indexOf(e);
    const prev = i > 0 ? entries[i - 1] : null;
    const gapMin = prev && prev.outTs && dayStart(prev.inTs) === dayStart(e.inTs) ? (e.inTs - prev.outTs) / MIN : null;
    const gap = gapMin === null ? 'first of the day' : !e.est ? 'gap before ' + fmtMin(gapMin) : gapMin >= 5 ? 'gap before about ' + fmtMin(gapMin) : null;
    const detail = [p.id === settings.usualProductId ? null : p.name, gap, e.tag, e.est ? 'time estimated' : null].filter(Boolean).map(esc).join(' · ');
    s += '<button class="list-row" data-act="openEdit" data-in="' + e.inTs + '"><div>' +
      '<div style="font-size:14px;font-weight:600;font-variant-numeric:tabular-nums">' + fmtTime(e.inTs) + ' – ' + (e.outTs ? fmtTime(e.outTs) : 'now') + '</div><div class="small">' + detail + '</div></div>' +
      '<div style="font-size:14px;font-weight:600;color:' + (e.outTs ? 'var(--soft)' : 'var(--text)') + '">' + (e.outTs ? (e.est ? 'about ' : '') + fmtMin((e.outTs - e.inTs) / MIN) : 'In') + '</div></button>';
  });
  return s + '</div>';
}

// ---- Aftercare (no pouch for a day or more) ----

function viewAftercare(c) {
  const a = c.after;
  const phaseIdx = PHASES.findIndex(p => a.sinceMs / DAY < p.to);
  const open = ui.phaseOpen === null ? phaseIdx : ui.phaseOpen;
  let phases = '';
  PHASES.forEach((p, i) => {
    phases += '<button class="list-row" style="border:0;min-height:44px;align-items:flex-start" data-act="phase" data-i="' + i + '"><div class="row" style="justify-content:flex-start;align-items:flex-start;gap:12px;width:100%">' +
      '<span style="width:12px;height:12px;border-radius:6px;margin-top:4px;flex:none;border:2px solid ' + (i <= phaseIdx ? 'var(--accent)' : 'var(--faint)') + ';background:' + (i < phaseIdx ? 'var(--accent)' : 'transparent') + '"></span>' +
      '<div style="flex:1"><div class="row"><span style="font-size:14px;font-weight:700;color:' + (i <= phaseIdx ? 'var(--text)' : 'var(--muted)') + '">' + p.when + '</span>' +
      (i === phaseIdx ? '<span class="label accent">You are here</span>' : '') + '</div>' +
      (i === open ? '<div class="body" style="color:var(--soft);margin-top:4px">' + p.text + '</div><div class="small" style="margin-top:4px">' + p.src + '</div>' : '') + '</div></div></button>';
  });
  const days = Math.min(14, a.day), bars = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(c.today, -i);
    bars.push(cravings.filter(x => x.ts >= d && x.ts < addDays(d, 1)).length);
  }
  const maxC = Math.max(1, ...bars);
  const stat = (l, v, s) => '<div class="card" style="padding:12px 14px"><div class="label">' + l + '</div><div class="num" style="margin-top:4px">' + v + '</div><div class="small">' + s + '</div></div>';
  const marker = settings.confirmations.find(x => x.fromTs === a.lastOut && !x.approx);
  const center = '<div class="label dial-state" style="color:var(--mint-hot)">Nicotine-free</div><div class="hero-num">Day ' + a.day + '</div><div class="small">since your last pouch</div>';
  return headerNow(fmtDay(c.now) + ' · ' + fmtTime(c.now), 'Aftercare') + '<div class="hero">' + tailDial(c, { center, fill: Math.min(1, a.sinceMs / (90 * DAY)), label: 'The nicotine has run out: only a thin ring is left. The rim fills over your first 3 months' }) +
    '<div class="dial-words" style="justify-content:center;text-align:center"><span>Last pouch ' + esc(fmtDay(a.lastOut)) + ', ' + fmtTime(a.lastOut) + '.' + (marker ? ' You confirmed it on ' + esc(fmtDay(marker.at)) + '.' : '') + ' The outer ring fills over your first 3 months.</span></div></div>' +
    '<button class="btn accent full" data-act="openCraving">I\'m craving</button>' +
    '<div class="grid2">' +
    stat('Not spent', pricesKnown(settings) ? fmtMoney(a.notSpent) : '–', pricesKnown(settings) ? 'At your previous rate' : 'Add tin prices in Profile') +
    stat('Not used', String(a.notUsed), 'Pouches, about ' + a.notUsedMg + ' mg') +
    stat('Nicotine in you', a.sinceMs > DAY ? 'None' : 'About ' + fmtNg(levelNow(entries, c.now, 'mid')) + ' ng/mL', 'Estimate, halves about every 2 hours') +
    stat('Longest ever', fmtMin(a.longest / MIN).replace(/^(\d+)h.*/, (m, h) => h >= 48 ? Math.floor(h / 24) + ' days' : m), a.record ? 'This is your record' : 'Your record so far') +
    '</div><div class="label section" role="heading" aria-level="2">Where you should be by now</div><div class="list" style="padding:4px 0">' + phases + '</div>' +
    '<div class="small">What usually happens, from studies of people who stopped smoking. Pouch users have not been studied yet. Information, not medical advice. Low mood that does not lift is worth taking to a GP.</div>' +
    '<div class="label section" role="heading" aria-level="2">Cravings you logged</div><div class="card"><div class="bars" style="height:64px">' +
    bars.map(v => '<div class="bar" style="height:' + Math.round(v / maxC * 64) + 'px;background:var(--accent)"></div>').join('') +
    '</div><div class="axis"><span>' + (days === 14 ? '14 days ago' : 'Day 1') + '</span><span>Today</span></div>' +
    '<div class="body" style="color:var(--soft);margin-top:8px">' + cravings.filter(x => x.ts > a.lastOut).length + ' since your last pouch.</div></div>';
}

// ---- Your body, now and next ----

// The series behind the chart on screen, for the reading that follows a tap or drag.
let chart = null;

function chartTop(v) { return [20, 30, 40, 60, 80, 100, 150].find(t => t >= v * 1.1) || Math.ceil(v / 50) * 50; }

// The level at `ts` on the chart, with its likely range and what it means.
function readingHtml(ts) {
  const i = clamp(Math.round((ts - chart.from) / (STEP_MIN * MIN)), 0, chart.mid.length - 1);
  const t = chart.mid[i][0], v = chart.mid[i][1], isNow = Math.abs(t - chart.now) < STEP_MIN * MIN;
  // Read it from the curve: at now, from where it goes next; elsewhere, from where it came.
  const rising = isNow ? !!chart.mid[i + 1] && chart.mid[i + 1][1] > v + 0.01 : i > 0 && v > chart.mid[i - 1][1] + 0.01;
  const when = isNow ? 'Now' : t > chart.now ? fmtTime(t) + ', if you take no more' : fmtTime(t);
  return '<div class="label">' + esc(when) + '</div>' +
    '<div class="num" style="margin-top:4px">About ' + fmtNg(v) + ' <span class="small" style="font-size:14px">ng/mL</span></div>' +
    '<div class="small">' + vsUsual(v, chart.usual) + (chart.usual && v >= 0.5 ? ' (' + fmtNg(chart.usual) + ' ng/mL)' : '') + (chart.hi[i][1] >= 0.5 ? ' · likely ' + fmtNg(chart.lo[i][1]) + ' to ' + fmtNg(chart.hi[i][1]) : '') + '</div>' +
    '<div class="body" style="margin-top:6px;color:var(--soft)">' + esc(inYourBody(v, rising)) + '</div>';
}

function showReading() {
  const read = document.getElementById('lvlRead'), mark = document.getElementById('lvlMark');
  if (!chart || !read || !mark) return;
  const picked = ui.readTs !== null && ui.readTs >= chart.from && ui.readTs <= chart.to;
  const ts = picked ? ui.readTs : chart.now;
  read.innerHTML = readingHtml(ts);
  mark.style.display = picked ? '' : 'none';
  mark.style.left = ((ts - chart.from) / (chart.to - chart.from) * 100) + '%';
}

// Times on the hour, with Now marked. Labels too close to Now or the edges are dropped.
function timeAxis(from, to, now) {
  const hours = (to - from) / HOUR, step = hours > 18 ? 6 : hours > 9 ? 3 : 2;
  const pct = t => (t - from) / (to - from) * 100;
  let s = '';
  for (let t = dayStart(from); t < to; t += step * HOUR) {
    const p = pct(t);
    if (p < 6 || p > 94 || Math.abs(t - now) < (to - from) * 0.1) continue;
    s += '<span style="left:' + p.toFixed(1) + '%">' + fmtTime(t) + '</span>';
  }
  const n = pct(now);
  s += '<span style="left:' + n.toFixed(1) + '%;color:var(--text)">Now</span>';
  return '<div class="xaxis">' + s + '</div>';
}

// Now in the middle, the past to the left, the next hours to the right. y-axis in
// ng/mL; your usual level dashed; pouches, likely craving and the 4 hours before bed
// marked beneath the plot, so the curve itself stays clear.
function levelChart(c) {
  const W = 300, H = 170, { from, to, mid, lo, hi } = chart;
  const top = chartTop(Math.max(15, chart.usual || 0, ...hi.map(p => p[1])));
  const x = t => ((clamp(t, from, to) - from) / (to - from) * W).toFixed(1);
  const y = v => (H - Math.min(v, top) / top * H).toFixed(1);
  const path = pts => pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]) + ' ' + y(p[1])).join(' ');
  const step = top <= 20 ? 10 : top <= 60 ? 20 : 50;
  const ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
  const past = mid.filter(p => p[0] <= c.now), future = mid.filter(p => p[0] >= c.now);
  const bed = bedtimeTs(c);
  let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">';
  ticks.forEach(v => { s += '<line x1="0" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>'; });
  if (chart.usual) s += '<line x1="0" x2="' + W + '" y1="' + y(chart.usual) + '" y2="' + y(chart.usual) + '" stroke="var(--muted)" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>';
  s += '<path d="' + path(hi) + ' ' + path([...lo].reverse()).replace('M', 'L') + ' Z" fill="rgba(125,247,200,0.16)"/>';
  if (past.length > 1) s += trendPaths(past, path, 'stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"');
  if (future.length > 1) s += trendPaths(future, path, 'stroke-width="2" stroke-dasharray="4 4" opacity="0.6" vector-effect="non-scaling-stroke"');
  s += '<line x1="' + x(c.now) + '" x2="' + x(c.now) + '" y1="0" y2="' + H + '" stroke="#F4F5F6" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>';
  const pct = v => (100 - Math.min(v, top) / top * 100) + '%';
  const yLabels = ticks.map(v => '<span style="top:' + pct(v) + '">' + v + '</span>').join('');
  const marks = entries.filter(e => (e.outTs || c.now) > from && e.inTs < to).map(e => {
    const a = Math.max(e.inTs, from), b = Math.min(e.outTs || c.now, to);
    return '<span style="position:absolute;left:' + ((a - from) / (to - from) * 100) + '%;width:' + Math.max((b - a) / (to - from) * 100, 1) + '%;top:0;height:8px;border-radius:2px;background:' + mgColor(e.mg) + '"></span>';
  }).join('');
  // A marker for a stretch of time, clipped to the chart.
  const lane = (a, b, color) => {
    if (b <= from || a >= to) return '';
    const l = Math.max(a, from), r = Math.min(b, to);
    return '<span style="position:absolute;left:' + ((l - from) / (to - from) * 100) + '%;width:' + ((r - l) / (to - from) * 100) + '%;top:0;height:4px;border-radius:2px;background:' + color + '"></span>';
  };
  const windows = lane(bed - 4 * HOUR, bed, '#9AA6FF') + (chart.lastIn ? lane(chart.lastIn + CRAVING.backFrom * MIN, chart.lastIn + CRAVING.backLate * MIN, 'var(--warn)') : '');
  const zooms = [6, 12, 24].map(z => '<button class="' + (ui.zoom === z ? 'on' : '') + '" aria-pressed="' + !!(ui.zoom === z) + '" data-act="zoom" data-z="' + z + '">' + z + ' h</button>').join('');
  const key = (style, label) => '<span style="display:inline-flex;align-items:center;gap:6px"><span style="' + style + '"></span>' + label + '</span>';
  return '<div class="segment" style="grid-template-columns:repeat(3,1fr);margin-bottom:12px">' + zooms + '</div>' +
    '<div class="lvl-plot"><div class="lvl-y">' + yLabels + '</div><div class="lvl-area">' + s + '<div class="lvl-mark" id="lvlMark"></div></div></div>' +
    '<div class="lvl-under"><div style="position:relative;height:8px;margin-top:6px">' + marks + '</div><div style="position:relative;height:4px;margin-top:3px">' + windows + '</div>' +
    timeAxis(from, to, c.now) + '<div id="lvlRead" class="lvl-read">' + readingHtml(ui.readTs !== null && ui.readTs >= from && ui.readTs <= to ? ui.readTs : c.now) + '</div>' +
    '<div class="small" style="display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px">' +
    (chart.usual ? key('width:14px;border-top:2px dashed var(--muted)', 'Your usual') : '') +
    key('width:12px;height:8px;border-radius:2px;background:var(--text)', 'Pouch') +
    key('width:12px;height:4px;border-radius:2px;background:var(--warn)', 'Craving likely returns') +
    key('width:12px;height:4px;border-radius:2px;background:#9AA6FF', '4 h before bed') + '</div>' +
    '<div class="small" style="margin-top:6px">Nanograms of nicotine per millilitre of blood, in the arm. Tap or drag to read any time.</div></div>';
}

// Each part of the body: its state now, its next change on your curve, why, what you
// might notice, and the source. Evidence: workspace shared/research/.
function bodySystems(c, cur, base) {
  const last = entries.at(-1), lastIn = last ? last.inTs : null;
  const bed = bedtimeTs(c), ahead = levelSeries(base, c.now, Math.max(bed, c.now + 6 * HOUR) + HOUR, c.now, settings);
  const at = t => (ahead.find(p => p[0] >= t) || ahead.at(-1))[1];
  const halfBy = (ahead.find(p => p[0] > c.now && p[1] <= cur / 2) || [null])[0];
  const amber = 'var(--warn)', green = 'var(--accent)', grey = 'var(--faint)', plain = 'var(--soft)';
  const rec = Math.round(receptorShare(cur) * 100);

  let brainNow, brainNext, brainDot = amber;
  if (!lastIn || c.now - lastIn > DAY) { brainNow = 'No pouch in the last day.'; brainNext = 'Cravings pass with or without a pouch'; brainDot = grey; }
  else {
    const ph = cravingPhase(lastIn, c.now), back = t => fmtTime(lastIn + t * MIN);
    brainNow = cur < 0.5 ? 'Close to no nicotine, and few receptors filled.' : 'About ' + rec + '% of your main nicotine receptors are filled' + (c.active ? ', with a pouch in.' : ', and your level is falling.');
    brainNext = ph === 'easing' ? 'Craving easing now; lowest from about ' + back(CRAVING.lowestFrom)
      : ph === 'lowest' ? 'Craving at its lowest; likely back from about ' + back(CRAVING.backFrom) + ' to ' + back(CRAVING.backTo)
      : ph === 'fading' ? 'Craving likely back from about ' + back(CRAVING.backFrom) + ' to ' + back(CRAVING.backTo)
      : c.active ? 'This pouch went in at ' + fmtTime(lastIn) + '. Studies took pouches out by about 30 minutes, so how a longer one feels is not known'
      : 'Craving has likely come back: your last pouch went in at ' + fmtTime(lastIn);
    if (ph === 'easing' || ph === 'lowest') brainDot = green;
  }
  const lateFrom = bed - 4 * HOUR;
  return [
    { id: 'brain', name: 'Brain and mood', dot: brainDot, now: brainNow, next: brainNext, nextColor: brainDot === green ? plain : amber,
      why: 'A pouch eases craving within 5 to 15 minutes, most at 15 to 40 minutes. As your level falls from its peak, craving returns, usually 60 to 90 minutes after the pouch went in; for some people up to 2 hours. No blood level marks the moment. Regular use has grown extra nicotine receptors, which is part of why the drop is felt.',
      notice: 'Thinking about a pouch, then possibly restlessness, irritability and poorer focus. It peaks and passes, with or without a pouch.',
      src: 'Keller-Hamilton 2024, 2025; Hansson 2019; Hendricks 2006 (smokers); Mamede 2007' },
    { id: 'heart', name: 'Heart and blood vessels', dot: cur >= 0.5 ? amber : grey,
      now: cur < 0.5 ? 'No nicotine effect to speak of.' : cur < LOW_NGML ? 'Your level is low, so any rise in heart rate and blood pressure is small.' : 'Heart rate and blood pressure are raised while your level is up.',
      next: cur < 0.5 ? 'Nothing to change' : halfBy ? 'Follows your level: half of now by about ' + fmtTime(halfBy) + (c.active ? ' after this pouch' : ' if you take no more') : 'Follows your level', nextColor: plain,
      why: 'Nicotine releases adrenaline, which speeds the heart and narrows blood vessels. The first pouch of the day has the biggest effect; tolerance builds through the day and largely resets overnight.',
      notice: 'A slightly faster pulse: about +5 to +15 beats a minute after your first pouch, less after later ones. Blood pressure about +5 to +10 mmHg. If you have heart disease or high blood pressure, talk to your GP.',
      src: 'Wolk 2005; Antoniewicz 2018; Mallock-Ohnesorg 2024; Benowitz 2010' },
    { id: 'sleep', name: 'Sleep', dot: (c.now >= bed ? cur : at(bed)) >= 0.5 ? amber : green,
      now: c.now >= bed ? 'Past your ' + settings.bedTime + ' bedtime: about ' + fmtNg(cur) + ' ng/mL now.' : 'Tonight at ' + settings.bedTime + ': about ' + at(bed).toFixed(1) + ' ng/mL if you take no more.',
      next: c.now >= bed ? 'Each pouch now adds to what you take to bed' : c.now >= lateFrom ? 'You are in the 4 hours before bed now' : 'A pouch after ' + fmtTime(lateFrom) + ' lands in the 4 hours before bed', nextColor: '#9AA6FF',
      why: 'Nicotine is a stimulant. In a study of smokers, nicotine within 4 hours of bed was linked to more waking in the night. Total sleep time did not change.',
      notice: 'Waking more in the night rather than sleeping less overall. Bedtime is set in Profile.',
      src: 'Spadola 2019 (smokers)' },
    { id: 'appetite', name: 'Appetite and gut', dot: grey,
      now: 'A pouch does not reliably lower hunger. Energy use is up about 3 to 6% while your level is up: a few calories per pouch.',
      next: 'No short-term change to blood sugar at these levels', nextColor: plain,
      why: 'Nicotine slightly speeds metabolism for 30 minutes to 2 hours after a dose. Lab studies did not find lower hunger after nicotine, and gum did not slow the stomach.',
      notice: 'Probably nothing from one pouch. When you cut down or stop: hunger often rises in the first days, people who stopped snus or pouches gained about 1.8 kg in 4 weeks, and about 1 in 6 get constipated, worst around week 2. With diabetes, take advice from your GP.',
      src: 'Perkins (review); Jessen 2003; Hughes 1991; af Geijerstam 2025; Hajek 2003 (smokers)' },
    { id: 'exercise', name: 'Exercise', dot: grey,
      now: 'If you train now, your level is about ' + fmtNg(cur) + ' ng/mL.',
      next: 'No performance gain to plan around', nextColor: plain,
      why: 'Studies of endurance, sprint and strength work found no reliable benefit from nicotine. None tested pouches.',
      notice: 'Resting heart rate a little higher. Feeling sick during exercise is common in new users and rarer in regular users.',
      src: 'Mündel 2017, 2019; Zandonai 2016' },
    { id: 'mouth', name: 'Mouth', dot: grey,
      now: c.active ? 'A pouch is in now.' : last && last.outTs ? 'Your last pouch came out at ' + fmtTime(last.outTs) + '.' : 'No pouch logged yet.',
      next: 'Next pouch: a different spot from the last', nextColor: plain,
      why: 'Marks in the mouth sit where the pouch is held. Of snus users who switched to ZYN, 70% still had one after 6 weeks.',
      notice: 'A pale or wrinkled patch where the pouch usually sits.',
      src: 'Alizadehgharib 2022' }
  ];
}

// The level itself, the receptors it fills and the two times, so the chart starts on the first
// screen. The tile says when half of it will have gone, and leads to What if.
function bodyHead(c) {
  const d = tailData(c), clear = d.cur < 0.5 && !c.active, share = clear ? 0 : Math.round(receptorShare(d.cur) * 100);
  const half = d.series.slice(d.peak).find(p => p[0] > c.now && p[1] <= d.cur / 2);
  const title = clear ? 'Close to none in your blood.' : half ? 'Half of this gone by about ' + fmtTime(half[0]) + '.' : 'It halves about every 2 hours.';
  const note = clear ? (entries.length ? 'A pouch now would start it again.' : 'Nothing logged yet.') : c.active ? 'After this pouch, if you take no more.' : 'If you take no more. It halves about every 2 hours.';
  const time = (label, ts) => ts ? '<div><div class="small">' + label + '</div><div class="num">' + fmtTime(ts) + '</div></div>' : '';
  return '<div class="card"><div class="row" style="align-items:flex-start"><div style="flex:1;min-width:0"><div class="label">' + (clear ? 'In your blood' : d.rising ? 'Rising' : 'Falling') + '</div>' +
    '<div class="row" style="justify-content:flex-start;align-items:baseline;gap:6px;margin-top:4px"><div class="big">' + (clear ? '0' : fmtNg(d.cur)) + '</div><div class="body">ng/mL, estimate</div></div>' +
    (clear ? '' : '<div class="row" style="margin-top:12px;align-items:flex-start;justify-content:flex-start;gap:20px">' + time('Below ' + LOW_NGML + ' ng/mL', d.lowTs) + time('Close to none', d.clearTs) + '</div>') + '</div>' +
    (clear ? '' : '<div style="flex:none;text-align:center"><div style="position:relative;width:64px;height:64px;margin:0 auto" role="img" aria-label="About ' + share + '% of your main nicotine receptors filled">' + ring(share / 100, 'var(--mint-hot)', 64, 2.4) + '<div class="daynum" style="font-size:14px">' + share + '%</div></div><div class="small" style="margin-top:4px">receptors<br>filled</div></div>') + '</div>' +
    '<div class="small" style="margin-top:8px">' + esc(tailWords(c)) + '</div></div>' +
    '<div class="coach-tile"><a class="coach-main" href="#whatif"><span class="coach-title">' + esc(title) + '</span><span class="coach-benefit">' + esc(note) + '</span><span class="coach-why">What if' + chevron(false) + '</span></a></div>';
}

function viewNicotine(c) {
  const half = ui.zoom * 30 * MIN, from = c.now - half, to = c.now + half;
  const base = projected(c), last = entries.at(-1);
  chart = { from, now: c.now, pouchIn: !!c.active, lastIn: last && c.now - last.inTs < DAY ? last.inTs : null,
    usual: usualLevel(entries, settings, c.now),
    mid: levelSeries(base, from, to, c.now, settings),
    lo: levelSeries(base, from, to, c.now, settings, 'low'),
    hi: levelSeries(base, from, to, c.now, settings, 'high') };
  chart.to = chart.mid.at(-1)[0];
  const cur = levelNow(base, c.now, 'mid');
  const systems = bodySystems(c, cur, base).map(s => {
    const open = ui.bodyOpen === s.id;
    return '<div><button class="list-row" style="width:100%;display:flex;gap:12px;align-items:flex-start;text-align:left;padding:12px 14px" data-act="bodySys" data-id="' + s.id + '" aria-expanded="' + open + '">' +
      '<span style="width:10px;height:10px;border-radius:5px;margin-top:5px;flex:none;background:' + s.dot + '"></span>' +
      '<span style="flex:1;display:flex;flex-direction:column;gap:3px"><span style="font-size:14px;font-weight:700">' + s.name + '</span>' +
      '<span style="font-size:12px;font-weight:600;color:' + s.nextColor + '">' + esc(s.next) + '</span></span>' +
      chevron(open) + '</button>' +
      (open ? '<div style="padding:0 14px 14px 36px;display:flex;flex-direction:column;gap:10px">' +
        '<div class="body" style="color:var(--soft)">' + esc(s.now) + '</div>' +
        '<div><div class="label">Why</div><div class="body" style="color:var(--soft);margin-top:2px">' + esc(s.why) + '</div></div>' +
        '<div><div class="label">What you might notice</div><div class="body" style="color:var(--soft);margin-top:2px">' + esc(s.notice) + '</div></div>' +
        '<div class="small">' + esc(s.src) + '</div></div>' : '') + '</div>';
  }).join('');
  const weightLine = settings.weightKg ? 'It uses your weight, ' + settings.weightKg + ' kg. ' : 'It uses ' + DEFAULT_WEIGHT_KG + ' kg until you set your weight in Profile. ';
  return header('Your body, now and next', fmtDay(c.now) + ' · estimate', 'now') +
    bodyHead(c) +
    '<div class="card">' + levelChart(c) + '</div>' +
    '<div class="label section" role="heading" aria-level="2">Your body</div><div class="list">' + systems + '</div>' +
    '<div class="card dashed"><button class="linkish" data-act="howToggle" aria-expanded="' + !!ui.howOpen + '">' + (ui.howOpen ? 'Hide how this is worked out' : 'How this is worked out') + '</button>' + (ui.howOpen ? '<div class="small">' +
    'Each pouch releases nicotine at the rate measured in studies of similar pouches: ZYN 6 mg (Lunell 2020) and Velo 11 mg (Azzopardi 2026). Pouches of 10 mg and over use the 11 mg rate. ' +
    'Nearly all released nicotine enters the blood through the mouth. It spreads through about 2.6 litres for each kg of body weight and halves about every 2 hours (Benowitz, Hukkanen and Jacob 2009). ' + weightLine +
    'Your usual is your average between 08:00 and 22:00 over the last 7 days with a pouch. For comparison, nicotine gum users sit at about 5 to 15 ng/mL and daily smokers at about 10 to 50 (Benowitz 2009). ' +
    'The studies measured one pouch at a time, mostly after a night without, so your level may differ by half or double. Information, not medical advice. <a href="#learn" style="color:var(--accent);font-weight:600">Learn more</a></div>' : '') + '</div>';
}

// ---- What if ----

// No more, one now, or wait: what each changes for the rest of today, system by system.
function viewWhatIf(c) {
  const p = c.usual, dur = c.usualMin * MIN, base = projected(c), last = entries.at(-1);
  // Past bedtime, compare the level 30 minutes from now instead.
  const pastBed = c.now >= bedtimeTs(c), bed = pastBed ? c.now + 30 * MIN : bedtimeTs(c), to = Math.max(bed, c.now + 4 * HOUR) + HOUR;
  const bedLabel = pastBed ? 'In 30 minutes' : 'At ' + settings.bedTime;
  const startNow = c.active ? Math.max(c.now, c.active.inTs + dur) : c.now;
  const lastOut = c.active ? startNow : last && last.outTs ? last.outTs : c.now;
  const gap = c.plan ? c.plan.targets.gap : 120;
  const planNext = lastOut + gap * MIN, waitAt = planNext > startNow ? planNext : startNow + 30 * MIN;
  const extra = { none: null, now: { inTs: startNow, outTs: startNow + dur, mg: p.mg }, wait: { inTs: waitAt, outTs: waitAt + dur, mg: p.mg } };
  const usual = usualLevel(entries, settings, c.now);
  const target = c.plan ? (c.plan.mode === 'count' ? c.plan.targets.count : c.plan.targets.mg) : null;
  const F = {};
  for (const k of ['none', 'now', 'wait']) {
    const e = extra[k], s = levelSeries(e ? base.concat([e]) : base, c.now, to, c.now, settings);
    const at = t => (s.find(q => q[0] >= t) || s.at(-1))[1];
    const start = e ? e.inTs : last ? last.inTs : null;
    F[k] = { e, s, bed: at(bed), peak: Math.max(...s.filter(q => q[0] <= bed).map(q => q[1]), 0),
      backFrom: start ? start + CRAVING.backFrom * MIN : null, backTo: start ? start + CRAVING.backTo * MIN : null,
      late: !!e && e.inTs > bed - 4 * HOUR,
      count: c.todayStats.count + (e ? 1 : 0), mg: c.todayStats.mg + (e ? p.mg : 0) };
  }
  const k = ui.pick, f = F[k], n = F.none;
  const labels = { none: c.after ? 'Stay at none' : 'No more today', now: c.active ? 'One straight after' : 'One now', wait: 'Wait until ' + fmtTime(waitAt) };
  const opts = ['none', 'now', 'wait'].map(o => '<button class="' + (k === o ? 'on' : '') + '" aria-pressed="' + !!(k === o) + '" data-act="pick" data-k="' + o + '" style="min-height:48px">' + labels[o] + '</button>').join('');

  const amber = 'var(--warn)', green = 'var(--accent)', soft = 'var(--soft)';
  const brain = !f.e
    ? { tag: 'Ride it out', c: amber, text: n.backFrom && !c.after ? (c.now >= n.backFrom ? 'Craving has likely come back: it usually returns 60 to 90 minutes after a pouch goes in, and yours went in at ' + fmtTime(last.inTs) + '.' : 'Craving likely back from about ' + fmtTime(n.backFrom) + ' to ' + fmtTime(n.backTo) + '.') + ' It peaks and passes, with or without a pouch.' : 'Cravings pass with or without a pouch.' }
    : k === 'now'
    ? { tag: 'Relief, then again', c: amber, text: 'Craving eases within 5 to 15 minutes, lowest around ' + fmtTime(f.e.inTs + 15 * MIN) + ' to ' + fmtTime(f.e.inTs + 40 * MIN) + '. It is likely back from about ' + fmtTime(f.backFrom) + ' to ' + fmtTime(f.backTo) + '.' }
    : { tag: 'Ride out to ' + fmtTime(waitAt), c: amber, text: 'Ride out this craving until ' + fmtTime(waitAt) + '. That pouch eases it within 15 minutes; it is likely back from about ' + fmtTime(f.backFrom) + ' to ' + fmtTime(f.backTo) + '.' };
  const heart = !f.e
    ? { tag: 'Easing', c: green, text: 'Heart rate and blood pressure ease as your level falls.' }
    : { tag: 'Up again', c: amber, text: 'Raised again from ' + fmtTime(f.e.inTs) + '. Usually a smaller rise than your first pouch of the day.' };
  const sleep = { tag: f.bed.toFixed(1) + ' ng/mL', c: f.bed > n.bed + 0.5 ? amber : green,
    text: bedLabel + ': about ' + f.bed.toFixed(1) + ' ng/mL, ' + Math.round(receptorShare(f.bed) * 100) + '% of receptors filled' + (!f.e ? '.' : ', against ' + n.bed.toFixed(1) + ' with no more.') + (f.late ? ' This pouch falls in the 4 hours before bed.' : '') };
  const unit = c.plan && c.plan.mode === 'strength' ? ' mg' : '';
  const used = c.plan && c.plan.mode === 'strength' ? f.mg : f.count;
  const day = { tag: target !== null ? used + unit + ' of ' + target + unit : f.count + ' today', c: target !== null && used > target ? amber : green,
    text: f.count + ' pouch' + (f.count === 1 ? '' : 'es') + ' and ' + f.mg + ' mg today' + (target !== null ? ', against a plan of ' + target + unit + ' a day.' : '. Your plan starts after the baseline week.') + (f.e && pricePerPouch(p) ? ' This one costs about ' + fmtMoney(pricePerPouch(p)) + '.' : '') };
  const peak = { tag: fmtNg(f.peak) + ' ng/mL', c: usual && f.peak > usual * 1.15 ? amber : soft,
    text: !usual ? 'Highest level for the rest of today.' : (fmtNg(f.peak) === fmtNg(usual) ? 'About' : f.peak > usual ? 'Above' : 'Below') + ' your usual daytime level of ' + fmtNg(usual) + ' ng/mL.' };
  const rows = [
    ['Brain and mood', brain], ['Heart and blood vessels', heart], ['Sleep tonight', sleep],
    ['Appetite and gut', { tag: 'No change', c: soft, text: 'A pouch does not reliably lower hunger, and blood sugar does not change at these levels. Energy use rises 3 to 6% for a while: a few calories.' }],
    ['Peak for the rest of today', peak], ['Today and the plan', day]
  ].map(r => '<div class="list-row" style="display:block"><div class="row"><div style="font-size:14px;font-weight:700">' + r[0] + '</div><div style="font-size:12px;font-weight:700;color:' + r[1].c + '">' + esc(r[1].tag) + '</div></div>' +
    '<div class="body" style="color:var(--soft);margin-top:3px">' + esc(r[1].text) + '</div></div>').join('');

  // No more is best for sleep and the plan. If the craving is strong, waiting beats one
  // now for the gap, but a later pouch leaves more in you at bedtime: say both.
  const under = target !== null ? target - (c.plan.mode === 'strength' ? n.mg : n.count) : null;
  const sugNow = c.after ? 'Day ' + c.after.day + ' without a pouch. One now would start the level again.' : 'You go to bed at about ' + n.bed.toFixed(1) + ' ng/mL' + (under > 0 ? ', and ' + under + (unit || (under === 1 ? ' pouch' : ' pouches')) + ' under your plan today' : '') + '.';
  const sugWhy = c.after ? 'A craving peaks and passes, with or without a pouch.' : 'If the craving is strong, waiting until ' + fmtTime(waitAt) + ' keeps to your gap.' +
    (F.wait.bed > F.now.bed + 0.05 ? ' It does not help sleep: a later pouch leaves about ' + F.wait.bed.toFixed(1) + ' ng/mL at bedtime, against ' + F.now.bed.toFixed(1) + ' for one now.' : '');
  const center = '<div class="label dial-state">' + esc(bedLabel) + '</div><div class="hero-num">' + f.bed.toFixed(1) + '</div><div class="small">ng/mL, estimate</div>' +
    '<div class="dial-level"' + (target !== null && used > target ? ' style="color:var(--warn)"' : '') + '>' + (target !== null && !c.after ? used + unit + ' of ' + target + unit + ' today' : f.count + ' today') + '</div>';
  return header('What if', fmtTime(c.now) + (last ? ' · last pouch in ' + (c.after ? fmtDay(last.inTs) : 'at ' + fmtTime(last.inTs)) : '') + ' · about ' + fmtNg(levelNow(base, c.now, 'mid')) + ' ng/mL now', 'nicotine') +
    '<div class="segment" style="grid-template-columns:repeat(3,1fr)">' + opts + '</div>' +
    tailDial(c, { center, corners: true, compact: true, adds: f.e, tag: k, label: labels[k] + ': the nicotine in you over the next hours' }) +
    '<div class="dial-words"><span>' + (f.e ? 'White is what this pouch adds to the tail. ' : c.after ? 'If you stay at none. ' : 'If you take no more today. ') + 'Times are an estimate.</span></div>' +
    '<div class="coach-tile"><button class="coach-main" data-act="whatIfWhy" aria-expanded="' + !!ui.whatIfWhy + '"><span class="coach-title">' + (c.after ? 'Stay at none.' : 'If you can, no more today.') + '</span><span class="coach-benefit">' + esc(sugNow) + '</span><span class="coach-why">' + (ui.whatIfWhy ? 'Less' : 'Why') + chevron(ui.whatIfWhy) + '</span></button>' +
    (ui.whatIfWhy ? '<div class="coach-more">' + esc(sugWhy) + '</div>' : '') + '</div>' +
    '<div class="label section" role="heading" aria-level="2">What changes · ' + esc(labels[k]) + '</div><div class="list">' + rows + '</div>' +
    '<div class="small">Each choice is your usual pouch, ' + esc(p.name) + ', for ' + c.usualMin + ' minutes. Estimates from your log and peer-reviewed studies, mostly of smokers and snus users. Information, not medical advice.</div>';
}

// ---- Learn ----

// Tonight's bedtime, or tomorrow's if it falls after midnight.
function bedtimeTs(c) {
  const [h, m] = settings.bedTime.split(':').map(Number);
  const t = c.today + h * HOUR + m * MIN;
  return h < 12 ? addDays(t, 1) : t;
}

function viewLearn(c) {
  const topics = LEARN.map(t => {
    const open = ui.learnOpen === t.id;
    let yours = null;
    try { yours = t.yours ? t.yours(c) : null; } catch (e) { yours = null; }
    return '<div class="card" style="padding:0"><button class="list-row" style="border:0;width:100%;display:block;text-align:left;padding:14px 16px" data-act="learnTopic" data-id="' + t.id + '">' +
      '<div class="row"><div class="strong">' + esc(t.title) + '</div>' + chevron(open) + '</div>' +
      (yours ? '<div class="small" style="margin-top:4px;color:var(--accent)">' + esc(yours) + '</div>' : '') + '</button>' +
      (open ? '<div style="padding:0 16px 14px"><ul class="learn-points">' + t.points.map(p => '<li>' + esc(p) + '</li>').join('') + '</ul>' +
        '<div class="small" style="margin-top:8px">' + esc(t.src) + '</div></div>' : '') + '</div>';
  }).join('');
  return header('Learn', 'What nicotine does, with your numbers', 'nicotine') + topics +
    '<div class="small">Summaries of peer-reviewed studies. Most are of cigarettes or snus; pouches are named where they were studied. Information, not medical advice.</div>';
}

// ---- Score ----

function viewScore(c) {
  if (!c.plan) return header('Capacity', 'Starts with your plan', 'now') + '<div class="card"><div class="body">The score compares you with your baseline week, so it starts once the baseline is done and your plan has begun.</div></div>';
  const sc = scoreAt(entries, settings, c.now, c.plan);
  const text = { Ready: 'A good day to stretch a gap. You are coping with less than in your baseline week.', Steady: 'Follow the plan as set today.', Hold: 'Keep to the plan, but do not push further today.' }[sc.band];
  let parts = '';
  sc.parts.forEach((p, i) => {
    const col = p.score >= 67 ? 'var(--accent)' : p.score >= 34 ? 'var(--soft)' : 'var(--warn)';
    parts += '<button class="list-row" style="display:block" data-act="scorePart" data-i="' + i + '"><div class="row"><span style="font-size:14px;font-weight:600">' + p.label + '</span><span style="font-size:14px;font-weight:700;color:' + col + '">' + p.value + '</span></div>' +
      '<div class="track" style="margin-top:8px"><div style="width:' + p.score + '%;background:' + col + '"></div></div>' +
      (ui.scoreOpen === i ? '<div class="small" style="margin-top:8px">' + esc(p.why) + '</div>' : '') + '</button>';
  });
  const trend = [];
  for (let i = 27; i >= 0; i--) {
    const t = Math.min(c.now, addDays(c.today, -i + 1) - 1);
    if (t < c.plan.start) { trend.push(null); continue; }
    const s = scoreAt(entries, settings, t, planState(entries, settings, t));
    trend.push(s ? s.value : null);
  }
  const bands = [['0–33 Hold', 'Keep to the plan. No extra cuts today.', 'var(--warn)', 'Hold'], ['34–66 Steady', 'Follow the plan as set.', 'var(--soft)', 'Steady'], ['67–100 Ready', 'Room to go further today.', 'var(--accent)', 'Ready']];
  return header('Capacity', 'Estimate, formula still being tested', 'now') +
    '<div style="display:flex;flex-direction:column;align-items:center;gap:8px"><div style="position:relative;width:180px;height:180px">' + ring(sc.value / 100, '#5EE0B0', 180, 0.8) +
    '<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center"><div class="label">Capacity</div><div class="big" style="font-size:56px">' + sc.value + '</div><div style="font-size:14px;font-weight:700;color:var(--accent)">' + sc.band + '</div></div></div>' +
    '<div class="strong" style="text-align:center;line-height:1.45;max-width:300px">' + text + '</div></div>' +
    '<div class="grid3">' + bands.map(b => '<div class="card" style="padding:8px 10px;border-radius:12px' + (b[3] === sc.band ? ';border-color:var(--accent-line)' : '') + '"><div style="font-size:12px;font-weight:700;color:' + b[2] + '">' + b[0] + '</div><div class="small" style="font-size:12px;margin-top:2px">' + b[1] + '</div></div>').join('') + '</div>' +
    '<div class="label section" role="heading" aria-level="2">What makes up today\'s score</div><div class="list">' + parts + '</div>' +
    '<div class="label section" role="heading" aria-level="2">Last 4 weeks</div><div class="card"><div class="bars" style="height:70px;gap:3px">' +
    trend.map(v => '<div class="bar" style="height:' + (v === null ? 2 : Math.round(v / 100 * 70)) + 'px;background:' + (v === null ? 'var(--track)' : v >= 67 ? '#5EE0B0' : v >= 34 ? 'var(--soft)' : '#F5A04A') + '"></div>').join('') +
    '</div><div class="axis"><span>4 weeks ago</span><span>Today</span></div></div>' +
    '<div class="card dashed small">The score is the average of the parts above, each scored 0 to 100 against your baseline week. The parts and weights are provisional until the evidence review. Guidance, not medical advice.</div>';
}

// ---- Plan ----

// The plan as a tail: one piece for each step, from your baseline round to zero. Each piece's
// width is that step's daily target, on the same dial as Now. Steps behind you are dim, this
// week's is bright, and the steps to come fade out.
function planDial(vals, level, center, opt) {
  const { size, mid, inner, rim, maxW } = TAIL, max = Math.max(...vals, 1);
  const n = vals.length, gap = 0.035, sweep = 2 * Math.PI * 0.94, each = sweep / n;
  const key = vals.join(',') + '|' + level, animate = ui.planKey !== key;
  ui.planKey = key;
  let pieces = '', labels = '', glow = '';
  vals.forEach((v, i) => {
    const a0 = i * each, a1 = a0 + each - gap, w = opt.even ? 4 : v > 0 ? Math.max(3, v / max * maxW) : 1.5, out = [], back = [];
    for (let k = 0; k <= 12; k++) {
      const a = a0 + (a1 - a0) * k / 12;
      out.push(tailPoint(inner + w, a));
      back.unshift(tailPoint(inner, a));
    }
    const shape = 'M' + out.concat(back).join('L') + 'Z', cur = i === level;
    const fill = opt.even ? (cur ? 'var(--text)' : i < level ? 'var(--mint-hot)' : 'rgba(255, 255, 255, 0.2)') : cur ? 'var(--mint-hot)' : i < level ? 'rgba(170, 255, 225, 0.3)' : tailColour((i - level) / Math.max(1, n - 1 - level));
    pieces += '<path d="' + shape + '" fill="' + fill + '"' + (animate ? ' style="animation-delay:' + (i * 40) + 'ms"' : '') + '/>';
    if (cur) glow = '<svg class="dial-glow" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true"><path d="' + shape + '"/></svg>';
    const m = (a0 + a1) / 2, r = rim + 9;
    labels += '<text class="dial-hour' + (cur ? (opt.even ? ' today' : ' on') : '') + '" x="' + (mid + r * Math.sin(m)).toFixed(1) + '" y="' + (mid - r * Math.cos(m) + 4).toFixed(1) + '">' + v + '</text>';
  });
  return '<div class="dial">' + glow + '<svg class="dial-face' + (animate ? ' draw' : '') + '" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + esc(opt.label) + '">' + labels + pieces + '</svg>' +
    '<div class="dial-center">' + center + '</div>' + opt.corners.map(([side, text, value]) => '<div class="dial-mark ' + side + '"><span>' + text + '</span><b>' + value + '</b></div>').join('') + '</div>';
}

function planStat(label, value, note) {
  return '<div class="card" style="padding:12px 14px"><div class="label">' + label + '</div><div class="num" style="margin-top:4px">' + value + '</div><div class="small">' + note + '</div></div>';
}

function viewPlan(c) {
  if (!c.plan) {
    if (!c.base.complete) {
      const center = '<div class="label dial-state">Baseline</div><div class="hero-num">Day ' + c.base.day + '</div><div class="small">of 7</div>';
      return header('Plan', 'Starts after your baseline week') + planDial([1, 2, 3, 4, 5, 6, 7], c.base.day - 1, center, { even: true, label: 'Day ' + c.base.day + ' of your 7-day baseline week', corners: [] }) +
        '<div class="card"><div class="strong">No targets yet.</div><div class="body" style="margin-top:8px">Log as normal for 7 days. Then the plan steps you down from your own normal, week by week, to zero.</div></div>';
    }
    const B = periodStats(entries, settings, c.base.start, c.base.end, c.now), count = settings.plan.mode === 'count', N = settings.plan.weeks;
    const vals = [count ? Math.round(B.avgCount * 10) / 10 : Math.round(B.avgMg)];
    for (let l = 1; l <= N; l++) vals.push(count ? targetsFor(B, l, N).count : targetsFor(B, l, N).mg);
    const center = '<div class="label dial-state">Your normal</div><div class="hero-num">' + vals[0] + '</div><div class="small">' + (count ? 'pouches' : 'mg') + ' a day</div><div class="dial-level">' + N + ' steps to zero</div>';
    return header('Plan', 'Your baseline week is ready') +
      planDial(vals, 0, center, { label: 'A plan of ' + N + ' steps, from ' + vals[0] + ' a day to zero', corners: [] }) +
      '<div class="dial-words"><span>' + (count ? 'Pouches' : 'Milligrams') + ' a day at each step, one a week.</span></div>' + planOptions() + '<button class="btn accent full" data-act="startPlan">Start my plan today</button>';
  }
  const p = c.plan, count = p.mode === 'count', t = p.targets;
  const vals = [count ? Math.round(p.B.avgCount * 10) / 10 : Math.round(p.B.avgMg)];
  for (let l = 1; l <= p.N; l++) vals.push(count ? targetsFor(p.B, l, p.N).count : targetsFor(p.B, l, p.N).mg);
  const lastWeek = p.history[p.history.length - 1], target = count ? t.count : t.mg;
  const unit = count ? (target === 1 ? 'pouch' : 'pouches') : 'mg';
  const center = '<div class="label dial-state">This week</div><div class="hero-num">' + target + '</div><div class="small">' + unit + ' a day</div><div class="dial-level">Step ' + p.level + ' of ' + p.N + (p.history.some(h => h.level === p.level) ? ', held' : '') + '</div>';
  const dial = planDial(vals, p.level, center, {
    label: 'Your plan: ' + p.N + ' steps from ' + vals[0] + ' a day to zero. This week is step ' + p.level + ', ' + target + ' ' + unit + ' a day',
    corners: [['l', 'Baseline', vals[0] + (count ? '' : ' mg')], ['r', 'Zero by', esc(fmtDay(p.zeroBy))]]
  });
  const last = lastWeek ? 'Last week averaged ' + (count ? lastWeek.stats.avgCount.toFixed(1) : Math.round(lastWeek.stats.avgMg) + ' mg') + ' a day against a target of ' + (count ? lastWeek.targets.count : lastWeek.targets.mg + ' mg') + (lastWeek.met ? ', so the plan moved on.' : ', so this step is held.') : 'This is your first week.';
  return header('Plan', 'Week ' + p.week + ' of your plan') + dial +
    '<div class="dial-words"><span>' + (count ? 'Pouches' : 'Milligrams') + ' a day at each step, one a week. Width is the day\'s target.</span></div>' +
    '<div class="coach-tile"><button class="coach-main" data-act="planWhyToggle" aria-expanded="' + !!ui.planWhy + '"><span class="coach-title">' + (target === 0 ? 'This week\'s target is zero.' : 'This week: ' + target + ' ' + unit + ' a day.') + '</span>' +
    '<span class="coach-benefit">' + esc(last) + '</span><span class="coach-why">' + (ui.planWhy ? 'Less' : 'Why') + chevron(ui.planWhy) + '</span></button>' +
    (ui.planWhy ? '<div class="coach-more">A step moves on after a week that meets its target, and is held for another week if not. These targets step down from your baseline week to zero over ' + p.N + ' steps. Cutting down to a set quit date worked about as well as stopping at once in a review of 22 trials (Lindson 2019). The trials tested cutting down to a date, not cutting down with no end, so your plan has one. The gap and first-pouch targets are provisional.</div>' : '') + '</div>' +
    '<div class="grid2">' + planStat('Gap between', fmtMin(t.gap), 'At least, during the day') + planStat('First pouch', fmtMin(t.first) + '+', 'After waking (' + settings.wakeTime + ')') + '</div>' +
    nextTinCard(c) + reviewCard(c) +
    '<div class="label section" role="heading" aria-level="2">Plan settings</div>' + planOptions() +
    '<button class="btn outline full" data-act="restartPlan">Restart the plan from today</button>';
}

function planOptions() {
  const pills = (items, act, key, cur) => '<div class="row" style="gap:6px;flex:none">' + items.map(i => '<button class="pill' + (cur === i[0] ? ' on' : '') + '" aria-pressed="' + (cur === i[0]) + '" style="padding:0 12px" data-act="' + act + '" data-' + key + '="' + i[0] + '">' + i[1] + '</button>').join('') + '</div>';
  return '<div class="list"><div class="list-row"><div><div style="font-size:14px;font-weight:600">Length</div><div class="small">Steps to zero</div></div>' +
    pills([[6, 6], [8, 8], [10, 10], [12, 12]], 'planWeeks', 'w', settings.plan.weeks) + '</div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:600">Step down</div><div class="small">What gets smaller</div></div>' +
    pills([['count', 'Pouches'], ['strength', 'Strength']], 'planMode', 'm', settings.plan.mode) + '</div></div>';
}

function nextTinCard(c) {
  const p = c.usual;
  if (p.left === null || p.left > 5) return '';
  const recent = entriesBetween(entries, addDays(c.today, -7), c.now + 1);
  const strongest = Math.max(0, ...recent.map(e => e.mg));
  const lower = settings.products.filter(x => x.mg < strongest).sort((a, b) => b.mg - a.mg)[0];
  const suggest = c.plan.mode === 'strength' && lower ? lower : p;
  return '<div class="card coach"><div class="label accent">Next tin</div><div class="strong" style="font-size:16px;margin-top:6px;line-height:1.35">' +
    esc(p.name) + ': ' + p.left + ' left. Buy ' + esc(suggest.name) + ' next' + (suggest !== p ? ', not ' + strongest + ' mg.' : '.') + '</div>' +
    '<div class="body" style="margin-top:8px">Why: ' + (suggest !== p ? 'your plan is stepping down strength. Buying lower now makes the step automatic.' : 'this keeps you on the same product while the count comes down.') + '</div></div>';
}

function reviewCard(c) {
  const h = c.plan.history;
  if (!h.length) return '';
  const w = h[h.length - 1], prev = h.length > 1 ? h[h.length - 2].stats : c.plan.B, s = w.stats;
  const pct = prev.avgMg ? Math.round((1 - s.avgMg / prev.avgMg) * 100) : 0;
  const over = s.days.filter(d => !onTarget(c.plan, d));
  const tags = {};
  over.forEach(d => d.list.forEach(e => { if (e.tag) tags[e.tag] = (tags[e.tag] || 0) + 1; }));
  const topTag = Object.keys(tags).sort((a, b) => tags[b] - tags[a])[0];
  const item = (col, t) => '<div class="row" style="justify-content:flex-start;align-items:flex-start;gap:10px"><span style="width:6px;height:6px;border-radius:2px;background:' + col + ';margin-top:7px;flex:none"></span><div class="body" style="color:var(--soft)">' + t + '</div></div>';
  return '<div class="label section" role="heading" aria-level="2">Last week\'s review</div><div class="card stack">' +
    item(pct >= 0 ? 'var(--accent)' : 'var(--warn)', 'Daily nicotine ' + (pct >= 0 ? 'down ' : 'up ') + Math.abs(pct) + '% on the week before: ' + Math.round(s.avgMg) + ' mg a day.') +
    (s.avgFirst !== null && prev.avgFirst !== null ? item(s.avgFirst >= prev.avgFirst ? 'var(--accent)' : 'var(--warn)', 'First pouch after waking: ' + fmtMin(prev.avgFirst) + ' → ' + fmtMin(s.avgFirst) + '.') : '') +
    item(over.length ? 'var(--warn)' : 'var(--accent)', over.length ? over.length + ' day' + (over.length > 1 ? 's' : '') + ' over target (' + over.map(d => new Date(d.day).toLocaleDateString('en-GB', { weekday: 'short' })).join(', ') + ')' + (topTag ? ', mostly tagged "' + esc(topTag) + '"' : '') + '.' : 'Every day on target.') +
    (pricesKnown(settings) ? item('var(--muted)', fmtMoney(s.avgSpend * 7) + ' spent.') : '') + '</div>';
}

// ---- History ----

function viewHistory(c) {
  if (!entries.length) {
    const ghost = [5, 6, 4, 5, 3, 4, 2].map(v => '<div class="daycol">' + '<span style="height:12px;background:var(--track)"></span>'.repeat(v) + '</div>').join('');
    return header('History', '') + '<div class="card"><div class="ticks" style="height:100px;gap:10px">' + ghost + '</div><div class="strong" style="margin-top:14px">Your pouches show here, one tick each.</div><div class="body" style="margin-top:4px">The week fills in as you log.</div></div>';
  }
  const n = ui.range === 'week' ? 7 : 30;
  // Days before logging began are not days without pouches, so they are left out.
  const firstDay = dayStart(entries[0].inTs);
  const from = Math.max(addDays(c.today, -(n - 1)), firstDay), to = addDays(c.today, 1);
  const st = periodStats(entries, settings, from, to, c.now);
  const mgMode = c.plan && c.plan.mode === 'strength';
  const vals = st.days.map(d => mgMode ? d.mg : d.count);
  // No plan line or amber on days before the plan began: nothing could be over a plan that did not exist.
  const tgts = st.days.map(d => { const t = c.plan && d.day >= c.plan.start ? targetOn(c.plan, d.day) : null; return t ? (mgMode ? t.mg : t.count) : null; });
  const max = Math.max(1, ...vals, ...tgts.filter(x => x !== null));
  // One tick per pouch, stacked per day: white up to the target, amber past it, with the target marked.
  const CHART_H = 120, TICK_GAP = 2;
  const unit = (CHART_H - TICK_GAP * (Math.max(1, ...st.days.map(d => d.list.length)) - 1)) / max;
  const dayCol = (d, i) => {
    let sum = 0, ticks = '';
    d.list.forEach(e => {
      const v = mgMode ? e.mg : 1;
      sum += v;
      ticks += '<span style="height:' + Math.max(2, v * unit).toFixed(1) + 'px;background:' + (tgts[i] !== null && sum > tgts[i] ? 'var(--warn)' : 'var(--soft)') + '"></span>';
    });
    const mark = tgts[i] !== null ? '<i class="daytarget" style="bottom:' + (tgts[i] * unit + TICK_GAP * (mgMode ? 0 : Math.max(0, tgts[i] - 1))).toFixed(1) + 'px"></i>' : '';
    return '<div class="daycol">' + ticks + mark + '</div>';
  };
  // Averages use finished days, compared with the same number of days before them.
  const done = st.days.filter(d => d.day < c.today);
  const avgOf = list => list.reduce((s, d) => s + (mgMode ? d.mg : d.count), 0) / list.length;
  const avg = avgOf(done.length ? done : st.days);
  const prevFrom = addDays(from, -done.length);
  const pAvg = done.length && prevFrom >= firstDay ? avgOf(periodStats(entries, settings, prevFrom, from, c.now).days) : null;
  const change = pAvg ? Math.round((avg / pAvg - 1) * 100) : null;
  const freeHours = mean(st.days.filter(d => d.day < c.today).map(d => hoursBelow(levelSeries(entries, d.day, addDays(d.day, 1), c.now, settings), LOW_NGML)));
  const belowLow = '<div class="card" style="padding:12px 14px"><div class="row" style="align-items:flex-start"><div class="label">Below ' + LOW_NGML + ' ng/mL</div>' + ring((freeHours || 0) / 24, 'var(--mint-hot)', 28, 3.2) + '</div><div class="num" style="margin-top:2px">' + fmtMin((freeHours || 0) * 60) + '</div><div class="small">Average per full day</div></div>';
  const averaged = (mgMode ? Math.round(avg) + ' mg' : avg.toFixed(1) + ' pouches');
  const moved = change === null ? '' : (change === 0 ? 'Level with' : change < 0 ? 'Down ' + Math.abs(change) + '% on' : 'Up ' + change + '% on') + ' the previous ' + done.length + ' days. ';
  let days = '';
  [...st.days].reverse().forEach(d => {
    const ok = c.plan && d.day < c.plan.start ? null : onTarget(c.plan, d);
    const below = hoursBelow(levelSeries(entries, d.day, Math.min(addDays(d.day, 1), c.now), c.now, settings), LOW_NGML);
    days += '<button class="list-row" data-act="openDay" data-day="' + d.day + '"><div class="row" style="gap:12px;justify-content:flex-start">' + dayRing(below, d.count, ok === false) + '<div><div style="font-size:14px;font-weight:600">' + (d.day === c.today ? 'Today' : fmtDay(d.day)) + '</div>' +
      '<div class="small">' + d.count + ' pouch' + (d.count === 1 ? '' : 'es') + ' · ' + (d.timeInEst ? 'about ' : '') + fmtMin(d.timeIn / MIN) + ' in' + (ok === false ? ' · over target' : '') + '</div></div></div>' +
      '<div class="row" style="gap:10px"><span style="font-size:14px;font-weight:700;color:' + (ok === false ? 'var(--warn)' : 'var(--text)') + '">' + d.mg + ' mg</span>' + ICON_NEXT + '</div></button>';
  });
  return header('History', '') +
    '<div class="segment" style="grid-template-columns:1fr 1fr"><button class="' + (n === 7 ? 'on' : '') + '" aria-pressed="' + !!(n === 7) + '" data-act="range" data-r="week">Week</button><button class="' + (n === 30 ? 'on' : '') + '" aria-pressed="' + !!(n === 30) + '" data-act="range" data-r="month">Month</button></div>' +
    '<div class="coach-tile' + (change > 0 ? ' over' : '') + '"><div class="coach-main" style="display:block"><div class="coach-title">' + (done.length ? averaged + ' a full day.' : 'Today so far: ' + averaged + '.') + '</div>' +
    '<div class="coach-benefit">' + moved + st.total + ' pouches in total' + (pricesKnown(settings) ? ', ' + fmtMoney(st.avgSpend * st.days.length) + ' this ' + ui.range : '') + '.</div></div></div>' +
    '<div class="card">' +
    '<div class="ticks" style="height:' + CHART_H + 'px;gap:' + (n === 7 ? 10 : 3) + 'px">' + st.days.map(dayCol).join('') + '</div>' +
    '<div class="axis"><span>' + fmtDay(from) + '</span><span>Today</span></div>' +
    '<div class="small" style="margin-top:6px">One tick per pouch' + (mgMode ? ', sized by mg' : '') + (tgts.some(x => x !== null) ? '. The line marks the plan.' : '.') + '</div></div>' +
    '<div class="grid2">' + planStat('Time in', fmtMin(st.avgDuration), 'Average per measured pouch') + belowLow + '</div>' +
    '<div class="label section" role="heading" aria-level="2">Days</div><div class="list">' + days + '</div>';
}

// ---- Profile ----

function viewProfile(c) {
  const first = entries.length ? fmtDay(entries[0].inTs) : null;
  let products = '';
  settings.products.forEach(p => {
    const ppp = pricePerPouch(p);
    products += '<div class="list-row"><div><div style="font-size:14px;font-weight:600">' + esc(p.name) + (p.id === settings.usualProductId ? ' · usual' : '') + '</div>' +
      '<div class="small">' + p.mg + ' mg · ' + (p.price ? fmtMoney(p.price) + ' for ' + p.perTin + ' · ' + Math.round(ppp * 100) + 'p a pouch' : 'no price set') + (p.left !== null ? ' · ' + p.left + ' left' : '') + '</div></div>' +
      '<div class="row" style="gap:6px"><button class="pill" data-act="newTin" data-id="' + esc(p.id) + '">New tin</button><button class="pill" data-act="openProduct" data-id="' + esc(p.id) + '">Edit</button></div></div>';
  });
  const t = c.plan ? c.plan.targets : null;
  const planTile = (title, note) => '<div class="coach-tile"><a class="coach-main" href="#plan"><span class="coach-title" style="font-size:16px">' + esc(title) + '</span>' + (note ? '<span class="coach-benefit">' + esc(note) + '</span>' : '') + '<span class="coach-why">Plan' + chevron(false) + '</span></a></div>';
  return header('Profile', first ? 'Tracking since ' + first : '', 'now') +
    (c.plan ? planTile('Week ' + c.plan.week + ' · step ' + c.plan.level + ' of ' + c.plan.N + ' · ' + (c.plan.mode === 'count' ? 'fewer pouches' : 'lower strength'), 'This week: ' + (c.plan.mode === 'count' ? t.count + ' pouches' : t.mg + ' mg') + ' a day, gaps of ' + fmtMin(t.gap) + '. Zero by ' + fmtDay(c.plan.zeroBy) + '.')
      : planTile(c.base.complete ? 'Baseline ready. Start your plan.' : 'Baseline day ' + c.base.day + ' of 7', '')) +
    '<div class="label section" role="heading" aria-level="2">You</div><div class="list"><div class="list-row"><div><div style="font-size:14px;font-weight:600">Usual pouch</div></div>' +
    '<select aria-label="Usual pouch" data-act-change="usual" class="inlinefield">' +
    settings.products.map(p => '<option value="' + esc(p.id) + '"' + (p.id === settings.usualProductId ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select></div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:600">Wake time</div><div class="small">For "first pouch after waking"</div></div><input type="time" value="' + settings.wakeTime + '" aria-label="Wake time" data-act-change="wake" class="inlinefield"></div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:600">Bedtime</div><div class="small">For nicotine in the 4 hours before bed</div></div><input type="time" value="' + settings.bedTime + '" aria-label="Bedtime" data-act-change="bed" class="inlinefield"></div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:600">Body weight</div><div class="small">' + (settings.weightKg ? 'For the blood nicotine estimate' : 'Not set. The estimate uses ' + DEFAULT_WEIGHT_KG + ' kg') + '</div></div>' +
    '<div class="row" style="gap:6px"><input type="number" inputmode="decimal" min="30" max="250" step="0.5" placeholder="' + DEFAULT_WEIGHT_KG + '" value="' + (settings.weightKg || '') + '" data-act-change="weight" aria-label="Body weight in kg" class="inlinefield" style="width:76px"><span class="small">kg</span></div></div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:600">Check-ins</div><div class="small">Shown when you open the app after a pouch-free stretch.</div></div><button class="switch' + (settings.checkins ? ' on' : '') + '" role="switch" aria-checked="' + !!settings.checkins + '" aria-label="Check-ins" data-act="toggleCheckins"><span></span></button></div></div>' +
    '<a class="card" href="#learn" style="margin-top:6px"><div class="row"><div class="strong">Learn what nicotine does</div>' + ICON_NEXT + '</div><div class="small" style="margin-top:4px">Heart, brain, withdrawal, sleep, sport, long-term risk and safety, with your numbers.</div></a>' +
    '<div class="label section" id="products" role="heading" aria-level="2">Products and tins</div><div class="list">' + products + '</div>' +
    '<button class="btn outline full" data-act="openProduct" data-id="">Add a product</button>' +
    '<div class="label section" role="heading" aria-level="2">Data</div><div class="row"><button class="btn outline flex" data-act="export">Export backup</button><button class="btn outline flex" data-act="import">Import backup</button></div>' +
    '<div class="small">' + entries.length + ' entries stored on this device' + (first ? ' (since ' + first + ')' : '') + '. Data lives in this browser only. Last backup: ' + backupAge(Date.now()) + '.</div>' +
    '<div class="small">Version ' + APP_VERSION + '</div>';
}

// ---- Overlays ----

function closeBtn() { return '<button class="icon-btn" data-act="close" aria-label="Close">' + ICON_CLOSE + '</button>'; }

function renderOverlay() {
  document.body.classList.toggle('locked', !!overlay);
  if (!overlay) { $overlay.innerHTML = ''; return; }
  const c = context();
  const was = document.activeElement, again = was && $overlay.contains(was) && was.dataset && was.dataset.act
    ? Object.keys(was.dataset).map(k => '[data-' + k.replace(/[A-Z]/g, x => '-' + x.toLowerCase()) + '="' + CSS.escape(was.dataset[k]) + '"]').join('') : null;
  const body = {
    log: overlayLog, edit: overlayEdit, craving: overlayCraving, stillIn: overlayStillIn,
    hadNone: overlayHadNone, day: overlayDay, product: overlayProduct, planChange: overlayPlanChange
  }[overlay.type](c);
  $overlay.innerHTML = '<div class="scrim" data-act="scrim" role="dialog" aria-modal="true">' + body + '</div>';
  const target = again && $overlay.querySelector(again);
  if (target) target.focus();
}

function productChoices(selectedId) {
  return '<div class="grid3">' + settings.products.map(p => '<button class="choice' + (p.id === selectedId ? ' on' : '') + '" aria-pressed="' + !!(p.id === selectedId) + '" data-act="pickProduct" data-id="' + esc(p.id) + '">' + esc(p.name) + '</button>').join('') + '</div>';
}
function tagChoices(sel) {
  return '<div class="wrap">' + TAGS.map(t => '<button class="pill' + (sel === t ? ' on' : '') + '" aria-pressed="' + !!(sel === t) + '" data-act="pickTag" data-t="' + t + '">' + t + '</button>').join('') + '</div>';
}
function toLocalInput(ts) {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * MIN);
  return d.toISOString().slice(0, 16);
}

// The + button: the two one-tap logs first, the full form one tap behind them.
function overlayLogQuick(c) {
  const head = '<div class="sheet"><div class="grab"></div><div class="row"><div class="h1" role="heading" aria-level="1" style="font-size:20px">Log a pouch</div>' + closeBtn() + '</div>';
  const more = '<button class="linkish" style="align-self:center" data-act="logMore">Different product or time</button></div>';
  if (c.active) return head + '<button class="btn primary full" data-act="takeOut">Take out</button>' + more;
  return head + '<button class="btn primary full log-big" data-act="putIn"><span>Put in now</span><span class="log-sub">' + esc(c.usual.name) + '. Starts the timer.</span></button>' +
    '<button class="btn outline full log-big" data-act="tookOut"><span>Took one out just now</span><span class="log-sub">' + esc(c.usual.name) + '. Counts as your usual ' + c.usualMin + 'm in.</span></button>' + more;
}

function overlayLog(c) {
  if (overlay.quick) return overlayLogQuick(c);
  const o = overlay, p = settings.products.find(x => x.id === o.productId) || c.usual;
  const durs = [[c.usualMin, 'Usual ' + c.usualMin + 'm'], [20, '20m'], [45, '45m'], [-1, 'Still in']];
  const blocked = o.when === 'now' && c.active;
  return '<div class="sheet"><div class="grab"></div><div class="row"><div class="h1" role="heading" aria-level="1" style="font-size:20px">Log a pouch</div>' + closeBtn() + '</div>' +
    '<div class="label">Product</div>' + productChoices(p.id) +
    '<div class="small">' + esc(p.name) + (p.left !== null ? ' · ' + p.left + ' left in the tin' : '') + '. <a href="#profile" data-act="manageProducts" style="color:var(--accent)">Manage products</a></div>' +
    '<div class="label">When</div><div class="grid2"><button class="choice' + (o.when === 'now' ? ' on' : '') + '" aria-pressed="' + !!(o.when === 'now') + '" data-act="when" data-w="now">Now</button><button class="choice' + (o.when === 'earlier' ? ' on' : '') + '" aria-pressed="' + !!(o.when === 'earlier') + '" data-act="when" data-w="earlier">Earlier</button></div>' +
    (o.when === 'now' ? '<div class="body">' + (blocked ? 'A pouch is already in. Take it out first, or log this one as earlier.' : 'Starts the timer now. You take it out from the Now screen.') + '</div>'
      : '<div class="field"><div><div class="label">In</div></div><input type="datetime-local" id="logIn" aria-label="In time" value="' + toLocalInput(o.inTs) + '" data-bind="inTs"></div>' +
        '<div class="label">Time in mouth</div><div class="grid2" style="grid-template-columns:repeat(4,1fr)">' +
        durs.map(d => '<button class="choice' + (o.dur === d[0] ? ' on' : '') + '" aria-pressed="' + !!(o.dur === d[0]) + '" data-act="dur" data-d="' + d[0] + '">' + d[1] + '</button>').join('') + '</div>' +
        '<div class="field"><div><div class="label">Or minutes in</div></div><input type="number" min="1" max="600" id="logDur" aria-label="Minutes in" value="' + (o.dur > 0 ? o.dur : '') + '" placeholder="min" data-bind="dur" style="width:90px"></div>') +
    '<div class="label">Why now? (optional)</div>' + tagChoices(o.tag) +
    '<button class="btn primary full" data-act="saveLog"' + (blocked ? ' disabled' : '') + '>' +
    (o.when === 'now' ? 'Put in ' + esc(p.name) + ' now' : 'Save ' + esc(p.name) + ', ' + fmtTime(o.inTs)) + '</button></div>';
}

function nudges(key) {
  return '<div class="nudges">' + [-5, -1, 1, 5].map(m => '<button class="pill" data-act="nudge" data-k="' + key + '" data-m="' + m + '" aria-label="' + (m < 0 ? 'Back ' : 'Forward ') + Math.abs(m) + ' minutes">' + (m < 0 ? '−' : '+') + Math.abs(m) + 'm</button>').join('') + '</div>';
}

function overlayEdit(c) {
  const o = overlay;
  const dur = o.outTs ? Math.round((o.outTs - o.inTs) / MIN) : null;
  return '<div class="panel"><div class="row"><div><div class="h1" role="heading" aria-level="1" style="font-size:20px">Edit pouch</div><div class="sub">' + fmtDay(o.inTs) + '</div></div>' + closeBtn() + '</div>' +
    productChoices(o.productId) +
    '<div class="field"><div class="label">In</div><input type="datetime-local" aria-label="In time" value="' + toLocalInput(o.inTs) + '" data-bind="inTs"></div>' + nudges('inTs') +
    '<div class="field"><div class="label">Out</div><input type="datetime-local" aria-label="Out time" value="' + (o.outTs ? toLocalInput(o.outTs) : '') + '" data-bind="outTs"></div>' + (o.outTs ? nudges('outTs') : '') +
    '<div class="row body"><span>In for</span><span style="color:var(--text)">' + (dur === null ? 'still in' : dur < 0 ? 'out is before in' : fmtMin(dur)) + '</span></div>' +
    (o.est ? '<div class="small">This time is estimated from your usual. Change it if you know better.</div>' : '') +
    '<div class="label">Why (optional)</div>' + tagChoices(o.tag) +
    '<div class="row"><button class="btn danger" data-act="deleteEntry">' + (o.confirmDelete ? 'Tap again' : 'Delete') + '</button><button class="btn primary flex" data-act="saveEdit"' + (dur !== null && dur < 0 ? ' disabled' : '') + '>Save changes</button></div></div>';
}

function overlayCraving() {
  const o = overlay;
  if (o.stage === 'passed') {
    const since = cravings.filter(x => x.outcome === 'passed').length;
    return '<div class="sheet"><div class="grab"></div><div class="h1" role="heading" aria-level="1">Passed.</div><div class="body" style="font-size:16px;color:var(--soft)">That is ' + since + ' craving' + (since === 1 ? '' : 's') + ' logged that passed without a pouch.</div><button class="btn primary full" data-act="close">Done</button></div>';
  }
  if (o.stage === 'had') {
    return '<div class="sheet"><div class="grab"></div><div class="h1" role="heading" aria-level="1" style="font-size:20px">Your record stays.</div>' +
      '<div class="body" style="font-size:16px;color:var(--soft)">One pouch does not undo the time before it. The plan picks up from here.</div>' +
      '<button class="btn primary full" data-act="cravingLog">Log the pouch</button><button class="btn outline full" data-act="close">Not now</button></div>';
  }
  const C = 2 * Math.PI * 15;
  return '<div class="sheet"><div class="grab"></div><div class="row"><div><div class="label accent">Craving logged · ' + fmtTime(o.ts) + '</div><button class="linkish" data-act="cravRemove">Remove it</button></div>' + closeBtn() + '</div>' +
    '<div style="display:flex;justify-content:center"><div style="position:relative;width:180px;height:180px">' +
    '<svg width="180" height="180" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255, 255, 255, 0.18)" stroke-width="0.8"/><circle id="cravRing" cx="18" cy="18" r="15" fill="none" stroke="var(--mint-hot)" stroke-width="0.8" stroke-linecap="round" stroke-dasharray="' + (o.left / 300 * C).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 18 18)"/></svg>' +
    '<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center"><div class="big" id="cravClock" role="timer">' + Math.floor(o.left / 60) + ':' + String(o.left % 60).padStart(2, '0') + '</div><div class="small">' + (o.left === 0 ? 'time is up' : 'give it 5 minutes') + '</div></div></div></div>' +
    '<div class="strong" style="font-size:16px;text-align:center;line-height:1.35">' + (o.left === 0 ? 'How is it now?' : 'A craving rises, peaks and fades.') + '</div>' +
    '<div class="body" style="text-align:center">Drink some water, step outside, or change what you are doing. A craving has no fixed length; waiting gives it room to pass. Over the months, urges come less often and less strongly (Ussher 2013).</div>' +
    (o.left === 0 ? '' : '<button class="btn ' + (o.running ? 'quiet' : 'accent') + ' full" data-act="cravTimer">' + (o.running ? 'Pause' : o.left === 300 ? 'Start 5 minutes' : 'Resume') + '</button>') +
    '<div class="label">What set it off? (optional)</div>' + tagChoices(o.tag) +
    '<div class="grid2"><button class="btn ' + (o.left === 0 ? 'accent' : 'outline') + '" data-act="cravPassed">It passed</button><button class="btn outline" data-act="cravHad">I had a pouch</button></div></div>';
}

function overlayStillIn(c) {
  const a = c.active, el = a ? (c.now - a.inTs) / MIN : 0;
  if (!a) return '<div class="panel"><div class="strong">No pouch is in.</div><button class="btn primary" data-act="close">OK</button></div>';
  const o = overlay;
  return '<div class="panel"><div class="h1" role="heading" aria-level="1" style="font-size:20px">Still in?</div>' +
    '<div class="body" style="font-size:14px">Your ' + esc(productFor(a, settings).name) + ' went in at ' + fmtTime(a.inTs) + '. That is ' + fmtMin(el) + ', about ' + (el / c.usualMin).toFixed(1) + ' times your usual ' + c.usualMin + 'm.</div>' +
    '<button class="btn primary full" data-act="outAt" data-ts="' + (a.inTs + c.usualMin * MIN) + '">I took it out at ' + fmtTime(a.inTs + c.usualMin * MIN) + '</button>' +
    '<div class="field"><div class="label">Out at</div><input type="datetime-local" aria-label="Out time" value="' + toLocalInput(o.outTs) + '" data-bind="outTs"><button class="pill" data-act="outAt" data-ts="">Save</button></div>' +
    '<button class="btn outline full" data-act="keepIn">Yes, still in</button></div>';
}

function overlayHadNone(c) {
  const a = c.after;
  if (!a) return '<div class="panel"><div class="strong">Nothing to confirm.</div><button class="btn primary" data-act="close">OK</button></div>';
  if (overlay.stage === 'unsure') {
    return '<div class="panel"><div class="h1" role="heading" aria-level="1" style="font-size:20px">Roughly how many, if any?</div><div class="grid2" style="grid-template-columns:repeat(4,1fr)">' +
      ['1–2', '3–5', '6–10', 'More'].map(x => '<button class="choice" data-act="approx" data-x="' + x + '">' + x + '</button>').join('') + '</div>' +
      '<div class="body">A rough number is better than none. It is saved as approximate and your progress is not reset. To log exact pouches, use "Log a pouch" with Earlier.</div>' +
      '<button class="btn outline" data-act="hadAsk">Back</button></div>';
  }
  const d = Math.floor(a.sinceMs / DAY), h = Math.floor((a.sinceMs % DAY) / HOUR);
  return '<div class="panel"><div class="label accent">Check-in · day ' + a.day + '</div>' +
    '<div class="h1" role="heading" aria-level="1" style="font-size:20px;line-height:1.2">No pouch logged since ' + fmtDay(a.lastOut) + ', ' + fmtTime(a.lastOut) + '.</div>' +
    '<div class="body" style="font-size:16px">That is ' + d + ' day' + (d === 1 ? '' : 's') + ' and ' + h + ' hours. A forgotten log would make the next screen wrong, so it checks first.</div>' +
    '<div class="strong" style="font-size:20px">Have you had none?</div>' +
    '<button class="btn accent full" data-act="confirmNone">None. Count it.</button>' +
    '<button class="btn outline full" data-act="hadSome">I had some. Let me log them.</button>' +
    '<button class="btn outline full" style="border:0;color:var(--muted)" data-act="hadUnsure">Not sure</button></div>';
}

// What a plan change does, shown before it is saved: it can raise today's target and move the quit date.
function overlayPlanChange(c) {
  const o = overlay, before = c.plan;
  const after = planState(entries, { ...settings, plan: { ...settings.plan, ...o.change } }, c.now);
  const val = (p, unitless) => p.mode === 'count' ? p.targets.count + ' pouches' : p.targets.mg + ' mg';
  const row = (l, a, b) => '<div class="list-row" style="padding:8px 0;min-height:44px"><div class="body">' + l + '</div><div style="font-size:14px;font-weight:600;text-align:right">' + (a === b ? b : esc(a) + ' → ' + esc(b)) + '</div></div>';
  return '<div class="panel"><div class="h1" role="heading" aria-level="1" style="font-size:20px">' + esc(o.title) + '</div>' +
    (o.note ? '<div class="body">' + esc(o.note) + '</div>' : '') +
    '<div>' + row("Today's target", val(before), val(after)) + row('Step', before.level + ' of ' + before.N, after.level + ' of ' + after.N) + row('Zero by', fmtDay(before.zeroBy), fmtDay(after.zeroBy)) + '</div>' +
    '<div class="body">' + (o.change.startTs ? 'Your logged pouches stay on record. Earlier weeks stop counting as plan weeks.' : 'Weeks already finished stay as they were.') + '</div>' +
    '<button class="btn primary full" data-act="close">Keep my plan</button><button class="btn outline full" data-act="planConfirm">Change it</button></div>';
}

function overlayDay(c) {
  const st = dayStats(entries, settings, overlay.day, c.now);
  return '<div class="panel"><div class="row"><div><div class="h1" role="heading" aria-level="1" style="font-size:20px">' + (overlay.day === c.today ? 'Today' : fmtDay(overlay.day)) + '</div>' +
    '<div class="sub">' + st.count + ' pouches · ' + st.mg + ' mg · ' + (st.timeInEst ? 'about ' : '') + fmtMin(st.timeIn / MIN) + ' in' + (pricesKnown(settings) ? ' · ' + fmtMoney(st.spend) : '') + '</div></div>' + closeBtn() + '</div>' +
    logList(st.list, c) + '<button class="btn outline full" data-act="logForDay">Add a pouch to this day</button></div>';
}

function overlayProduct() {
  const o = overlay;
  const f = (label, key, type, extra) => '<div class="field"><div class="label">' + label + '</div><input type="' + type + '" aria-label="' + esc(label) + '" value="' + esc(o[key] === null || o[key] === undefined ? '' : o[key]) + '" data-bind="' + key + '" ' + (extra || '') + '></div>';
  return '<div class="panel"><div class="row"><div class="h1" role="heading" aria-level="1" style="font-size:20px">' + (o.id ? 'Edit product' : 'Add a product') + '</div>' + closeBtn() + '</div>' +
    f('Name', 'name', 'text', 'placeholder="e.g. Zyn Cool Mint"') + f('Strength (mg)', 'mg', 'number', 'min="0" step="0.5"') +
    f('Pouches per tin', 'perTin', 'number', 'min="1"') + f('Price per tin (£)', 'price', 'number', 'min="0" step="0.01" placeholder="5.50"') +
    f('Left in current tin', 'left', 'number', 'min="0" placeholder="not tracked"') +
    '<div class="row">' + (o.id && settings.products.length > 1 ? '<button class="btn danger" data-act="deleteProduct">' + (o.confirmDelete ? 'Tap again' : 'Delete') + '</button>' : '') +
    '<button class="btn primary flex" data-act="saveProduct">Save</button></div></div>';
}

// ---- Actions ----

function open(type, data) {
  overlay = Object.assign({ type }, data || {});
  renderOverlay();
  const first = $overlay.querySelector('button, input, select, a');
  if (first) first.focus({ preventScroll: true });
}
function close() { overlay = null; clearInterval(cravingTimer); renderOverlay(); render(); }

function findEntry(inTs) { return entries.find(e => e.inTs === Number(inTs)); }
function uniqueIn(ts, except) { while (entries.some(e => e.inTs === ts && e !== except)) ts += 1; return ts; }
function useFromTin(productId) {
  const p = settings.products.find(x => x.id === productId);
  if (p && p.left !== null && p.left > 0) p.left -= 1;
}
function addEntry(e) {
  e.inTs = uniqueIn(e.inTs);
  entries.push(e);
  entries.sort((a, b) => a.inTs - b.inTs);
  useFromTin(e.productId);
}

// After a pouch-free stretch: the days are not lost. Empty when there is nothing to say.
function keptDays(free) {
  const days = free && !aftercareState(entries, settings, Date.now()) ? Math.floor(free.sinceMs / DAY) : 0;
  return days ? 'Logged. Your ' + days + ' day' + (days === 1 ? '' : 's') + ' stay on record.' : '';
}

const actions = {
  undo() { const s = $toast.dataset.snap; if (s) restore(s); $toast.innerHTML = ''; },
  close() { close(); },
  // A running craving timer is not closed by a stray tap outside the sheet.
  scrim(t, ev) { if (ev.target === t && !(overlay && overlay.running)) close(); },
  coachWhy() { ui.coachOpen = !ui.coachOpen; render(); },
  putIn() {
    if (Date.now() - lastFlip < 1500) return;
    lastFlip = Date.now();
    const snap = snapshot(), p = usualProduct(settings), free = aftercareState(entries, settings, Date.now());
    addEntry({ inTs: Date.now(), outTs: null, mg: p.mg, productId: p.id });
    if (persist()) toast(keptDays(free) || p.name + ' in', snap);
    if (overlay) close(); else render();
  },
  // Logged at the moment it comes out. The time in was not measured, so it counts as your
  // usual, is marked as an estimate, and starts no earlier than the last pouch came out.
  tookOut() {
    if (entries.some(e => e.outTs === null) || Date.now() - lastFlip < 1500) return;
    lastFlip = Date.now();
    const now = Date.now(), snap = snapshot(), p = usualProduct(settings), free = aftercareState(entries, settings, now);
    const prev = entries.filter(e => e.outTs).at(-1), usual = usualMinutes(entries) * MIN;
    const inTs = Math.min(now - MIN, Math.max(now - usual, prev ? prev.outTs + MIN : 0));
    const e = { inTs, outTs: now, mg: p.mg, productId: p.id, est: true };
    addEntry(e);
    if (persist()) toast(keptDays(free) || 'Logged, about ' + fmtMin((now - e.inTs) / MIN) + ' in', snap, false, e.inTs);
    if (overlay) close(); else render();
  },
  manageProducts() { ui.jump = 'products'; close(); location.hash = '#profile'; },
  logMore() { const c = context(); overlay.quick = false; overlay.when = c.active ? 'earlier' : 'now'; renderOverlay(); },
  takeOut() {
    const a = entries.find(e => e.outTs === null);
    if (!a || Date.now() - lastFlip < 1500) return;
    lastFlip = Date.now();
    const snap = snapshot();
    a.outTs = Date.now();
    if (persist()) toast('Out after ' + fmtMin((a.outTs - a.inTs) / MIN), snap);
    if (overlay) close(); else render();
  },
  openLog() {
    const c = context();
    open('log', { quick: true, productId: c.usual.id, when: c.active ? 'earlier' : 'now', inTs: Date.now() - c.usualMin * MIN, dur: c.usualMin, tag: null });
  },
  logForDay() {
    const c = context(), d = overlay.day;
    open('log', { productId: c.usual.id, when: 'earlier', inTs: d === c.today ? Date.now() - c.usualMin * MIN : d + 12 * HOUR, dur: c.usualMin, tag: null });
  },
  pickProduct(t) { overlay.productId = t.dataset.id; renderOverlay(); },
  pickTag(t) { overlay.tag = overlay.tag === t.dataset.t ? null : t.dataset.t; renderOverlay(); },
  when(t) { overlay.when = t.dataset.w; renderOverlay(); },
  dur(t) { overlay.dur = Number(t.dataset.d); renderOverlay(); },
  saveLog() {
    const o = overlay, p = settings.products.find(x => x.id === o.productId) || usualProduct(settings);
    const snap = snapshot(), free = aftercareState(entries, settings, Date.now());
    if (o.when === 'now') {
      if (entries.some(e => e.outTs === null)) { showError('a pouch is already in. Take it out first, or log this one as earlier'); return; }
      addEntry({ inTs: Date.now(), outTs: null, mg: p.mg, productId: p.id, ...(o.tag ? { tag: o.tag } : {}) });
    } else {
      const inTs = Number(o.inTs);
      if (isNaN(inTs) || inTs > Date.now()) { showError('the in time must be in the past'); return; }
      const still = o.dur === -1;
      if (still && entries.some(e => e.outTs === null)) { showError('a pouch is already in'); return; }
      const outTs = still ? null : Math.min(Date.now(), inTs + Math.max(1, Number(o.dur) || 30) * MIN);
      // Left on the usual, the time in is an estimate, not something you told it.
      const est = !still && Number(o.dur) === usualMinutes(entries);
      addEntry({ inTs, outTs, mg: p.mg, productId: p.id, ...(o.tag ? { tag: o.tag } : {}), ...(est ? { est: true } : {}) });
    }
    if (persist()) {
      toast(keptDays(free) || 'Logged ' + p.name, snap);
    }
    close();
  },
  openEdit(t) {
    const e = findEntry(t.dataset.in);
    if (!e) return;
    open('edit', { ref: e.inTs, inTs: e.inTs, outTs: e.outTs, productId: productFor(e, settings).id, tag: e.tag || null, est: !!e.est, confirmDelete: false });
  },
  saveEdit() {
    const o = overlay, e = findEntry(o.ref), p = settings.products.find(x => x.id === o.productId);
    if (!e) return close();
    if (o.outTs && o.outTs < o.inTs) { showError('the out time is before the in time'); return; }
    if (Number(o.inTs) > Date.now() || (o.outTs && o.outTs > Date.now())) { showError('times must be in the past'); return; }
    if (o.outTs === null && entries.some(x => x.outTs === null && x !== e)) { showError('another pouch is already in'); return; }
    const snap = snapshot();
    // Times you have corrected are yours, not an estimate.
    if (Number(o.inTs) !== e.inTs || (o.outTs ? Number(o.outTs) : null) !== e.outTs) delete e.est;
    e.inTs = uniqueIn(Number(o.inTs), e);
    e.outTs = o.outTs ? Number(o.outTs) : null;
    if (p) { e.productId = p.id; e.mg = p.mg; }
    if (o.tag) e.tag = o.tag; else delete e.tag;
    entries.sort((a, b) => a.inTs - b.inTs);
    if (persist()) toast('Changes saved', snap);
    close();
  },
  deleteEntry() {
    if (!overlay.confirmDelete) { overlay.confirmDelete = true; renderOverlay(); return; }
    const snap = snapshot(), gone = findEntry(overlay.ref);
    const tin = gone && settings.products.find(x => x.id === productFor(gone, settings).id);
    if (tin && tin.left !== null) tin.left = Math.min(tin.perTin, tin.left + 1);
    entries = entries.filter(e => e.inTs !== overlay.ref);
    if (persist()) toast('Entry deleted', snap);
    close();
  },
  openCraving() {
    // Reopening within 10 minutes carries on the same craving rather than logging another.
    const recent = cravings.find(x => !x.outcome && Date.now() - x.ts < 10 * MIN);
    const ts = recent ? recent.ts : Date.now();
    if (!recent) { cravings.push({ ts }); persist(); }
    open('craving', { ts, left: 300, running: false, tag: (recent && recent.tag) || null, stage: 'timer' });
  },
  cravRemove() {
    cravings = cravings.filter(x => x.ts !== overlay.ts);
    persist();
    close();
    toast('Craving removed');
  },
  cravTimer() {
    const o = overlay;
    if (o.running) { clearInterval(cravingTimer); o.running = false; renderOverlay(); return; }
    if (o.left === 0) return;
    o.running = true;
    // Counted from the clock, so a locked phone does not stall it.
    o.endsAt = Date.now() + o.left * 1000;
    renderOverlay();
    const C = 2 * Math.PI * 15;
    cravingTimer = setInterval(() => {
      if (!overlay || overlay.type !== 'craving') return clearInterval(cravingTimer);
      overlay.left = Math.max(0, Math.ceil((overlay.endsAt - Date.now()) / 1000));
      const clock = document.getElementById('cravClock'), r = document.getElementById('cravRing');
      if (clock) clock.textContent = Math.floor(overlay.left / 60) + ':' + String(overlay.left % 60).padStart(2, '0');
      if (r) r.setAttribute('stroke-dasharray', (overlay.left / 300 * C).toFixed(1) + ' ' + C.toFixed(1));
      if (overlay.left === 0) { clearInterval(cravingTimer); overlay.running = false; if (navigator.vibrate) navigator.vibrate(200); renderOverlay(); }
    }, 1000);
  },
  cravPassed() { saveCraving('passed'); overlay.stage = 'passed'; clearInterval(cravingTimer); renderOverlay(); },
  cravHad() { saveCraving('had'); overlay.stage = 'had'; clearInterval(cravingTimer); renderOverlay(); },
  cravingLog() { actions.openLog(); },
  outAt(t) {
    const a = entries.find(e => e.outTs === null);
    if (!a) return close();
    const ts = t.dataset.ts ? Number(t.dataset.ts) : Number(overlay.outTs);
    if (isNaN(ts) || ts < a.inTs || ts > Date.now()) { showError('pick a time between ' + fmtTime(a.inTs) + ' and now'); return; }
    const snap = snapshot();
    a.outTs = ts;
    if (t.dataset.ts) a.est = true; // "I took it out at" your usual time: not measured.
    if (persist()) toast('Out at ' + fmtTime(ts), snap);
    close();
  },
  keepIn() { const a = entries.find(e => e.outTs === null); if (a) { settings.stillInDismissed = a.inTs; persist(); } close(); },
  confirmNone() {
    const a = aftercareState(entries, settings, Date.now());
    settings.confirmations.push({ fromTs: a.lastOut, day: a.day, at: Date.now() });
    persist();
    const full = Math.floor(a.sinceMs / DAY);
    toast('Confirmed: ' + full + ' day' + (full === 1 ? '' : 's') + ' nicotine-free');
    close();
  },
  hadSome() { const c = context(); open('log', { productId: c.usual.id, when: 'earlier', inTs: Date.now() - DAY, dur: c.usualMin, tag: null }); },
  hadUnsure() { overlay.stage = 'unsure'; renderOverlay(); },
  hadAsk() { overlay.stage = null; renderOverlay(); },
  approx(t) {
    const a = aftercareState(entries, settings, Date.now());
    settings.confirmations.push({ fromTs: a.lastOut, day: a.day, at: Date.now(), approx: t.dataset.x });
    persist();
    toast('Saved as approximate');
    close();
  },
  openDay(t) { open('day', { day: Number(t.dataset.day) }); },
  openProduct(t) {
    const p = settings.products.find(x => x.id === t.dataset.id);
    open('product', p ? { ...p, confirmDelete: false } : { id: null, name: '', mg: 6, perTin: 20, price: null, left: null });
  },
  saveProduct() {
    const o = overlay;
    const num = (v, allowNull) => (v === '' || v === null || v === undefined) ? (allowNull ? null : NaN) : Number(v);
    const p = { id: o.id || 'p' + Date.now(), name: String(o.name || '').trim(), mg: num(o.mg), perTin: num(o.perTin), price: num(o.price, true), left: num(o.left, true) };
    if (!p.name || isNaN(p.mg) || !(p.perTin > 0)) { showError('a product needs a name, a strength and pouches per tin'); return; }
    const i = settings.products.findIndex(x => x.id === p.id);
    if (i >= 0) settings.products[i] = p; else settings.products.push(p);
    persist();
    close();
  },
  deleteProduct() {
    if (!overlay.confirmDelete) { overlay.confirmDelete = true; renderOverlay(); return; }
    settings.products = settings.products.filter(x => x.id !== overlay.id);
    if (settings.usualProductId === overlay.id) settings.usualProductId = settings.products[0].id;
    persist();
    close();
  },
  newTin(t) {
    const p = settings.products.find(x => x.id === t.dataset.id);
    if (!p) return;
    const snap = snapshot();
    p.left = p.perTin;
    persist();
    toast('New tin: ' + p.perTin + ' left', snap);
    render();
  },
  toggleCheckins() { settings.checkins = !settings.checkins; persist(); render(); },
  startPlan() { settings.plan.startTs = dayStart(Date.now()); persist(); location.hash = '#plan'; render(); },
  restartPlan() {
    const p = context().plan;
    open('planChange', { change: { startTs: dayStart(Date.now()), baseFromTs: p.baseFromTs || settings.plan.baseFromTs || addDays(p.start, -7), locked: [] }, title: 'Restart the plan from today?', note: 'Your baseline stays as your original week, and the steps start again from there.' });
  },
  planMode(t) { askPlanChange({ mode: t.dataset.m }, t.dataset.m === 'count' ? 'Step down the number of pouches instead?' : 'Step down strength instead?'); },
  planWeeks(t) { askPlanChange({ weeks: Number(t.dataset.w) }, 'Change the plan to ' + t.dataset.w + ' steps?'); },
  planConfirm() {
    const snap = snapshot();
    Object.assign(settings.plan, overlay.change);
    persist();
    close();
    toast('Plan changed', snap);
  },
  planWhyToggle() { ui.planWhy = !ui.planWhy; render(); },
  whatIfWhy() { ui.whatIfWhy = !ui.whatIfWhy; render(); },
  nudge(t) {
    const k = t.dataset.k, next = Number(overlay[k]) + Number(t.dataset.m) * MIN;
    if (next > Date.now()) { showError('times must be in the past'); return; }
    overlay[k] = next;
    renderOverlay();
  },
  range(t) { ui.range = t.dataset.r; render(); },
  zoom(t) { ui.zoom = Number(t.dataset.z); ui.readTs = null; render(); },
  howToggle() { ui.howOpen = !ui.howOpen; render(); },
  bodySys(t) { ui.bodyOpen = ui.bodyOpen === t.dataset.id ? null : t.dataset.id; render(); },
  pick(t) { ui.pick = t.dataset.k; render(); },
  scorePart(t) { const i = Number(t.dataset.i); ui.scoreOpen = ui.scoreOpen === i ? -1 : i; render(); },
  phase(t) { const i = Number(t.dataset.i); ui.phaseOpen = ui.phaseOpen === i ? -1 : i; render(); },
  learnTopic(t) { ui.learnOpen = ui.learnOpen === t.dataset.id ? null : t.dataset.id; render(); },
  export: exportBackup,
  import() { $importFile.click(); },
  snoozeBackup() { settings.backupSnoozeTs = Date.now(); persist(); render(); }
};

// With no plan running yet there is nothing to lose, so it just saves.
function askPlanChange(change, title) {
  const c = context(), key = Object.keys(change)[0];
  if (settings.plan[key] === change[key]) return;
  if (!c.plan) { settings.plan[key] = change[key]; persist(); render(); return; }
  // Finished weeks stay as they were: their step, target and result are kept as they stand.
  change.locked = c.plan.history.map(h => ({ level: h.level, met: h.met, targets: { ...h.targets, mode: h.targets.mode || c.plan.mode } }));
  open('planChange', { change, title });
}

function saveCraving(outcome) {
  const cr = cravings.find(x => x.ts === overlay.ts);
  if (cr) { cr.outcome = outcome; if (overlay.tag) cr.tag = overlay.tag; persist(); }
}

document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && overlay && !overlay.running) close();
});

document.addEventListener('click', ev => {
  const t = ev.target.closest('[data-act]');
  if (!t || !actions[t.dataset.act]) return;
  if (t.dataset.act === 'scrim' && ev.target !== t) return;
  if (t.tagName === 'A' && t.dataset.act === 'close') { overlay = null; renderOverlay(); return; }
  ev.preventDefault();
  actions[t.dataset.act](t, ev);
});

// Form fields inside overlays write straight into the overlay state.
document.addEventListener('input', ev => {
  const t = ev.target;
  if (!overlay || !t.dataset.bind) return;
  const k = t.dataset.bind;
  if (t.type === 'datetime-local') overlay[k] = t.value ? new Date(t.value).getTime() : null;
  else overlay[k] = t.value;
  if (overlay.type === 'edit' || (overlay.type === 'log' && k === 'dur')) {
    // Refresh dependent text without losing focus.
    if (overlay.type === 'log' && k === 'dur') overlay.dur = Number(t.value) || 0;
  }
});
document.addEventListener('change', ev => {
  const t = ev.target;
  if (overlay && t.dataset.bind && t.type === 'datetime-local') renderOverlay();
  if (t.dataset.actChange === 'usual') { settings.usualProductId = t.value; persist(); render(); }
  if (t.dataset.actChange === 'wake' && /^\d\d:\d\d$/.test(t.value)) { settings.wakeTime = t.value; persist(); render(); }
  if (t.dataset.actChange === 'bed' && /^\d\d:\d\d$/.test(t.value)) { settings.bedTime = t.value; persist(); render(); }
  if (t.dataset.actChange === 'weight') {
    const kg = Number(t.value);
    if (t.value === '') settings.weightKg = null;
    else if (kg >= 30 && kg <= 250) settings.weightKg = Math.round(kg * 2) / 2;
    else { showError('weight must be between 30 and 250 kg'); render(); return; }
    persist(); render();
  }
});

$importFile.onchange = () => {
  const file = $importFile.files[0];
  $importFile.value = '';
  if (file) importBackup(file);
};

// ---- Backup ----

// On a phone, the share sheet offers "Save to Files" (iCloud Drive). Elsewhere the
// file downloads. A cancelled share does not count as a backup.
async function exportBackup() {
  const name = 'pouch-tracker-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  const json = JSON.stringify(backupFile(entries, settings, cravings), null, 2);
  const file = new File([json], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Pouch Tracker backup' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  } catch (e) {
    if (e && e.name === 'AbortError') { toast('Backup cancelled'); render(); return; }
    showError('backup failed: ' + errText(e)); render(); return;
  }
  settings.lastBackupTs = Date.now();
  settings.backupSnoozeTs = null;
  if (persist()) toast('Backup saved: ' + entries.length + ' entries');
  render();
}

async function importBackup(file) {
  try {
    const b = readBackup(JSON.parse(await file.text()));
    const deviceEmpty = !entries.length;
    const result = mergeEntries(entries, b.entries);
    entries = result.list;
    const seen = new Set(cravings.map(c => c.ts));
    cravings = [...cravings, ...b.cravings.filter(c => !seen.has(c.ts))].sort((x, y) => x.ts - y.ts);
    settings = withDefaults(mergeSettings(settings, b.settings, deviceEmpty), entries);
    // The file itself is a backup, so it counts as one from the day it was saved.
    if (b.exportedTs && !(settings.lastBackupTs >= b.exportedTs)) settings.lastBackupTs = b.exportedTs;
    if (persist()) toast('Imported ' + result.added + ' entries from backup');
  } catch (e) {
    showError('could not import that file: ' + errText(e));
  }
  render();
}

// A backup is due a week after the last one, or a week after the first entry if
// there has never been one. "Later" hides the prompt for a day.
function backupDue(now) {
  if (!entries.length) return false;
  const since = settings.lastBackupTs || entries[0].inTs;
  if (now - since < 7 * DAY) return false;
  return !(settings.backupSnoozeTs && now - settings.backupSnoozeTs < DAY);
}

function backupAge(now) {
  if (!settings.lastBackupTs) return 'never';
  const days = Math.floor((now - settings.lastBackupTs) / DAY);
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago';
}

function backupCard(c) {
  if (!backupDue(c.now)) return '';
  return '<div class="card"><div class="label">Backup</div>' +
    '<div class="strong" style="margin-top:6px">Last backup: ' + backupAge(c.now) + '.</div>' +
    '<div class="small" style="margin-top:4px">Your data is stored only on this phone. A backup in Files keeps it if the phone is lost or reset.</div>' +
    '<div class="row" style="margin-top:12px"><button class="btn primary flex" data-act="export">Back up now</button><button class="btn outline flex" data-act="snoozeBackup">Later</button></div></div>';
}

// ---- Rendering ----

const VIEWS = { now: viewNow, plan: viewPlan, history: viewHistory, profile: viewProfile, nicotine: viewNicotine, score: viewScore, learn: viewLearn, whatif: viewWhatIf };

function route() { const r = location.hash.slice(1); return VIEWS[r] ? r : 'now'; }

function render() {
  const r = route(), c = context();
  $view.innerHTML = VIEWS[r](c);
  document.body.dataset.mood = r === 'nicotine' ? (c.active ? 'in' : c.after ? 'free' : 'away') : r === 'whatif' ? (c.active || ui.pick !== 'none' ? 'in' : c.after ? 'free' : 'away') : r !== 'now' ? 'away' : c.active ? 'in' : c.after ? 'free' : c.plan && (c.plan.mode === 'count' ? c.todayStats.count > c.plan.targets.count : c.todayStats.mg > c.plan.targets.mg) ? 'over' : 'away';
  if (r === 'nicotine') showReading();
  const jump = ui.jump && document.getElementById(ui.jump);
  if (jump) { jump.scrollIntoView(); ui.jump = null; }
  $tabs.querySelectorAll('[data-tab]').forEach(a => {
    a.classList.toggle('on', a.dataset.tab === r);
    if (a.dataset.tab === r) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

// Prompts that come to you: a pouch left in too long, or a check-in after a
// pouch-free stretch. Only one at a time, and never over another overlay.
function checkPrompts() {
  if (overlay || !dataLoaded) return;
  const c = context();
  if (c.active && (c.now - c.active.inTs) / MIN > c.usualMin * 2 && settings.stillInDismissed !== c.active.inTs) {
    open('stillIn', { outTs: c.active.inTs + c.usualMin * MIN });
  } else if (c.after && c.after.needsCheckin) {
    open('hadNone', { stage: null });
  }
}

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); ui.readTs = null; render(); });

// Tap or drag along the level chart to read the estimate at that time.
function readAt(ev) {
  const area = ev.target.closest && ev.target.closest('.lvl-area');
  if (!area || !chart) return;
  const r = area.getBoundingClientRect();
  ui.readTs = chart.from + clamp((ev.clientX - r.left) / r.width, 0, 1) * (chart.to - chart.from);
  showReading();
}
document.addEventListener('pointerdown', readAt);
document.addEventListener('pointermove', ev => { if (ev.buttons) readAt(ev); });

// Keep other open tabs of the app in sync with changes made here.
window.addEventListener('storage', e => {
  if ([STORAGE_KEY, SETTINGS_KEY, CRAVINGS_KEY].includes(e.key)) {
    entries = store.load();
    settings = store.loadSettings(entries);
    cravings = store.loadCravings();
    render();
  }
});

(function init() {
  try {
    entries = store.load();
    settings = store.loadSettings(entries);
    cravings = store.loadCravings();
    dataLoaded = true;
  } catch (e) {
    entries = entries || [];
    settings = settings || withDefaults(null, entries);
    showError('could not read your saved data: ' + errText(e));
  }
  render();
  checkPrompts();
  setInterval(() => {
    const a = document.activeElement, editing = a && $view.contains(a) && /^(INPUT|SELECT)$/.test(a.tagName);
    if (!overlay && !editing) render();
    checkPrompts();
  }, 30000);

  // Ask the browser not to evict our data under storage pressure.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // Keep a copy of the app on the device so it opens offline (see sw.js).
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
