// The page: reads /status.json (the monitor's state, apps/status/core.ts) and /incidents.json
// (notes written by hand) and draws them. Everything read from those files reaches the page as
// text or as a number, never as markup.
'use strict';

const SVG = 'http://www.w3.org/2000/svg';
const STALE_S = 240; // four missed rounds: the monitor itself is in trouble
const DAY_MS = 86_400_000;
const LABEL = { up: 'Operational', warn: 'Degraded', down: 'Down', '': 'Not checked yet' };
const WHY = {
  timeout: 'no answer in time',
  unreachable: 'cannot be reached',
  unhealthy: 'reports a fault',
  'bad response': 'unexpected answer',
  'data is stale': 'data is behind',
  'slow response': 'answering slowly',
};

const $ = (id) => document.getElementById(id);

function node(ns, tag, attrs, kids) {
  const e = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (key === 'text') e.textContent = value;
    else e.setAttribute(key, value);
  }
  e.append(...kids);
  return e;
}
const h = (tag, attrs, ...kids) => node(null, tag, attrs, kids);
const s = (tag, attrs, ...kids) => node(SVG, tag, attrs, kids);

const dayFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const stampFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function span(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  return hours < 48 ? plural(hours, 'hour') : plural(Math.round(hours / 24), 'day');
}
const ago = (seconds) => (seconds < 90 ? 'less than a minute ago' : `${span(seconds)} ago`);
const why = (w) =>
  Object.hasOwn(WHY, w)
    ? WHY[w]
    : /^http \d{3}$/.test(w)
      ? `answered with error ${w.slice(5)}`
      : '';

/** Never rounds up to 100%: one failed check in a quarter still shows. */
function uptime(days) {
  let checks = 0;
  let failed = 0;
  for (const [c, f] of days) {
    checks += c;
    failed += f;
  }
  if (!checks) return '';
  return failed ? `${(Math.floor((1 - failed / checks) * 10_000) / 100).toFixed(2)}%` : '100%';
}

function indicator(kind, text, id) {
  const dot = h('span', { class: 'dot ' + kind, 'aria-hidden': 'true' });
  return id ? h('a', { href: '#' + id }, dot, text) : h('span', {}, dot, text);
}

function verdict(state, failed, now) {
  const fine = 'The services themselves may be fine.';
  if (failed) return [`The monitor could not be read. ${fine}`, indicator('', 'Status data is unavailable')];
  if (!state.svc?.length)
    return ['The monitor has just started. Give it a minute.', indicator('', 'First checks in progress')];
  const age = now - state.t;
  if (age > STALE_S)
    return [`The monitor last reported ${ago(age)}. ${fine}`, indicator('', 'Status data is delayed')];

  const up = state.svc.filter((e) => e.st === 'up').length;
  const tally = `${up} of ${state.svc.length} services operational. Last checked at ${timeFormat.format(state.t * 1000)}.`;
  const issues = ['down', 'warn'].flatMap((kind) =>
    state.svc.filter((e) => e.st === kind).map((e) => indicator(kind, `${e.name} · ${LABEL[kind]}`, e.id)),
  );
  if (issues.length) return [tally, ...issues];
  if (up < state.svc.length) return [tally, indicator('', 'First checks in progress')];
  return [tally, indicator('up', 'All systems operational')];
}

/** Oldest to newest. Gray marks indicate a period with no observations. */
function strand(e, view, state) {
  const width = 540;
  const slots = view === 'days' ? 90 : 60;
  const pitch = width / slots;
  const today = Date.parse(state.day);
  const marks = [];
  let failures = 0;
  for (let slot = 0; slot < slots; slot++) {
    const back = slots - 1 - slot; // 0 is the newest
    let kind = 'none';
    let title;
    if (view === 'days') {
      const [checks, failed] = e.d[back] ?? [0, 0];
      if (checks) kind = !failed ? 'up' : failed / checks > 0.01 ? 'down' : 'warn';
      failures += failed;
      const day = dayFormat.format(today - back * DAY_MS);
      title = !checks
        ? `${day}: no data`
        : `${day}: ${uptime([[checks, failed]])}${failed ? `, ${failed} of ${plural(checks, 'check')} failed` : ''}`;
    } else {
      const code = e.h[e.h.length - 1 - back];
      if (code) kind = { u: 'up', w: 'warn', d: 'down' }[code] ?? 'none';
      if (code === 'd') failures++;
      const at = (e.at - back * e.every * 60) * 1000;
      title = code
        ? `About ${timeFormat.format(at)}: ${LABEL[kind].toLowerCase()}`
        : 'No check yet';
    }
    marks.push(s(
      'rect',
      { class: kind, x: (slot + 0.16) * pitch, width: pitch * 0.68, y: -7, height: 14, rx: 1.5 },
      s('title', { text: title }),
    ));
  }
  const label =
    view === 'days'
      ? `${uptime(e.d) || 'no data'} over ${plural(e.d.length, 'day')}`
      : `${plural(failures, 'failed check')} in the last ${e.h.length}`;
  return s(
    'svg',
    {
      class: 'strand',
      viewBox: `0 -12 ${width} 24`,
      preserveAspectRatio: 'none',
      role: 'img',
      'aria-label': label,
    },
    ...marks,
  );
}

function row(e, view, state, now) {
  const kids = [
    h('span', { class: `dot ${e.st}`.trim(), role: 'img', 'aria-label': LABEL[e.st] }),
    h('span', { text: e.name }),
    strand(e, view, state),
    h('span', { class: 'num', text: view === 'days' ? uptime(e.d) : e.at ? `${e.ms} ms` : '' }),
  ];
  if (e.st === 'warn' || e.st === 'down') {
    const reason = why(e.why);
    const text = `${LABEL[e.st]} for ${span(now - e.since)}${reason ? `: ${reason}` : ''}`;
    kids.push(h('span', { class: `why is-${e.st}`, text }));
  }
  return h('li', { class: 'row', id: e.id }, ...kids);
}

function groups(state, view, now) {
  return state.groups
    .map((name, g) => ({ name, members: state.svc.filter((e) => e.g === g) }))
    .filter((group) => group.members.length)
    .flatMap((group) => [
      h('h2', { text: group.name }),
      h('ul', {}, ...group.members.map((e) => row(e, view, state, now))),
    ]);
}

// ---- active incident notes ----

/** Keeps the well-formed notes of incidents.json: a title and dated updates, oldest first. */
function clean(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(
    (n) =>
      n &&
      typeof n.title === 'string' &&
      Array.isArray(n.updates) &&
      n.updates.length &&
      n.updates.every((u) => u && typeof u.text === 'string' && !Number.isNaN(Date.parse(u.at))),
  );
}

// ---- reading and drawing ----

let state = {};
let notes = [];
let failed = false;
let view = null;
let loadedAt = 0;

function draw() {
  const now = Date.now() / 1000;
  const [summary, ...indicators] = verdict(state, failed, now);
  $('verdict').replaceChildren(...indicators);
  $('summary').textContent = summary;

  const open = notes.filter((n) => n.status !== 'resolved');
  $('notes').hidden = !open.length;
  $('notes').replaceChildren(
    ...open.map((n) => {
      const last = n.updates[n.updates.length - 1];
      const when = h('time', { text: stampFormat.format(Date.parse(last.at)) });
      return h('p', { class: 'note' }, h('strong', { text: n.title }), `${last.text} `, when);
    }),
  );

  const ready = !failed && Array.isArray(state.svc) && state.svc.length > 0;
  $('board').hidden = !ready;
  if (!ready) return;
  view ??= state.svc.some((e) => e.d.length > 1) ? 'days' : 'recent';
  for (const button of document.querySelectorAll('.switch button')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
  $('groups').replaceChildren(...groups(state, view, now));
  $('metric').textContent = view === 'days' ? 'Service uptime' : 'Latest response time';
  $('key').textContent = view === 'days'
    ? 'Each bar is one day. Uptime excludes days without data, shown in gray.'
    : 'Each bar is one check. The latest is on the right.';
}

async function load() {
  loadedAt = Date.now();
  try {
    // Never from the browser's cache: a status page that shows an old answer is worse than none.
    const response = await fetch('/status.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(String(response.status));
    state = await response.json();
    failed = false;
  } catch {
    failed = true;
  }
  try {
    const response = await fetch('/incidents.json');
    if (response.ok) notes = clean(await response.json());
  } catch {
    // Notes are optional: the monitor's own state still draws.
  }
  draw();
}

for (const button of document.querySelectorAll('.switch button')) {
  button.addEventListener('click', () => {
    view = button.dataset.view;
    draw();
  });
}
// A hidden tab asks for nothing: each read of /status.json is one of the account's daily requests.
setInterval(() => {
  if (!document.hidden) load();
}, 60_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - loadedAt > 60_000) load();
});
load();
