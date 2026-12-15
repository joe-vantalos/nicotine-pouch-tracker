// ---- Screens and interaction ------------------------------------------------
// Each screen is a function that returns HTML for the current state. Clicks are
// handled in one place through data-act attributes.

let entries = [];      // { inTs, outTs, mg, productId?, tag? }, sorted by inTs
let settings = null;
let cravings = [];     // { ts, tag?, outcome? }
let dataLoaded = false;
let overlay = null;    // the open sheet or panel, with its form state
let ui = { range: 'week', scoreOpen: 0, phaseOpen: null, readTs: null, learnOpen: 'level', zoom: 24, bodyOpen: 'brain', pick: 'none' };
let toastTimer = null, cravingTimer = null;
let lastTrigger = null, opener = null;   // the control that opened a sheet, so focus can return to it
let statusText = { text: 'loading...', error: false };

const $view = document.getElementById('view');
const $overlay = document.getElementById('overlay');
const $toast = document.getElementById('toast');
const $tabs = document.getElementById('tabs');
const $importFile = document.getElementById('importFile');

const TAGS = ['Work', 'After food', 'Drinking', 'Stress', 'Boredom', 'Habit'];
const ICON_BACK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
const ICON_CLOSE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>';
const ICON_NEXT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6F747C" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

// ---- Helpers ----

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function errText(e) { return e && e.message ? e.message : String(e); }
// The grey line under the page is for messages that need to be read: errors and outcomes with no
// toast (backup, import). Plain confirmations ("saved", "ready") are not shown there.
const QUIET_STATUS = ['ready', 'saved', 'deleted'];
function setStatus(text, error) { if (!error && QUIET_STATUS.includes(text)) text = ''; statusText = { text, error: !!error }; const el = document.getElementById('status'); if (el) { el.textContent = text; el.className = 'status' + (error ? ' error' : ''); } }

function persist() {
  try {
    store.save(entries);
    store.saveSettings(settings);
    store.saveCravings(cravings);
    return true;
  } catch (e) {
    setStatus('save failed: ' + errText(e), true);
    return false;
  }
}
function snapshot() { return JSON.stringify({ entries, settings, cravings }); }
function restore(snap) { const s = JSON.parse(snap); entries = s.entries; settings = s.settings; cravings = s.cravings; persist(); render(); }

function toast(text, undoSnap, ms) {
  clearTimeout(toastTimer);
  $toast.innerHTML = '<div class="toast"><span>' + esc(text) + '</span>' + (undoSnap ? '<button data-act="undo">Undo</button>' : '') + '</div>';
  $toast.dataset.snap = undoSnap || '';
  toastTimer = setTimeout(() => { $toast.innerHTML = ''; }, ms || 6000);
  placeToast();
}
// The toast sits above the bottom bar. If that would cover the Earlier button or the buttons on the
// pouch card (on a short phone they are in the same place), it goes to the top of the screen instead.
const TOAST_AVOID = '.earlier-btn, [data-act=putIn], [data-act=takeOut], [data-act=openCraving]';
function placeToast() {
  const t = $toast.firstElementChild;
  if (!t) return;
  const hits = () => {
    const r = t.getBoundingClientRect();
    return [...document.querySelectorAll(TOAST_AVOID)].some(e => { const b = e.getBoundingClientRect(); return b.width > 0 && !(b.right <= r.left || b.left >= r.right || b.bottom <= r.top || b.top >= r.bottom); });
  };
  $toast.classList.remove('top');
  if (hits()) { $toast.classList.add('top'); if (hits()) $toast.classList.remove('top'); }
}
window.addEventListener('scroll', () => { if ($toast.firstElementChild) placeToast(); }, { passive: true });
window.addEventListener('resize', () => { if ($toast.firstElementChild) placeToast(); });

function ring(frac, color, size, stroke) {
  const C = 2 * Math.PI * 15, f = Math.max(0, Math.min(1, frac || 0));
  return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 36 36" aria-hidden="true">' +
    '<circle cx="18" cy="18" r="15" fill="none" stroke="#24282D" stroke-width="' + stroke + '"/>' +
    (f > 0 ? '<circle cx="18" cy="18" r="15" fill="none" stroke="' + color + '" stroke-width="' + stroke + '" stroke-linecap="round" stroke-dasharray="' + (f * C).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 18 18)"/>' : '') +
    '</svg>';
}
function mgColor(mg) { return mg > 6 ? 'var(--warn)' : 'var(--accent)'; }
function header(title, sub, back) {
  return '<div class="row"><div class="row" style="justify-content:flex-start">' +
    (back ? '<a class="icon-btn" href="#' + back + '" aria-label="Back">' + ICON_BACK + '</a>' : '') +
    '<div><div class="h1">' + esc(title) + '</div>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div></div>' +
    (back ? '' : '<a class="avatar" href="#profile" aria-label="Profile">J</a>') + '</div>';
}

// A level curve. Past is solid, the projection after now is dashed.
function curveSvg(series, nowTs, opt) {
  const W = opt.w, H = opt.h, from = series[0][0], to = series[series.length - 1][0];
  const all = series.concat(opt.extra || []);
  const max = Math.max(...all.map(p => p[1]), opt.low ? opt.low * 3 : 0, 1e-9);
  const x = t => ((t - from) / (to - from) * W).toFixed(1);
  const y = v => (H - 3 - v / max * (H - 8)).toFixed(1);
  const path = pts => pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]) + ' ' + y(p[1])).join(' ');
  const past = series.filter(p => p[0] <= nowTs), future = series.filter(p => p[0] >= nowTs);
  const nx = x(Math.min(Math.max(nowTs, from), to));
  let s = '<svg width="100%" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="display:block;height:' + H + 'px" aria-hidden="true">';
  if (opt.low) s += '<line x1="0" x2="' + W + '" y1="' + y(opt.low) + '" y2="' + y(opt.low) + '" stroke="#4A4F56" stroke-dasharray="3 5"/>';
  if (past.length > 1) {
    s += '<path d="' + path(past) + ' L' + nx + ' ' + H + ' L0 ' + H + ' Z" fill="rgba(94,224,176,0.14)"/>';
    s += '<path d="' + path(past) + '" fill="none" stroke="#5EE0B0" stroke-width="2.5" stroke-linejoin="round"/>';
  }
  if (future.length > 1) s += '<path d="' + path(future) + '" fill="none" stroke="#5EE0B0" stroke-width="2" stroke-dasharray="4 4" opacity="0.55"/>';
  if (opt.extra && opt.extra.length > 1) s += '<path d="' + path(opt.extra) + '" fill="none" stroke="#F5A04A" stroke-width="2" stroke-dasharray="4 4"/>';
  if (nowTs >= from && nowTs <= to) s += '<line x1="' + nx + '" x2="' + nx + '" y1="0" y2="' + H + '" stroke="#F4F5F6" stroke-width="1.5"/>';
  return s + '</svg>';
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

function viewNow(c) {
  if (c.after) return viewAftercare(c);
  const sub = fmtDay(c.now) + ' · ' +
    (c.plan ? 'Plan week ' + c.plan.week : c.base.complete ? 'Baseline ready' : 'Baseline day ' + c.base.day + ' of 7');
  return header('Today', sub) + backupCard(c) + weekStrip(c) + pouchCard(c) + doseNote(c) + todayLog(c) +
    (c.plan ? '' : baselineCard(c)) + nicotineCard(c) +
    (c.plan ? scoreAndPlanCards(c) + coachCard(c) : '') +
    '<div id="status" class="status' + (statusText.error ? ' error' : '') + '">' + esc(statusText.text) + '</div>';
}

// The last few pouches of today, directly under the card that logs them. "All" opens the day.
const TODAY_LOG_SHOWN = 3;
function todayLog(c) {
  const list = c.todayStats.list, more = list.length > TODAY_LOG_SHOWN;
  const note = (c.todayStats.gaps.length ? 'Longest gap ' + fmtMin(Math.max(...c.todayStats.gaps)) : '') +
    (pricesKnown(settings) ? ' · ' + fmtMoney(c.todayStats.spend) : '');
  return '<div class="row" style="margin-top:4px"><div class="label">Today\'s log</div>' +
    '<div class="row" style="gap:12px"><div class="small">' + note + '</div>' +
    (more ? '<button class="link-btn" data-act="openDay" data-day="' + c.today + '">All ' + list.length + '</button>' : '') + '</div></div>' +
    logList(more ? list.slice(-TODAY_LOG_SHOWN) : list, c);
}

function doseNote(c) {
  if (!doubledUp(entries, c.active)) return '';
  return '<div class="card dashed"><div class="strong" style="font-size:14px">This roughly doubles the dose.</div>' +
    '<div class="small" style="margin-top:4px">This pouch went in within an hour of the last one. Most of the last one is still in your blood, because it halves only about every 2 hours.</div></div>';
}

function weekStrip(c) {
  let s = '<div class="week">';
  for (let i = 6; i >= 0; i--) {
    const d = addDays(c.today, -i), st = dayStats(entries, settings, d, c.now);
    const t = targetOn(c.plan, d);
    const ref = t ? (c.plan.mode === 'count' ? t.count : t.mg) : null;
    const val = c.plan && c.plan.mode === 'strength' ? st.mg : st.count;
    const over = ref !== null && val > ref;
    const frac = ref ? val / ref : (val ? 1 : 0);
    const label = new Date(d).toLocaleDateString('en-GB', { weekday: 'short' })[0];
    s += '<button data-act="openDay" data-day="' + d + '" class="' + (i === 0 ? 'today' : '') + '" aria-label="' + esc(fmtDay(d)) + ', ' + st.count + ' pouches">' +
      ring(ref === 0 && val === 0 ? 1 : frac, over ? '#F5A04A' : '#5EE0B0', 30, 4) + label + '</button>';
  }
  return s + '</div>';
}

const JUST_OUT_MS = 2 * MIN;
function pouchCard(c) {
  if (c.active) {
    const p = productFor(c.active, settings), el = (c.now - c.active.inTs) / MIN;
    return '<div class="card"><div class="row"><div class="row" style="gap:8px"><span style="width:8px;height:8px;border-radius:4px;background:var(--accent)"></span><span class="label accent">Pouch in</span></div>' +
      '<div class="small">' + esc(p.name) + ' · ' + fmtTime(c.active.inTs) + '</div></div>' +
      '<div class="row" style="justify-content:flex-start;align-items:baseline;margin-top:8px"><div class="big">' + fmtMin(el) + '</div><div class="body">of your usual ' + c.usualMin + 'm</div></div>' +
      '<div class="track" style="margin-top:12px"><div style="width:' + Math.min(100, el / c.usualMin * 100) + '%;background:' + (el > c.usualMin * 2 ? 'var(--warn)' : 'var(--accent)') + '"></div></div>' +
      '<div class="row" style="margin-top:14px"><button class="btn primary flex" data-act="takeOut"' + (dataLoaded ? '' : ' disabled') + '>Take out</button>' +
      '<button class="btn outline" data-act="openEdit" data-in="' + c.active.inTs + '">Edit</button></div></div>';
  }
  const last = [...entries].reverse().find(e => e.outTs);
  const since = last ? fmtMin((c.now - last.outTs) / MIN) : '–';
  const next = c.plan && last ? last.outTs + c.plan.targets.gap * MIN : null;
  // For two minutes after a take-out, say how long that pouch was in, not "0m since the last one".
  const justOut = last && c.now - last.outTs < JUST_OUT_MS;
  return '<div class="card"><div class="label">No pouch in</div>' +
    (justOut ? '<div class="strong" style="font-size:30px;letter-spacing:-0.02em;line-height:1.1;margin-top:8px">Out after ' + fmtMin((last.outTs - last.inTs) / MIN) + '</div>'
      : '<div class="row" style="justify-content:flex-start;align-items:baseline;margin-top:8px"><div class="big">' + since + '</div><div class="body">since the last one</div></div>') +
    (next && next > c.now ? '<div class="body" style="margin-top:8px">Plan says: next not before ' + fmtTime(next) + '</div>' : '') +
    '<div class="row" style="margin-top:14px"><button class="btn quiet flex" data-act="putIn"' + (dataLoaded ? '' : ' disabled') + '>Put in ' + esc(c.usual.name) + '</button>' +
    '<button class="btn outline accent-line" data-act="openCraving">I\'m craving</button></div></div>';
}

function baselineCard(c) {
  if (!c.base.complete) {
    let dots = '';
    for (let i = 1; i <= 7; i++) dots += '<div style="height:8px;border-radius:4px;background:' + (i < c.base.day ? 'var(--accent)' : i === c.base.day ? 'var(--text)' : '#24282D') + '"></div>';
    return '<div class="card"><div class="label">Baseline · day ' + c.base.day + ' of 7</div>' +
      '<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px;margin-top:12px">' + dots + '</div>' +
      '<div class="strong" style="font-size:18px;margin-top:14px;line-height:1.3">Use pouches as you normally would, and log every one.</div>' +
      '<div class="body" style="margin-top:8px">No targets yet. The app needs to see your normal before it can help you change it. Your plan and score start after day 7.</div></div>';
  }
  const B = periodStats(entries, settings, c.base.start, c.base.end, c.now);
  return '<div class="card coach"><div class="label accent">Baseline ready</div>' +
    '<div class="strong" style="font-size:18px;margin-top:8px;line-height:1.3">Your normal: ' + B.avgCount.toFixed(1) + ' pouches and ' + Math.round(B.avgMg) + ' mg a day.</div>' +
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

function nicotineCard(c) {
  const from = c.today + 6 * HOUR, to = addDays(c.today, 1);
  const base = projected(c);
  const series = levelSeries(base, from, to, c.now, settings);
  const cur = levelNow(base, c.now, 'mid'), lo = levelNow(base, c.now, 'low'), hi = levelNow(base, c.now, 'high');
  const usual = usualLevel(entries, settings, c.now);
  return '<a class="card" href="#nicotine"><div class="row"><div class="label">Nicotine in you</div><span class="tag-chip">ESTIMATE</span></div>' +
    '<div class="num" style="margin-top:6px">About ' + fmtNg(cur) + ' ng/mL</div>' +
    '<div class="small">' + vsUsual(cur, usual) + (usual && cur >= 0.5 ? ' (' + fmtNg(usual) + ' ng/mL)' : '') + (hi >= 0.5 ? ' · likely ' + fmtNg(lo) + ' to ' + fmtNg(hi) : '') + '</div>' +
    '<div class="small" style="margin-top:2px">' + inYourBody(cur, !!c.active) + '</div>' +
    '<div style="margin-top:10px">' + curveSvg(series, c.now, { w: 310, h: 56, low: LOW_NGML }) + '</div></a>';
}

function scoreAndPlanCards(c) {
  const sc = scoreAt(entries, settings, c.now, c.plan), t = c.plan.targets;
  const bar = (label, val, max, color) => '<div><div class="row" style="font-size:12px;font-weight:700"><span>' + label + '</span><span>' + val + ' / ' + max + '</span></div>' +
    '<div class="track" style="margin-top:4px"><div style="width:' + (max ? Math.min(100, val / max * 100) : (val ? 100 : 0)) + '%;background:' + (val > max ? 'var(--warn)' : color) + '"></div></div></div>';
  return '<div class="grid2"><a class="card" href="#score"><div class="label">Capacity</div><div class="row" style="justify-content:flex-start;margin-top:10px">' +
    ring(sc ? sc.value / 100 : 0, '#5EE0B0', 54, 4) + '<div><div class="num">' + (sc ? sc.value : '–') + '</div><div style="font-size:12px;font-weight:800;color:var(--accent)">' + (sc ? sc.band : '') + '</div></div></div></a>' +
    '<a class="card" href="#plan"><div class="label">Today vs plan</div><div class="stack" style="margin-top:10px;gap:8px">' +
    bar('Pouches', c.todayStats.count, t.count, 'var(--text)') + bar('Nicotine', c.todayStats.mg, t.mg, 'var(--accent)') + '</div></a></div>';
}

function coachCard(c) {
  if (!c.tip) return '';
  return '<div class="card coach"><div class="label accent">Coach</div>' +
    '<div class="strong" style="font-size:18px;margin-top:6px;line-height:1.3">' + esc(c.tip.title) + '</div>' +
    '<div class="body" style="margin-top:8px">Why: ' + esc(c.tip.why) + '</div>' +
    '<div class="body" style="margin-top:6px;color:var(--soft)">What you get: ' + esc(c.tip.benefit) + '</div>' +
    '<div class="row" style="justify-content:flex-start;margin-top:12px"><a class="btn outline" href="#plan">See plan</a></div></div>';
}

function logList(list, c) {
  if (!list.length) return '<div class="card"><div class="body" style="text-align:center">Nothing logged.</div></div>';
  let s = '<div class="list">';
  [...list].reverse().forEach(e => {
    const p = productFor(e, settings), i = entries.indexOf(e);
    const prev = i > 0 ? entries[i - 1] : null;
    const gap = prev && prev.outTs && dayStart(prev.inTs) === dayStart(e.inTs) ? 'gap before ' + fmtMin((e.inTs - prev.outTs) / MIN) : 'first of the day';
    s += '<button class="list-row" data-act="openEdit" data-in="' + e.inTs + '"><div class="row" style="justify-content:flex-start;gap:12px">' +
      '<span class="mg-pill" style="background:' + mgColor(e.mg) + '">' + e.mg + '</span><div><div style="font-size:14px;font-weight:700">' +
      fmtTime(e.inTs) + ' – ' + (e.outTs ? fmtTime(e.outTs) : 'now') + '</div><div class="small">' + esc(p.name) + ' · ' + gap + (e.tag ? ' · ' + esc(e.tag) : '') + '</div></div></div>' +
      '<div class="row" style="gap:10px"><span style="font-size:13px;font-weight:700;color:' + (e.outTs ? 'var(--soft)' : 'var(--accent)') + '">' + (e.outTs ? fmtMin((e.outTs - e.inTs) / MIN) : 'In') + '</span>' + ICON_NEXT + '</div></button>';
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
      '<span style="width:12px;height:12px;border-radius:6px;margin-top:4px;flex:none;border:2px solid ' + (i <= phaseIdx ? 'var(--accent)' : '#3A3F45') + ';background:' + (i < phaseIdx ? 'var(--accent)' : 'transparent') + '"></span>' +
      '<div style="flex:1"><div class="row"><span style="font-size:14px;font-weight:800;color:' + (i <= phaseIdx ? 'var(--text)' : 'var(--muted)') + '">' + p.when + '</span>' +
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
  return '<div class="row"><div><div class="label accent">Nicotine-free</div><div class="big" style="font-size:56px;margin-top:6px">Day ' + a.day + '</div>' +
    '<div class="sub" style="margin-top:6px">Last pouch ' + fmtDay(a.lastOut) + ', ' + fmtTime(a.lastOut) + '</div></div><a class="avatar" href="#profile" aria-label="Profile">J</a></div>' +
    // One tap for a relapse, and the craving button, both above the stats and in reach.
    '<div class="card"><div class="label">Had a pouch?</div><div class="row" style="margin-top:12px"><button class="btn quiet flex" data-act="putIn"' + (dataLoaded ? '' : ' disabled') + '>Put in ' + esc(c.usual.name) + '</button>' +
    '<button class="btn outline accent-line" data-act="openCraving">I\'m craving</button></div></div>' +
    '<div class="grid2">' +
    stat('Not spent', pricesKnown(settings) ? fmtMoney(a.notSpent) : '–', pricesKnown(settings) ? 'At your previous rate' : 'Add tin prices in Profile') +
    stat('Not used', String(a.notUsed), 'Pouches, about ' + a.notUsedMg + ' mg') +
    stat('Nicotine in you', a.sinceMs > DAY ? 'None' : 'About ' + fmtNg(levelNow(entries, c.now, 'mid')) + ' ng/mL', 'Estimate, halves about every 2 hours') +
    stat('Longest ever', fmtMin(a.longest / MIN).replace(/^(\d+)h.*/, (m, h) => h >= 48 ? Math.floor(h / 24) + ' days' : m), a.record ? 'This is your record' : 'Your record so far') +
    '</div><div class="label" style="margin-top:4px">Where you should be by now</div><div class="list" style="padding:4px 0">' + phases + '</div>' +
    '<div class="small" style="padding:0 4px">What usually happens, from studies of people who stopped smoking. Pouch users have not been studied yet. Information, not medical advice. Low mood that does not lift is worth taking to a GP.</div>' +
    '<div class="label" style="margin-top:4px">Cravings you logged</div><div class="card"><div class="bars" style="height:64px">' +
    bars.map(v => '<div class="bar" style="height:' + Math.round(v / maxC * 64) + 'px;background:#3A6F5E"></div>').join('') +
    '</div><div class="axis"><span>' + (days === 14 ? '14 days ago' : 'Day 1') + '</span><span>Today</span></div>' +
    '<div class="body" style="color:var(--soft);margin-top:8px">' + cravings.filter(x => x.ts > a.lastOut).length + ' since your last pouch.</div></div>' +
    '<div id="status" class="status">' + esc(statusText.text) + '</div>';
}

// ---- Your body, now and next ----

// The series behind the chart on screen, for the reading that follows a tap or drag.
let chart = null;

function chartTop(v) { return [20, 30, 40, 60, 80, 100, 150].find(t => t >= v * 1.1) || Math.ceil(v / 50) * 50; }

// The level at `ts` on the chart, with its likely range and what it means.
function readingHtml(ts) {
  const i = clamp(Math.round((ts - chart.from) / (STEP_MIN * MIN)), 0, chart.mid.length - 1);
  const t = chart.mid[i][0], v = chart.mid[i][1], isNow = Math.abs(t - chart.now) < STEP_MIN * MIN;
  // At now, rising means a pouch is in; elsewhere, read it from the curve.
  const rising = isNow ? chart.pouchIn : i > 0 && v > chart.mid[i - 1][1] + 0.01;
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

// Now in the middle, the past to the left, the next hours to the right. y-axis in
// ng/mL; your usual level dashed; when craving is likely to return and the 4 hours
// before bed shaded; nicotine gum and smoker ranges faint in the background.
function levelChart(c) {
  const W = 300, H = 170, { from, to, mid, lo, hi } = chart;
  const top = chartTop(Math.max(15, chart.usual || 0, ...hi.map(p => p[1])));
  const x = t => ((clamp(t, from, to) - from) / (to - from) * W).toFixed(1);
  const y = v => (H - Math.min(v, top) / top * H).toFixed(1);
  const path = pts => pts.map((p, i) => (i ? 'L' : 'M') + x(p[0]) + ' ' + y(p[1])).join(' ');
  const rect = (a, b, fill) => '<rect x="0" width="' + W + '" y="' + y(b) + '" height="' + (y(a) - y(b)).toFixed(1) + '" fill="' + fill + '"/>';
  const span = (a, b, fill) => b > from && a < to ? '<rect y="0" height="' + H + '" x="' + x(a) + '" width="' + (x(b) - x(a)) + '" fill="' + fill + '"/>' : '';
  const step = top <= 20 ? 5 : top <= 60 ? 10 : 25;
  const ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
  const past = mid.filter(p => p[0] <= c.now), future = mid.filter(p => p[0] >= c.now);
  const bed = bedtimeTs(c);
  let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
    rect(5, 15, 'rgba(94,224,176,0.06)') + rect(10, Math.min(50, top), 'rgba(245,160,74,0.05)') +
    span(bed - 4 * HOUR, bed, 'rgba(120,140,255,0.12)');
  if (chart.lastIn) s += span(chart.lastIn + CRAVING.backFrom * MIN, chart.lastIn + CRAVING.backLate * MIN, 'rgba(245,160,74,0.16)');
  ticks.forEach(v => { s += '<line x1="0" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#2A2E33" stroke-width="1" vector-effect="non-scaling-stroke"/>'; });
  if (chart.usual) s += '<line x1="0" x2="' + W + '" y1="' + y(chart.usual) + '" y2="' + y(chart.usual) + '" stroke="#8B9099" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>';
  s += '<path d="' + path(hi) + ' ' + path([...lo].reverse()).replace('M', 'L') + ' Z" fill="rgba(94,224,176,0.07)"/>';
  if (past.length > 1) s += '<path d="' + path(past) + '" fill="none" stroke="#5EE0B0" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
  if (future.length > 1) s += '<path d="' + path(future) + '" fill="none" stroke="#5EE0B0" stroke-width="2" stroke-dasharray="4 4" opacity="0.6" vector-effect="non-scaling-stroke"/>';
  s += '<line x1="' + x(c.now) + '" x2="' + x(c.now) + '" y1="0" y2="' + H + '" stroke="#F4F5F6" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>';
  const pct = v => (100 - Math.min(v, top) / top * 100) + '%';
  const yLabels = ticks.map(v => '<span style="top:' + pct(v) + '">' + v + '</span>').join('');
  const marks = entries.filter(e => (e.outTs || c.now) > from && e.inTs < to).map(e => {
    const a = Math.max(e.inTs, from), b = Math.min(e.outTs || c.now, to);
    return '<span style="position:absolute;left:' + ((a - from) / (to - from) * 100) + '%;width:' + Math.max((b - a) / (to - from) * 100, 1) + '%;top:0;height:8px;border-radius:3px;background:' + mgColor(e.mg) + '"></span>';
  }).join('');
  const span5 = (to - from) / 4;
  const xLabels = [0, 1, 2, 3, 4].map(k => k === 2 ? '<span style="color:var(--text)">Now</span>' : '<span>' + fmtTime(from + k * span5) + '</span>').join('');
  const zooms = [6, 12, 24].map(z => '<button class="' + (ui.zoom === z ? 'on' : '') + '" data-act="zoom" data-z="' + z + '">' + z + ' h</button>').join('');
  const key = (style, label) => '<span style="display:inline-flex;align-items:center;gap:6px"><span style="' + style + '"></span>' + label + '</span>';
  return '<div class="segment" style="grid-template-columns:repeat(3,1fr);margin-bottom:12px">' + zooms + '</div>' +
    '<div class="lvl-plot"><div class="lvl-y">' + yLabels + '</div><div class="lvl-area">' + s + '<div class="lvl-mark" id="lvlMark"></div></div></div>' +
    '<div class="lvl-under"><div style="position:relative;height:8px;margin-top:6px">' + marks + '</div>' +
    '<div class="axis">' + xLabels + '</div>' +
    '<div class="small" style="display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px">' +
    (chart.usual ? key('width:14px;border-top:2px dashed #8B9099', 'Your usual') : '') +
    key('width:12px;height:10px;border-radius:2px;background:rgba(245,160,74,0.35)', 'Craving likely returns') +
    key('width:12px;height:10px;border-radius:2px;background:rgba(120,140,255,0.3)', '4 h before bed') + '</div>' +
    '<div class="small" style="margin-top:6px">Nanograms of nicotine per millilitre of blood, in the arm. Tap or drag to read any time.</div></div>';
}

// Each part of the body: its state now, its next change on your curve, why, what you
// might notice, and the source. Evidence: workspace shared/research/.
function bodySystems(c, cur, base) {
  const last = entries.at(-1), lastIn = last ? last.inTs : null;
  const bed = bedtimeTs(c), ahead = levelSeries(base, c.now, Math.max(bed, c.now + 6 * HOUR) + HOUR, c.now, settings);
  const at = t => (ahead.find(p => p[0] >= t) || ahead.at(-1))[1];
  const halfBy = (ahead.find(p => p[0] > c.now && p[1] <= cur / 2) || [null])[0];
  const amber = 'var(--warn)', green = 'var(--accent)', grey = '#5A5F66', plain = 'var(--soft)';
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
  const ts = ui.readTs !== null && ui.readTs >= chart.from && ui.readTs <= chart.to ? ui.readTs : c.now;
  const systems = bodySystems(c, cur, base).map(s => {
    const open = ui.bodyOpen === s.id;
    return '<div class="card" style="padding:0"><button class="list-row" style="border:0;width:100%;display:flex;gap:12px;align-items:flex-start;text-align:left;padding:12px 14px" data-act="bodySys" data-id="' + s.id + '" aria-expanded="' + open + '">' +
      '<span style="width:10px;height:10px;border-radius:5px;margin-top:5px;flex:none;background:' + s.dot + '"></span>' +
      '<span style="flex:1;display:flex;flex-direction:column;gap:3px"><span style="font-size:14px;font-weight:800">' + s.name + '</span>' +
      '<span class="body" style="color:var(--soft)">' + esc(s.now) + '</span>' +
      '<span style="font-size:12px;font-weight:700;color:' + s.nextColor + '">' + esc(s.next) + '</span></span>' +
      '<span class="small">' + (open ? 'Close' : 'Open') + '</span></button>' +
      (open ? '<div style="padding:0 14px 14px 36px;display:flex;flex-direction:column;gap:10px">' +
        '<div><div class="label">Why</div><div class="body" style="color:var(--soft);margin-top:2px">' + esc(s.why) + '</div></div>' +
        '<div><div class="label">What you might notice</div><div class="body" style="color:var(--soft);margin-top:2px">' + esc(s.notice) + '</div></div>' +
        '<div class="small">' + esc(s.src) + '</div></div>' : '') + '</div>';
  }).join('');
  const weightLine = settings.weightKg ? 'It uses your weight, ' + settings.weightKg + ' kg. ' : 'It uses ' + DEFAULT_WEIGHT_KG + ' kg until you set your weight in Profile. ';
  return header('Your body, now and next', fmtDay(c.now) + ' · estimate', 'now') +
    '<div class="card"><div id="lvlRead">' + readingHtml(ts) + '</div><div style="margin-top:14px">' + levelChart(c) + '</div></div>' +
    '<div class="label" style="margin-top:4px">Your body</div>' + systems +
    '<a class="card coach" href="#whatif"><div class="row"><div><div class="strong">Thinking about another?</div><div class="small" style="margin-top:2px">See what one now, waiting or none would change</div></div><span style="font-size:13px;font-weight:800;color:var(--warn)">What if</span></div></a>' +
    '<div class="card dashed"><div class="strong" style="font-size:13px">How this is worked out</div><div class="small" style="margin-top:6px">' +
    'Each pouch releases nicotine at the rate measured in studies of similar pouches: ZYN 6 mg (Lunell 2020) and Velo 11 mg (Azzopardi 2026). Pouches of 10 mg and over use the 11 mg rate. ' +
    'Nearly all released nicotine enters the blood through the mouth. It spreads through about 2.6 litres for each kg of body weight and halves about every 2 hours (Benowitz, Hukkanen and Jacob 2009). ' + weightLine +
    'Your usual is your average between 08:00 and 22:00 over the last 7 days with a pouch. The faint ranges are nicotine gum users (5 to 15 ng/mL) and daily smokers (10 to 50) (Benowitz 2009). ' +
    'The studies measured one pouch at a time, mostly after a night without, so your level may differ by half or double. Information, not medical advice. <a href="#learn" style="color:var(--accent);font-weight:700">Learn more</a></div></div>';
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
  const waitAt = Math.max(startNow + 30 * MIN, lastOut + gap * MIN);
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
  const labels = { none: 'No more today', now: c.active ? 'One straight after' : 'One now', wait: 'Wait until ' + fmtTime(waitAt) };
  const opts = ['none', 'now', 'wait'].map(o => '<button class="' + (k === o ? 'on' : '') + '" data-act="pick" data-k="' + o + '" style="min-height:48px">' + labels[o] + '</button>').join('');

  // Curves for the rest of today: your choice solid, no more dashed.
  const W = 300, H = 120, top = chartTop(Math.max(15, usual || 0, ...F.now.s.map(q => q[1]), ...F.wait.s.map(q => q[1])));
  const x = t => ((t - c.now) / (to - c.now) * W).toFixed(1), y = v => (H - Math.min(v, top) / top * H).toFixed(1);
  const path = pts => pts.map((q, i) => (i ? 'L' : 'M') + x(q[0]) + ' ' + y(q[1])).join(' ');
  const svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" style="display:block;width:100%;height:' + H + 'px" aria-hidden="true">' +
    '<rect y="0" height="' + H + '" x="' + x(bed - 4 * HOUR) + '" width="' + (x(bed) - x(bed - 4 * HOUR)) + '" fill="rgba(120,140,255,0.12)"/>' +
    (usual ? '<line x1="0" x2="' + W + '" y1="' + y(usual) + '" y2="' + y(usual) + '" stroke="#8B9099" stroke-dasharray="2 4" vector-effect="non-scaling-stroke"/>' : '') +
    '<path d="' + path(n.s) + '" fill="none" stroke="#5EE0B0" stroke-width="2" stroke-dasharray="4 4" opacity="0.7" vector-effect="non-scaling-stroke"/>' +
    (k === 'none' ? '' : '<path d="' + path(f.s) + '" fill="none" stroke="#F5A04A" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>') + '</svg>';
  const span4 = (to - c.now) / 3;
  const axis = '<div class="axis"><span style="color:var(--text)">Now</span><span>' + fmtTime(c.now + span4) + '</span><span>' + fmtTime(c.now + 2 * span4) + '</span><span>' + fmtTime(to) + '</span></div>';

  const amber = 'var(--warn)', green = 'var(--accent)', soft = 'var(--soft)';
  const brain = !f.e
    ? { tag: 'Ride it out', c: amber, text: n.backFrom ? (c.now >= n.backFrom ? 'Craving has likely come back: it usually returns 60 to 90 minutes after a pouch goes in, and yours went in at ' + fmtTime(last.inTs) + '.' : 'Craving likely back from about ' + fmtTime(n.backFrom) + ' to ' + fmtTime(n.backTo) + '.') + ' It peaks and passes, with or without a pouch.' : 'Cravings pass with or without a pouch.' }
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
    text: !usual ? 'Highest level for the rest of today.' : f.peak > usual * 1.15 ? 'Above your usual daytime level of ' + fmtNg(usual) + ' ng/mL.' : 'At or below your usual daytime level of ' + fmtNg(usual) + ' ng/mL.' };
  const rows = [
    ['Brain and mood', brain], ['Heart and blood vessels', heart], ['Sleep tonight', sleep],
    ['Appetite and gut', { tag: 'No change', c: soft, text: 'A pouch does not reliably lower hunger, and blood sugar does not change at these levels. Energy use rises 3 to 6% for a while: a few calories.' }],
    ['Peak for the rest of today', peak], ['Today and the plan', day]
  ].map(r => '<div class="list-row" style="display:block"><div class="row"><div style="font-size:14px;font-weight:800">' + r[0] + '</div><div style="font-size:12px;font-weight:800;color:' + r[1].c + '">' + esc(r[1].tag) + '</div></div>' +
    '<div class="body" style="color:var(--soft);margin-top:3px">' + esc(r[1].text) + '</div></div>').join('');

  // No more is best for sleep and the plan. If the craving is strong, waiting beats one
  // now for the gap, but a later pouch leaves more in you at bedtime: say both.
  const under = target !== null ? target - (c.plan.mode === 'strength' ? n.mg : n.count) : null;
  const sugWhy = 'You go to bed at about ' + n.bed.toFixed(1) + ' ng/mL' + (under > 0 ? ', ' + under + (unit || '') + ' under your plan' : '') + '. If the craving is strong, waiting until ' + fmtTime(waitAt) + ' beats one now for the gap: you ride this one out first.' +
    (F.wait.bed > F.now.bed + 0.1 ? ' The trade-off is sleep: a later pouch leaves about ' + F.wait.bed.toFixed(1) + ' ng/mL at bedtime, against ' + F.now.bed.toFixed(1) + ' for one now.' : '');
  return header('What if', fmtTime(c.now) + (last ? ' · last pouch in at ' + fmtTime(last.inTs) : '') + ' · about ' + fmtNg(levelNow(base, c.now, 'mid')) + ' ng/mL now', 'nicotine') +
    '<div class="segment" style="grid-template-columns:repeat(3,1fr)">' + opts + '</div>' +
    '<div class="card">' + svg + axis + '<div class="small" style="display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px">' +
    (k === 'none' ? '' : '<span>Solid: ' + labels[k].toLowerCase() + '</span>') + '<span>Dashed green: no more</span>' + (usual ? '<span>Dashed grey: your usual</span>' : '') + '<span>Blue: 4 h before bed</span></div></div>' +
    '<div class="card coach"><div class="label accent">Suggestion</div><div class="strong" style="font-size:16px;margin-top:6px;line-height:1.35">If you can, no more today.</div><div class="body" style="color:var(--soft);margin-top:6px">' + esc(sugWhy) + '</div></div>' +
    '<div class="label" style="margin-top:4px">What changes · ' + esc(labels[k]) + '</div><div class="list">' + rows + '</div>' +
    '<div class="small" style="padding:0 4px">Each choice is your usual pouch, ' + esc(p.name) + ', for ' + c.usualMin + ' minutes. Estimates from your log and peer-reviewed studies, mostly of smokers and snus users. Information, not medical advice.</div>';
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
      '<div class="row"><div class="strong">' + esc(t.title) + '</div><span class="small">' + (open ? 'Close' : 'Open') + '</span></div>' +
      (yours ? '<div class="small" style="margin-top:4px;color:var(--accent)">' + esc(yours) + '</div>' : '') + '</button>' +
      (open ? '<div style="padding:0 16px 14px"><ul class="learn-points">' + t.points.map(p => '<li>' + esc(p) + '</li>').join('') + '</ul>' +
        '<div class="small" style="margin-top:8px">' + esc(t.src) + '</div></div>' : '') + '</div>';
  }).join('');
  return header('Learn', 'What nicotine does, with your numbers', 'nicotine') + topics +
    '<div class="small" style="padding:0 4px">Summaries of peer-reviewed studies. Most are of cigarettes or snus; pouches are named where they were studied. Information, not medical advice.</div>';
}

// ---- Score ----

function viewScore(c) {
  if (!c.plan) return header('Capacity', 'Starts with your plan', 'now') + '<div class="card"><div class="body">The score compares you with your baseline week, so it starts once the baseline is done and your plan has begun.</div></div>';
  const sc = scoreAt(entries, settings, c.now, c.plan);
  const text = { Ready: 'A good day to stretch a gap. You are coping with less than in your baseline week.', Steady: 'Follow the plan as set today.', Hold: 'Keep to the plan, but do not push further today.' }[sc.band];
  let parts = '';
  sc.parts.forEach((p, i) => {
    const col = p.score >= 67 ? 'var(--accent)' : p.score >= 34 ? 'var(--soft)' : 'var(--warn)';
    parts += '<button class="list-row" style="display:block" data-act="scorePart" data-i="' + i + '"><div class="row"><span style="font-size:14px;font-weight:700">' + p.label + '</span><span style="font-size:13px;font-weight:800;color:' + col + '">' + p.value + '</span></div>' +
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
  const bands = [['0–33 Hold', 'Keep to the plan. Do not cut today.', 'var(--warn)', 'Hold'], ['34–66 Steady', 'Follow the plan as set.', 'var(--soft)', 'Steady'], ['67–100 Ready', 'Room to go further today.', 'var(--accent)', 'Ready']];
  return header('Capacity', 'Working name · provisional formula', 'now') +
    '<div style="display:flex;flex-direction:column;align-items:center;gap:8px"><div style="position:relative;width:180px;height:180px">' + ring(sc.value / 100, '#5EE0B0', 180, 2.6) +
    '<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center"><div class="label">Capacity</div><div class="big" style="font-size:56px">' + sc.value + '</div><div style="font-size:14px;font-weight:800;color:var(--accent)">' + sc.band + '</div></div></div>' +
    '<div class="strong" style="text-align:center;line-height:1.45;max-width:300px">' + text + '</div></div>' +
    '<div class="grid3">' + bands.map(b => '<div class="card" style="padding:8px 10px;border-radius:12px' + (b[3] === sc.band ? ';border-color:var(--accent-line)' : '') + '"><div style="font-size:11px;font-weight:800;color:' + b[2] + '">' + b[0] + '</div><div class="small" style="font-size:11px;margin-top:2px">' + b[1] + '</div></div>').join('') + '</div>' +
    '<div class="label" style="margin-top:4px">What makes up today\'s score</div><div class="list">' + parts + '</div>' +
    '<div class="label" style="margin-top:4px">Last 4 weeks</div><div class="card"><div class="bars" style="height:70px;gap:3px">' +
    trend.map(v => '<div class="bar" style="height:' + (v === null ? 2 : Math.round(v / 100 * 70)) + 'px;background:' + (v === null ? '#24282D' : v >= 67 ? '#5EE0B0' : v >= 34 ? '#C9CCD1' : '#F5A04A') + '"></div>').join('') +
    '</div><div class="axis"><span>4 weeks ago</span><span>Today</span></div></div>' +
    '<div class="card dashed small">The score is the average of the parts above, each scored 0 to 100 against your baseline week. The parts and weights are provisional until the evidence review. Guidance, not medical advice.</div>';
}

// ---- Plan ----

function viewPlan(c) {
  if (!c.plan) {
    if (!c.base.complete) return header('Plan', 'Starts after your baseline week') + '<div class="card"><div class="strong">Baseline day ' + c.base.day + ' of 7</div><div class="body" style="margin-top:8px">Log as normal for 7 days. Then the plan steps you down from your own normal, week by week, to zero.</div></div>';
    return header('Plan', 'Your baseline week is ready') + planOptions() + '<button class="btn accent full" data-act="startPlan">Start my plan today</button>';
  }
  const p = c.plan, count = p.mode === 'count', t = p.targets;
  const vals = [count ? Math.round(p.B.avgCount * 10) / 10 : Math.round(p.B.avgMg)];
  for (let l = 1; l <= p.N; l++) vals.push(count ? targetsFor(p.B, l, p.N).count : targetsFor(p.B, l, p.N).mg);
  const max = Math.max(...vals, 1);
  let bars = '', labels = '';
  vals.forEach((v, i) => {
    const cur = i === p.level, done = i < p.level;
    bars += '<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:4px"><div style="font-size:10px;font-weight:800;color:' + (cur ? 'var(--text)' : 'var(--label)') + '">' + v + '</div>' +
      '<div style="width:100%;border-radius:5px 5px 2px 2px;height:' + Math.max(3, Math.round(v / max * 84)) + 'px;background:' + (cur ? 'var(--accent)' : done ? '#3A3F45' : 'transparent') + ';border:' + (cur || done ? '0' : '1px dashed #4A4F56') + '"></div></div>';
    labels += '<div style="flex:1;text-align:center;color:' + (cur ? 'var(--text)' : 'var(--label)') + '">' + (i === 0 ? 'Base' : 'S' + i) + '</div>';
  });
  const row = (l, s, v) => '<div class="list-row"><div><div style="font-size:14px;font-weight:700">' + l + '</div><div class="small">' + s + '</div></div><div class="strong">' + v + '</div></div>';
  const lastWeek = p.history[p.history.length - 1];
  return header('Plan', 'Week ' + p.week + ' · step ' + p.level + ' of ' + p.N + ' · zero by ' + fmtDay(p.zeroBy)) +
    '<div class="segment" style="grid-template-columns:1fr 1fr"><button class="' + (count ? 'on' : '') + '" data-act="planMode" data-m="count">Step down count</button><button class="' + (count ? '' : 'on') + '" data-act="planMode" data-m="strength">Step down strength</button></div>' +
    '<div class="card"><div style="display:flex;align-items:flex-end;gap:6px;height:110px">' + bars + '</div><div style="display:flex;gap:6px;margin-top:6px;font-size:10px;font-weight:700">' + labels + '</div>' +
    '<div class="small" style="margin-top:10px">' + (count ? 'Pouches a day' : 'Milligrams a day') + ' at each step. A step moves on after a week that meets its target, and is held for another week if not.</div></div>' +
    '<div class="label" style="margin-top:4px">This week</div><div class="list">' +
    (count ? row('Pouches a day', 'Baseline ' + p.B.avgCount.toFixed(1), String(t.count)) : row('Nicotine a day', 'Baseline ' + Math.round(p.B.avgMg) + ' mg', t.mg + ' mg')) +
    row('Gap between', 'At least, during the day', fmtMin(t.gap)) + row('First pouch', 'After waking (' + settings.wakeTime + ')', fmtMin(t.first) + '+') + '</div>' +
    '<div class="body" style="padding:0 4px">Why these: they step down evenly from your baseline week to zero over ' + p.N + ' steps. ' +
    (lastWeek ? (lastWeek.met ? 'Last week met its target, so the plan moved on.' : 'Last week went over its target, so this step is held.') : 'This is your first week.') +
    ' Cutting down to a set quit date worked about as well as stopping at once in a review of 22 trials (Lindson 2019). The trials tested cutting down to a date, not cutting down with no end, so your plan has one. The gap and first-pouch targets are provisional.</div>' + nextTinCard(c) + reviewCard(c) +
    '<div class="label" style="margin-top:4px">Plan settings</div>' + planOptions() +
    '<button class="btn outline full" data-act="restartPlan">Restart the plan from today</button>';
}

function planOptions() {
  return '<div class="list"><div class="list-row"><div><div style="font-size:14px;font-weight:700">Length</div><div class="small">Steps from baseline to zero, one a week</div></div>' +
    '<div class="row" style="gap:6px">' + [6, 8, 10, 12].map(w => '<button class="pill' + (settings.plan.weeks === w ? ' on' : '') + '" data-act="planWeeks" data-w="' + w + '">' + w + '</button>').join('') + '</div></div></div>';
}

function nextTinCard(c) {
  const p = c.usual;
  if (p.left === null || p.left > 5) return '';
  const recent = entriesBetween(entries, addDays(c.today, -7), c.now + 1);
  const strongest = Math.max(0, ...recent.map(e => e.mg));
  const lower = settings.products.filter(x => x.mg < strongest).sort((a, b) => b.mg - a.mg)[0];
  const suggest = c.plan.mode === 'strength' && lower ? lower : p;
  return '<div class="card coach"><div class="label accent">Next tin</div><div class="strong" style="font-size:17px;margin-top:6px;line-height:1.35">' +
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
  const item = (col, t) => '<div class="row" style="justify-content:flex-start;align-items:flex-start;gap:10px"><span style="width:6px;height:6px;border-radius:3px;background:' + col + ';margin-top:7px;flex:none"></span><div class="body" style="color:var(--soft)">' + t + '</div></div>';
  return '<div class="label" style="margin-top:4px">Last week\'s review</div><div class="card stack">' +
    item(pct >= 0 ? 'var(--accent)' : 'var(--warn)', 'Daily nicotine ' + (pct >= 0 ? 'down ' : 'up ') + Math.abs(pct) + '% on the week before: ' + Math.round(s.avgMg) + ' mg a day.') +
    (s.avgFirst !== null && prev.avgFirst !== null ? item('var(--accent)', 'First pouch after waking: ' + fmtMin(prev.avgFirst) + ' → ' + fmtMin(s.avgFirst) + '.') : '') +
    item(over.length ? 'var(--warn)' : 'var(--accent)', over.length ? over.length + ' day' + (over.length > 1 ? 's' : '') + ' over target (' + over.map(d => new Date(d.day).toLocaleDateString('en-GB', { weekday: 'short' })).join(', ') + ')' + (topTag ? ', mostly tagged "' + esc(topTag) + '"' : '') + '.' : 'Every day on target.') +
    (pricesKnown(settings) ? item('var(--muted)', fmtMoney(s.avgSpend * 7) + ' spent.') : '') + '</div>';
}

// ---- History ----

function viewHistory(c) {
  const n = ui.range === 'week' ? 7 : 30;
  const from = addDays(c.today, -(n - 1)), to = addDays(c.today, 1);
  const st = periodStats(entries, settings, from, to, c.now);
  const prev = periodStats(entries, settings, addDays(from, -n), from, c.now);
  const mgMode = c.plan && c.plan.mode === 'strength';
  const vals = st.days.map(d => mgMode ? d.mg : d.count);
  const tgts = st.days.map(d => { const t = targetOn(c.plan, d.day); return t ? (mgMode ? t.mg : t.count) : null; });
  const max = Math.max(1, ...vals, ...tgts.filter(x => x !== null));
  const avg = mgMode ? st.avgMg : st.avgCount, pAvg = mgMode ? prev.avgMg : prev.avgCount;
  const change = pAvg ? Math.round((avg / pAvg - 1) * 100) : null;
  const freeHours = mean(st.days.filter(d => d.day < c.today).map(d => hoursBelow(levelSeries(entries, d.day, addDays(d.day, 1), c.now, settings), LOW_NGML)));
  const stat = (l, v, s) => '<div class="card" style="padding:12px 14px"><div class="label">' + l + '</div><div class="num" style="font-size:20px;margin-top:4px">' + v + '</div><div class="small">' + s + '</div></div>';
  let days = '';
  [...st.days].reverse().forEach(d => {
    const ok = onTarget(c.plan, d);
    days += '<button class="list-row" data-act="openDay" data-day="' + d.day + '"><div><div style="font-size:14px;font-weight:700">' + (d.day === c.today ? 'Today' : fmtDay(d.day)) + '</div>' +
      '<div class="small">' + d.count + ' pouch' + (d.count === 1 ? '' : 'es') + ' · in for ' + fmtMin(d.timeIn / MIN) + (ok === false ? ' · over target' : '') + '</div></div>' +
      '<div class="row" style="gap:10px"><span style="font-size:14px;font-weight:800;color:' + (ok === false ? 'var(--warn)' : 'var(--text)') + '">' + d.mg + ' mg</span>' + ICON_NEXT + '</div></button>';
  });
  return header('History', '') +
    '<div class="segment" style="grid-template-columns:1fr 1fr"><button class="' + (n === 7 ? 'on' : '') + '" data-act="range" data-r="week">Week</button><button class="' + (n === 30 ? 'on' : '') + '" data-act="range" data-r="month">Month</button></div>' +
    '<div class="card"><div class="row" style="align-items:flex-start"><div><div class="label">Average a day</div><div class="row" style="justify-content:flex-start;align-items:baseline;gap:6px;margin-top:4px"><div class="num" style="font-size:32px">' + (mgMode ? Math.round(avg) : avg.toFixed(1)) + '</div><div class="body" style="font-weight:700">' + (mgMode ? 'mg' : 'pouches') + '</div></div></div>' +
    (change !== null ? '<div style="padding:6px 10px;border-radius:10px;font-size:12px;font-weight:800;background:' + (change <= 0 ? 'var(--accent-dim);color:var(--accent)' : 'rgba(245,160,74,0.12);color:var(--warn)') + '">' + (change <= 0 ? '−' : '+') + Math.abs(change) + '% vs previous ' + ui.range + '</div>' : '') + '</div>' +
    '<div class="bars" style="height:120px;margin-top:16px;gap:' + (n === 7 ? 10 : 3) + 'px">' +
    vals.map((v, i) => '<div class="bar" style="height:' + Math.round(v / max * 120) + 'px;background:' + (tgts[i] !== null && v > tgts[i] ? 'var(--warn)' : 'var(--accent)') + '"></div>').join('') + '</div>' +
    '<div class="axis"><span>' + fmtDay(from) + '</span><span>Today</span></div></div>' +
    '<div class="grid2">' + stat('Pouches', st.avgCount.toFixed(1) + ' a day', st.total + ' in total') + stat('In for', fmtMin(st.avgDuration), 'Average per pouch') +
    stat('Nicotine-free', fmtMin((freeHours || 0) * 60), 'Below ' + LOW_NGML + ' ng/mL, per full day') + stat('Spent', pricesKnown(settings) ? fmtMoney(st.avgSpend * n) : '–', pricesKnown(settings) ? 'This ' + ui.range : 'Add prices in Profile') + '</div>' +
    '<div class="label" style="margin-top:4px">Days</div><div class="list">' + days + '</div>';
}

// ---- Profile ----

function viewProfile(c) {
  const first = entries.length ? fmtDay(entries[0].inTs) : null;
  let products = '';
  settings.products.forEach(p => {
    const ppp = pricePerPouch(p);
    products += '<div class="list-row"><div><div style="font-size:14px;font-weight:700">' + esc(p.name) + (p.id === settings.usualProductId ? ' · usual' : '') + '</div>' +
      '<div class="small">' + p.mg + ' mg · ' + (p.price ? fmtMoney(p.price) + ' for ' + p.perTin + ' · ' + Math.round(ppp * 100) + 'p a pouch' : 'no price set') + (p.left !== null ? ' · ' + p.left + ' left' : '') + '</div></div>' +
      '<div class="row" style="gap:6px"><button class="pill" data-act="newTin" data-id="' + esc(p.id) + '">New tin</button><button class="pill" data-act="openProduct" data-id="' + esc(p.id) + '">Edit</button></div></div>';
  });
  const t = c.plan ? c.plan.targets : null;
  return header('Profile', first ? 'Tracking since ' + first : '', 'now') +
    '<div class="label" style="margin-top:6px">Your plan</div>' +
    (c.plan ? '<a class="card coach" href="#plan"><div class="row"><div class="strong">Week ' + c.plan.week + ' · step ' + c.plan.level + ' of ' + c.plan.N + ' · ' + (c.plan.mode === 'count' ? 'step down count' : 'step down strength') + '</div><span style="font-size:13px;font-weight:800;color:var(--accent)">Open</span></div>' +
      '<div class="small" style="margin-top:4px">This week: ' + (c.plan.mode === 'count' ? t.count + ' pouches' : t.mg + ' mg') + ' a day, gaps of ' + fmtMin(t.gap) + '. Zero by ' + fmtDay(c.plan.zeroBy) + '.</div></a>'
      : '<a class="card" href="#plan"><div class="strong">' + (c.base.complete ? 'Baseline ready. Start your plan.' : 'Baseline day ' + c.base.day + ' of 7') + '</div></a>') +
    '<div class="label" style="margin-top:6px">You</div><div class="list"><div class="list-row"><div><div style="font-size:14px;font-weight:700">Usual pouch</div><div class="small">One tap on Now puts this in</div></div>' +
    '<select data-act-change="usual" style="background:#24282D;border:1px solid var(--line);border-radius:12px;height:44px;padding:0 10px;font-weight:700;color-scheme:dark">' +
    settings.products.map(p => '<option value="' + esc(p.id) + '"' + (p.id === settings.usualProductId ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select></div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:700">Wake time</div><div class="small">For "first pouch after waking"</div></div><input type="time" value="' + settings.wakeTime + '" data-act-change="wake" style="background:#24282D;border:1px solid var(--line);border-radius:12px;height:44px;padding:0 10px;font-weight:700;color-scheme:dark"></div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:700">Bedtime</div><div class="small">For nicotine in the 4 hours before bed</div></div><input type="time" value="' + settings.bedTime + '" data-act-change="bed" style="background:#24282D;border:1px solid var(--line);border-radius:12px;height:44px;padding:0 10px;font-weight:700;color-scheme:dark"></div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:700">Body weight</div><div class="small">' + (settings.weightKg ? 'For the blood nicotine estimate' : 'Not set. The estimate uses ' + DEFAULT_WEIGHT_KG + ' kg') + '</div></div>' +
    '<div class="row" style="gap:6px"><input type="number" inputmode="decimal" min="30" max="250" step="0.5" placeholder="' + DEFAULT_WEIGHT_KG + '" value="' + (settings.weightKg || '') + '" data-act-change="weight" aria-label="Body weight in kg" style="width:76px;background:#24282D;border:1px solid var(--line);border-radius:12px;height:44px;padding:0 10px;font-weight:700;color-scheme:dark"><span class="small">kg</span></div></div>' +
    '<div class="list-row"><div><div style="font-size:14px;font-weight:700">Check-ins</div><div class="small">Shown when you open the app after a pouch-free stretch. Phone notifications are not built yet.</div></div><button class="pill' + (settings.checkins ? ' on' : '') + '" data-act="toggleCheckins">' + (settings.checkins ? 'On' : 'Off') + '</button></div></div>' +
    '<a class="card coach" href="#learn" style="margin-top:6px"><div class="row"><div class="strong">Learn what nicotine does</div><span style="font-size:13px;font-weight:800;color:var(--accent)">Open</span></div><div class="small" style="margin-top:4px">Heart, brain, withdrawal, sleep, sport, long-term risk and safety, with your numbers.</div></a>' +
    '<div class="label" style="margin-top:6px">Products and tins</div><div class="list">' + products + '</div>' +
    '<button class="btn outline full" data-act="openProduct" data-id="">Add a product</button>' +
    '<div class="label" style="margin-top:6px">Data</div><div class="row"><button class="btn outline flex" data-act="export">Export backup</button><button class="btn outline flex" data-act="import">Import backup</button></div>' +
    '<div class="small">' + entries.length + ' entries stored on this device' + (first ? ' (since ' + first + ')' : '') + '. Data lives in this browser only. Last backup: ' + backupAge(Date.now()) + '.</div>' +
    '<div id="status" class="status' + (statusText.error ? ' error' : '') + '">' + esc(statusText.text) + '</div>';
}

// ---- Overlays ----

function closeBtn() { return '<button class="icon-btn" data-act="close" aria-label="Close">' + ICON_CLOSE + '</button>'; }

// Every overlay is a bottom sheet: same grab bar, same title row, same close button, and the
// main action in a footer that stays at the bottom, within reach of the thumb.
function sheetHead(title, sub) {
  return '<div class="grab"></div><div class="row"><div><div class="h1" style="font-size:22px">' + esc(title) + '</div>' +
    (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>' + closeBtn() + '</div>';
}
function sheet(head, body, foot) {
  return '<div class="sheet" role="dialog" aria-modal="true" tabindex="-1" aria-label="' + esc(head.title) + '">' + sheetHead(head.title, head.sub) + body +
    (foot ? '<div class="foot">' + fieldErr('form') + foot + '</div>' : '<div class="sheet-end"></div>') + '</div>';
}

// ---- Errors, kept in the sheet next to the field they belong to ----
// overlay.errs maps a field key to its message. It is worked out from the current values every
// time the sheet is drawn, so a message appears as soon as a value is wrong and goes when it is fixed.
function errOf(key) { return (overlay && overlay.errs && overlay.errs[key]) || ''; }
function fieldErr(key) { const t = errOf(key); return t ? '<div class="field-err" id="err-' + key + '" role="alert">' + esc(t) + '</div>' : ''; }
function fieldAttr(id, key) { return ' id="' + id + '"' + (errOf(key) ? ' aria-invalid="true" aria-describedby="err-' + key + '"' : ''); }
function nowInput() { return toLocalInput(Date.now()); }   // the latest time a past-time picker may take

function productErrs(o) {
  const errs = {};
  if (!String(o.name || '').trim()) errs.name = 'Enter a name.';
  const mg = Number(o.mg);
  if (o.mg === '' || o.mg === null || o.mg === undefined || isNaN(mg) || mg < 0) errs.mg = 'Enter a strength in mg, 0 or more.';
  if (!(Number(o.perTin) > 0)) errs.perTin = 'Enter pouches per tin, at least 1.';
  return errs;
}
function validate(o, c) {
  const errs = {}, now = Date.now();
  if (o.type === 'log' && o.when === 'earlier' && o.stage !== 'saved') {
    const inTs = loggedInTs(o);
    if (o.exact && isNaN(inTs)) errs.inTs = 'Pick a date and time.';
    else if (o.exact && inTs > now) errs.inTs = 'The time it went in must be in the past.';
    if (o.dur === -1 && c.active) errs.dur = 'A pouch is already in, so this one cannot also be still in. Choose how long it was in for.';
  } else if (o.type === 'edit') {
    if (o.inTs === null || isNaN(o.inTs)) errs.inTs = 'Pick a date and time.';
    else if (o.inTs > now) errs.inTs = 'The in time must be in the past.';
    if (o.outTs) {
      if (o.outTs < o.inTs) errs.outTs = 'Out is before in. Set an out time after the in time.';
      else if (o.outTs > now) errs.outTs = 'The out time must be in the past.';
    } else if (entries.some(x => x.outTs === null && x.inTs !== o.ref)) {
      errs.outTs = 'Another pouch is already in. Set an out time, or take that one out first.';
    }
  } else if (o.type === 'stillIn' && c.active) {
    if (o.outTs === null || isNaN(o.outTs)) errs.outTs = 'Pick a date and time.';
    else if (o.outTs < c.active.inTs || o.outTs > now) errs.outTs = 'Pick a time between ' + fmtTime(c.active.inTs) + ' and now.';
  } else if (o.type === 'product' && o.showErrs) {
    Object.assign(errs, productErrs(o));
  }
  if (o.formErr) errs.form = o.formErr;
  return errs;
}
function hasErr(keys) { return keys.some(k => errOf(k)); }
// A save that could not be written: say so in the sheet, and put the data back as it was.
function formFail(text) { overlay.formErr = text; renderOverlay(); }
function revert(snap) { const s = JSON.parse(snap); entries = s.entries; settings = s.settings; cravings = s.cravings; }
// Any change to a form counts as work worth keeping: a tap outside no longer throws it away.
function touch() { if (overlay) { overlay.dirty = true; overlay.formErr = null; } }

// ---- Focus ----
// A control is found again after a redraw by its data-* attributes.
function selectorFor(el) {
  if (!el || !el.getAttributeNames) return null;
  const attrs = el.getAttributeNames().filter(n => n.startsWith('data-') && n !== 'data-snap')
    .map(n => '[' + n + '="' + el.getAttribute(n).replace(/["\\]/g, '\\$&') + '"]');
  return attrs.length ? el.tagName.toLowerCase() + attrs.join('') : (el.id ? '#' + el.id : null);
}
const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
function restoreFocus() {
  const sel = opener; opener = null;
  const el = sel && document.querySelector(sel);
  if (el) el.focus({ preventScroll: true });
}

let drawnKey = '';
function renderOverlay() {
  const sheetBefore = $overlay.querySelector('.sheet');
  const active = document.activeElement, keep = active && $overlay.contains(active) ? selectorFor(active) : null;
  const scroll = sheetBefore ? sheetBefore.scrollTop : 0;
  if (!overlay) { $overlay.innerHTML = ''; $view.inert = false; $tabs.inert = false; drawnKey = ''; return; }
  const c = context();
  overlay.errs = validate(overlay, c);
  const body = {
    log: overlayLog, edit: overlayEdit, craving: overlayCraving, stillIn: overlayStillIn,
    hadNone: overlayHadNone, day: overlayDay, product: overlayProduct
  }[overlay.type](c);
  $overlay.innerHTML = '<div class="scrim" data-act="scrim">' + body + '</div>';
  // The page behind is out of reach for keyboard and screen reader while a sheet is open.
  $view.inert = true; $tabs.inert = true;
  const sheetEl = $overlay.querySelector('.sheet'), key = overlay.type + ':' + (overlay.stage || '');
  if (sheetEl) {
    if (key === drawnKey) sheetEl.scrollTop = scroll;
    const target = (keep && $overlay.querySelector(keep)) || sheetEl;
    target.focus({ preventScroll: true });
    const err = sheetEl.querySelector('.field-err');
    if (err) err.scrollIntoView({ block: 'nearest' });
  }
  drawnKey = key;
}

// With one product there is nothing to choose, so nothing is shown.
function productChoices(selectedId) {
  if (settings.products.length < 2) return '';
  return '<div class="grid3">' + settings.products.map(p => '<button class="choice' + (p.id === selectedId ? ' on' : '') + '" data-act="pickProduct" data-id="' + esc(p.id) + '">' + esc(p.name) + '</button>').join('') + '</div>';
}
function tagChoices(sel) {
  return '<div class="wrap">' + TAGS.map(t => '<button class="pill' + (sel === t ? ' on' : '') + '" data-act="pickTag" data-t="' + t + '">' + t + '</button>').join('') + '</div>';
}
function toLocalInput(ts) {
  const d = new Date(ts - new Date(ts).getTimezoneOffset() * MIN);
  return d.toISOString().slice(0, 16);
}

// When an earlier pouch went in: a few quick choices, with the exact time one tap away.
const AGO_CHOICES = [[15, '15m ago'], [30, '30m ago'], [60, '1h ago'], [120, '2h ago']];
function loggedInTs(o) { return o.exact ? Number(o.inTs) : (o.ago ? Date.now() - o.ago * MIN : NaN); }
function newLog(c, extra) {
  return Object.assign({ productId: c.usual.id, when: 'earlier', ago: null, exact: false, inTs: Date.now() - HOUR, dur: c.usualMin, tag: null, stage: null }, extra || {});
}

// Time-in-mouth choices: your usual, two fixed ones that differ from it, and "Still in".
function durChoices(usualMin) {
  const fixed = [20, 45, 30, 60, 15].filter(m => m !== usualMin).slice(0, 2).sort((a, b) => a - b);
  return [[usualMin, 'Usual ' + usualMin + 'm']].concat(fixed.map(m => [m, m + 'm']), [[-1, 'Still in']]);
}
const DUR_MIN = 5, DUR_MAX = 600, DUR_STEP = 5;

function overlayLog(c) {
  const o = overlay, p = settings.products.find(x => x.id === o.productId) || c.usual;
  const head = { title: 'Log a pouch' };
  if (o.stage === 'saved') {
    return sheet({ title: 'Logged' }, '<div class="body" style="font-size:16px;color:var(--soft)">' + esc(o.savedText) + '</div><div><button class="link-btn" data-act="undoLast">Undo</button></div>',
      '<button class="btn primary full" data-act="addAnother">Add another</button><button class="btn outline full" data-act="close">Done</button>');
  }
  const durs = durChoices(c.usualMin), still = o.dur === -1;
  const stepper = '<div class="stepper"><button class="step-btn" data-act="durStep" data-d="-' + DUR_STEP + '" aria-label="' + DUR_STEP + ' minutes less"' + (still || o.dur <= DUR_MIN ? ' disabled' : '') + '>\u2212' + DUR_STEP + '</button>' +
    '<div class="step-val">' + (still ? 'Still in' : o.dur + ' min') + '</div>' +
    '<button class="step-btn" data-act="durStep" data-d="' + DUR_STEP + '" aria-label="' + DUR_STEP + ' minutes more"' + (still || o.dur >= DUR_MAX ? ' disabled' : '') + '>+' + DUR_STEP + '</button></div>';
  const blocked = o.when === 'now' && c.active;
  const inTs = loggedInTs(o), ready = o.when === 'now' || !isNaN(inTs);
  const bad = hasErr(['inTs', 'dur']);
  // A pouch cannot come out in the future, so a long time in mouth after a recent start is cut at "now". Say so.
  const capped = o.when === 'earlier' && !still && !isNaN(inTs) && o.dur * MIN > Date.now() - inTs;
  const four = '<div class="grid2" style="grid-template-columns:repeat(4,1fr)">';
  const body =
    (settings.products.length > 1 ? '<div class="label">Product</div>' + productChoices(p.id) : '') +
    (p.left !== null ? '<div class="small">' + p.left + ' left in the tin</div>' : '') +
    '<div class="label">When</div><div class="grid2"><button class="choice' + (o.when === 'now' ? ' on' : '') + '" data-act="when" data-w="now">Now</button><button class="choice' + (o.when === 'earlier' ? ' on' : '') + '" data-act="when" data-w="earlier">Earlier</button></div>' +
    (o.when === 'now' ? '<div class="body">' + (blocked ? 'A pouch is already in. Take it out first, or log this one as earlier.' : 'Starts the timer now. You take it out from the Now screen.') + '</div>'
      : '<div class="label">It went in</div>' + four +
        AGO_CHOICES.map(a => '<button class="choice dur' + (!o.exact && o.ago === a[0] ? ' on' : '') + '" data-act="ago" data-m="' + a[0] + '">' + a[1] + '</button>').join('') + '</div>' +
        (o.exact ? '<div class="field"><label class="label" for="logIn">In</label><input type="datetime-local"' + fieldAttr('logIn', 'inTs') + ' max="' + nowInput() + '" value="' + toLocalInput(o.inTs) + '" data-bind="inTs"></div>' + fieldErr('inTs')
                 : '<button class="link-btn" data-act="exactTime">Set exact time</button>') +
        '<div class="label">In for</div>' + four +
        durs.map(d => '<button class="choice dur' + (o.dur === d[0] ? ' on' : '') + '" data-act="dur" data-d="' + d[0] + '">' + d[1] + '</button>').join('') + '</div>' + stepper + (capped ? '<div class="small">That is longer than the time since it went in, so it is saved as taken out now.</div>' : '') + fieldErr('dur')) +
    '<div class="label">What set it off? (optional)</div>' + tagChoices(o.tag);
  const label = o.when === 'now' ? 'Put in ' + esc(p.name) + ' now' : ready ? 'Save ' + esc(p.name) + ', ' + fmtTime(inTs) : 'Choose when it went in';
  return sheet(head, body, '<button class="btn primary full" data-act="saveLog"' + (blocked || !ready || bad ? ' disabled' : '') + '>' + label + '</button>');
}

function overlayEdit(c) {
  const o = overlay;
  const dur = o.outTs ? Math.round((o.outTs - o.inTs) / MIN) : null;
  return sheet({ title: 'Edit pouch', sub: fmtDay(o.inTs) },
    productChoices(o.productId) +
    '<div class="field"><label class="label" for="edIn">In</label><input type="datetime-local"' + fieldAttr('edIn', 'inTs') + ' max="' + nowInput() + '" value="' + toLocalInput(o.inTs) + '" data-bind="inTs"></div>' + fieldErr('inTs') +
    '<div class="field"><label class="label" for="edOut">Out</label><input type="datetime-local"' + fieldAttr('edOut', 'outTs') + ' max="' + nowInput() + '" value="' + (o.outTs ? toLocalInput(o.outTs) : '') + '" data-bind="outTs"></div>' + fieldErr('outTs') +
    '<div class="row"><span class="small">Leave Out empty if it is still in.</span>' +
    (o.outTs ? '<button class="link-btn" data-act="outClear">Mark still in</button>' : '<button class="link-btn" data-act="outNow">Set to now</button>') + '</div>' +
    (dur !== null && dur < 0 ? '' : '<div class="row body"><span>In for</span><span style="color:var(--text)">' + (dur === null ? 'still in' : fmtMin(dur)) + '</span></div>') +
    '<div class="label">What set it off? (optional)</div>' + tagChoices(o.tag),
    '<div class="row"><button class="btn danger" data-act="deleteEntry">Delete</button><button class="btn primary flex" data-act="saveEdit"' + (hasErr(['inTs', 'outTs']) ? ' disabled' : '') + '>Save changes</button></div>');
}

// What set a craving off can be added once it is over, to the craving and to the pouch it led to.
function cravTags(o) { return '<div class="label">What set it off? (optional)</div>' + tagChoices(o.tag); }
function undoLink() { return '<div><button class="link-btn" data-act="undoLast">Undo</button></div>'; }

function overlayCraving() {
  const o = overlay;
  if (o.stage === 'passed') {
    const since = cravings.filter(x => x.outcome === 'passed').length;
    return sheet({ title: 'Passed.' }, '<div class="body" style="font-size:16px;color:var(--soft)">That is ' + since + ' craving' + (since === 1 ? '' : 's') + ' logged that passed without a pouch.</div>' + undoLink() + cravTags(o),
      '<button class="btn primary full" data-act="close">Done</button>');
  }
  if (o.stage === 'had') {
    return sheet({ title: 'Logged honestly. Your progress stays.' },
      '<div class="body" style="font-size:15px;color:var(--soft)">One pouch does not undo the time before it. Your record stays, and the plan picks up from here.</div>' +
      '<div class="small">' + esc(o.savedText) + '</div>' + undoLink() + cravTags(o),
      '<button class="btn primary full" data-act="close">Done</button>');
  }
  const C = 2 * Math.PI * 15, left = cravLeft(o), R = 152;
  return sheet({ title: 'Craving', sub: 'Started ' + fmtTime(o.ts) },
    '<div style="display:flex;justify-content:center"><div style="position:relative;width:' + R + 'px;height:' + R + 'px">' +
    '<svg width="' + R + '" height="' + R + '" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" fill="none" stroke="#1E2125" stroke-width="2.4"/><circle id="cravRing" cx="18" cy="18" r="15" fill="none" stroke="#5EE0B0" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="' + (left / 300 * C).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 18 18)"/></svg>' +
    '<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center"><div class="big" id="cravClock">' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') + '</div><div class="small">give it 5 minutes</div></div></div></div>' +
    '<button class="btn quiet full" data-act="cravTimer">' + (o.running ? 'Pause' : left === 300 ? 'Start 5 minutes' : left === 0 ? 'Finished' : 'Resume') + '</button>' +
    '<div class="grid2"><button class="btn accent" data-act="cravPassed">It passed</button><button class="btn outline" data-act="cravHad">I had a pouch</button></div>' + fieldErr('form') +
    '<div class="strong" style="font-size:17px;text-align:center;line-height:1.35">A craving rises, peaks and fades.</div>' +
    '<div style="text-align:center"><button class="link-btn" data-act="cravWhy" aria-expanded="' + (o.why ? 'true' : 'false') + '">Why this works</button></div>' +
    (o.why ? '<div class="body" style="text-align:center">Drink some water, step outside, or change what you are doing. A craving has no fixed length; waiting gives it room to pass. Over the months, urges come less often and less strongly (Ussher 2013).</div>' : ''));
}

function overlayStillIn(c) {
  const a = c.active, el = a ? (c.now - a.inTs) / MIN : 0;
  if (!a) return sheet({ title: 'Still in?' }, '<div class="strong">No pouch is in.</div>', '<button class="btn primary full" data-act="close">OK</button>');
  const o = overlay;
  return sheet({ title: 'Still in?' },
    '<div class="body" style="font-size:14px">It went in at ' + fmtTime(a.inTs) + ' and has been in for ' + fmtMin(el) + '.</div>' +
    '<div class="field"><label class="label" for="siOut">Out at</label><input type="datetime-local"' + fieldAttr('siOut', 'outTs') + ' min="' + toLocalInput(a.inTs) + '" max="' + nowInput() + '" value="' + toLocalInput(o.outTs) + '" data-bind="outTs"><button class="pill" data-act="outAt" data-ts=""' + (errOf('outTs') ? ' disabled' : '') + '>Save</button></div>' + fieldErr('outTs'),
    '<button class="btn primary full" data-act="outAt" data-ts="' + (a.inTs + c.usualMin * MIN) + '">I took it out at ' + fmtTime(a.inTs + c.usualMin * MIN) + '</button>' +
    '<button class="btn outline full" data-act="keepIn">Yes, still in</button>' +
    '<button class="btn outline full quiet-line" data-act="close">Later</button>');
}

function overlayHadNone(c) {
  const a = c.after;
  if (!a) return sheet({ title: 'Check-in' }, '<div class="strong">Nothing to confirm.</div>', '<button class="btn primary full" data-act="close">OK</button>');
  if (overlay.stage === 'unsure') {
    return sheet({ title: 'Roughly how many, if any?' },
      '<div class="grid2" style="grid-template-columns:repeat(4,1fr)">' +
      ['1–2', '3–5', '6–10', 'More'].map(x => '<button class="choice" data-act="approx" data-x="' + x + '">' + x + '</button>').join('') + '</div>' +
      '<div class="body">A rough number is better than none. It is saved as approximate and your progress is not reset. To log exact pouches, use "Log a pouch" with Earlier.</div>',
      '<button class="btn outline full" data-act="hadAsk">Back</button>');
  }
  const d = Math.floor(a.sinceMs / DAY), h = Math.floor((a.sinceMs % DAY) / HOUR);
  return sheet({ title: 'Check-in', sub: 'Day ' + a.day },
    '<div class="strong" style="font-size:22px;line-height:1.25">No pouch logged since ' + fmtDay(a.lastOut) + ', ' + fmtTime(a.lastOut) + '.</div>' +
    '<div class="body" style="font-size:15px">That is ' + d + ' day' + (d === 1 ? '' : 's') + (h ? ' and ' + h + ' hour' + (h === 1 ? '' : 's') : '') + '.</div>' +
    '<div class="strong" style="font-size:20px">Any pouches since then?</div>',
    // The three answers look the same, so none is the easy one to reach for. "Later" is the quiet exit.
    '<div class="grid3"><button class="btn outline" data-act="confirmNone">None</button>' +
    '<button class="btn outline" data-act="hadSome">I had some</button>' +
    '<button class="btn outline" data-act="hadUnsure">Not sure</button></div>' +
    '<button class="btn outline quiet-line full" data-act="close">Later</button>');
}

function overlayDay(c) {
  const st = dayStats(entries, settings, overlay.day, c.now);
  return sheet({ title: overlay.day === c.today ? 'Today' : fmtDay(overlay.day),
      sub: st.count + ' pouches · ' + st.mg + ' mg · in for ' + fmtMin(st.timeIn / MIN) + (pricesKnown(settings) ? ' · ' + fmtMoney(st.spend) : '') },
    logList(st.list, c), '<button class="btn outline full" data-act="logForDay">Add a pouch to this day</button>');
}

function overlayProduct() {
  const o = overlay;
  const f = (label, key, type, extra) => '<div class="field"><label class="label" for="pf-' + key + '">' + label + '</label><input type="' + type + '"' + fieldAttr('pf-' + key, key) + ' value="' + esc(o[key] === null || o[key] === undefined ? '' : o[key]) + '" data-bind="' + key + '" ' + (extra || '') + '></div>' + fieldErr(key);
  return sheet({ title: o.id ? 'Edit product' : 'Add a product' },
    f('Name', 'name', 'text', 'placeholder="e.g. Zyn Cool Mint"') + f('Strength (mg)', 'mg', 'number', 'min="0" step="0.5"') +
    f('Pouches per tin', 'perTin', 'number', 'min="1"') + f('Price per tin (£)', 'price', 'number', 'min="0" step="0.01"') +
    f('Left in current tin', 'left', 'number', 'min="0" placeholder="not tracked"'),
    '<div class="row">' + (o.id && settings.products.length > 1 ? '<button class="btn danger" data-act="deleteProduct">' + (o.confirmDelete ? 'Tap again' : 'Delete') + '</button>' : '') +
    '<button class="btn primary flex" data-act="saveProduct">Save</button></div>');
}

// ---- Actions ----

function open(type, data) {
  if (!overlay) opener = lastTrigger && !lastTrigger.closest('#overlay') ? selectorFor(lastTrigger) : null;
  overlay = Object.assign({ type, dirty: false, errs: {}, formErr: null }, data || {});
  renderOverlay();
}
function close() { overlay = null; clearInterval(cravingTimer); renderOverlay(); render(); restoreFocus(); }
// The user sent a prompt away (the X, a tap outside, Escape, or "Later"): it stays away for an hour.
function dismiss() {
  if (overlay && overlay.type === 'stillIn' && entries.some(e => e.outTs === null)) { settings.stillInSnoozeUntil = Date.now() + HOUR; persist(); }
  if (overlay && overlay.type === 'hadNone') { settings.checkinSnoozeUntil = Date.now() + HOUR; persist(); }
  close();
}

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

const actions = {
  undo() { const s = $toast.dataset.snap; if (s) restore(s); $toast.innerHTML = ''; },
  close() { dismiss(); },
  // A tap outside closes a sheet, unless something has been filled in: then only the X does.
  scrim(t, ev) { if (ev.target === t && !(overlay && overlay.dirty)) dismiss(); },
  putIn() {
    const snap = snapshot(), p = usualProduct(settings);
    addEntry({ inTs: Date.now(), outTs: null, mg: p.mg, productId: p.id });
    if (persist()) { setStatus('saved'); toast('In at ' + fmtTime(Date.now()), snap); }
    render();
  },
  takeOut() {
    const a = entries.find(e => e.outTs === null);
    if (!a) return;
    const snap = snapshot();
    a.outTs = Date.now();
    if (persist()) { setStatus('saved'); toast('Out after ' + fmtMin((a.outTs - a.inTs) / MIN), snap); }
    render();
    setTimeout(() => { if (!overlay) render(); }, JUST_OUT_MS + 500);
  },
  // The card puts a pouch in now, so the "+" button logs an earlier one.
  openLog() { open('log', newLog(context())); },
  logForDay() {
    const c = context(), d = overlay.day;
    open('log', newLog(c, d === c.today ? {} : { exact: true, inTs: d + 12 * HOUR }));
  },
  ago(t) { touch(); overlay.ago = Number(t.dataset.m); overlay.exact = false; renderOverlay(); },
  exactTime() { touch(); overlay.inTs = overlay.ago ? Date.now() - overlay.ago * MIN : Date.now() - HOUR; overlay.exact = true; renderOverlay(); const i = document.getElementById('logIn'); if (i) i.focus(); },
  outNow() { touch(); overlay.outTs = Date.now(); renderOverlay(); },
  outClear() { touch(); overlay.outTs = null; renderOverlay(); },
  addAnother() { open('log', newLog(context(), { productId: overlay.productId })); },
  undoLast() { const s = overlay.snap; close(); if (s) restore(s); },
  pickProduct(t) { touch(); overlay.productId = t.dataset.id; renderOverlay(); },
  pickTag(t) { touch(); overlay.tag = overlay.tag === t.dataset.t ? null : t.dataset.t; if (overlay.type === 'craving') applyCravTag(); renderOverlay(); },
  when(t) { touch(); overlay.when = t.dataset.w; renderOverlay(); },
  dur(t) { touch(); overlay.dur = Number(t.dataset.d); renderOverlay(); },
  durStep(t) { touch(); if (overlay.dur > 0) overlay.dur = Math.min(DUR_MAX, Math.max(DUR_MIN, overlay.dur + Number(t.dataset.d))); renderOverlay(); },
  saveLog() {
    const o = overlay, p = settings.products.find(x => x.id === o.productId) || usualProduct(settings);
    const snap = snapshot();
    if (o.when === 'now') {
      if (entries.some(e => e.outTs === null)) return formFail('A pouch is already in. Take it out first, or log this one as earlier.');
      addEntry({ inTs: Date.now(), outTs: null, mg: p.mg, productId: p.id, ...(o.tag ? { tag: o.tag } : {}) });
    } else {
      const inTs = loggedInTs(o);
      if (isNaN(inTs) || inTs > Date.now()) return formFail('The time it went in must be in the past.');
      const still = o.dur === -1;
      if (still && entries.some(e => e.outTs === null)) return formFail('A pouch is already in, so this one cannot also be still in.');
      const outTs = still ? null : Math.min(Date.now(), inTs + Math.max(1, Number(o.dur) || 30) * MIN);
      addEntry({ inTs, outTs, mg: p.mg, productId: p.id, ...(o.tag ? { tag: o.tag } : {}) });
      // Stay in the sheet: a forgotten pouch is rarely the only one.
      if (persist()) {
        setStatus('saved');
        overlay = Object.assign(o, { stage: 'saved', dirty: false, snap, savedText: p.name + ', ' + fmtTime(inTs) + (outTs ? ' to ' + fmtTime(outTs) : ', still in') });
        render(); renderOverlay();
        return;
      }
      revert(snap);
      return formFail(statusText.text);
    }
    if (!persist()) { revert(snap); return formFail(statusText.text); }
    setStatus('saved'); toast('In at ' + fmtTime(Date.now()), snap);
    close();
  },
  openEdit(t) {
    const e = findEntry(t.dataset.in);
    if (!e) return;
    open('edit', { ref: e.inTs, inTs: e.inTs, outTs: e.outTs, productId: productFor(e, settings).id, tag: e.tag || null });
  },
  saveEdit() {
    const o = overlay, e = findEntry(o.ref), p = settings.products.find(x => x.id === o.productId);
    if (!e) return close();
    if (hasErr(['inTs', 'outTs'])) return;
    const snap = snapshot();
    e.inTs = uniqueIn(Number(o.inTs), e);
    e.outTs = o.outTs ? Number(o.outTs) : null;
    if (p) { e.productId = p.id; e.mg = p.mg; }
    if (o.tag) e.tag = o.tag; else delete e.tag;
    entries.sort((a, b) => a.inTs - b.inTs);
    if (!persist()) { revert(snap); return formFail(statusText.text); }
    setStatus('saved'); toast('Changes saved', snap);
    close();
  },
  // One tap: the Undo in the toast is the safety net, and it stays for 10 seconds.
  deleteEntry() {
    const snap = snapshot();
    entries = entries.filter(e => e.inTs !== overlay.ref);
    if (!persist()) { revert(snap); return formFail(statusText.text); }
    setStatus('deleted'); toast('Entry deleted', snap, 10000);
    close();
  },
  // Opening the sheet saves nothing. A craving is recorded when it ends: "It passed" or "I had a pouch".
  openCraving() { open('craving', { ts: Date.now(), left: 300, endTs: null, running: false, tag: null, stage: 'timer', why: false }); },
  cravWhy() { overlay.why = !overlay.why; renderOverlay(); },
  cravTimer() {
    const o = overlay;
    if (o.running) { o.left = cravLeft(o); o.running = false; o.endTs = null; clearInterval(cravingTimer); renderOverlay(); return; }
    if (o.left === 0) return;
    o.endTs = Date.now() + o.left * 1000;
    o.running = true;
    renderOverlay();
    cravingTimer = setInterval(cravTick, 1000);
  },
  cravPassed() {
    const snap = snapshot();
    cravings.push({ ts: overlay.ts, outcome: 'passed' });
    if (!persist()) { revert(snap); return formFail(statusText.text); }
    clearInterval(cravingTimer);
    Object.assign(overlay, { stage: 'passed', snap, running: false, endTs: null });
    renderOverlay();
  },
  // "I had a pouch" logs the pouch: the usual product, the time now. A pouch already in is not doubled.
  cravHad() {
    const c = context(), snap = snapshot(), p = c.usual;
    cravings.push({ ts: overlay.ts, outcome: 'had' });
    let text, entryIn = null;
    if (c.active) text = 'A pouch is already in, so no second one was logged.';
    else {
      const e = { inTs: Date.now(), outTs: null, mg: p.mg, productId: p.id };
      addEntry(e);
      entryIn = e.inTs;
      text = p.name + ' in at ' + fmtTime(e.inTs) + '.';
    }
    if (!persist()) { revert(snap); return formFail(statusText.text); }
    setStatus('saved');
    clearInterval(cravingTimer);
    Object.assign(overlay, { stage: 'had', snap, savedText: text, entryIn, running: false, endTs: null });
    render(); renderOverlay();
  },
  outAt(t) {
    const a = entries.find(e => e.outTs === null);
    if (!a) return close();
    const ts = t.dataset.ts ? Number(t.dataset.ts) : Number(overlay.outTs);
    if (isNaN(ts) || ts < a.inTs || ts > Date.now()) return formFail('Pick a time between ' + fmtTime(a.inTs) + ' and now.');
    const snap = snapshot();
    a.outTs = ts;
    if (!persist()) { revert(snap); return formFail(statusText.text); }
    toast('Out at ' + fmtTime(ts), snap);
    close();
  },
  // "Yes, still in": ask again after one more usual stretch, in case it is forgotten.
  keepIn() { settings.stillInSnoozeUntil = Date.now() + usualMinutes(entries) * MIN; persist(); close(); },
  confirmNone() {
    const a = aftercareState(entries, settings, Date.now());
    settings.confirmations.push({ fromTs: a.lastOut, day: a.day, at: Date.now() });
    persist();
    toast('Confirmed: ' + Math.floor(a.sinceMs / DAY) + ' days nicotine-free');
    close();
  },
  hadSome() { settings.checkinSnoozeUntil = Date.now() + HOUR; persist(); open('log', newLog(context(), { exact: true, inTs: Date.now() - DAY })); },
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
    if (Object.keys(productErrs(o)).length) {
      o.showErrs = true; renderOverlay();
      const first = $overlay.querySelector('[aria-invalid="true"]'); if (first) first.focus();
      return;
    }
    const num = (v, allowNull) => (v === '' || v === null || v === undefined) ? (allowNull ? null : NaN) : Number(v);
    const p = { id: o.id || 'p' + Date.now(), name: String(o.name || '').trim(), mg: num(o.mg), perTin: num(o.perTin), price: num(o.price, true), left: num(o.left, true) };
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
  restartPlan() { if (confirm('Restart the plan from today? Your baseline becomes the last 7 days.')) { settings.plan.startTs = dayStart(Date.now()); persist(); render(); } },
  planMode(t) { settings.plan.mode = t.dataset.m; persist(); render(); },
  planWeeks(t) { settings.plan.weeks = Number(t.dataset.w); persist(); render(); },
  range(t) { ui.range = t.dataset.r; render(); },
  zoom(t) { ui.zoom = Number(t.dataset.z); ui.readTs = null; render(); },
  bodySys(t) { ui.bodyOpen = ui.bodyOpen === t.dataset.id ? null : t.dataset.id; render(); },
  pick(t) { ui.pick = t.dataset.k; render(); },
  scorePart(t) { const i = Number(t.dataset.i); ui.scoreOpen = ui.scoreOpen === i ? -1 : i; render(); },
  phase(t) { const i = Number(t.dataset.i); ui.phaseOpen = ui.phaseOpen === i ? -1 : i; render(); },
  learnTopic(t) { ui.learnOpen = ui.learnOpen === t.dataset.id ? null : t.dataset.id; render(); },
  export: exportBackup,
  import() { $importFile.click(); },
  snoozeBackup() { settings.backupSnoozeTs = Date.now(); persist(); render(); }
};

// The time left comes from an end time, not from counting ticks, so it stays right when the
// phone sleeps or the tab is in the background.
function cravLeft(o) { return o.running ? Math.max(0, Math.ceil((o.endTs - Date.now()) / 1000)) : o.left; }
function cravTick() {
  if (!overlay || overlay.type !== 'craving' || !overlay.running) { clearInterval(cravingTimer); return; }
  const C = 2 * Math.PI * 15;
  overlay.left = cravLeft(overlay);
  const clock = document.getElementById('cravClock'), r = document.getElementById('cravRing');
  if (clock) clock.textContent = Math.floor(overlay.left / 60) + ':' + String(overlay.left % 60).padStart(2, '0');
  if (r) r.setAttribute('stroke-dasharray', (overlay.left / 300 * C).toFixed(1) + ' ' + C.toFixed(1));
  if (overlay.left === 0) { clearInterval(cravingTimer); overlay.running = false; overlay.endTs = null; renderOverlay(); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) cravTick(); });

// A trigger picked after a craving ends goes on the craving, and on the pouch it led to.
function applyCravTag() {
  const o = overlay, cr = cravings.find(x => x.ts === o.ts), e = o.entryIn != null ? findEntry(o.entryIn) : null;
  if (cr) { if (o.tag) cr.tag = o.tag; else delete cr.tag; }
  if (e) { if (o.tag) e.tag = o.tag; else delete e.tag; }
  persist();
}

document.addEventListener('click', ev => {
  const t = ev.target.closest('[data-act]');
  if (!t || !actions[t.dataset.act]) return;
  if (t.dataset.act === 'scrim' && ev.target !== t) return;
  lastTrigger = t;
  if (t.tagName === 'A' && t.dataset.act === 'close') { overlay = null; renderOverlay(); return; }
  ev.preventDefault();
  actions[t.dataset.act](t, ev);
});

// Keyboard: Escape closes the open sheet; Tab stays inside it.
document.addEventListener('keydown', ev => {
  if (!overlay) return;
  if (ev.key === 'Escape') { ev.preventDefault(); dismiss(); return; }
  if (ev.key !== 'Tab') return;
  const sheetEl = $overlay.querySelector('.sheet');
  if (!sheetEl) return;
  const items = [...sheetEl.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
  if (!items.length) { ev.preventDefault(); sheetEl.focus(); return; }
  const first = items[0], last = items[items.length - 1], cur = document.activeElement;
  if (ev.shiftKey && (cur === first || cur === sheetEl || !sheetEl.contains(cur))) { ev.preventDefault(); last.focus(); }
  else if (!ev.shiftKey && (cur === last || !sheetEl.contains(cur))) { ev.preventDefault(); first.focus(); }
});

// Form fields inside overlays write straight into the overlay state.
document.addEventListener('input', ev => {
  const t = ev.target;
  if (!overlay || !t.dataset.bind) return;
  const k = t.dataset.bind;
  if (t.type === 'datetime-local') overlay[k] = t.value ? new Date(t.value).getTime() : null;
  else overlay[k] = t.value;
  if (overlay.type === 'log' || overlay.type === 'edit' || overlay.type === 'product') touch();
  if (overlay.type === 'product' && overlay.showErrs) {
    // Take away a message as soon as its field is fixed, without redrawing under the caret.
    const errs = productErrs(overlay);
    $overlay.querySelectorAll('.field-err').forEach(el => { if (!errs[el.id.slice(4)]) { const f = document.querySelector('[aria-describedby="' + el.id + '"]'); if (f) { f.removeAttribute('aria-invalid'); f.removeAttribute('aria-describedby'); } el.remove(); } });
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
    else { setStatus('weight must be between 30 and 250 kg', true); render(); return; }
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
    if (e && e.name === 'AbortError') { setStatus('backup cancelled'); render(); return; }
    setStatus('backup failed: ' + errText(e), true); render(); return;
  }
  settings.lastBackupTs = Date.now();
  settings.backupSnoozeTs = null;
  if (persist()) setStatus('backup saved (' + entries.length + ' entries)');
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
    if (persist()) setStatus('imported ' + result.added + ' entries from backup');
  } catch (e) {
    setStatus('backup import failed: ' + errText(e), true);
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
  if (r === 'nicotine') showReading();
  $tabs.querySelectorAll('[data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === r));
}

// Prompts that come to you: a pouch left in too long, or a check-in after a
// pouch-free stretch. Only one at a time, and never over another overlay.
function checkPrompts() {
  if (overlay || !dataLoaded) return;
  const c = context();
  lastTrigger = null;
  if (c.active && (c.now - c.active.inTs) / MIN > c.usualMin * 2 && !(settings.stillInSnoozeUntil > c.now)) {
    open('stillIn', { outTs: c.active.inTs + c.usualMin * MIN });
  } else if (c.after && c.after.needsCheckin && !(settings.checkinSnoozeUntil > c.now)) {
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
    setStatus('ready');
  } catch (e) {
    entries = entries || [];
    settings = settings || withDefaults(null, entries);
    setStatus('could not read local data: ' + errText(e), true);
  }
  render();
  checkPrompts();
  setInterval(() => { if (!overlay) render(); checkPrompts(); }, 30000);

  // Ask the browser not to evict our data under storage pressure.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // Keep a copy of the app on the device so it opens offline (see sw.js).
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
