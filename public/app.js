/* Cosplay Contest Judge — offline-first client.
 * Everything a device does is saved locally first (IndexedDB) and queued in an outbox.
 * Whenever the server is reachable the outbox is pushed and newer data is pulled.
 */
'use strict';

// ============================================================ utilities
const CFG = window.APP_CONFIG || {};
const $ = (sel, root = document) => root.querySelector(sel);

function h(tag, props, ...kids) {
  const [, t, rest = ''] = tag.match(/^([a-z0-9]*)(.*)$/i);
  const el = document.createElement(t || 'div');
  const idm = rest.match(/#([\w-]+)/);
  if (idm) el.id = idm[1];
  const cls = rest.replace(/#[\w-]+/, '').split('.').filter(Boolean);
  if (cls.length) el.className = cls.join(' ');
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) { kids.unshift(props); props = {}; }
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = (el.className + ' ' + v).trim();
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (['value', 'checked', 'disabled', 'selected', 'readOnly', 'htmlFor'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = c => {
    if (c == null || c === false || c === true) return;
    if (Array.isArray(c)) return c.forEach(add);
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

function newId() {
  const a = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(a, b => 'abcdefghijkmnopqrstuvwxyz23456789'[b % 33]).join('');
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const byNum = (a, b) => (parseFloat(a.number) || 1e9) - (parseFloat(b.number) || 1e9) || String(a.name || '').localeCompare(b.name || '');
const fmt1 = n => (n == null || !isFinite(n) ? '—' : (Math.round(n * 100) / 100).toString());
const fmtAgo = ts => { if (!ts) return 'never'; const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : fmtTime(ts); };
const fmtTime = ts => ts ? new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
function fmtClock(ms) {
  // Counting down: round up (shows 0:01 until the very end). Overtime: count up from +0:00.
  const sec = ms >= 0 ? Math.ceil(ms / 1000) : Math.floor(-ms / 1000);
  return (ms < 0 ? '+' : '') + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}
function toast(msg, kind = '') {
  const t = h('div.toast', { class: kind }, msg);
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), kind === 'bad' ? 7000 : 3500);
}
function download(name, text, type = 'text/csv') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.appendChild(a); a.click(); a.remove();
}
const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}

// ============================================================ icons (static SVG strings)
const APP_NAME = 'Spotlight';
const ICONS = {
  results: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M10 17h4"/>',
  review: '<rect x="5" y="4" width="14" height="17"/><path d="M9 4V2.5h6V4M8.5 12.5l2.5 2.5 4.5-5"/>',
  checkin: '<circle cx="10" cy="8" r="4"/><path d="M3 20c1-4 4-6 7-6 1.6 0 3 .4 4.2 1.2M15 18l2 2 4-4.5"/>',
  stage: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9M9.5 2.5h5M18.5 6.5l1.5-1.5"/>',
  judge: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/>',
  setup: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  audit: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="3"/>',
  monitor: '<rect x="3" y="4" width="18" height="12"/><path d="M8 20h8M12 16v4"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  admin: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  tech: '<path d="M4 18V6M9 18V9M14 18V4M19 18v-7"/><path d="M2.5 15h3M7.5 12h3M12.5 8h3M17.5 14h3"/>',
  emcee: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/>',
  photo: '<rect x="3" y="5" width="18" height="15"/><circle cx="12" cy="12.5" r="3.5"/><path d="M8 5l1.5-2h5L16 5"/>',
  caret: '<path d="M7 10l5 5 5-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
};
function icon(name) {
  const s = document.createElement('span');
  s.className = 'ico';
  s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`; // constant strings only
  return s;
}

// ============================================================ local storage (IndexedDB key/value)
const dbHandles = {};
function idb(name) {
  return dbHandles[name] ||= new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function kv(name, key, value) {
  const d = await idb(name);
  return new Promise((res, rej) => {
    const tx = d.transaction('kv', value === undefined ? 'readonly' : 'readwrite');
    const st = tx.objectStore('kv');
    const r = value === undefined ? st.get(key) : value === null ? st.delete(key) : st.put(value, key);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const DEVICE_DB = 'cj-device';

// ============================================================ offline password check (PBKDF2)
const hasSubtle = !!(window.crypto && crypto.subtle);
async function pbkdf2(password, saltHex, iterations = 150000) {
  const salt = new Uint8Array(saltHex.match(/../g).map(x => parseInt(x, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}
const randHex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');

// ============================================================ app state
const EMPTY = () => ({ settings: {}, events: {}, contests: {}, criteria: {}, participants: {}, scores: {}, stage: {}, users: {}, audit: {} });
const S = {
  account: null,      // { username, user, token }
  rev: 0,
  schema: 0,
  data: EMPTY(),
  outbox: [],         // [{ key, coll, id, patch, baseRev, ts }]
  net: 'offline',     // online | offline | syncing | auth
  lastSync: 0,
  clockOffset: Number(localStorage.getItem('cj-offset')) || 0,
};
const ui = { ci: { q: '', filter: 'all', division: 'all' }, judgeSel: null, reviewSel: null, includeDrafts: false, auditQ: '', newUser: { kind: 'member', crole: 'judge' }, newContest: null, eventNameDraft: undefined, eventDraft: {}, importText: '' };

// ---------- organizations
// Which organization this device talks to: the signed-in account's, else the code typed on the sign-in screen
// (remembered per device). '' = the default organization. A #/o/<code>/monitor link can show another org's
// monitor without signing in (ui.orgOverride). The local network server has just one organization.
function orgCode() {
  if (CFG.local) return '';
  if (ui.orgOverride != null) return ui.orgOverride;
  if (S.account) return S.account.org || '';
  return localStorage.getItem('cj-org') || '';
}
const accKey = (org, uname) => (org ? org + '/' : '') + String(uname).toLowerCase(); // device storage key per org + user
const orgHeaders = (extra = {}) => ({ ...extra, ...(orgCode() ? { 'X-Spotlight-Org': orgCode() } : {}) });
const authHeaders = (extra = {}) => orgHeaders({ ...extra, ...(S.account?.token ? { Authorization: 'Bearer ' + S.account.token } : {}) });
const monitorHref = cid => (orgCode() ? `#/o/${orgCode()}/monitor/` : '#/monitor/') + (cid || '');

function serverBase() {
  return (localStorage.getItem('cj-server') ?? CFG.serverUrl ?? '').replace(/\/+$/, '');
}
const serverNow = () => Date.now() + S.clockOffset;
// ---------- contests: everything below works on the CURRENT contest
const isAdmin = () => S.account?.user.role === 'admin';
// Roles: a role for a contest wins; otherwise a role for its event covers it (event admin = lead on every contest
// in the event). Event roles can end on a date (u.events[eventId].until). The server applies the same rules.
const evRoleOf = (u, eid) => {
  const e = eid && (u?.events || {})[eid];
  if (!e || (e.until && serverNow() > e.until)) return null;
  const ev = S.data.events?.[eid];
  return ev && !ev.deleted ? e.role : null;
};
// The role someone was given for a contest ('guest' = guest judge), not counting being an org admin.
const givenRoleIn = (u, cid) => {
  if (!u) return null;
  const c = S.data.contests[cid];
  if (!c || c.deleted) return null;
  const r = (u.contests || {})[cid];
  if (r) return r;
  if (u.role === 'admin') return null;
  const er = evRoleOf(u, c.eventId);
  return er === 'admin' ? 'lead' : er;
};
// What someone can do in a contest. Guest judges work exactly like judges; only their scores don't count.
const userRoleIn = (u, cid) => {
  if (!u) return null;
  if (u.role === 'admin') return 'admin';
  const r = givenRoleIn(u, cid);
  return r === 'guest' ? 'judge' : r;
};
const crewRoleIn = (u, cid) => { const r = givenRoleIn(u, cid); return r === 'guest' ? 'judge' : r; }; // org admins aren't "crew"
const isGuestJudge = (u, cid = curId()) => givenRoleIn(u, cid) === 'guest';
// Does a score sheet count toward results? Not a guest judge's. Their current role decides; if they've been
// removed from the contest since, what they were when they last scored (stamped on the sheet) decides.
const countsScore = s => { const r = givenRoleIn(S.data.users[s.judgeId], s.contestId); return r ? r !== 'guest' : !s.guest; };
const roleName = r => ({ guest: 'guest judge' }[r] || r);
const roleIn = cid => userRoleIn(S.account?.user, cid);
const isEventAdmin = eid => isAdmin() || evRoleOf(S.account?.user, eid) === 'admin';
const myAdminEvents = () => isAdmin() ? eventsList() : eventsList().filter(e => evRoleOf(S.account?.user, e.id) === 'admin');
const canAdmin = () => isAdmin() || myAdminEvents().length > 0; // the Admin page: org admins, and event admins (for their events)
const myContests = () => Object.values(S.data.contests)
  .filter(c => !c.deleted && (isAdmin() || (roleIn(c.id) && ((!c.archived && !eventOf(c)?.archived) || isEventAdmin(c.eventId)))))
  .sort((a, b) => (!!a.archived - !!b.archived) || (eventOf(b)?.order ?? 0) - (eventOf(a)?.order ?? 0) || (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(b.name));
// ---------- the event picker: show one event's contests (or all). Remembered per account on this device.
const evKey = () => 'cj-event-' + (S.account ? accKey(S.account.org, S.account.username) : '');
const pickableEvents = () => eventsList().filter(e => !e.archived && (isEventAdmin(e.id) || myContests().some(c => c.eventId === e.id && !c.archived)));
function eventFilter() {
  let v = ui.eventFilter;
  if (v == null) { try { v = localStorage.getItem(evKey()) || ''; } catch { v = ''; } }
  return v && pickableEvents().some(e => e.id === v) ? v : '';
}
function setEventFilter(eid) {
  ui.eventFilter = eid;
  try { localStorage.setItem(evKey(), eid); } catch { /* private mode */ }
  const c = S.data.contests[ui.contestId];
  if (eid && c && c.eventId !== eid) {
    const first = myContests().find(x => !x.archived && x.eventId === eid);
    ui.contestId = first?.id || null;
    if (first && S.account) localStorage.setItem('cj-contest-' + accKey(S.account.org, S.account.username), first.id);
    ui.judgeSel = null; ui.ci = { q: '', filter: 'all', division: 'all' };
  }
  if (route().name !== 'admin') location.hash = '#/' + home();
  render();
}
function curId() {
  const ef = eventFilter();
  const list = myContests().filter(c => !c.archived && (!ef || c.eventId === ef));
  const saved = S.account && localStorage.getItem('cj-contest-' + accKey(S.account.org, S.account.username));
  if (ui.contestId && list.some(c => c.id === ui.contestId)) return ui.contestId;
  if (saved && list.some(c => c.id === saved)) return (ui.contestId = saved);
  return (ui.contestId = list[0]?.id || null);
}
function setContest(id) {
  ui.contestId = id;
  if (S.account) localStorage.setItem('cj-contest-' + accKey(S.account.org, S.account.username), id);
  ui.judgeSel = null; ui.ci = { q: '', filter: 'all', division: 'all' }; ui.eventDraft = {}; ui.importText = '';
  location.hash = '#/' + home();
  render();
}
const role = () => roleIn(curId());                      // my role in the current contest
const manages = () => ['admin', 'lead'].includes(role());
const settings = () => S.data.contests[curId()] || { id: null, name: 'No contest', type: 'cosplay', stageSeconds: 90, warnSeconds: 15, divisions: [], scoresLocked: false };
const isMakers = () => settings().type === 'makers';
// Events: org → event → contests. Each contest belongs to one event (contest.eventId).
const eventsList = () => Object.values(S.data.events || {}).filter(e => !e.deleted).sort((a, b) => (!!a.archived - !!b.archived) || (b.order ?? 0) - (a.order ?? 0) || String(a.name).localeCompare(b.name));
const eventOf = c => (c && S.data.events?.[c.eventId] && !S.data.events[c.eventId].deleted) ? S.data.events[c.eventId] : null;
const eventName = () => eventOf(S.data.contests[curId()])?.name || S.data.settings.event?.name || '';
const newestEventId = () => eventsList().find(e => !e.archived)?.id || eventsList()[0]?.id || null;
const inCur = r => r.contestId === curId();
const criteria = () => Object.values(S.data.criteria).filter(c => !c.deleted && inCur(c)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const participants = () => Object.values(S.data.participants).filter(p => !p.deleted && !p.hidden && inCur(p));
const stage = () => S.data.stage[curId()] || { id: curId(), contestId: curId(), state: 'idle', participantId: null, nextParticipantId: null, durationMs: settings().stageSeconds * 1000, remainingMs: settings().stageSeconds * 1000, startedAt: null };
const judges = () => Object.values(S.data.users).filter(u => crewRoleIn(u, curId()) === 'judge');
const userName = id => S.data.users[id]?.displayName || (S.account?.user.id === id ? S.account.user.displayName : 'Unknown user');
const WORDS = () => isMakers()
  ? { one: 'entry', many: 'entries', One: 'Entry', Many: 'Entries', division: 'Category', divisions: 'Categories' }
  : { one: 'contestant', many: 'contestants', One: 'Contestant', Many: 'Contestants', division: 'Division', divisions: 'Divisions' };
const partLabel = p => !p ? 'Unknown entry' : p.title ? `#${p.number || '?'} ${p.title}` : `#${p.number || '?'} ${p.name || '(no name)'}`;
const partSub = p => !p ? '' : (p.title
  ? [p.name ? 'by ' + p.name : '', p.division, p.materials]
  : [p.character, p.series, p.division]).concat(heatsOn() && p.heat ? [heatLabel(p.heat)] : []).filter(Boolean).join(' · ');
function runOrder() {
  const key = p => p.order ?? (parseFloat(p.number) || 1e9);
  return participants().filter(p => p.checkedIn || p.status === 'on_stage' || p.status === 'done').sort((a, b) => key(a) - key(b) || byNum(a, b));
}

// ---------- heats & finals
// A contest can have N heats (contest.heats). Every entry sits in one heat (participant.heat). Heat scores
// are the normal score sheets; the top `contest.finalists` across all heats combined are marked finalist and
// scored again in Finals (score id participant__judge__final). Rounds: 1..N, 'none' (no heat set), 'final'.
const heatsOn = () => (settings().heats || 0) > 0;
const heatLabel = r => r === 'final' ? 'Finals' : r === 'none' ? 'No heat' : `Heat ${r}`;
const inHeat = (p, r) => r === 'none' ? !(p.heat >= 1 && p.heat <= settings().heats) : p.heat === r;
function roundList(round, base = runOrder()) {
  if (!heatsOn() || round == null) return base;
  if (round === 'final') return base.filter(p => p.finalist).sort((a, b) => (a.finalOrder ?? 1e9) - (b.finalOrder ?? 1e9) || byNum(a, b));
  return base.filter(p => inHeat(p, round));
}
function roundOptions(base = participants()) {
  const r = [];
  for (let i = 1; i <= (settings().heats || 0); i++) r.push(i);
  if (base.some(p => inHeat(p, 'none'))) r.push('none');
  r.push('final');
  return r;
}
const validRound = (r, opts = roundOptions()) => opts.includes(r) ? r : opts[0];
const stageRound = () => heatsOn() ? validRound(stage().round ?? 1) : null;
const judgeRound = () => heatsOn() ? validRound(ui.judgeRound ?? stageRound()) : null;
const scoreRound = () => judgeRound() === 'final' ? 'final' : null;
const roundOf = s => s.round === 'final' ? 'final' : null;
// Round picker chips. counts: optional fn(round) -> small number shown on the chip.
function roundPicker(cur, onPick, { counts, finalsReady = participants().some(p => p.finalist) } = {}) {
  return h('div.round-pick', { role: 'tablist' }, roundOptions().map(r => h('button', {
    type: 'button', role: 'tab', class: r === cur ? 'on' : '', 'aria-selected': r === cur ? 'true' : 'false',
    disabled: r === 'final' && !finalsReady, title: r === 'final' && !finalsReady ? 'Finalists have not been chosen yet' : '',
    onclick: () => onPick(r),
  }, heatLabel(r), counts ? h('span.n', counts(r)) : null)));
}
// Heat capacity: heatSize pre-registered places plus walkUps places kept for walk-ups. Walk-ups may also take
// any unused regular place, so a heat never holds more than heatSize + walkUps. No-shows don't count.
const heatSize = () => settings().heatSize ?? 14;
const walkUpSlots = () => settings().walkUps ?? 4;
function heatLoad(n, exceptId) {
  const ps = participants().filter(p => p.heat === n && !isOut(p) && p.status !== 'waitlisted' && p.id !== exceptId);
  const walk = ps.filter(p => p.walkUp).length;
  return { reg: ps.length - walk, walk, total: ps.length, cap: heatSize() + walkUpSlots() };
}
function heatHasRoom(n, walkUp, exceptId) {
  const l = heatLoad(n, exceptId);
  return l.total < l.cap && (walkUp || l.reg < heatSize());
}
const heatLoadText = (n, exceptId) => { const l = heatLoad(n, exceptId); return `${l.reg}/${heatSize()}` + (walkUpSlots() ? ` + ${l.walk}/${walkUpSlots()} walk-up` : ''); };
// The heat with room for this kind of entry that has the fewest people (null if every heat is full).
function nextFreeHeat(walkUp = false, exceptId) {
  const n = settings().heats || 0; let best = null, bestN = Infinity;
  for (let i = 1; i <= n; i++) { if (!heatHasRoom(i, walkUp, exceptId)) continue; const t = heatLoad(i, exceptId).total; if (t < bestN) { best = i; bestN = t; } }
  return best;
}

// ---------- persistence
const saveNow = () => S.account ? kv('cj-u-' + accKey(S.account.org, S.account.username), 'state', { rev: S.rev, schema: S.schema, data: S.data, outbox: S.outbox }).catch(e => console.error(e)) : Promise.resolve();
const persist = debounce(saveNow, 200);

// ---------- local mutation + outbox
function mergePatch(coll, base, patch) {
  const out = { ...base, ...patch };
  if (coll === 'scores' && patch.values) out.values = { ...(base && base.values), ...patch.values };
  return out;
}
function mutate(coll, id, patch) {
  const existing = S.data[coll][id];
  S.data[coll][id] = mergePatch(coll, existing || { id }, patch);
  const pending = S.outbox.find(o => o.coll === coll && o.id === id && !o.sending);
  if (pending) { pending.patch = mergePatch(coll, pending.patch, patch); pending.ts = Date.now(); }
  else S.outbox.push({ key: newId(), coll, id, patch, baseRev: existing?.rev || 0, ts: Date.now() });
  persist();
  if (coll === 'stage') broadcastStageLocal();
  scheduleRender();
  syncSoon();
}

// ============================================================ sync
let syncing = false, syncAgain = false;
const syncSoon = debounce(() => sync(), 250);

async function api(path, body, { method, token, timeout = 12000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(serverBase() + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: orgHeaders({ ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) }),
      body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: ctl.signal,
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) { const e = new Error(data.error || 'Server error ' + res.status); e.status = res.status; throw e; }
    return data;
  } finally { clearTimeout(timer); }
}

function purgeContestLocal(cid) {
  for (const p of Object.values(S.data.participants)) if (p.contestId === cid && p.photos) forgetPhotos(p.photos);
  for (const coll of ['criteria', 'participants', 'scores', 'audit']) for (const [k, r] of Object.entries(S.data[coll])) if (r.contestId === cid) delete S.data[coll][k];
  delete S.data.stage[cid];
  if (ui.contestId === cid) ui.contestId = null;
}
function applyServerRecord(coll, rec) {
  if (!S.data[coll]) S.data[coll] = {};
  const prev = S.data[coll][rec.id];
  if (coll === 'participants' && prev?.photos) { const gone = prev.photos.filter(x => !(rec.photos || []).includes(x)); if (gone.length) forgetPhotos(gone); }
  if (coll === 'contests' && rec.deleted && !prev?.deleted) purgeContestLocal(rec.id);
  let local = rec;
  for (const o of S.outbox) if (o.coll === coll && o.id === rec.id) local = mergePatch(coll, local, o.patch);
  S.data[coll][rec.id] = local;
}

async function sync({ full = false } = {}) {
  if (!S.account) return;
  if (!S.account.token) { setNet('auth'); return; }
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  if (S.net !== 'online') setNet('syncing');
  const batch = S.outbox.slice(0, 500);
  batch.forEach(o => { o.sending = true; });
  try {
    const hadData = S.rev > 0;
    const t0 = Date.now();
    const res = await api('/api/sync', {
      since: full ? 0 : S.rev,
      changes: batch.map(({ key, coll, id, patch, baseRev }) => ({ key, coll, id, patch, baseRev })),
    }, { token: S.account.token });
    const t1 = Date.now();
    S.clockOffset = res.serverTime - (t0 + t1) / 2;
    localStorage.setItem('cj-offset', String(Math.round(S.clockOffset)));
    S.emailOn = !!res.email;
    if (res.orgName !== undefined && S.account && S.account.orgName !== res.orgName) { S.account.orgName = res.orgName; saveAccount(S.account); scheduleRender(); }
    const sent = new Set(batch.map(o => o.key));
    S.outbox = S.outbox.filter(o => !sent.has(o.key));
    let needFull = false;
    for (const r of res.results) {
      if (r.ok) continue;
      if (!r.current) needFull = true;
      const o = batch.find(b => b.key === r.key);
      const what = o?.coll === 'scores' ? 'score for ' + partLabel(S.data.participants[S.data.scores[o.id]?.participantId]) : (o?.coll || 'change');
      toast(`Server rejected your ${what}: ${r.reason}`, 'bad');
      if (r.current) applyServerRecord(r.coll, r.current);
    }
    if (full || res.reset) {
      S.data = EMPTY();
      for (const o of S.outbox) S.data[o.coll][o.id] = mergePatch(o.coll, S.data[o.coll][o.id] || { id: o.id }, o.patch);
    }
    for (const { coll, rec } of res.changes) applyServerRecord(coll, rec);
    S.rev = res.rev;
    const access = u => JSON.stringify([u.role, Object.entries(u.contests || {}).sort(), Object.entries(u.events || {}).sort()]);
    const accessChanged = access(S.account.user) !== access(res.user);
    const schemaChanged = !full && hadData && S.schema !== res.schema; // e.g. data cached before multi-contest support
    S.schema = res.schema;
    S.account.user = res.user;
    saveAccount(S.account);
    S.lastSync = Date.now();
    setNet('online');
    if (S.account.user.mustChangePassword) forcePasswordChange();
    persist();
    if (res.changes.length || res.results.some(r => !r.ok) || full || res.reset) scheduleRender();
    if (full || res.reset) clearPhotoCache().then(prefetchPhotos); else if (res.changes.some(c => c.coll === 'participants')) prefetchPhotos();
    if (accessChanged || schemaChanged || (needFull && !full)) {
      if (accessChanged) toast('Your contest access was updated');
      // Re-pull everything: drops data you can no longer see, and anything rejected.
      syncing = false; await sync({ full: true }); scheduleRender(); return;
    }
  } catch (e) {
    batch.forEach(o => { delete o.sending; });
    if (e.status === 401 && S.account.support) { toast('Your support visit has ended (12 hours). Open the organization again from the platform screen.', 'warn'); leaveSupport(); return; }
    if (e.status === 401) { setNet('auth'); }
    else setNet('offline');
  } finally {
    syncing = false;
  }
  if (syncAgain || (S.net === 'online' && S.outbox.length)) { syncAgain = false; syncSoon(); }
}

function setNet(n) {
  if (S.net === n) return;
  const wasOnline = S.net === 'online';
  S.net = n;
  renderSync();
  if (wasOnline !== (n === 'online') && ['setup', 'judge', 'admin', 'tech', 'emcee', ''].includes(route().name)) scheduleRender(); // online-only buttons, offline banner, first-load message
}

// Live connection to the API (WebSocket): instant nudges when anything changes, and the stage timer.
let ws = null, wsRetry = 1000, wsPing = null;
function connectEvents() {
  const old = ws; ws = null;
  try { old?.close(); } catch { /* ignore */ }
  const base = serverBase() || location.origin;
  let sock;
  wsOrg = orgCode();
  try { sock = new WebSocket(base.replace(/^http/, 'ws') + '/api/ws' + (wsOrg ? '?org=' + encodeURIComponent(wsOrg) : '')); } catch { return; }
  ws = sock;
  sock.onopen = () => {
    wsRetry = 1000; monitorConn(true);
    if (S.account) syncSoon();
    clearInterval(wsPing);
    wsPing = setInterval(() => { if (sock.readyState === 1) sock.send('ping'); }, 30000);
  };
  sock.onmessage = e => {
    if (e.data === 'pong') return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'rev') { if (S.account && m.rev !== S.rev) syncSoon(); }
    else if (m.type === 'stage') monitorFeed(m, 'server');
  };
  sock.onclose = () => {
    if (ws !== sock) return; // replaced on purpose
    clearInterval(wsPing); monitorConn(false);
    if (S.account) syncSoon(); // the next sync decides whether we're really offline
    setTimeout(() => { if (ws === sock) connectEvents(); }, wsRetry);
    wsRetry = Math.min(wsRetry * 2, 30000);
  };
}
setInterval(() => { if (S.account && document.visibilityState === 'visible') sync(); }, 20000);
window.addEventListener('online', () => sync());
window.addEventListener('offline', () => setNet('offline'));

// ============================================================ accounts (sign in / out)
async function getAccounts() { return (await kv(DEVICE_DB, 'accounts')) || {}; }
async function saveAccount(acc) {
  const all = await getAccounts();
  const k = accKey(acc.org, acc.username);
  all[k] = { ...(all[k] || {}), ...acc };
  await kv(DEVICE_DB, 'accounts', all);
}
let wsOrg = null;
async function startSession(acc) {
  S.account = acc;
  ui.orgOverride = null;
  const saved = await kv('cj-u-' + accKey(acc.org, acc.username), 'state').catch(() => null);
  S.rev = saved?.rev || 0;
  S.schema = saved?.schema || 0;
  S.data = Object.assign(EMPTY(), saved?.data || {});
  S.outbox = (saved?.outbox || []).map(o => { delete o.sending; return o; });
  S.account.username = acc.username.toLowerCase();
  const key = accKey(acc.org, S.account.username);
  await kv(DEVICE_DB, 'active', key);
  // Each browser tab keeps its own sign-in, so two people can use two tabs/windows of one browser.
  try { sessionStorage.setItem('cj-active', key); } catch {}
  if ((acc.org || '') !== wsOrg) connectEvents(); // live updates come from this account's organization
  S.net = 'offline';
  if (location.hash === '#/login') location.hash = '#/';
  render();
  sync();
}

async function login(username, password, org = orgCode()) {
  const uname = username.trim().toLowerCase();
  org = CFG.local ? '' : String(org || '').trim().toLowerCase();
  try {
    const res = await api('/api/login', { username: uname, password });
    S.clockOffset = res.serverTime - Date.now();
    const acc = { username: uname, org, user: res.user, token: res.token, server: serverBase() };
    if (hasSubtle) { acc.salt = randHex(16); acc.verifier = await pbkdf2(password, acc.salt); }
    await saveAccount(acc);
    return startSession(acc);
  } catch (e) {
    if (e.status) throw e; // real answer from the server (wrong password etc.)
    // Network failure: try an offline sign-in with the verifier saved at the last online sign-in.
    const acc = (await getAccounts())[accKey(org, uname)];
    if (!acc || !acc.verifier) throw new Error('Can\'t reach the server, and this account hasn\'t signed in on this device before.');
    if (!hasSubtle) throw new Error('Offline sign-in needs the app to be opened over https.');
    if (await pbkdf2(password, acc.salt) !== acc.verifier) throw new Error('Wrong username or password');
    toast('Signed in offline. Your work is saved on this device and will sync when connected.', 'warn');
    return startSession(acc);
  }
}

async function logout() {
  if (S.outbox.length && !confirm(`${S.outbox.length} change(s) haven't reached the server yet. They stay saved on this device and will sync next time ${S.account.user.displayName} signs in here. Sign out anyway?`)) return;
  const acc = S.account;
  await saveNow();
  if (acc.token) api('/api/logout', {}, { token: acc.token }).catch(() => {});
  await saveAccount({ ...acc, token: null });
  try { sessionStorage.removeItem('cj-active'); } catch {}
  if ((await kv(DEVICE_DB, 'active').catch(() => null)) === accKey(acc.org, acc.username)) await kv(DEVICE_DB, 'active', null);
  S.account = null; S.data = EMPTY(); S.outbox = []; S.rev = 0;
  clearPhotoCache().catch(() => {}); // shared tablets: the next person re-downloads only what they may see
  location.hash = '#/login';
  render();
}

// Let someone else sign in on this tab without signing the current person out of their other tabs or devices.
async function switchPerson() {
  await saveNow(); // keep unsent scores; they send when this person is back
  try { sessionStorage.removeItem('cj-active'); } catch {}
  S.account = null; S.data = EMPTY(); S.outbox = []; S.rev = 0;
  location.hash = '#/login';
  render();
}

function reauthModal() {
  const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Password' });
  const err = h('div.small', { style: { color: 'var(--bad)' } });
  const close = openModal('Sign in again to sync', [
    h('p.muted', `Your session for ${S.account.user.displayName} expired or was reset. Your unsynced work is safe on this device.`),
    pw, err,
  ], [
    h('button.btn.ghost', { onclick: () => close() }, 'Later'),
    h('button.btn.primary', {
      onclick: async () => {
        try {
          const res = await api('/api/login', { username: S.account.username, password: pw.value });
          S.account.token = res.token; S.account.user = res.user;
          if (hasSubtle) { S.account.salt = randHex(16); S.account.verifier = await pbkdf2(pw.value, S.account.salt); }
          await saveAccount(S.account);
          close(); sync();
        } catch (e) { err.textContent = e.status ? e.message : 'Still can\'t reach the server.'; }
      },
    }, 'Sign in'),
  ]);
  setTimeout(() => pw.focus(), 50);
}

// ============================================================ modal
function openModal(title, body, actions = []) {
  const back = h('div.modal-back');
  const close = () => back.remove();
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  back.appendChild(h('div.modal', h('h2', title), body, actions.length ? h('div.actions', actions) : null));
  $('#modal-root').appendChild(back);
  return close;
}

// ============================================================ routing & shell
// roles = your role in the CURRENT contest. global = needs the account-wide admin role.
const ROUTES = {
  results: { title: 'Results', short: 'Results', icon: 'results', roles: ['admin', 'lead', 'viewer'], view: viewResults },
  checkin: { title: 'Check-in', short: 'Check-in', icon: 'checkin', roles: ['admin', 'lead', 'coordinator', 'viewer'], view: viewCheckin },
  stage: { title: 'Stage', short: 'Stage', icon: 'stage', roles: ['admin', 'lead', 'coordinator'], cosplay: true, view: viewStage },
  review: { title: 'Score review', short: 'Review', icon: 'review', roles: ['admin', 'lead'], view: viewReview },
  judge: { title: 'Scoring', short: 'Scoring', icon: 'judge', roles: ['judge'], view: viewJudge },
  standings: { title: 'Results', short: 'Results', icon: 'results', roles: ['judge'], when: () => judgeResultsOpen(), view: viewStandings },
  tech: { title: 'Tech booth', short: 'Tech', icon: 'tech', roles: ['tech', 'admin', 'lead', 'coordinator'], navFor: ['tech'], cosplay: true, view: () => viewShow('tech') },
  emcee: { title: 'Emcee', short: 'Emcee', icon: 'emcee', roles: ['emcee', 'admin', 'lead', 'coordinator'], navFor: ['emcee'], cosplay: true, view: () => viewShow('emcee') },
  setup: { title: 'Contest setup', short: 'Setup', icon: 'setup', roles: ['admin', 'lead'], view: viewSetup },
  audit: { title: 'Audit log', short: 'Audit', icon: 'audit', roles: ['admin', 'lead'], view: viewAudit },
  admin: { title: 'Admin', short: 'Admin', icon: 'admin', global: true, view: viewAdmin },
  platform: { title: 'Spotlight platform', short: 'Platform', icon: 'globe', global: true, platform: true, view: viewPlatform },
};
const TABS_MAX = 4; // bottom bar on phones: first 4 screens, the rest under "More"
function routeAllowed(v) { return v.platform ? !!S.account?.user.platform : v.global ? canAdmin() : (!!curId() && v.roles.includes(role()) && !(v.cosplay && isMakers()) && (!v.when || v.when())); }
// Judges' results view: the lead chooses off / once scoring is locked / always.
const judgeResultsOpen = (st = settings()) => st.judgeResults === 'live' || (st.judgeResults === 'locked' && !!st.scoresLocked);
function home() {
  if (!curId()) return S.account?.user.platform && !Object.keys(S.data.contests).length ? 'platform' : canAdmin() ? 'admin' : 'none';
  const r = role();
  if ((r === 'tech' || r === 'emcee') && isMakers()) return 'none';
  return { admin: 'results', lead: 'results', viewer: 'results', coordinator: 'checkin', judge: 'judge', tech: 'tech', emcee: 'emcee' }[r] || 'none';
}
// Sign-up links keep their organization in the address (#/o/<code>/signup/…), so a refresh or bookmark stays on the right form.
const route = () => { const [name, ...args] = location.hash.replace(/^#\/?/, '').replace(/^o\/[a-z0-9-]{1,30}\/(?=(signup|reset|me)(\/|$))/i, '').split('/'); return { name: name || '', args }; };

window.addEventListener('hashchange', () => render());

// Redraws must never pull the page out from under someone: not while they type in a field,
// and not between pressing and releasing a button (that swallows the click).
let pendingRender = false, pointerDown = false;
function busy() {
  if (pointerDown) return true;
  const a = document.activeElement;
  return !!(a && $('#view')?.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'file');
}
function scheduleRender() {
  if (busy()) { pendingRender = true; return; }
  pendingRender = false;
  requestAnimationFrame(() => { if (busy()) pendingRender = true; else render(); });
}
function flushRender() { if (pendingRender && !busy()) scheduleRender(); }
document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
const releasePointer = () => { pointerDown = false; setTimeout(flushRender, 60); }; // after the click has been handled
document.addEventListener('pointerup', releasePointer, true);
document.addEventListener('pointercancel', releasePointer, true);
document.addEventListener('focusout', () => setTimeout(flushRender, 0));

let monitorActive = false;
// #/o/<code>/<rest>: an organization's link. Remembers the code on this device (or, for a monitor, shows that
// org's monitor without signing in), then continues to <rest>.
function takeOrgLink() {
  if (/^#\/(signup|reset|me)(\/|$)/.test(location.hash) && !CFG.local) { ui.orgOverride = ''; return false; } // the main organization's form / reset page
  const m = location.hash.match(/^#\/o\/([a-z0-9-]{1,30})(?:\/(.*))?$/i);
  if (!m || CFG.local) return false;
  const code = m[1].toLowerCase(), rest = m[2] || '';
  if (rest.startsWith('signup') || rest.startsWith('reset') || /^me(\/|$)/.test(rest)) { ui.orgOverride = code; return false; }
  if (rest.startsWith('monitor')) { ui.orgOverride = code; location.replace('#/' + rest); return true; }
  localStorage.setItem('cj-org', code);
  if (S.account && (S.account.org || '') !== code) { switchPerson(); return true; }
  location.replace('#/' + (rest || (S.account ? '' : 'login')));
  if (!S.account) connectEvents();
  return true;
}

function render() {
  if (takeOrgLink()) return;
  if (ui.orgOverride != null && !['monitor', 'signup', 'reset', 'me'].includes(route().name)) { ui.orgOverride = null; connectEvents(); }
  const app = $('#app');
  const r = route();
  if (r.name === 'monitor') { if (!monitorActive || (r.args[0] || null) !== mon.cid) renderMonitor(app); return; }
  monitorActive = false;
  // Public sign-up pages: no account needed. Drawn once per address so a background sync never wipes the form.
  if (r.name === 'signup') { if (signupShown !== location.hash) renderSignup(app, r.args); return; }
  if (r.name === 'reset') { if (signupShown !== location.hash) renderReset(app, r.args[0]); return; }
  if (r.name === 'me') { if (signupShown !== location.hash) renderContestant(app, r.args[0]); return; }
  signupShown = null;
  if (!S.account) { renderLogin(app); return; }
  if (!r.name && !curId() && S.rev === 0) {
    // First sign-in on this device: wait for the first sync before choosing a start page.
    app.dataset.shell = '';
    app.replaceChildren(h('div.login', h('div.logo', h('img', { src: 'icons/icon.svg', alt: '' }), h('h1', APP_NAME), h('span.kicker', S.net === 'offline' ? 'Waiting for a connection…' : 'Loading your contests…'))));
    return;
  }
  if (!r.name || (r.name === 'none' && curId())) { location.hash = '#/' + home(); return; }
  const allowed = Object.entries(ROUTES).filter(([, v]) => routeAllowed(v) && (!v.navFor || v.navFor.includes(role())));
  const cur = r.name === 'none' ? { title: 'Welcome', view: viewNoContest } : ROUTES[r.name];
  if (!cur || (r.name !== 'none' && !routeAllowed(cur))) { location.hash = '#/' + home(); return; }

  let view = $('#view');
  // The contest picker only exists for people who can open two or more contests.
  const ef = eventFilter();
  const evChoices = pickableEvents();
  const evSwitch = evChoices.length > 1;
  const openable = myContests().filter(c => !c.archived && (!ef || c.eventId === ef));
  const switchable = openable.length > 1;
  const shellKey = `${isAdmin()}|${canAdmin()}|${role()}|${curId()}|${switchable}|${evSwitch}|${ef}|${!!S.account.support}`;
  if (!view || app.dataset.shell !== shellKey) {
    app.dataset.shell = shellKey;
    document.body.classList.toggle('multi-contest', switchable);
    app.replaceChildren(...[
      h('header.topbar',
        h('div.brand', h('img', { src: 'icons/icon.svg', alt: '' }),
          h('div.grow.brand-text', h('span.kicker#brand-kicker', APP_NAME), h('span#ev-name', settings().name))),
        evSwitch ? h('label.contest-pick.event-pick', h('span.kicker', 'Event'), h('select#epick', {
          title: 'Show one event, or all of them',
          onchange: e => setEventFilter(e.target.value),
        })) : null,
        switchable ? h('label.contest-pick', h('span.kicker', 'Contest'), h('select#cpick', {
          title: 'Switch contest',
          onchange: e => { const v = e.target.value; if (v === '__new__') { e.target.value = curId(); location.hash = '#/admin'; } else setContest(v); },
        })) : null,
        h('nav.nav#nav'),
        h('div.topbar-right',
          h('button.sync#sync', { onclick: syncMenu, title: 'Sync status' }),
          h('button.userbtn', { onclick: accountMenu, title: 'Account' }, icon('user'), h('span.who#who')))),
      S.account.support ? h('div.support-bar', h('span.grow', 'You\'re in ', h('b', S.account.support.orgName), ' as Spotlight support. They can see this visit in their audit log.'),
        h('button.btn.sm', { onclick: leaveSupport }, 'Back to my organization')) : null,
      h('main#view'),
      h('nav.tabbar#tabbar')].filter(Boolean));
    view = $('#view');
  }
  if (evSwitch) {
    $('#epick').replaceChildren(...evChoices.map(e => h('option', { value: e.id, selected: e.id === ef }, e.name || 'Unnamed event')),
      h('option', { value: '', selected: !ef }, 'All events'));
    fitSelect($('#epick'));
  }
  // Title bar. The pickers name the event and contest when they're shown, so the brand names what they don't:
  //   event + contest pickers → the organization;  event picker only → the contest;
  //   contest picker only → the event;  no pickers → the contest (with the event above it).
  const orgName = S.account.orgName || '';
  const kicker = $('#brand-kicker'), big = $('#ev-name');
  const noContest = canAdmin() ? (ef ? 'No contests in this event yet' : 'No contests yet') : APP_NAME;
  kicker.classList.remove('hidden');
  if (evSwitch && switchable) { kicker.textContent = orgName ? APP_NAME : ''; kicker.classList.toggle('hidden', !orgName); big.textContent = orgName || APP_NAME; }
  else if (evSwitch) { kicker.textContent = orgName || APP_NAME; big.textContent = curId() ? settings().name : noContest; }
  else if (switchable) { kicker.textContent = eventName() ? APP_NAME : ''; kicker.classList.toggle('hidden', !eventName()); big.textContent = eventName() || APP_NAME; }
  else { kicker.textContent = eventName() ? `${APP_NAME} · ${eventName()}` : APP_NAME; big.textContent = curId() ? settings().name : noContest; }
  if (switchable) {
    const typeTag = c => c.type === 'makers' ? ' (Makers)' : '';
    const opt = c => h('option', { value: c.id, selected: c.id === curId() }, c.name + typeTag(c));
    const evIds = [...new Set(openable.map(c => c.eventId || ''))];
    $('#cpick').replaceChildren(...(evIds.length > 1
      ? evIds.map(eid => h('optgroup', { label: S.data.events?.[eid]?.name || 'Unnamed event' }, openable.filter(c => (c.eventId || '') === eid).map(opt)))
      : openable.map(opt)),
      ...(isAdmin() || (ef && isEventAdmin(ef)) ? [h('option', { value: '__new__' }, '＋ New contest…')] : []));
    fitSelect($('#cpick'));
  }
  $('#who').textContent = S.account.user.displayName;
  const monitorLink = !!curId() && !isMakers() && !['judge', 'viewer', 'emcee'].includes(role());
  const monHref = monitorHref(curId());
  // Desktop nav: short names; Admin and Monitor as compact icons (with tooltips) so everything fits beside the picker.
  const contestTabs = allowed.filter(([k]) => k !== 'admin' && k !== 'platform');
  $('#nav').replaceChildren(...contestTabs.map(([k, v]) => h('a', { href: '#/' + k, class: k === r.name ? 'active' : '', title: v.title }, v.short)),
    ...(monitorLink ? [h('a.nav-icon', { href: monHref, target: '_blank', title: 'Open the confidence monitor in a new window', 'aria-label': 'Monitor' }, icon('monitor'))] : []),
    ...(canAdmin() ? [h('a.nav-icon', { href: '#/admin', class: r.name === 'admin' ? 'active' : '', title: isAdmin() ? 'Admin: events, contests, accounts, backups' : 'Admin: your event\'s contests and crew', 'aria-label': 'Admin' }, icon('admin'))] : []),
    ...(S.account.user.platform ? [h('a.nav-icon', { href: '#/platform', class: r.name === 'platform' ? 'active' : '', title: 'Spotlight platform: organizations', 'aria-label': 'Platform' }, icon('globe'))] : []));
  // Phones / portrait tablets: bottom tabs. One-screen roles (judges) get none.
  const entries = [...allowed.map(([k, v]) => ({ k, ...v })), ...(monitorLink ? [{ k: 'monitor/' + curId(), href: monHref, short: 'Monitor', title: 'Monitor', icon: 'monitor', ext: true }] : [])];
  const tabs = entries.length > TABS_MAX + 1 ? entries.slice(0, TABS_MAX) : entries;
  const extra = entries.slice(tabs.length);
  document.body.classList.toggle('has-tabs', entries.length > 1);
  $('#tabbar').replaceChildren(
    ...tabs.map(e => h('a', { href: e.href || '#/' + e.k, class: e.k === r.name ? 'active' : '', target: e.ext ? '_blank' : null }, icon(e.icon), e.short)),
    ...(extra.length ? [h('button', { class: extra.some(e => e.k === r.name) ? 'active' : '', onclick: () => moreSheet(extra, r.name) }, icon('more'), 'More')] : []));
  renderSync();
  document.title = cur.title + ' · ' + (curId() ? settings().name : APP_NAME);
  stopTicker();
  view.replaceChildren(cur.view(...r.args));
}

function renderSync() {
  const el = $('#sync');
  if (!el) return;
  const n = S.outbox.length;
  const labels = { online: n ? `Syncing ${n}` : 'Online', syncing: 'Connecting', offline: n ? `Offline · ${n} unsynced` : 'Offline', auth: 'Sign in to sync' };
  el.className = 'sync ' + S.net;
  el.replaceChildren(...[h('span.dot'), h('span.lbl', labels[S.net]), n ? h('span.count', String(n)) : null].filter(Boolean));
}
// A native dropdown is as wide as its longest option; size it to the chosen one so the chevron sits by the name.
function fitSelect(sel) {
  if (!sel) return;
  const cs = getComputedStyle(sel);
  const m = document.createElement('span');
  // Copy each font property: Chrome reports an empty 'font' shorthand for this condensed variable font.
  Object.assign(m.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap', fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStretch: cs.fontStretch, fontVariationSettings: cs.fontVariationSettings, letterSpacing: cs.letterSpacing, textTransform: cs.textTransform });
  m.textContent = sel.selectedOptions[0]?.textContent || '';
  document.body.appendChild(m);
  sel.style.width = Math.ceil(m.getBoundingClientRect().width) + 28 + 'px';
  m.remove();
}
function viewNoContest() {
  return h('div.panel.accent', { style: { maxWidth: '560px', margin: '8vh auto' } },
    h('span.kicker', 'Welcome to ' + APP_NAME),
    h('h2', `Hi ${S.account.user.displayName}`),
    h('p.muted', 'You haven\'t been added to a contest yet. Ask an admin to give you access; it will appear here automatically.'));
}
function moreSheet(items, current) {
  const close = openModal('More', h('div.sheet-list', items.map(e => h('a', {
    href: '#/' + e.k, class: e.k === current ? 'active' : '', target: e.ext ? '_blank' : null, onclick: () => close(),
  }, icon(e.icon), e.title || e.short))));
}
function syncMenu() {
  if (S.net === 'auth') return reauthModal();
  const n = S.outbox.length;
  openModal('Sync status', h('div.stack',
    h('p', S.net === 'online' ? 'Connected to the server.' : 'Not connected. Everything you do is saved on this device and sent automatically when the connection comes back.'),
    h('p.muted.small', `Server: ${serverBase() || location.origin}`),
    h('p.muted.small', `Unsynced changes on this device: ${n}`),
    h('p.muted.small', `Last successful sync: ${S.lastSync ? fmtTime(S.lastSync) : 'not yet this session'}`),
    deviceProblems(),
  ), [
    h('button.btn', { onclick: () => { sync({ full: true }); toast('Full refresh requested'); } }, 'Full refresh'),
    h('button.btn.primary', { onclick: () => sync() }, 'Sync now'),
  ]);
}
// Recent errors on this device (kept by legacy.js), and which browser this is: for support.
function deviceProblems() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem('cj-errors') || '[]'); } catch { /* ignore */ }
  const ua = navigator.userAgent, b = (ua.match(/SamsungBrowser\/[\d.]+|Edg\/\d+|Firefox\/\d+|Chrome\/\d+|Version\/[\d.]+ Safari/) || [''])[0].replace('/', ' ');
  return h('details.small.device-info',
    h('summary', `This device: Spotlight ${APP_VERSION.replace('spotlight-', '')}, ${b || 'unknown browser'}${document.documentElement.classList.contains('lite') ? ' (light mode)' : ''}${list.length ? ` · ${list.length} recent problem${list.length === 1 ? '' : 's'}` : ''}`),
    h('div.stack', { style: { marginTop: '8px' } },
      h('code', { style: { whiteSpace: 'normal', wordBreak: 'break-all', fontSize: '12px' } }, ua),
      ...list.slice().reverse().map(e => h('div', h('b', fmtTime(Date.parse(e.at))), ' ', e.msg, e.where ? ` (${e.where})` : '')),
      list.length ? h('div', h('button.btn.sm.ghost', { onclick: ev => { try { localStorage.removeItem('cj-errors'); } catch { /* ignore */ } ev.target.closest('details').remove(); } }, 'Clear')) : null));
}
let forcing = false;
function forcePasswordChange() {
  if (forcing || !S.account?.token) return;
  forcing = true;
  const cur = h('input', { type: 'password', placeholder: 'Current (temporary) password', autocomplete: 'current-password' });
  const nw = h('input', { type: 'password', placeholder: 'New password (8+ characters)', autocomplete: 'new-password' });
  const nw2 = h('input', { type: 'password', placeholder: 'New password again', autocomplete: 'new-password' });
  const err = h('div.small', { style: { color: 'var(--bad)', minHeight: '1.2em' } });
  const back = h('div.modal-back', h('div.modal', h('h2', 'Choose your own password'),
    h('p.muted', 'You signed in with a temporary password. Please set a new one before continuing.'),
    h('div.stack', cur, nw, nw2, err),
    h('div.actions',
      h('button.btn.ghost', { onclick: () => { back.remove(); forcing = false; logout(); } }, 'Sign out'),
      h('button.btn.primary', {
        onclick: async () => {
          if (nw.value !== nw2.value) { err.textContent = 'The new passwords don\'t match'; return; }
          try {
            const r = await api('/api/password', { currentPassword: cur.value, newPassword: nw.value }, { token: S.account.token });
            S.account.user = r.user;
            if (hasSubtle) { S.account.salt = randHex(16); S.account.verifier = await pbkdf2(nw.value, S.account.salt); }
            await saveAccount(S.account);
            back.remove(); forcing = false; toast('Password updated', 'ok');
          } catch (e) { err.textContent = e.status ? e.message : 'You need a connection to change your password'; }
        },
      }, 'Save password'))));
  $('#modal-root').appendChild(back);
  setTimeout(() => cur.focus(), 50);
}

function accountMenu() {
  const cur = h('input', { type: 'password', placeholder: 'Current password', autocomplete: 'current-password' });
  const nw = h('input', { type: 'password', placeholder: 'New password (8+ characters)', autocomplete: 'new-password' });
  const em = h('input', { type: 'email', placeholder: 'you@example.com', value: S.account.user.email || '', autocomplete: 'email' });
  const close = openModal(S.account.user.displayName, h('div.stack',
    h('p.muted', `Signed in as ${S.account.username} · ${S.account.user.role}`),
    S.account.support ? null : h('div.stack',
      h('h3', 'Your email'),
      h('p.small.muted', 'Only admins see it. Used to send you a link if you forget your password.'),
      h('div.row.nowrap', em, h('button.btn', { onclick: async () => {
        try { const r = await api('/api/account', { email: em.value.trim() }, { token: S.account.token }); S.account.user = r.user; await saveAccount(S.account); toast(em.value.trim() ? 'Email saved' : 'Email removed', 'ok'); }
        catch (e) { toast(e.status ? e.message : 'You need to be online to change this', 'bad'); }
      } }, 'Save'))),
    h('h3', 'Change password'), cur, nw,
    h('button.btn', {
      onclick: async () => {
        try {
          const r = await api('/api/password', { currentPassword: cur.value, newPassword: nw.value }, { token: S.account.token });
          S.account.user = r.user;
          if (hasSubtle) { S.account.salt = randHex(16); S.account.verifier = await pbkdf2(nw.value, S.account.salt); }
          await saveAccount(S.account);
          toast('Password changed. Other devices will need to sign in again.', 'ok'); close();
        }
        catch (e) { toast(e.status ? e.message : 'You need to be online to change your password', 'bad'); }
      },
    }, 'Change password')),
  [canAdmin() ? h('a.btn.ghost', { href: '#/admin', onclick: () => close() }, icon('admin'), 'Admin page') : null,
    h('button.btn.ghost', { title: 'Sign someone else in on this tab. You stay signed in elsewhere.', onclick: () => { close(); switchPerson(); } }, 'Switch person'),
    h('button.btn.danger', { onclick: () => { close(); logout(); } }, 'Sign out')]);
}

// ============================================================ login view
async function renderLogin(app) {
  const accounts = await getAccounts();
  const org = h('input', { type: 'text', autocomplete: 'organization', autocapitalize: 'none', spellcheck: false, placeholder: 'Code from your organizer (leave blank if none)', value: localStorage.getItem('cj-org') || '',
    'aria-label': 'Organization code', oninput: e => { e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''); } });
  const orgField = CFG.local ? null : h('label.field.org-field', h('span', 'Organization'), org);
  const user = h('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', placeholder: 'Username' });
  const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Password' });
  const err = h('div.small', { style: { color: 'var(--bad)', minHeight: '1.2em' } });
  const btn = h('button.btn.primary.big', { type: 'submit', style: { width: '100%' } }, 'Sign in');
  const unconfigured = !serverBase() && /github\.io$/.test(location.hostname);
  if (unconfigured) setTimeout(() => { err.textContent = 'This app hasn\'t been connected to its server yet. An admin needs to set the API_URL variable in the GitHub repo (see README).'; }, 0);
  const serverInfo = h('div.small.muted', 'Server: ' + (serverBase() || location.origin) + ' · ',
    h('a', { href: '#', onclick: e => { e.preventDefault(); const v = prompt('Server address (leave blank for this site):', serverBase()); if (v !== null) { localStorage.setItem('cj-server', v.trim()); connectEvents(); render(); } } }, 'change'));
  const recent = Object.values(accounts);
  app.dataset.shell = '';
  app.replaceChildren(h('div.login',
    h('div.logo', h('img', { src: 'icons/icon.svg', alt: '' }), h('h1', APP_NAME), h('span.kicker', 'Your stage. Your judges. Your time.')),
    h('form.panel.stack', {
      onsubmit: async e => {
        e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Signing in…';
        const code = CFG.local ? '' : org.value.trim().toLowerCase();
        if (!CFG.local) { localStorage.setItem('cj-org', code); if (code !== wsOrg) connectEvents(); }
        try { await login(user.value, pw.value, code); } catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Sign in'; }
      },
    },
    recent.length ? h('div', h('div.small.muted', { style: { marginBottom: '.4rem' } }, 'Used on this device'),
      h('div.recent', recent.map(a => h('button.chip', { type: 'button', title: a.org ? `${a.username} · ${a.org}` : a.username,
        onclick: () => { user.value = a.username; org.value = a.org || ''; pw.focus(); } }, a.user?.displayName || a.username, a.org && !CFG.local ? h('span.org-tag', a.org) : null)))) : null,
    orgField, user, pw, err, btn,
    CFG.local ? null : h('div.small', { style: { textAlign: 'center' } }, h('a', { href: '#', onclick: e => { e.preventDefault(); forgotPassword(org, user); } }, 'Forgot your password?')),
    h('div.small', { style: { textAlign: 'center' } }, 'Contestant? ', h('a', { href: '#', onclick: e => { e.preventDefault(); const code = CFG.local ? '' : String(org?.value || '').trim().toLowerCase(); location.hash = `#/${code ? 'o/' + code + '/' : ''}me`; } }, 'Sign in here')),
    serverInfo),
    h('p.small.muted', { style: { textAlign: 'center', marginTop: '1.5rem' } }, h('a', { href: monitorHref('') }, 'Open a confidence monitor (no sign-in needed)'))));
  setTimeout(() => { const a = document.activeElement; if (!a || a === document.body) user.focus(); }, 50); // never steal focus from a field already in use
}

// ============================================================ check-in (coordinator, admin)
// Entry statuses. Sign-ups held for review are 'pending'; 'waitlisted' entries are waiting for a place.
// Withdrawn/declined/no-show entries don't take a place, and nor do waitlisted ones.
const OUT = ['no_show', 'withdrawn', 'declined'];
const isOut = p => OUT.includes(p.status);
const isHeld = p => p.status === 'pending' || p.status === 'waitlisted'; // not in the contest (yet)
const STATUS_WORDS = { pending: 'pending review', waitlisted: 'waitlist', registered: 'registered', checked_in: 'checked in', on_stage: 'on stage', done: 'done', no_show: 'no-show', withdrawn: 'withdrawn', declined: 'declined' };
const statusWord = s => STATUS_WORDS[s || 'registered'] || String(s).replace('_', ' ');
const waitlist = () => participants().filter(p => p.status === 'waitlisted').sort((a, b) => (a.waitlistedAt || 0) - (b.waitlistedAt || 0) || byNum(a, b));
const waitlistPos = p => waitlist().findIndex(x => x.id === p.id) + 1 || null;
const customFields = () => (settings().signup?.fields || []).filter(f => /^q_/.test(f.id));

function viewCheckin() {
  const all = participants().sort(byNum);
  const st = settings();
  const W = WORDS();
  const readOnly = role() === 'viewer';
  const counts = {
    all: all.filter(p => !['withdrawn', 'declined'].includes(p.status)).length,
    pending: all.filter(p => p.status === 'pending').length,
    waitlisted: all.filter(p => p.status === 'waitlisted').length,
    waiting: all.filter(p => !p.checkedIn && !isOut(p) && !isHeld(p)).length,
    in: all.filter(p => p.checkedIn).length, no_show: all.filter(p => p.status === 'no_show').length,
    left: all.filter(p => ['withdrawn', 'declined'].includes(p.status)).length,
  };
  if (ui.ci.filter === 'pending' && !counts.pending) ui.ci.filter = 'all';
  if (ui.ci.filter === 'waitlisted' && !counts.waitlisted) ui.ci.filter = 'all';
  const dupes = {};
  all.forEach(p => { if (p.number && !isOut(p)) dupes[p.number] = (dupes[p.number] || 0) + 1; });
  const approve = (p, e) => {
    e.stopPropagation();
    const patch = { status: 'registered' };
    // Off the waitlist with heats on: into a heat with a free place (the server double-checks).
    if (p.status === 'waitlisted' && heatsOn() && !(p.heat && !p.walkUp && heatHasRoom(p.heat, false, p.id))) patch.heat = nextFreeHeat(false, p.id);
    if (patch.heat === null && !confirm(`Every heat's regular places are full. Approve ${partLabel(p)} anyway, without a heat? You can place them in a heat later.`)) return;
    mutate('participants', p.id, patch);
    toast(`${partLabel(p)} approved${patch.heat ? `, in ${heatLabel(patch.heat).toLowerCase()}` : ''}`, 'ok');
  };
  const toWaitlist = (p, e) => { e.stopPropagation(); mutate('participants', p.id, { status: 'waitlisted', checkedIn: false }); toast(`${partLabel(p)} is on the waitlist, number ${waitlist().length}${p.email && S.emailOn ? '. We\'ve emailed them' : ''}`, 'ok'); };
  const decline = (p, e) => { e.stopPropagation(); if (confirm(`Decline ${partLabel(p)}'s sign-up? They won't be in the contest. You can restore it later.`)) mutate('participants', p.id, { status: 'declined', checkedIn: false }); };
  const listEl = h('div.list');
  const draw = () => {
    const q = ui.ci.q.trim().toLowerCase();
    const rows = all.filter(p => {
      if (ui.ci.filter === 'all' && ['withdrawn', 'declined'].includes(p.status)) return false;
      if (ui.ci.filter === 'pending' && p.status !== 'pending') return false;
      if (ui.ci.filter === 'waitlisted' && p.status !== 'waitlisted') return false;
      if (ui.ci.filter === 'left' && !['withdrawn', 'declined'].includes(p.status)) return false;
      if (ui.ci.filter === 'waiting' && (p.checkedIn || isOut(p) || isHeld(p))) return false;
      if (ui.ci.filter === 'in' && !p.checkedIn) return false;
      if (ui.ci.filter === 'no_show' && p.status !== 'no_show') return false;
      if (ui.ci.division !== 'all' && p.division !== ui.ci.division) return false;
      if (heatsOn() && ui.ci.heat && ui.ci.heat !== 'all' && !inHeat(p, ui.ci.heat)) return false;
      return !q || [p.number, p.name, p.title, p.character, p.series, p.materials, p.email].some(x => String(x || '').toLowerCase().includes(q));
    });
    if (ui.ci.filter === 'waitlisted') rows.sort((a, b) => waitlistPos(a) - waitlistPos(b));
    listEl.replaceChildren(...(rows.length ? rows.map(p => h('div.item', { onclick: readOnly ? null : () => editParticipant(p), style: readOnly ? { cursor: 'default' } : null },
      h('div.num', p.number || '–'),
      h('div.who', h('div.n', p.title || p.name || '(no name)', dupes[p.number] > 1 ? h('span.badge.no_show', { style: { marginLeft: '.5rem' } }, 'duplicate #') : null),
        h('div.c', h('span.badge.mobile', { class: p.status || 'registered' }, statusWord(p.status)), partSub(p) || '—', p.source === 'signup' ? h('span.src-tag', { title: 'Signed up online' + (p.signupAt ? ' on ' + new Date(p.signupAt).toLocaleString() : '') }, 'online') : null)),
      h('span.badge', { class: p.status || 'registered' }, p.status === 'waitlisted' ? `waitlist #${waitlistPos(p)}` : statusWord(p.status)),
      readOnly ? null : p.status === 'pending'
        ? h('div.row.nowrap', h('button.btn.sm.ghost', { onclick: e => decline(p, e) }, 'Decline'), h('button.btn.sm', { onclick: e => toWaitlist(p, e), title: 'Hold their place in line without approving them yet' }, 'Waitlist'), h('button.btn.ok', { onclick: e => approve(p, e) }, 'Approve'))
      : p.status === 'waitlisted'
        ? h('div.row.nowrap', h('button.btn.sm.ghost', { onclick: e => decline(p, e) }, 'Decline'), h('button.btn.ok', { onclick: e => approve(p, e) }, 'Approve'))
      : ['withdrawn', 'declined'].includes(p.status)
        ? h('button.btn.sm.ghost', { onclick: e => { e.stopPropagation(); mutate('participants', p.id, { status: 'registered' }); toast(`${partLabel(p)} restored`, 'ok'); } }, 'Restore')
      : p.checkedIn
        ? h('button.btn.sm.ghost', { onclick: e => { e.stopPropagation(); mutate('participants', p.id, { checkedIn: false, status: 'registered' }); } }, 'Undo')
        : h('button.btn.ok', { onclick: e => { e.stopPropagation(); mutate('participants', p.id, { checkedIn: true, status: 'checked_in' }); toast(`${partLabel(p)} checked in`, 'ok'); } }, 'Check in')))
      : [h('p.muted', all.length ? 'Nothing matches.' : readOnly ? `No ${W.many} yet.` : `No ${W.many} yet. Add walk-ins here, or import a list in Contest setup.`)]));
  };
  draw();
  const search = h('input', { type: 'search', placeholder: isMakers() ? 'Search number, entry, maker…' : 'Search number, name, character…', value: ui.ci.q, oninput: e => { ui.ci.q = e.target.value; draw(); } });
  const chip = (k, label) => h('button.chip', { class: ui.ci.filter === k ? 'on' : '', onclick: () => { ui.ci.filter = k; render(); } }, `${label} (${counts[k]})`);
  return h('div',
    h('div.tiles', { style: { marginBottom: '1rem' } },
      h('div.tile', h('div.v', counts.in), h('div.l', 'Checked in')),
      h('div.tile', h('div.v', counts.waiting), h('div.l', 'Still expected')),
      h('div.tile', h('div.v', counts.no_show), h('div.l', 'No-shows'))),
    heatsOn() ? h('div.heat-cap', Array.from({ length: st.heats }, (_, i) => {
      const n = i + 1, l = heatLoad(n), full = l.total >= l.cap, regFull = l.reg >= heatSize();
      return h('button.heat-tile', { class: (ui.ci.heat === n ? 'on ' : '') + (full ? 'full' : regFull ? 'regfull' : ''), title: 'Show only this heat', onclick: () => { ui.ci.heat = ui.ci.heat === n ? 'all' : n; render(); } },
        h('div.k', heatLabel(n)), h('div.v', `${l.total}/${l.cap}`),
        h('div.l', `${l.reg}/${heatSize()} registered` + (walkUpSlots() ? ` · ${l.walk}/${walkUpSlots()} walk-up` : '')),
        h('div.bar', h('span', { style: { width: Math.min(100, l.total / l.cap * 100) + '%' } })));
    })) : null,
    !readOnly && counts.pending && ui.ci.filter !== 'pending' ? h('div.banner.warn', h('span.tag', 'Sign-ups'), h('span.grow', `${counts.pending} online sign-up${counts.pending === 1 ? ' is' : 's are'} waiting for review.${S.emailOn ? ' Approving or declining emails them.' : ''}`),
      h('button.btn.primary', { onclick: () => { ui.ci.filter = 'pending'; render(); } }, 'Review')) : null,
    readOnly ? h('div.banner.info', h('span.tag', 'View only'), `You can see this contest's ${W.many} and results, but not change anything.`) : null,
    h('div.panel.stack',
      h('div.row', h('div.grow', search), readOnly ? null : h('button.btn.primary', { onclick: () => editParticipant(null, heatsOn() ? { walkUp: true } : {}) }, isMakers() ? '+ Entry' : '+ Walk-in')),
      h('div.row.between',
        h('div.chips', chip('all', 'All'), counts.pending ? chip('pending', 'Pending review') : null, counts.waitlisted ? chip('waitlisted', 'Waitlist') : null, chip('waiting', 'Not here yet'), chip('in', 'Checked in'), chip('no_show', 'No-show'), counts.left ? chip('left', 'Withdrawn') : null),
        st.divisions?.length ? h('select', { style: { width: 'auto' }, onchange: e => { ui.ci.division = e.target.value; draw(); } },
          h('option', { value: 'all' }, 'All ' + W.divisions.toLowerCase()), st.divisions.map(d => h('option', { value: d, selected: ui.ci.division === d }, d))) : null),
      listEl));
}

function nextNumber() {
  return String(participants().reduce((m, p) => Math.max(m, parseInt(p.number) || 0), 0) + 1);
}
// Fields per contest type: [key, label, placeholder]
const PART_FIELDS = {
  cosplay: [['number', 'Contestant #'], ['name', 'Name (as announced)', 'Badge / cosplay name'], ['character', 'Character'], ['series', 'Series / source']],
  show: [['music', 'Music & sound cue', 'Track name, start at 0:42, fade at end…'], ['lighting', 'Lighting notes', 'Blue wash, blackout on final pose…'], ['pronunciation', 'Name pronunciation', 'e.g. AL-iss mo-ROH']],
  makers: [['number', 'Entry #'], ['title', 'Entry title', 'e.g. Mjolnir replica'], ['name', 'Maker', 'Name as credited'], ['materials', 'Materials & techniques', 'EVA foam, resin, 3D printing…']],
};
function editParticipant(p, defaults = {}) {
  const isNew = !p;
  const st = settings();
  const W = WORDS();
  const type = isMakers() ? 'makers' : 'cosplay';
  p = p || { number: nextNumber(), division: st.divisions?.[0] || '', ...defaults };
  const f = {};
  const field = (k, label, el) => h('label.field', h('span', label), f[k] = el);
  const inp = (k, ph = '') => h('input', { type: 'text', value: p[k] || '', placeholder: ph });
  const ta = k => h('textarea', { rows: 3 }, p[k] || '');
  const checkIn = h('input', { type: 'checkbox', checked: isNew ? true : !!p.checkedIn });
  const walkUpBox = h('input', { type: 'checkbox', checked: !!p.walkUp });
  const statuses = ['pending', 'waitlisted', 'registered', 'checked_in', ...(isMakers() ? [] : ['on_stage']), 'done', 'no_show', 'withdrawn', 'declined'];
  const status = h('select', statuses.map(s2 => h('option', { value: s2, selected: (p.status || 'registered') === s2 }, statusWord(s2))));
  const keys = [...PART_FIELDS[type].map(x => x[0]), 'division', 'judgeNotes', 'notes', 'contact', 'email', 'phone', ...(isMakers() ? [] : ['music', 'lighting', 'pronunciation', 'intro'])];
  // Answers to the contest's own sign-up questions (custom fields), plus any from questions since removed.
  const answers = { ...(p.answers || {}) };
  const qs = [...customFields(), ...Object.keys(answers).filter(k => !customFields().some(f => f.id === k)).map(k => ({ id: k, label: '(removed question)', type: 'text' }))];
  const answerInputs = qs.map(q => {
    const el = q.type === 'check' ? h('input', { type: 'checkbox', checked: !!answers[q.id] })
      : q.type === 'choice' ? h('select', h('option', { value: '' }, '—'), [...new Set([...(q.options || []), ...(answers[q.id] ? [answers[q.id]] : [])])].map(o => h('option', { value: o, selected: answers[q.id] === o }, o)))
      : q.type === 'long' ? h('textarea', { rows: 2 }, answers[q.id] || '') : h('input', { type: 'text', value: answers[q.id] || '' });
    return { q, el };
  });
  const close = openModal(isNew ? `Add ${W.one}` : `Edit ${partLabel(p)}`, h('div.stack',
    h('div.form-grid',
      PART_FIELDS[type].map(([k, label, ph]) => field(k, label, inp(k, ph))),
      field('division', W.division, h('select', h('option', { value: '' }, '—'), (st.divisions || []).map(d => h('option', { value: d, selected: p.division === d }, d)))),
      heatsOn() ? field('heat', 'Heat', (() => {
        const sel = h('select', h('option', { value: '' }, '—'));
        const fill = () => {
          const wu = walkUpBox.checked;
          const want = sel.value ? Number(sel.value) : (isNew ? nextFreeHeat(wu) : p.heat);
          sel.replaceChildren(h('option', { value: '' }, '—'), ...Array.from({ length: st.heats }, (_, i) => {
            const n = i + 1, room = heatHasRoom(n, wu, p.id) || p.heat === n;
            return h('option', { value: n, selected: want === n, disabled: !room && !manages() }, `${heatLabel(n)} — ${heatLoadText(n, p.id)}${room ? '' : ' (full)'}`);
          }));
        };
        walkUpBox.addEventListener('change', fill);
        fill();
        return sel;
      })()) : null,
      heatsOn() ? h('label.check', walkUpBox, 'Walk-up (signed up on the day)') : null,
      isNew ? null : field('status', 'Status', status)),
    field('judgeNotes', isMakers() ? 'Notes shown to judges (build log, techniques, references)' : 'Notes shown to judges (build notes, references)', ta('judgeNotes')),
    field('notes', isMakers() ? 'Private staff notes (table number, fragile, pickup time…) — not shown to judges' : 'Private staff notes (accessibility, special needs…) — not shown to judges', ta('notes')),
    h('div.form-grid',
      field('email', 'Email (private)', inp('email', 'name@example.com')),
      field('phone', 'Phone (private)', inp('phone', '')),
      field('contact', 'Other contact (private)', inp('contact', 'Discord, Instagram…'))),
    answerInputs.length ? h('div.stack', h('h3', 'Sign-up answers'),
      h('div.form-grid', answerInputs.map(({ q, el }) => q.type === 'check' ? h('label.check', el, q.label) : h('label.field', h('span', q.label), el)))) : null,
    p.source === 'signup' && !isNew ? h('p.small.muted', `Signed up online${p.signupAt ? ' on ' + new Date(p.signupAt).toLocaleString() : ''}.`) : null,
    !isNew && manages() ? h('div.row.ct-login-row',
      h('span.small', p.loginId ? ['Contestant ID ', h('b.mono', p.loginId)] : 'No contestant login yet.'),
      h('button.btn.sm', { onclick: async () => {
        if (p.loginId && !confirm(`Make a new password for ${partLabel(p)}? Their old password stops working.`)) return;
        await makeLogins({ ids: [p.id] }, p.loginId ? 'New password' : 'New contestant login');
      } }, p.loginId ? 'New password' : 'Make a login')) : null,
    isMakers() ? null : h('div.stack', h('h3', 'For tech & emcee'),
      h('div.form-grid', PART_FIELDS.show.map(([k, label, ph]) => field(k, label, inp(k, ph)))),
      field('intro', 'Emcee intro (read on stage)', ta('intro'))),
    isNew ? h('div.small.muted', 'Save first, then open the entry again to add reference photos.') : photoEditor(p),
    isNew ? h('label.check', checkIn, 'Checked in now') : null),
  [
    !isNew && manages() ? h('button.btn.danger', { onclick: () => { if (confirm(`Delete ${partLabel(p)}? Their scores will be hidden from results.`)) { mutate('participants', p.id, { deleted: true }); close(); } } }, 'Delete') : null,
    !isNew && p.status !== 'no_show' ? h('button.btn', { onclick: () => { mutate('participants', p.id, { status: 'no_show', checkedIn: false }); close(); } }, 'Mark no-show') : null,
    h('button.btn.ghost', { onclick: () => close() }, 'Cancel'),
    h('button.btn.primary', {
      onclick: () => {
        const patch = {};
        for (const k of keys) {
          const v = f[k].value.trim();
          if (isNew || v !== (p[k] || '')) patch[k] = v;
        }
        if (f.heat) {
          const hv = f.heat.value ? Number(f.heat.value) : null, wu = walkUpBox.checked;
          if (isNew || hv !== (p.heat ?? null)) patch.heat = hv;
          if (isNew || wu !== !!p.walkUp) patch.walkUp = wu;
          if (hv && (isNew || hv !== p.heat || wu !== !!p.walkUp) && !heatHasRoom(hv, wu, p.id)) {
            const msg = `${heatLabel(hv)} is full (${heatLoadText(hv, p.id)}).`;
            if (!manages()) { toast(msg + ' Pick another heat, or ask the contest lead.', 'bad'); return; }
            if (!confirm(msg + ' Add anyway?')) return;
          }
        }
        if (answerInputs.length) {
          const next = { ...answers };
          for (const { q, el } of answerInputs) next[q.id] = q.type === 'check' ? el.checked : el.value.trim();
          if (JSON.stringify(next) !== JSON.stringify(answers)) patch.answers = next;
        }
        if (isNew && !(isMakers() ? patch.title || patch.name : patch.name)) { toast(isMakers() ? 'Please enter an entry title or maker' : 'Please enter a name', 'bad'); return; }
        if (isNew) { patch.contestId = curId(); patch.checkedIn = checkIn.checked; patch.status = checkIn.checked ? 'checked_in' : 'registered'; }
        else if (f.status.value !== (p.status || 'registered')) {
          patch.status = f.status.value;
          patch.checkedIn = ['checked_in', 'on_stage', 'done'].includes(f.status.value);
        }
        if (Object.keys(patch).length) mutate('participants', isNew ? newId() : p.id, patch);
        close();
        if (isNew) toast(`Added ${partLabel(patch)}` + (heatsOn() && !patch.heat ? ' with no heat (every heat is full). Pick one when a place opens up.' : ''), heatsOn() && !patch.heat ? 'bad' : 'ok');
      },
    }, isNew ? 'Add' : 'Save'),
  ]);
}

// ============================================================ stage control (coordinator, admin)
function remainingOf(s, now = serverNow()) {
  if (!s) return 0;
  if (s.state === 'running') return (s.remainingMs ?? s.durationMs) - (now - s.startedAt);
  if (s.state === 'idle' || s.state === 'ready') return s.remainingMs ?? s.durationMs;
  return s.remainingMs ?? 0;
}
function stageSet(patch) { mutate('stage', curId(), { ...patch, contestId: curId(), seq: serverNow() }); }
function nextAfter(pid) {
  const all = roundList(stageRound());
  const order = all.filter(p => p.status === 'checked_in' && p.id !== pid);
  const idx = all.findIndex(p => p.id === pid);
  return (all.slice(idx + 1).find(p => p.status === 'checked_in') || order[0] || null)?.id || null;
}
function putOnStage(pid) {
  const s = stage();
  const dur = settings().stageSeconds * 1000;
  if (s.participantId && s.participantId !== pid) {
    const prev = S.data.participants[s.participantId];
    if (prev && prev.status === 'on_stage') mutate('participants', prev.id, { status: ['running', 'paused', 'finished'].includes(s.state) ? 'done' : 'checked_in' });
  }
  mutate('participants', pid, { status: 'on_stage' });
  stageSet({ participantId: pid, state: 'ready', durationMs: dur, remainingMs: dur, startedAt: null, nextParticipantId: nextAfter(pid) });
}
const stageAct = {
  start() { const s = stage(); stageSet({ state: 'running', startedAt: serverNow(), remainingMs: remainingOf(s) }); },
  pause() { stageSet({ state: 'paused', remainingMs: remainingOf(stage()), startedAt: null }); },
  add(sec) {
    const s = stage();
    const rem = (s.remainingMs ?? s.durationMs) + sec * 1000;
    stageSet({ remainingMs: rem, durationMs: Math.max(s.durationMs, rem) });
  },
  reset() { const d = settings().stageSeconds * 1000; stageSet({ state: 'ready', durationMs: d, remainingMs: d, startedAt: null }); },
  finish() {
    const s = stage();
    stageSet({ state: 'finished', remainingMs: remainingOf(s), startedAt: null });
    if (s.participantId) mutate('participants', s.participantId, { status: 'done' });
  },
  next() {
    const s = stage();
    if (s.participantId && S.data.participants[s.participantId]?.status === 'on_stage') mutate('participants', s.participantId, { status: 'done' });
    const nxt = s.nextParticipantId && S.data.participants[s.nextParticipantId]?.status === 'checked_in' ? s.nextParticipantId : nextAfter(s.participantId);
    if (nxt) putOnStage(nxt); else { stageSet({ participantId: null, nextParticipantId: null, state: 'idle', startedAt: null }); toast('No more checked-in contestants in the running order'); }
  },
  clear() {
    const s = stage();
    if (s.participantId && S.data.participants[s.participantId]?.status === 'on_stage') mutate('participants', s.participantId, { status: 'checked_in' });
    stageSet({ participantId: null, state: 'idle', startedAt: null });
  },
};

let ticker = null;
function stopTicker() { if (ticker) { clearInterval(ticker); ticker = null; } }

function viewStage() {
  const s = stage();
  const cur = S.data.participants[s.participantId];
  const nxt = S.data.participants[s.nextParticipantId];
  const warnMs = settings().warnSeconds * 1000;
  const clock = h('div.stage-clock');
  const bar = h('div'); const prog = h('div.progress', bar);
  const stateLbl = h('div.onstage-state');
  const tick = () => {
    const st = stage();
    const rem = remainingOf(st);
    clock.textContent = fmtClock(rem);
    const cls = rem <= 0 && st.state !== 'ready' && st.state !== 'idle' ? 'over' : rem <= warnMs && st.state !== 'idle' ? 'warn' : '';
    clock.className = 'stage-clock ' + cls; prog.className = 'progress ' + cls;
    bar.style.width = Math.max(0, Math.min(100, rem / st.durationMs * 100)) + '%';
    stateLbl.textContent = { idle: 'Stage empty', ready: 'Ready — timer not started', running: 'Running', paused: 'Paused', finished: 'Finished' }[st.state] || '';
  };
  tick(); ticker = setInterval(tick, 200);

  const round = stageRound();
  const order = roundList(round);
  const B = (label, fn, cls = '', dis = false) => h('button.btn.big', { class: cls, onclick: fn, disabled: dis }, label);
  const running = s.state === 'running';
  const pickRound = r => {
    if (r === round) return;
    const first = roundList(r).find(p => p.status === 'checked_in');
    stageSet({ round: r, nextParticipantId: first?.id || null });
  };
  return h('div.grid.cols-stage',
    h('div.panel', h('h3', heatsOn() ? `Running order · ${heatLabel(round)}` : 'Running order'),
      heatsOn() ? roundPicker(round, pickRound, { counts: r => roundList(r).length }) : null,
      h('p.small.muted', heatsOn() ? 'Pick the round you are running. Tap a name to put them on stage.' : 'Checked-in contestants. Tap a name to put them on stage.'),
      h('div.list', order.length ? order.map((p, i) => h('div.item', { class: (p.id === s.participantId ? 'sel ' : '') + (p.status === 'done' ? 'dim' : '') },
        h('div.num', p.number || '–'),
        h('div.who', { onclick: () => { if (p.id !== s.participantId) putOnStage(p.id); } }, h('div.n', p.name),
          h('div.c', p.id === s.nextParticipantId && p.id !== s.participantId ? h('span.badge.next', 'next') : h('span.badge', { class: p.status }, p.status.replace('_', ' ')), ' ', [p.character, p.division].filter(Boolean).join(' · '))),
        h('div.tools',
          h('button.btn.sm.ghost', { title: 'Set as next', onclick: () => stageSet({ nextParticipantId: p.id }) }, '⏭'),
          h('button.btn.sm.ghost', { title: 'Move up', disabled: i === 0, onclick: () => reorder(order, i, -1) }, '↑'),
          h('button.btn.sm.ghost', { title: 'Move down', disabled: i === order.length - 1, onclick: () => reorder(order, i, 1) }, '↓'))))
        : h('p.muted', heatsOn() && round === 'final' ? 'No finalists yet. The contest lead confirms them on the Results page.' : 'Nobody checked in yet.'))),
    h('div.stack',
      h('div.panel.stack',
        h('div.row.between', h('div', h('span.kicker', 'On stage'), h('h2', { style: { margin: 0 } }, cur ? partLabel(cur) : '—'),
          cur ? h('div.muted', [cur.character, cur.series, cur.division].filter(Boolean).join(' · ')) : null),
        h('a.btn', { href: monitorHref(curId()), target: '_blank' }, 'Open monitor ↗')),
        cur?.notes ? h('div.banner.warn', h('span.tag', 'Staff note'), h('span.grow', cur.notes)) : null,
        clock, prog, stateLbl,
        h('div.controls',
          running ? B('⏸ Pause', stageAct.pause, 'warn') : B(s.state === 'paused' ? '▶ Resume' : '▶ Start', stageAct.start, 'ok', !cur || s.state === 'finished'),
          B('+15s', () => stageAct.add(15), '', !cur), B('−15s', () => stageAct.add(-15), '', !cur),
          B('↺ Reset', stageAct.reset, '', !cur), B('■ Finish', stageAct.finish, 'danger', !cur || s.state === 'finished' || s.state === 'ready'),
          B('Next contestant →', stageAct.next, 'primary')),
        h('div.row.between', h('div.muted', 'Up next: ', h('b', nxt ? partLabel(nxt) : '—'), nxt?.character ? ` (${nxt.character})` : ''),
          cur ? h('button.btn.sm.ghost', { onclick: stageAct.clear }, 'Clear stage') : null)),
      h('div.panel.row', h('span.small.muted.grow', 'Screens for the crew (open on their device, or share the link):'),
        h('a.btn.sm', { href: '#/tech', target: '_blank' }, icon('tech'), 'Tech view'),
        h('a.btn.sm', { href: '#/emcee', target: '_blank' }, icon('emcee'), 'Emcee view')),
      h('div.panel.small.muted', `Stage time per contestant: ${settings().stageSeconds}s · warning at ${settings().warnSeconds}s (change in Contest setup). `,
        'The monitor works on this device even offline; on other devices it needs the server.')));
}
function reorder(order, i, dir) {
  const arr = order.slice();
  [arr[i], arr[i + dir]] = [arr[i + dir], arr[i]];
  arr.forEach((p, idx) => { const o = (idx + 1) * 10; if (p.order !== o) mutate('participants', p.id, { order: o }); });
}

// ============================================================ confidence monitor (no sign-in)
// One monitor per cosplay contest: #/monitor/<contestId>. Fed by the server's live connection and,
// on the stage-control device itself, by a local channel that works with no network at all.
const mon = { byId: {}, cid: null, connected: false, el: null, raf: null };
const bc = 'BroadcastChannel' in window ? new BroadcastChannel('cj-stage') : null;
if (bc) bc.onmessage = e => monitorFeed(e.data, 'local');

function stagePublicLocal() {
  const s = stage(); const c = settings();
  const pick = id => { const p = S.data.participants[id]; return p && !p.deleted ? { number: p.number, name: p.name, character: p.character, series: p.series, division: p.division } : null; };
  return { contestId: curId(), contestName: c.name, eventName: eventName(), contestType: c.type, warnSeconds: c.warnSeconds, state: s.state, durationMs: s.durationMs, startedAt: s.startedAt, remainingMs: s.remainingMs, seq: s.seq || 0, current: pick(s.participantId), next: pick(s.nextParticipantId), serverTime: serverNow(), roundLabel: heatsOn() && s.round ? heatLabel(s.round) : '' };
}
function broadcastStageLocal() { if (bc && curId()) bc.postMessage(stagePublicLocal()); }

function monitorFeed(d, src) {
  if (!d || !d.contestId) return;
  const cur = mon.byId[d.contestId];
  if (cur && (d.seq || 0) < cur.seq) return;
  mon.byId[d.contestId] = { data: d, seq: d.seq || 0, offset: d.serverTime - Date.now() };
  if (src === 'server') mon.connected = true;
  if (monitorActive) { if (!mon.cid) renderMonitor($('#app')); else if (d.contestId === mon.cid) drawMonitorStatic(); }
}
function monitorConn(ok) { mon.connected = ok; if (monitorActive && mon.cid) drawMonitorStatic(); }

function renderMonitor(app) {
  monitorActive = true;
  app.dataset.shell = '';
  stopTicker();
  cancelAnimationFrame(mon.raf);
  mon.cid = route().args[0] || null;
  const known = Object.values(mon.byId).map(x => x.data).filter(d => (d.contestType || d.type) !== 'makers');
  if (!mon.cid && known.length === 1) mon.cid = known[0].contestId;
  if (!mon.cid) {
    // No contest in the address: let the operator pick one.
    document.title = 'Confidence monitor';
    if (!known.length) api('/api/stage').then(d => monitorFeed(d, 'server')).catch(() => {});
    app.replaceChildren(h('div.login', h('div.logo', h('img', { src: 'icons/icon.svg', alt: '' }), h('h1', 'Monitor'), h('span.kicker', 'Choose a contest')),
      h('div.panel.stack', known.length
        ? h('div.sheet-list', known.map(d => h('a', { href: monitorHref(d.contestId) }, icon('monitor'), d.contestName || 'Contest')))
        : h('p.muted', 'Waiting for the server…'))));
    return;
  }
  document.title = 'Monitor · ' + (mon.byId[mon.cid]?.data.contestName || APP_NAME);
  const el = mon.el = h('div.monitor',
    h('div.top', h('span.ev'), h('span.conn')),
    h('div.who', h('div.num'), h('div.name'), h('div.char')),
    h('div.clock', h('div.t'), h('div.s')),
    h('div.bar', h('div')),
    h('div.next'),
    h('div.tools',
      h('button.btn.sm', { onclick: goFullscreen }, 'Full screen'),
      h('a.btn.sm', { href: S.account ? '#/' + home() : '#/login' }, 'Exit')));
  el.addEventListener('dblclick', goFullscreen);
  app.replaceChildren(el);
  if (S.account && mon.cid === curId()) monitorFeed(stagePublicLocal(), 'local');
  api('/api/stage?contest=' + encodeURIComponent(mon.cid)).then(d => monitorFeed(d, 'server')).catch(() => {});
  drawMonitorStatic();
  let last = '';
  const loop = () => {
    if (!monitorActive || !mon.cid) return;
    const m = mon.byId[mon.cid];
    const d = m && m.data;
    if (d) {
      const now = Date.now() + m.offset;
      const rem = remainingOf(d, now);
      const active = d.current && !['idle'].includes(d.state);
      const over = active && rem <= 0 && d.state !== 'ready';
      const warn = active && !over && rem <= (d.warnSeconds || 0) * 1000 && d.state !== 'ready';
      const txt = active ? fmtClock(rem) : '';
      if (txt !== last) { $('.clock .t', el).textContent = txt; last = txt; }
      el.classList.toggle('over', over); el.classList.toggle('warn', warn);
      $('.clock .s', el).textContent = !active ? '' : over ? 'TIME' : d.state === 'paused' ? 'PAUSED' : d.state === 'ready' ? 'STANDBY' : d.state === 'finished' ? 'FINISHED' : '';
      $('.bar > div', el).style.width = (active ? Math.max(0, Math.min(100, rem / d.durationMs * 100)) : 0) + '%';
    }
    mon.raf = requestAnimationFrame(loop);
  };
  loop();
  requestWakeLock();
}
function drawMonitorStatic() {
  const el = mon.el; if (!el) return;
  const d = mon.byId[mon.cid]?.data || {};
  $('.top .ev', el).textContent = [d.eventName, d.contestName, d.roundLabel].filter(Boolean).join(' · ');
  $('.top .conn', el).textContent = mon.connected ? '' : (bc ? '● local only' : '● no connection');
  const c = d.current;
  $('.who .num', el).textContent = c ? '#' + (c.number || '') : '';
  $('.who .name', el).textContent = c ? c.name : 'Waiting for next contestant';
  $('.who .char', el).textContent = c ? [c.character, c.series].filter(Boolean).join(' — ') : '';
  $('.next', el).replaceChildren(...(d.next ? ['Up next: ', h('b', `#${d.next.number} ${d.next.name}`), d.next.character ? ` (${d.next.character})` : ''] : []));
}
function goFullscreen() {
  const d = document.documentElement;
  (d.requestFullscreen || d.webkitRequestFullscreen)?.call(d)?.catch?.(() => {});
  requestWakeLock();
}
async function requestWakeLock() { try { await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } }

// ============================================================ tech booth & emcee
// They follow the live stage, and can also step through the running order on their own device at any time
// (never moving the real stage). ui.showLocal = { cid, round, pid, at, liveWas }: who this device shows, since
// when, and who was live on the main stage at that moment. As soon as the main stage moves to someone else,
// the device follows it again.
function viewShow(kind) {
  const isTech = kind === 'tech';
  const offline = S.net === 'offline' || S.net === 'auth';
  const live = stage();
  if (ui.showLocal && (ui.showLocal.cid !== curId() || ui.showLocal.round !== stageRound())) ui.showLocal = null;
  if (ui.showLocal && (live.participantId || null) !== ui.showLocal.liveWas) {
    ui.showLocal = null;
    const who = S.data.participants[live.participantId];
    toast(who ? `The stage moved to ${partLabel(who)}. Following the live stage.` : 'Following the live stage again', 'ok');
  }
  const order = roundList(stageRound()).filter(p => p.status !== 'no_show');
  const local = ui.showLocal;
  const idxOf = pid => order.findIndex(p => p.id === pid);
  // What this screen shows: the live stage, or this device's own place in the running order while offline.
  const s = local ? { ...live, participantId: local.pid, nextParticipantId: order[idxOf(local.pid) + 1]?.id || null, state: local.pid ? 'running' : 'idle', startedAt: local.at, durationMs: settings().stageSeconds * 1000, remainingMs: null } : live;
  const cur = S.data.participants[s.participantId];
  const nxt = S.data.participants[s.nextParticipantId];
  const upcoming = local ? order.slice(idxOf(local.pid) + 1) : order.filter(p => p.status !== 'done' && p.id !== s.participantId);
  const moveTo = pid => { ui.showLocal = { cid: curId(), round: stageRound(), pid, at: Date.now(), liveWas: live.participantId || null }; render(); };
  const step = d => {
    const i = idxOf(s.participantId);
    const to = i < 0 ? (d > 0 ? order.find(p => p.status !== 'done') || order[0] : null) : order[i + d];
    if (to) moveTo(to.id);
  };
  const fld = (label, val, cls = '') => h('div.show-field', { class: cls }, h('span.kicker', label), h('div.v', val || h('span.muted', '—')));
  const details = (p, big) => !p ? null : isTech
    ? h('div.show-fields', fld('Music & sound', p.music, big ? 'big' : ''), fld('Lighting', p.lighting, big ? 'big' : ''))
    : h('div.show-fields', fld('Say it', p.pronunciation, big ? 'big' : ''), fld('Intro', p.intro, 'intro' + (big ? ' big' : '')));
  const clock = h('div.stage-clock.show-clock');
  const stateLbl = h('div.onstage-state');
  if (isTech) {
    const warnMs = settings().warnSeconds * 1000;
    const tick = () => {
      const st = ui.showLocal ? s : stage();
      const rem = ui.showLocal ? st.durationMs - (Date.now() - st.startedAt) : remainingOf(st);
      clock.textContent = st.participantId ? fmtClock(rem) : '';
      clock.className = 'stage-clock show-clock ' + (rem <= 0 && !['ready', 'idle'].includes(st.state) ? 'over' : rem <= warnMs && st.state !== 'idle' ? 'warn' : '');
    };
    tick(); ticker = setInterval(tick, 250);
  }
  stateLbl.textContent = local ? 'On this device' : { idle: 'Stage empty', ready: 'Standing by', running: 'Live', paused: 'Paused', finished: 'Finished' }[s.state] || '';
  const i = idxOf(s.participantId);
  const liveP = S.data.participants[live.participantId];
  return h('div.stack',
    offline ? h('div.banner.warn', h('span.tag', 'Offline'), h('span.grow', local
      ? 'You\'re moving through the running order on this device. The real stage isn\'t changed. When this device reconnects, it follows the live stage again once the stage moves on.'
      : 'Showing the last stage update this device received. If the stage moves on, use Next contestant to keep up. It catches up as soon as it reconnects.'))
    : local ? h('div.banner', h('span.tag', 'Your view'), h('span.grow', `Showing ${cur ? partLabel(cur) : 'nobody'} on this device. The live stage has ${liveP ? partLabel(liveP) : 'nobody on'}. You'll follow the live stage again when it moves on.`),
        h('button.btn.sm', { onclick: () => { ui.showLocal = null; render(); } }, 'Follow live stage')) : null,
    h('div.grid.cols-show',
      h('div.panel.accent.show-now',
        h('div.row.between', h('span.kicker', 'On stage now'), stateLbl),
        cur ? h('div', h('h2.show-name', partLabel(cur)), h('div.muted', partSub(cur))) : h('h2.show-name.muted', 'Nobody on stage'),
        isTech ? clock : null,
        details(cur, true),
        h('div.row.show-step',
          h('button.btn', { disabled: i <= 0, onclick: () => step(-1) }, 'Back'),
          h('button.btn.primary.grow', { disabled: i >= order.length - 1 && i >= 0, onclick: () => step(1) }, cur ? 'Next contestant' : 'Start with the first contestant'),
          local ? h('button.btn.ghost', { onclick: () => { ui.showLocal = null; render(); }, title: offline ? 'Show the last update this device received' : 'Show who is on the main stage' }, 'Follow live stage') : null)),
      h('div.panel.show-next',
        h('span.kicker', 'Up next'),
        nxt ? h('div', h('h3.show-next-name', partLabel(nxt)), h('div.small.muted', partSub(nxt))) : h('p.muted', '—'),
        details(nxt, false))),
    h('div.panel', h('div.row.between', h('h3', 'Running order'), !isTech ? h('button.btn.sm.ghost', { onclick: cueCardsModal, title: 'Print a card per contestant with how to say their name and their intro' }, 'Print cue cards') : null),
      upcoming.length ? h('div.list', upcoming.map(p => h('div.item', { class: p.id === s.nextParticipantId ? 'sel' : '', title: 'Show them as on stage on this device', onclick: () => moveTo(p.id) },
        h('div.num', p.number || '–'),
        h('div.who', h('div.n', p.name), h('div.c', isTech ? [p.music, p.lighting].filter(Boolean).join(' · ') || 'No cues entered' : (p.pronunciation ? 'Say: ' + p.pronunciation : p.character || ''))),
        p.id === s.nextParticipantId ? h('span.badge.next', 'next') : null)))
        : h('p.muted', 'Nobody left in the running order.')),
    h('p.small.muted', (isTech ? 'Cues are entered by coordinators at check-in.' : 'Intros and pronunciations are entered by coordinators at check-in.') + ' This screen follows the live stage. Use Next contestant or tap a name to move on yourself: that only changes this device.'));
}

// ============================================================ reference photos
const photoMem = new Map(); // id -> object URL
async function photoUrl(id) {
  if (photoMem.has(id)) return photoMem.get(id);
  let blob = await kv('cj-photos', id).catch(() => null);
  if (!blob) {
    if (!S.account?.token) throw new Error('offline');
    const res = await fetch(serverBase() + '/api/photos/' + encodeURIComponent(id), { headers: authHeaders() });
    if (!res.ok) throw new Error('missing');
    blob = await res.blob();
    kv('cj-photos', id, blob).catch(() => {});
  }
  const url = URL.createObjectURL(blob);
  photoMem.set(id, url);
  return url;
}
function forgetPhotos(ids) {
  for (const id of ids) {
    const u = photoMem.get(id); if (u) URL.revokeObjectURL(u);
    photoMem.delete(id);
    kv('cj-photos', id, null).catch(() => {});
  }
}
async function clearPhotoCache() {
  for (const u of photoMem.values()) URL.revokeObjectURL(u);
  photoMem.clear();
  const d = await idb('cj-photos').catch(() => null);
  if (d) d.transaction('kv', 'readwrite').objectStore('kv').clear();
}
let prefetching = false;
async function prefetchPhotos() {
  // Download photos of everything this device can see, so judges have them offline at the table.
  if (prefetching || S.net !== 'online' || !S.account?.token) return;
  prefetching = true;
  try {
    const ids = Object.values(S.data.participants).filter(p => !p.deleted && !p.hidden).flatMap(p => p.photos || []);
    for (const id of ids) {
      if (photoMem.has(id) || await kv('cj-photos', id).catch(() => null)) continue;
      await photoUrl(id).catch(() => {});
      if (S.net !== 'online') break;
    }
  } finally { prefetching = false; }
}
function thumb(id, onclick) {
  const img = h('img', { alt: 'Reference photo' });
  const b = h('button.thumb', { type: 'button', onclick, title: 'View photo' }, img);
  photoUrl(id).then(u => { img.src = u; }).catch(() => { b.classList.add('missing'); b.title = 'Photo not available offline yet'; });
  return b;
}
function photoStrip(p) {
  const ids = p.photos || [];
  return ids.length ? h('div.photo-strip', ids.map((id, i) => thumb(id, () => lightbox(ids, i)))) : null;
}
function lightbox(ids, i) {
  const img = h('img', { alt: 'Reference photo' });
  const counter = h('span.kicker');
  const show = () => { counter.textContent = `${i + 1} / ${ids.length}`; img.removeAttribute('src'); photoUrl(ids[i]).then(u => { img.src = u; }).catch(() => {}); };
  const step = d => e => { e.stopPropagation(); i = (i + d + ids.length) % ids.length; show(); };
  const back = h('div.lightbox', { onclick: e => { if (e.target === back || e.target === img) back.remove(); } }, img,
    h('div.lb-bar', ids.length > 1 ? h('button.btn.sm', { onclick: step(-1) }, '←') : null, counter, ids.length > 1 ? h('button.btn.sm', { onclick: step(1) }, '→') : null,
      h('button.btn.sm.primary', { onclick: () => back.remove() }, 'Close')));
  show();
  document.body.appendChild(back);
}
async function shrinkImage(file, max = 1600) {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file; // unknown format: let the server decide
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
}
async function uploadPhoto(pid, file) {
  const blob = await shrinkImage(file);
  const res = await fetch(serverBase() + '/api/photos?participant=' + encodeURIComponent(pid), {
    method: 'POST', headers: authHeaders({ 'Content-Type': blob.type || 'image/jpeg' }), body: blob,
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Upload failed');
  return d;
}
function photoEditor(p) {
  const wrap = h('div.stack');
  const draw = () => {
    const cur = S.data.participants[p.id] || p;
    const ids = cur.photos || [];
    const online = S.net === 'online';
    const status = h('span.small.muted');
    const input = h('input.hidden', {
      type: 'file', accept: 'image/*', multiple: true,
      onchange: async e => {
        const files = [...e.target.files].slice(0, 8 - ids.length);
        for (const [n, f] of files.entries()) {
          status.textContent = `Uploading ${n + 1} of ${files.length}…`;
          try { const r = await uploadPhoto(p.id, f); if (S.data.participants[p.id]) S.data.participants[p.id].photos = r.photos; }
          catch (err) { toast(err.message || 'Upload failed', 'bad'); break; }
        }
        sync(); draw();
      },
    });
    wrap.replaceChildren(h('h3', 'Reference photos'),
      ids.length ? h('div.photo-strip', ids.map((id, i) => h('div.thumb-wrap', thumb(id, () => lightbox(ids, i)),
        h('button.thumb-del', {
          type: 'button', title: 'Remove photo', disabled: !online,
          onclick: async () => {
            if (!confirm('Remove this photo?')) return;
            try {
              await api('/api/photos/' + id, null, { method: 'DELETE', token: S.account.token });
              forgetPhotos([id]);
              if (S.data.participants[p.id]) S.data.participants[p.id].photos = (S.data.participants[p.id].photos || []).filter(x => x !== id);
              sync(); draw();
            } catch (err) { toast(err.status ? err.message : 'You need to be online to remove photos', 'bad'); }
          },
        }, '×'))))
        : h('p.small.muted', isMakers() ? 'Add progress or detail shots so judges can see the work up close.' : 'Add the character reference and build photos judges should compare against.'),
      h('div.row', h('button.btn', { type: 'button', disabled: !online || ids.length >= 8, onclick: () => input.click() }, icon('photo'), ids.length ? 'Add more' : 'Add photos'),
        status, online ? h('span.small.muted', `${ids.length} of 8`) : h('span.small.muted', 'Needs connection'), input));
  };
  draw();
  return wrap;
}

// ============================================================ judge scoring
function scoreId(pid, jid = S.account.user.id, round = scoreRound()) { return pid + '__' + jid + (round === 'final' ? '__final' : ''); }
function scoreTotal(sc, crits = criteria()) {
  let t = 0, filled = 0;
  for (const c of crits) { const v = sc?.values?.[c.id]; if (v != null) { t += v * (c.weight ?? 1); filled++; } }
  return { total: t, filled, complete: filled === crits.length && crits.length > 0 };
}
const maxTotal = (crits = criteria()) => crits.reduce((a, c) => a + c.max * (c.weight ?? 1), 0);

// The signed-in judge's own standings, from their own scores only (drafts included), ranked within each division.
// Results are grouped by the categories/divisions listed in Setup. An entry whose saved one is no longer listed
// (e.g. the list was cleared) is ranked with everyone else instead of in a group of its own. Display only: entries keep their value.
const rankGroup = (p, list = settings().divisions || []) => p.division && list.includes(p.division) ? p.division : '';
const ungroupedLabel = (list = settings().divisions || []) => list.length ? 'No ' + WORDS().division.toLowerCase() : 'All ' + WORDS().many;
// Ties share a place (1, 2, 2, 4). Returns Map participantId -> { rank, of, division, total, tied }.
// opts.round: which round's score sheets to use (default: the round on screen). opts.group: one label for everyone.
function myRanking(list, crits = criteria(), opts = {}) {
  const round = 'round' in opts ? opts.round : scoreRound();
  const groups = new Map();
  for (const p of list) {
    const sc = S.data.scores[scoreId(p.id, undefined, round)];
    if (!sc || sc.deleted) continue;
    const t = scoreTotal(sc, crits);
    if (!t.filled) continue;
    const d = opts.group ?? (heatsOn() ? heatLabel(judgeRound()) : rankGroup(p));
    if (!groups.has(d)) groups.set(d, []);
    groups.get(d).push({ p, total: t.total });
  }
  const out = new Map();
  for (const [d, rows] of groups) {
    rows.sort((a, b) => b.total - a.total);
    rows.forEach((r, i) => {
      const rank = i && r.total === rows[i - 1].total ? out.get(rows[i - 1].p.id).rank : i + 1;
      out.set(r.p.id, { rank, of: rows.length, division: d, total: r.total, tied: rows.filter(x => x.total === r.total).length > 1 });
    });
  }
  return out;
}
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

// Gold / silver / bronze marker for the judge's current top 3.
const MEDAL = ['', 'Gold', 'Silver', 'Bronze'];
const medal = (r, big) => r && r.rank <= 3 ? h('span.medal', { class: 'm' + r.rank + (big ? ' big' : ''), title: `Your current ${ordinal(r.rank)} place${r.tied ? ' (tied)' : ''} — ${MEDAL[r.rank].toLowerCase()}` }, r.rank) : null;

function judgeItem(p, { crits, stg, offline, rankInfo, inRanking, medalInfo, onPick, heatScores }) {
  const sc = S.data.scores[scoreId(p.id, undefined, heatScores ? null : scoreRound())];
  const live = sc && !sc.deleted;
  return h('div.item', { class: p.id === ui.judgeSel ? 'sel' : '', onclick: () => (onPick || goJudge)(p.id) },
    rankInfo ? h('div.num.rank', { class: rankInfo.rank <= 3 ? 'm' + rankInfo.rank : '', title: `Your ${ordinal(rankInfo.rank)} place` }, (rankInfo.tied ? '=' : '') + rankInfo.rank) : h('div.num', { class: inRanking ? 'unranked' : '' }, inRanking ? '–' : (p.number || '–')),
    h('div.who', h('div.n', medal(medalInfo), (rankInfo || inRanking) && p.number ? h('span.muted', `#${p.number} `) : null, p.title || p.name), h('div.c', partSub(p))),
    !isMakers() && p.id === stg.participantId ? h('span.badge.on_stage', offline ? 'last on stage' : 'on stage') : null,
    live && sc.submitted ? h('span.badge.submitted', (rankInfo ? '' : 'Done ') + fmt1(scoreTotal(sc, crits).total))
      : live && scoreTotal(sc, crits).filled ? h('span.badge.draft', rankInfo ? 'draft ' + fmt1(scoreTotal(sc, crits).total) : 'draft') : null);
}

function judgeRankingList(list, ctx) {
  const ranks = myRanking(list, ctx.crits);
  if (!ranks.size) return h('p.muted', `Your ranking fills in as you score. It only uses your own scores, and only you can see it.`);
  const divs = heatsOn() ? [heatLabel(judgeRound())] : [...new Set(list.map(p => rankGroup(p)))];
  const order = heatsOn() ? divs : (st => [...st.divisions || [], ...divs.filter(d => !(st.divisions || []).includes(d))])(settings());
  const many = new Set([...ranks.values()].map(r => r.division)).size > 1;
  const unscored = list.filter(p => !ranks.has(p.id));
  return h('div',
    order.filter(d => [...ranks.values()].some(r => r.division === d)).map(d => {
      const rows = list.filter(p => ranks.get(p.id)?.division === d).sort((a, b) => ranks.get(a.id).rank - ranks.get(b.id).rank || ranks.get(b.id).total - ranks.get(a.id).total);
      return h('div', many || d ? h('div.rank-div', d || ungroupedLabel()) : null, h('div.list', rows.map(p => judgeItem(p, { ...ctx, rankInfo: ranks.get(p.id) }))));
    }),
    unscored.length ? h('div', h('div.rank-div', 'Not scored yet'), h('div.list', unscored.map(p => judgeItem(p, { ...ctx, inRanking: true })))) : null,
    h('p.small.muted', { style: { marginTop: '.6rem' } }, 'Only your own scores, including drafts. Final results average all judges, so they can differ.'));
}

// The judge's own standings across every heat so far (heat score sheets only, drafts included).
function judgeAllHeats(ctx) {
  const pool = runOrder().filter(p => p.status !== 'no_show' && p.heat >= 1 && p.heat <= (settings().heats || 0));
  const ranks = myRanking(pool, ctx.crits, { round: null, group: 'All heats' });
  const open = p => { ui.judgeRound = p.heat; ui.judgeSel = p.id; ui.judgeTab = 'order'; render(); goJudge(p.id); };
  if (!ranks.size) return h('p.muted', 'Your top 3 across all heats shows here once you have scored some heat entries.');
  const ranked = pool.filter(p => ranks.has(p.id)).sort((a, b) => ranks.get(a.id).rank - ranks.get(b.id).rank || byNum(a, b));
  const top = ranked.filter(p => ranks.get(p.id).rank <= 3), rest = ranked.filter(p => ranks.get(p.id).rank > 3);
  const totalOf = p => fmt1(ranks.get(p.id).total);
  return h('div',
    h('div.rank-div', 'Your top 3 across all heats'),
    h('div.top3', top.map(p => { const r = ranks.get(p.id); return h('button.top3-card', { type: 'button', class: 'm' + r.rank, onclick: () => open(p), title: 'Open their heat score sheet' },
      medal(r, true), h('div.who', h('div.n', partLabel(p)), h('div.c', [p.character || p.materials, heatLabel(p.heat)].filter(Boolean).join(' · '))),
      h('div.t', totalOf(p), r.tied ? h('span.small.muted', ' tie') : null)); })),
    rest.length ? h('div', h('div.rank-div', 'Everyone else you have scored'),
      h('div.list', rest.map(p => judgeItem(p, { ...ctx, rankInfo: ranks.get(p.id), onPick: () => open(p), heatScores: true })))) : null,
    h('p.small.muted', { style: { marginTop: '.6rem' } }, `${ranks.size} of ${pool.length} heat entries scored so far. Only your own heat scores, including drafts. Finalists are picked from all judges' averages, so they can differ.`));
}

function viewJudge() {
  const st = settings();
  const crits = criteria();
  const round = judgeRound();
  const list = roundList(round, runOrder().filter(p => p.status !== 'no_show'));
  const stg = stage();
  const onStage = list.find(p => p.id === stg.participantId);
  if (!ui.judgeSel || !S.data.participants[ui.judgeSel] || S.data.participants[ui.judgeSel].hidden || !list.some(p => p.id === ui.judgeSel)) {
    ui.judgeSel = onStage?.id || list.find(p => !S.data.scores[scoreId(p.id)]?.submitted)?.id || list[0]?.id || null;
  }
  const scored = list.filter(p => S.data.scores[scoreId(p.id)]?.submitted && !S.data.scores[scoreId(p.id)]?.deleted).length;
  const sel = S.data.participants[ui.judgeSel];
  const locked = !!st.scoresLocked;

  const offline = S.net === 'offline' || S.net === 'auth';
  return h('div',
    locked ? h('div.banner.bad', h('span.tag', 'Locked'), 'Scoring is locked by the admin. Your scores are read-only.') : null,
    offline ? h('div.banner.warn', h('span.tag', 'Offline'), h('span.grow', S.net === 'auth'
      ? 'Sign in again to send your scores. They are saved on this tablet.'
      : (isMakers() ? 'Use Next to move between entries.' : 'Follow the stage and use Next.') + ' Your scores are saved on this tablet and send automatically when you reconnect.')) : null,
    !offline && heatsOn() && stageRound() !== round && stg.participantId ? h('div.banner.stage', h('span.tag', 'Stage'), h('div.grow', `The stage is now running ${heatLabel(stageRound())}.`),
      h('button.btn.primary', { onclick: () => { ui.judgeRound = stageRound(); ui.judgeSel = null; render(); } }, `Go to ${heatLabel(stageRound())}`)) : null,
    !offline && !isMakers() && onStage && onStage.id !== ui.judgeSel ? h('div.banner.stage', h('span.tag', 'On stage'), h('div.grow', h('b', partLabel(onStage)), onStage.character ? ` — ${onStage.character}` : ''),
      h('button.btn.primary', { onclick: () => goJudge(onStage.id) }, 'Score now')) : null,
    h('div.grid.cols-2',
      h('div.panel', h('div.row.between', h('h3', heatsOn() ? heatLabel(round) : WORDS().Many), h('span.muted.small', `${scored}/${list.length} submitted`)),
        heatsOn() ? roundPicker(round, r => { ui.judgeRound = r; ui.judgeSel = null; render(); }, { counts: r => roundList(r, runOrder().filter(p => p.status !== 'no_show')).length }) : null,
        list.length || heatsOn() ? h('div.seg.judge-tabs', { role: 'tablist' },
          [['order', heatsOn() ? 'Order' : isMakers() ? 'Entry order' : 'Running order'], ['rank', 'My ranking'], ...(heatsOn() ? [['all', 'All heats']] : [])].map(([k, label]) =>
            h('button', { type: 'button', role: 'tab', class: (ui.judgeTab || 'order') === k ? 'on' : '', 'aria-selected': (ui.judgeTab || 'order') === k ? 'true' : 'false', onclick: () => { ui.judgeTab = k; render(); } }, label))) : null,
        ui.judgeTab === 'all' && heatsOn() ? judgeAllHeats({ crits, stg, offline })
          : !list.length ? h('p.muted', heatsOn() ? (round === 'final' ? 'Finalists appear here once the contest lead confirms them.' : `Nobody checked in for ${heatLabel(round)} yet.`) : `${WORDS().Many} appear here once they are checked in.`)
          : ui.judgeTab === 'rank' ? judgeRankingList(list, { crits, stg, offline })
          : (rk => h('div.list', list.map(p => judgeItem(p, { crits, stg, offline, medalInfo: rk.get(p.id) }))))(myRanking(list, crits))),
      sel ? scoreForm(sel, crits, locked, list) : h('div.panel.muted', `Pick ${isMakers() ? 'an entry' : 'a contestant'} to score.`)));
}

// Move the judge to another contestant and bring the score sheet into view (it sits below the list on phones).
function goJudge(id) {
  ui.judgeSel = id;
  render();
  requestAnimationFrame(() => $('#scoreform')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}

// Quick notes: one-tap praise tags judges tick while scoring, for feedback to contestants later.
const quickNotes = () => settings().quickNotes || [];
function noteTally(scores) {
  const t = new Map();
  for (const s of scores) for (const tag of s.tags || []) t.set(tag, (t.get(tag) || 0) + 1);
  const order = quickNotes();
  return [...t.entries()].sort((a, b) => b[1] - a[1] || (order.indexOf(a[0]) + 1 || 999) - (order.indexOf(b[0]) + 1 || 999) || a[0].localeCompare(b[0]));
}
const tallyText = tally => tally.map(([t, n]) => n > 1 ? `${t} (${n})` : t).join('; ');

function scoreForm(p, crits, locked, list) {
  const id = scoreId(p.id);
  const idx = list.findIndex(x => x.id === p.id);
  const prev = idx > 0 ? list[idx - 1] : null;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null;
  const isDone = x => { const s2 = S.data.scores[scoreId(x.id)]; return !!(s2 && s2.submitted && !s2.deleted); };
  const nextUnscored = [...list.slice(idx + 1), ...list.slice(0, Math.max(0, idx))].find(x => !isDone(x)) || null;
  const sc = S.data.scores[id];
  const live = sc && !sc.deleted ? sc : null;
  const { total, complete } = scoreTotal(live, crits);
  const set = patch => mutate('scores', id, { ...patch, ...(sc?.deleted ? { deleted: false } : {}), ...(scoreRound() === 'final' ? { round: 'final', participantId: p.id, judgeId: S.account.user.id } : {}) });
  const comment = h('textarea', { rows: 3, placeholder: 'Private notes / feedback (optional)', disabled: locked, oninput: debounce(e => set({ comment: e.target.value }), 400) }, live?.comment || '');

  return h('div.panel#scoreform',
    h('div.judge-nav',
      h('button.btn.sm.ghost', { disabled: !prev, onclick: () => goJudge(prev.id) }, '← Prev'),
      h('span.pos', idx >= 0 ? `${idx + 1} of ${list.length}` : ''),
      h('button.btn.sm.ghost', { disabled: !next, onclick: () => goJudge(next.id) }, 'Next →')),
    h('div.row.between', h('div', h('span.kicker', [heatsOn() ? heatLabel(judgeRound()) : null, p.division || (heatsOn() ? null : WORDS().One)].filter(Boolean).join(' · ')), h('h2', { style: { margin: 0 } }, partLabel(p)),
      h('div.muted', partSub(p))),
    live?.submitted ? h('span.badge.submitted', 'Submitted') : live ? h('span.badge.draft', 'Draft — saved on device') : null),
    photoStrip(p),
    p.judgeNotes ? h('div.banner.info', { style: { marginTop: '.75rem' } }, h('span.tag', isMakers() ? 'Maker notes' : 'Build notes'), h('span.grow', p.judgeNotes)) : null,
    sc?.deleted ? h('div.banner.warn', 'An admin cleared your earlier score for this contestant.') : null,
    crits.map(c => {
      const v = live?.values?.[c.id];
      const ctl = c.max <= 20
        ? h('div.scale', Array.from({ length: c.max + 1 }, (_, n) => h('button', { class: v === n ? 'on' : '', disabled: locked, onclick: () => set({ values: { [c.id]: v === n ? null : n } }) }, n)))
        : h('div.row', { style: { marginTop: '.5rem' } }, h('input', { type: 'number', min: 0, max: c.max, step: 0.5, value: v ?? '', disabled: locked, style: { maxWidth: '160px' }, onchange: e => set({ values: { [c.id]: e.target.value === '' ? null : Number(e.target.value) } }) }), h('span.muted', `/ ${c.max}`));
      return h('div.crit',
        h('div.head', h('div', h('b', c.name), c.weight !== 1 ? h('span.muted.small', ` ×${c.weight}`) : null, c.description ? h('div.small.muted', c.description) : null),
          h('div.val', v ?? '–')), ctl);
    }),
    quickNotesPicker(live, locked, set),
    h('div', { style: { marginTop: '1rem' } }, comment),
    h('div.total-bar',
      h('div', h('div.small.muted', 'Total'), h('div.t', fmt1(total), h('span.muted', { style: { fontSize: '1rem' } }, ` / ${maxTotal(crits)}`)),
        (() => { const r = myRanking(list, crits).get(p.id); return r ? h('div.small.my-rank', { title: 'From your own scores only' }, `Your ${r.tied ? 'joint ' : ''}${ordinal(r.rank)} of ${r.of}${r.division ? ' in ' + r.division : ''}`) : null; })()),
      locked ? (next ? h('button.btn.big', { onclick: () => goJudge(next.id) }, 'Next →') : null) : live?.submitted
        ? h('div.row', { style: { justifyContent: 'flex-end' } },
          h('div.small.muted', { style: { textAlign: 'right' } }, 'Submitted. You can still change', h('br'), 'scores until scoring is locked.'),
          next ? h('button.btn.big', { onclick: () => goJudge((nextUnscored || next).id) }, 'Next →') : null)
        : h('button.btn.ok.big', {
          onclick: () => {
            if (!complete && !confirm('Some criteria have no score. Submit anyway? Blank criteria count as 0.')) return;
            set({ submitted: true });
            if (nextUnscored) { toast(`Submitted ${partLabel(p)}. Next up: ${partLabel(nextUnscored)}`, 'ok'); goJudge(nextUnscored.id); }
            else toast(`Submitted ${partLabel(p)}. You've scored every ${WORDS().one} in your list.`, 'ok');
          },
        }, nextUnscored ? 'Submit & next' : 'Submit score')));
}

function quickNotesPicker(live, locked, set) {
  const picked = new Set(live?.tags || []);
  const list = [...quickNotes(), ...[...picked].filter(t => !quickNotes().includes(t))]; // keep ticks for notes later removed from the list
  if (!list.length) return null;
  return h('div.quicknotes',
    h('div.head', h('b', 'Quick notes'), h('span.small.muted', ' Tap anything that stood out. Used for feedback after the contest.')),
    h('div.chips', list.map(t => h('button.chip.qn', {
      type: 'button', class: picked.has(t) ? 'on' : '', disabled: locked, 'aria-pressed': picked.has(t) ? 'true' : 'false',
      onclick: () => { const n = new Set(picked); n.has(t) ? n.delete(t) : n.add(t); set({ tags: list.filter(x => n.has(x)) }); },
    }, picked.has(t) ? '✓ ' : '', t))));
}

// ============================================================ results (admin)
function computeResults(includeDrafts, round = null) {
  const crits = criteria();
  const final = round === 'final';
  const jIds = new Set(judges().filter(j => j.active && !isGuestJudge(j)).map(j => j.id));
  let guests = false;
  const pool = heatsOn() && final ? participants().filter(p => p.finalist) : participants();
  const rows = pool.filter(p => (!isOut(p) && !isHeld(p)) || (final && p.finalist && p.status === 'no_show')).map(p => {
    const sheets = Object.values(S.data.scores).filter(s => s.participantId === p.id && !s.deleted && roundOf(s) === (final ? 'final' : null) && (s.submitted || includeDrafts) && scoreTotal(s, crits).filled);
    const scs = sheets.filter(countsScore), gs = sheets.filter(s => !countsScore(s)); // guest judges' sheets are shown, not counted
    if (gs.length) guests = true;
    scs.forEach(s => jIds.add(s.judgeId));
    const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    const avg = mean(scs.map(s => scoreTotal(s, crits).total));
    const critAvg = {};
    crits.forEach(c => { critAvg[c.id] = mean(scs.map(s => s.values?.[c.id]).filter(v => v != null)); });
    return { p, n: scs.length, avg, critAvg, scores: scs, guestAvg: mean(gs.map(s => scoreTotal(s, crits).total)), guestN: gs.length };
  });
  const byDiv = {};
  rows.forEach(r => { (byDiv[heatsOn() ? (final ? 'Finals' : 'All heats combined') : (rankGroup(r.p) || ungroupedLabel())] ||= []).push(r); });
  for (const list of Object.values(byDiv)) {
    list.sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || byNum(a.p, b.p));
    list.forEach((r, i) => {
      if (r.avg == null) { r.rank = null; return; }
      r.rank = i > 0 && list[i - 1].avg != null && Math.abs(list[i - 1].avg - r.avg) < 1e-9 ? list[i - 1].rank : i + 1;
    });
    list.forEach(r => { r.tie = r.rank != null && list.filter(x => x.rank === r.rank).length > 1; });
  }
  return { crits, byDiv, rows, judgeCount: jIds.size, guests };
}

function viewResults() {
  const st = settings();
  const final = heatsOn() && ui.resultsRound === 'final';
  const { crits, byDiv, rows, judgeCount, guests } = computeResults(ui.includeDrafts, final ? 'final' : null);
  const max = maxTotal(crits);
  const checkedIn = participants().filter(p => p.checkedIn).length;
  const fully = rows.filter(r => r.n >= judgeCount && judgeCount > 0).length;
  const subCount = Object.values(S.data.scores).filter(s => s.submitted && !s.deleted && inCur(s) && (!heatsOn() || roundOf(s) === (final ? 'final' : null))).length;
  const W = WORDS();
  const canEdit = manages();
  const best = rows.filter(r => r.avg != null).sort((a, b) => b.avg - a.avg)[0];
  const divOrder = [...(st.divisions || []), ...Object.keys(byDiv).filter(d => !(st.divisions || []).includes(d))].filter(d => byDiv[d]);

  return h('div.stack',
    heatsOn() ? h('div.round-pick.results-rounds', { role: 'tablist' }, [['heats', `Heats (${st.heats})`], ['final', 'Finals']].map(([k, label]) =>
      h('button', { type: 'button', role: 'tab', class: (final ? 'final' : 'heats') === k ? 'on' : '', onclick: () => { ui.resultsRound = k; render(); } }, label))) : null,
    heatsOn() && !final ? finalistsPanel(rows, judgeCount) : null,
    final ? podium(rows) : null,
    h('div.tiles',
      h('div.tile', h('div.v', final ? rows.length : checkedIn), h('div.l', final ? 'Finalists' : 'Checked in')),
      h('div.tile', h('div.v', `${fully}/${rows.filter(r => r.p.checkedIn || r.n).length}`), h('div.l', `Scored by all ${judgeCount} judges`)),
      h('div.tile', h('div.v', subCount), h('div.l', 'Score sheets submitted')),
      h('div.tile', { class: st.scoresLocked ? 'on' : '' }, h('div.v.word', st.scoresLocked ? 'Locked' : 'Open'), h('div.l', 'Scoring'))),
    h('div.panel.row.between.no-print',
      h('div.row',
        canEdit ? h('button.btn', { class: st.scoresLocked ? '' : 'warn', onclick: () => { if (confirm(st.scoresLocked ? 'Unlock scoring so judges can edit again?' : 'Lock scoring? Judges will no longer be able to change scores.')) mutate('contests', curId(), { scoresLocked: !st.scoresLocked }); } }, st.scoresLocked ? 'Unlock scoring' : 'Lock scoring') : null,
        h('label.check', h('input', { type: 'checkbox', checked: ui.includeDrafts, onchange: e => { ui.includeDrafts = e.target.checked; render(); } }), 'Include unsubmitted drafts')),
      h('div.row',
        h('button.btn', { onclick: () => window.print() }, 'Print'),
        canEdit ? h('button.btn', { onclick: paperCardsModal }, 'Paper score cards') : null,
        h('button.btn', { onclick: () => exportResults(crits) }, 'Export CSV'))),
    best && !final ? h('div.panel.accent', h('span.kicker', heatsOn() ? 'Highest heat score' : 'Highest overall score'), h('h2', { style: { margin: '.2rem 0' } }, partLabel(best.p)),
      h('div.muted', partSub(best.p), ` — ${fmt1(best.avg)} / ${max}`)) : null,
    divOrder.length ? divOrder.map(div => h('div.panel',
      h('h3', div),
      h('div.table-wrap', h('table',
        h('thead', h('tr', h('th', 'Rank'), h('th', '#'), h('th', W.One), heatsOn() && !final ? h('th', 'Heat') : null, heatsOn() && !final ? h('th', { title: 'Finalist' }, 'Final') : null, h('th.r', 'Judges'), crits.map(c => h('th.r', { title: c.name }, c.name.split(/[ /]/)[0])), h('th.r', 'Average'), h('th.r', '%'), guests ? h('th.r.guest-col', { title: 'Average of guest judges\' totals. Not counted in the ranking.' }, 'Guest') : null)),
        h('tbody', byDiv[div].map(r => h('tr', { class: canEdit ? 'click' : '', onclick: canEdit ? () => { location.hash = '#/review/' + r.p.id; } : null },
          h('td', r.rank ? h('span', h('span.rank', { class: r.rank <= 3 ? 'r' + r.rank : '' }, r.rank), r.tie ? h('span.badge.tie', { style: { marginLeft: '.4rem' } }, 'tie') : null) : h('span.muted', '—')),
          h('td.mono', r.p.number),
          h('td', h('div', r.p.title || r.p.name), h('div.small.muted', r.p.title ? (r.p.name ? 'by ' + r.p.name : '') : (r.p.character || '')),
            (() => { const t = noteTally(r.scores); return t.length ? h('div.note-tally', t.slice(0, 4).map(([tag, n]) => h('span.qtag', tag, n > 1 ? h('b', ' ×' + n) : null)), t.length > 4 ? h('span.small.muted', ` +${t.length - 4} more`) : null) : null; })()),
          heatsOn() && !final ? h('td', r.p.heat ? r.p.heat : h('span.muted', '—')) : null,
          heatsOn() && !final ? h('td', finalistToggle(r.p)) : null,
          h('td.r', { style: { color: r.n < judgeCount ? 'var(--warn)' : '' } }, `${r.n}/${judgeCount}`),
          crits.map(c => h('td.r', fmt1(r.critAvg[c.id]))),
          h('td.r', h('b', fmt1(r.avg))),
          h('td.r.muted', r.avg != null && max ? Math.round(r.avg / max * 100) + '%' : '—'),
          guests ? h('td.r.guest-col', r.guestN ? fmt1(r.guestAvg) : '—') : null))))))) : h('div.panel.muted', 'No scores yet.'),
    canEdit ? judgeResultsSetting() : null,
    canEdit ? feedbackPanel() : null,
    h('p.small.muted', 'Average = mean of each judge\'s weighted total. Ties are flagged, not broken automatically.' + (guests ? ' Guest judges\' scores are shown in the Guest column and don\'t count toward the average, ranking or feedback.' : '') + (canEdit ? ' Click a row to see or adjust individual scores.' : '')));
}

// ============================================================ results for judges (averages only, fetched from the server)
// Judges never receive other judges' score sheets; the server sends each entry's averages and nothing else.
function loadStandings(force) {
  const cid = curId(), have = ui.standings;
  if (!force && have && have.contestId === cid && Date.now() - have.at < 30000) return;
  if (S.net !== 'online' || ui.standingsLoading) return;
  ui.standingsLoading = true;
  api(`/api/contests/${encodeURIComponent(cid)}/standings`, null, { token: S.account.token })
    .then(r => { ui.standings = r; ui.standingsErr = ''; })
    .catch(e => { ui.standingsErr = e.message; })
    .finally(() => { ui.standingsLoading = false; if (route().name === 'standings') render(); });
}
function rankRows(rows) {
  const scored = rows.filter(r => r.avg != null).sort((a, b) => b.avg - a.avg);
  scored.forEach((r, i) => { r.rank = i && Math.abs(scored[i - 1].avg - r.avg) < 1e-9 ? scored[i - 1].rank : i + 1; });
  scored.forEach(r => { r.tie = scored.filter(x => x.rank === r.rank).length > 1; });
  return [...scored, ...rows.filter(r => r.avg == null).sort(byNum)];
}
function viewStandings() {
  const W = WORDS();
  loadStandings();
  const d = ui.standings && ui.standings.contestId === curId() ? ui.standings : null;
  const st = settings();
  if (!d) return h('div.panel.muted', ui.standingsErr ? `Couldn't load results: ${ui.standingsErr}` : S.net !== 'online' ? 'Results need a connection. They\'ll load when you\'re back online.' : 'Loading results…');
  const final = d.finalRows && ui.standingsRound === 'final';
  const rows = final ? d.finalRows : d.rows;
  const max = d.crits.reduce((a, c) => a + c.max * (c.weight ?? 1), 0);
  const byDiv = {};
  for (const r of rows) (byDiv[final ? 'Finals' : rankGroup(r, d.divisions || []) || ungroupedLabel(d.divisions || [])] ||= []).push(r);
  const divOrder = final ? ['Finals'] : [...(d.divisions || []), ...Object.keys(byDiv).filter(x => !(d.divisions || []).includes(x))].filter(x => byDiv[x]);
  return h('div.stack',
    d.finalRows ? h('div.round-pick.results-rounds', { role: 'tablist' }, [['heats', 'Heats'], ['final', 'Finals']].map(([k, label]) =>
      h('button', { type: 'button', role: 'tab', class: (final ? 'final' : 'heats') === k ? 'on' : '', onclick: () => { ui.standingsRound = k; render(); } }, label))) : null,
    h('div.panel.row.between',
      h('p.small.muted', { style: { margin: 0 } }, `Average of the judges' submitted scores for each ${W.one}, overall and per category. It doesn't show who gave what.${st.scoresLocked ? '' : ' Scoring is still open, so these can change.'}`),
      h('button.btn.sm', { disabled: S.net !== 'online' || ui.standingsLoading, onclick: () => loadStandings(true) }, ui.standingsLoading ? 'Refreshing…' : 'Refresh')),
    rows.some(r => r.avg != null) ? divOrder.map(div => h('div.panel',
      divOrder.length > 1 ? h('h3', div) : null,
      h('div.table-wrap', h('table',
        h('thead', h('tr', h('th', 'Rank'), h('th', '#'), h('th', W.One), h('th.r', 'Average'), d.crits.map(c => h('th.r', { title: `${c.name} (out of ${c.max})` }, c.name.split(/[ /]/)[0])))),
        h('tbody', rankRows(byDiv[div]).map(r => h('tr',
          h('td', r.rank ? h('span', h('span.rank', { class: r.rank <= 3 ? 'r' + r.rank : '' }, r.rank), r.tie ? h('span.badge.tie', { style: { marginLeft: '.4rem' } }, 'tie') : null) : h('span.muted', '—')),
          h('td.mono', r.number),
          h('td', h('div', r.title || r.name), h('div.small.muted', r.title ? (r.name ? 'by ' + r.name : '') : r.character)),
          h('td.r', h('b', fmt1(r.avg)), h('div.small.muted', max ? `of ${max}` : '')),
          d.crits.map(c => h('td.r', fmt1(r.critAvg[c.id])))))))))) : h('div.panel.muted', 'No submitted scores yet.'),
    h('p.small.muted', `Updated ${new Date(d.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`));
}
function judgeResultsSetting() {
  const st = settings(), v = st.judgeResults || 'off';
  return h('div.panel.stack.no-print',
    h('h3', 'Results for judges'),
    h('p.small.muted', 'Let judges see each entry\'s average score overall and per category, on a Results tab. They never see individual judges\' scores, names or comments. Guest judges\' scores aren\'t included.'),
    h('label.field', h('span', 'Judges can see results'), h('select', { onchange: e => mutate('contests', curId(), { judgeResults: e.target.value }) },
      [['off', 'No'], ['locked', 'Once scoring is locked'], ['live', 'Always, even while scoring (they may be swayed by the averages)']].map(([k, l]) => h('option', { value: k, selected: v === k }, l)))),
    v === 'locked' && !st.scoresLocked ? h('p.small.muted', 'They\'ll see it when you lock scoring above.') : null);
}

// ============================================================ printing (feedback sheets, paper score cards)
// Pages are drawn into #print-root, the app is hidden while printing, and the pages are removed afterwards.
function printPages(pages, { landscape = false } = {}) {
  document.getElementById('print-root')?.remove();
  const root = h('div#print-root', { class: landscape ? 'landscape' : '' }, pages);
  document.body.append(root);
  document.body.classList.add('printing'); document.documentElement.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); document.documentElement.classList.remove('printing'); root.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}

// ============================================================ paper score cards (backup for when tablets can't be used)
function paperCardsModal() {
  const st = settings();
  const o = ui.paper ||= { layout: 'cards', who: 'all', checkedOnly: false, blanks: heatsOn() ? (st.walkUps ?? 4) : 4, perJudge: true, notes: true };
  const crits = criteria();
  const js = judges().filter(j => j.active).sort((a, b) => a.displayName.localeCompare(b.displayName));
  const rounds = heatsOn() ? roundOptions() : [];
  const pool = () => {
    let list = participants().filter(p => !isOut(p) && !isHeld(p) && (!o.checkedOnly || p.checkedIn || ['on_stage', 'done'].includes(p.status)));
    const key = p => p.order ?? (parseFloat(p.number) || 1e9);
    list.sort((a, b) => key(a) - key(b) || byNum(a, b));
    if (o.who === 'blank') return [];
    if (o.who === 'final') return list.filter(p => p.finalist).sort((a, b) => (a.finalOrder ?? 1e9) - (b.finalOrder ?? 1e9) || byNum(a, b));
    if (o.who !== 'all') return list.filter(p => inHeat(p, o.who === 'none' ? 'none' : Number(o.who)));
    return list;
  };
  const roundName = () => o.who === 'final' ? 'Finals' : o.who === 'all' || o.who === 'blank' ? '' : heatLabel(o.who === 'none' ? 'none' : Number(o.who));
  const copies = () => o.perJudge && js.length ? js : [null];
  const summary = h('p.small.muted');
  const redraw = () => {
    const n = pool().length, b = Math.max(0, o.blanks | 0), c = copies().length;
    summary.textContent = o.layout === 'cards'
      ? `${(n + b) * c} cards: ${n} ${n === 1 ? 'entry' : 'entries'}${b ? ` + ${b} blank` : ''}${c > 1 ? `, for each of ${c} judges` : ''}. About ${Math.ceil((n + b) / (crits.length > 6 || (o.notes && quickNotes().length > 15) ? 1 : 2)) * c} pages.`
      : `${c} judge ${c === 1 ? 'sheet' : 'sheets'}, ${n} ${n === 1 ? 'row' : 'rows'}${b ? ` + ${b} blank` : ''} each.`;
  };
  const sel = (key, opts) => h('select', { onchange: e => { o[key] = e.target.value; redraw(); } }, opts.map(([v, l]) => h('option', { value: v, selected: String(o[key]) === String(v) }, l)));
  const chk = (key, label) => h('label.check', h('input', { type: 'checkbox', checked: !!o[key], onchange: e => { o[key] = e.target.checked; redraw(); } }), label);
  const close = openModal('Paper score cards', h('div.stack',
    h('p.small.muted', 'A backup for when tablets can\'t be used. Judges write their scores, and someone types them in later on the Review page.'),
    h('div.form-grid',
      h('label.field', h('span', 'Layout'), sel('layout', [['cards', 'Cards: one per contestant (2 per page)'], ['sheet', 'Judge sheet: one table per judge (landscape)']])),
      h('label.field', h('span', 'Who'), sel('who', [['all', 'Everyone signed up'], ...rounds.map(r => [String(r), heatLabel(r)]), ['blank', 'Blank only']])),
      h('label.field', h('span', 'Blank extras (walk-ups)'), h('input', { type: 'number', min: 0, max: 100, value: o.blanks, oninput: e => { o.blanks = Math.max(0, Math.min(100, parseInt(e.target.value) || 0)); redraw(); } }))),
    chk('checkedOnly', 'Only people who have checked in'),
    js.length ? chk('perJudge', `A named copy for each judge (${js.map(j => j.displayName).join(', ')})`) : h('p.small.muted', 'No judges assigned yet, so cards have a line for the judge\'s name.'),
    quickNotes().length ? chk('notes', 'Quick-note tick boxes on cards') : null,
    summary),
  [h('button.btn.ghost', { onclick: () => close() }, 'Cancel'),
   h('button.btn.primary', { onclick: () => {
     const list = pool(), blanks = Math.max(0, o.blanks | 0);
     if (!list.length && !blanks) return toast('Nobody to print. Add blank cards, or pick another group.', 'bad');
     close();
     const pages = o.layout === 'cards'
       ? copies().flatMap(j => [...list, ...Array(blanks).fill(null)].map(p => paperCard(p, j, crits, roundName(), o.notes)))
       : copies().map(j => paperSheet(list, blanks, j, crits, roundName()));
     printPages(o.layout === 'cards' ? paperCardPages(pages, cardsFitTwo(pages[0]) ? 2 : 1) : pages, { landscape: o.layout === 'sheet' });
   } }, 'Print')]);
  redraw();
}
const paperHead = (j, roundName) => {
  const st = settings();
  return h('div.pc-head',
    h('div', h('div.pc-kicker', [eventName(), st.name, roundName].filter(Boolean).join(' · ')), h('div.pc-title', 'Score card')),
    h('div.pc-judge', 'Judge: ', j ? h('b', j.displayName) : h('span.pc-line.w40')));
};
function paperCard(p, j, crits, roundName, notes) {
  const W = WORDS();
  const max = maxTotal(crits);
  return h('div.pc-card',
    paperHead(j, roundName),
    h('div.pc-who', p ? [h('span.pc-num', '#' + (p.number || '?')), h('b', ' ' + (p.title || p.name || '')), p.title ? (p.name ? ` by ${p.name}` : '') : (p.character ? ` as ${p.character}` : ''), heatsOn() && p.heat && !roundName ? h('span.pc-heat', ` · Heat ${p.heat}`) : null]
      : [h('span', '#'), h('span.pc-line.w10'), h('span', ` ${W.One}: `), h('span.pc-line.w45'), h('span', isMakers() ? ' Maker: ' : ' Character: '), h('span.pc-line.w30')]),
    h('table.pc-crits', h('tbody',
      crits.map(c => h('tr', h('td', h('b', c.name), c.description ? h('div.pc-desc', c.description) : null),
        h('td.pc-score', h('span.pc-box'), ` / ${c.max}`, (c.weight ?? 1) !== 1 ? h('span.pc-w', ` ×${c.weight}`) : null))),
      h('tr.pc-total', h('td', h('b', 'Total'), crits.some(c => (c.weight ?? 1) !== 1) ? h('div.pc-desc', 'Weighted: each score × its weight') : null), h('td.pc-score', h('span.pc-box.wide'), ` / ${max}`)))),
    notes && quickNotes().length ? h('div.pc-notes', h('div.pc-h', 'Quick notes (tick any)'), h('div.pc-note-grid', quickNotes().map(t => h('span.pc-note', h('span.pc-tick'), t)))) : null,
    h('div.pc-h', 'Comments'), h('div.pc-lines', h('div'), h('div')));
}
// ============================================================ emcee cue cards (print only: reads entries, changes nothing)
function cueCardsModal() {
  const o = ui.cue ||= { who: 'all', checkedOnly: false, perPage: 2, start: '' };
  const rounds = heatsOn() ? roundOptions() : [];
  const pool = () => {
    const key = p => p.order ?? (parseFloat(p.number) || 1e9);
    let list = participants().filter(p => !isOut(p) && !isHeld(p) && (!o.checkedOnly || p.checkedIn || ['on_stage', 'done'].includes(p.status)))
      .sort((a, b) => key(a) - key(b) || byNum(a, b));
    if (o.who === 'final') list = list.filter(p => p.finalist).sort((a, b) => (a.finalOrder ?? 1e9) - (b.finalOrder ?? 1e9) || byNum(a, b));
    else if (o.who !== 'all') list = list.filter(p => inHeat(p, o.who === 'none' ? 'none' : Number(o.who)));
    return list;
  };
  const summary = h('p.small.muted');
  const redraw = () => {
    const l = pool(), say = l.filter(p => p.pronunciation).length, intro = l.filter(p => p.intro).length;
    summary.textContent = l.length ? `${l.length} ${l.length === 1 ? 'card' : 'cards'}, ${Math.ceil(l.length / o.perPage)} ${Math.ceil(l.length / o.perPage) === 1 ? 'page' : 'pages'}. ${say} with a pronunciation, ${intro} with an intro. Cards without one get lines to write on.` : 'Nobody to print for this choice.';
  };
  const sel = (key, opts) => h('select', { onchange: e => { o[key] = e.target.value; redraw(); } }, opts.map(([v, l]) => h('option', { value: v, selected: String(o[key]) === String(v) }, l)));
  const close = openModal('Print cue cards', h('div.stack',
    h('p.small.muted', 'One card per contestant for the emcee, in running order: number, name, how to say it, and their intro. Printing doesn\'t change anything in the contest.'),
    h('div.form-grid',
      rounds.length ? h('label.field', h('span', 'Who'), sel('who', [['all', 'Everyone'], ...rounds.map(r => [String(r), heatLabel(r)])])) : null,
      h('label.field', h('span', 'Cards per page'), h('select', { onchange: e => { o.perPage = Number(e.target.value); redraw(); } },
        [[2, '2 per page (big print)'], [4, '4 per page (index-card size)']].map(([v, l]) => h('option', { value: v, selected: o.perPage === v }, l))))),
    h('label.check', h('input', { type: 'checkbox', checked: o.checkedOnly, onchange: e => { o.checkedOnly = e.target.checked; redraw(); } }), 'Only people who have checked in'),
    summary),
  [h('button.btn.ghost', { onclick: () => close() }, 'Cancel'),
   h('button.btn.primary', { onclick: () => {
     const list = pool();
     if (!list.length) return toast('Nobody to print for this choice', 'bad');
     close();
     const round = o.who === 'all' ? '' : o.who === 'final' ? 'Finals' : heatLabel(o.who === 'none' ? 'none' : Number(o.who));
     const cards = list.map((p, i) => cueCard(p, i + 1, list.length, round));
     const pages = [];
     for (let i = 0; i < cards.length; i += o.perPage) pages.push(h('section.sheet.cue-page', { class: o.perPage === 4 ? 'four' : 'two' }, cards.slice(i, i + o.perPage)));
     printPages(pages);
   } }, 'Print')]);
  redraw();
}
function cueCard(p, n, of, round) {
  const st = settings();
  return h('div.cue-card',
    h('div.cue-head', h('span.cue-kicker', [eventName(), st.name, round].filter(Boolean).join(' · ')), h('span.cue-count', `${n} of ${of}`)),
    h('div.cue-who', h('span.cue-num', '#' + (p.number || '?')), h('span.cue-name', p.name || '')),
    p.character || p.series || p.division ? h('div.cue-sub', [p.character, p.series ? `(${p.series})` : '', p.division ? ' · ' + p.division : ''].filter(Boolean).join(' ')) : null,
    h('div.cue-h', 'Say it'),
    p.pronunciation ? h('div.cue-say', p.pronunciation) : h('div.cue-lines.one', h('div')),
    h('div.cue-h', 'Intro'),
    p.intro ? h('div.cue-intro', { class: p.intro.length > 420 ? 'long' : '' }, p.intro) : h('div.cue-lines', h('div'), h('div'), h('div')));
}
// Does a card fit in half a page? Measured off-screen at paper size (lots of criteria or quick notes may not).
function cardsFitTwo(card) {
  if (!card) return true;
  const probe = h('div', { style: { position: 'fixed', left: '-10000px', top: '0', width: '196mm' } });
  const c = card.cloneNode(true);
  probe.append(c); document.body.append(probe);
  const fits = c.scrollHeight <= c.clientHeight + 1;
  probe.remove();
  return fits;
}
// Two cards per sheet of paper (or one, when cards are long).
function paperCardPages(cards, perPage) {
  const pages = [];
  for (let i = 0; i < cards.length; i += perPage) pages.push(h('section.sheet.pc-page', { class: perPage === 1 ? 'one' : '' }, cards.slice(i, i + perPage)));
  return pages;
}
function paperSheet(list, blanks, j, crits, roundName) {
  const W = WORDS();
  const row = p => h('tr', h('td.mono', p ? p.number || '' : ''), h('td', p ? (p.title || p.name || '') : ''), h('td', p ? (p.title ? p.name || '' : p.character || '') : ''),
    heatsOn() && !roundName ? h('td.c', p?.heat || '') : null, crits.map(() => h('td.pc-cell')), h('td.pc-cell'), h('td.pc-notes-cell'));
  return h('section.sheet.pc-sheet',
    paperHead(j, roundName),
    h('table.pc-table',
      h('thead', h('tr', h('th', '#'), h('th', W.One), h('th', isMakers() ? 'Maker' : 'Character'), heatsOn() && !roundName ? h('th', 'Heat') : null,
        crits.map(c => h('th.c', c.name, h('div.pc-max', `/ ${c.max}${(c.weight ?? 1) !== 1 ? ` ×${c.weight}` : ''}`))), h('th.c', 'Total', h('div.pc-max', `/ ${maxTotal(crits)}`)), h('th', 'Notes'))),
      h('tbody', list.map(row), Array.from({ length: blanks }, () => row(null)))),
    h('div.pc-sign', 'Signed: ', h('span.pc-line.w40'), '   Date: ', h('span.pc-line.w20')));
}

// ============================================================ contestant feedback
// What a contestant gets: per round, the average total, the average per category, the quick notes the judges ticked
// (most-ticked first) and, if the lead allows, the judges' written comments. Never which judge gave what.
// The server works this out the same way for emails and the contestant's private page.
function feedbackFor(p, { comments = settings().feedback?.comments !== false } = {}) {
  const crits = criteria();
  const order = quickNotes();
  const out = [];
  for (const round of [null]) { // main round only, as on the server: finals feedback would reveal who made the finals
    const all = Object.values(S.data.scores).filter(s => s.participantId === p.id && !s.deleted && s.submitted && roundOf(s) === round && crits.some(k => s.values?.[k.id] != null));
    const scs = all.filter(countsScore); // averages: judges only; notes and comments: guest judges' too
    if (!scs.length) continue;
    const avg = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    const tally = new Map();
    for (const s of all) for (const t of s.tags || []) tally.set(t, (tally.get(t) || 0) + 1);
    out.push({
      round: round || 'main', total: avg(scs.map(s => scoreTotal(s, crits).total)), max: maxTotal(crits),
      categories: crits.map(k => ({ name: k.name, avg: avg(scs.map(s => s.values?.[k.id]).filter(v => v != null)), max: k.max })),
      notes: [...tally.entries()].sort((a, b) => b[1] - a[1] || (order.indexOf(a[0]) + 1 || 999) - (order.indexOf(b[0]) + 1 || 999) || a[0].localeCompare(b[0])).map(([t]) => t),
      comments: comments ? all.map(s => String(s.comment || '').trim()).filter(Boolean).sort((a, b) => a.localeCompare(b)) : [],
    });
  }
  return out;
}
const f1 = n => n == null ? '–' : (Math.round(n * 10) / 10).toString();
// The feedback itself, for a sheet or the contestant's page. rounds: from feedbackFor (or the server).
function feedbackBody(rounds, heats) {
  return rounds.map(r => h('div.fb-round',
    heats ? h('h3.fb-round-name', r.round === 'final' ? 'Finals' : 'Heats') : null,
    h('div.fb-total', h('span.fb-total-n', f1(r.total)), h('span.fb-total-of', ` out of ${f1(r.max)}`), h('div.fb-total-l', 'Average score')),
    h('table.fb-cats', h('tbody', r.categories.map(k => h('tr',
      h('td', k.name),
      h('td.fb-bar', h('span', { style: { width: k.avg != null && k.max ? Math.max(2, Math.round(k.avg / k.max * 100)) + '%' : '0' } })),
      h('td.r', h('b', f1(k.avg)), ` / ${k.max}`))))),
    r.notes.length ? h('div.fb-sec', h('div.fb-h', 'What the judges noticed'), h('div.fb-notes', r.notes.map(t => h('span.fb-note', t)))) : null,
    r.comments.length ? h('div.fb-sec', h('div.fb-h', 'Judges\' comments'), r.comments.map(t => h('p.fb-comment', t))) : null));
}
function feedbackSheet(p) {
  const st = settings();
  const ev = eventName();
  return h('section.sheet.fb-sheet',
    h('div.fb-top', h('div', h('div.fb-kicker', [ev, st.name].filter(Boolean).join(' · ')), h('h1', 'Judges\' feedback'))),
    h('div.fb-who', h('b', p.title || p.name || ''), h('span', p.title ? (p.name ? ' by ' + p.name : '') : (p.character ? ' as ' + p.character : ''), p.series && !p.title ? ` (${p.series})` : '')),
    feedbackBody(feedbackFor(p), false),
    h('p.fb-foot', 'Scores are averaged across all judges. Thank you for entering!'));
}
function feedbackPanel() {
  const st = settings();
  const fb = st.feedback || {};
  const scored = participants().filter(p => !isOut(p) && !isHeld(p) && feedbackFor(p, { comments: false }).length).sort(byNum);
  const withEmail = scored.filter(p => p.email);
  const unsent = withEmail.filter(p => !p.feedbackSentAt);
  const set = patch => mutate('contests', curId(), { feedback: { released: !!fb.released, comments: fb.comments !== false, ...patch } });
  const sendAll = async again => {
    const list = again ? withEmail : unsent;
    if (!list.length) return;
    if (!confirm(`Email feedback to ${list.length} ${list.length === 1 ? 'contestant' : 'contestants'}? Each gets only their own scores${fb.comments !== false ? ' and comments' : ''}.`)) return;
    let sent = 0, failed = 0, rest = 1, guard = 0;
    toast('Sending feedback…');
    try {
      while (rest > 0 && guard++ < 100) {
        const r = await api('/api/feedback/email', { contestId: curId(), again, ids: again ? list.map(p => p.id) : undefined }, { token: S.account.token, timeout: 60000 });
        sent += r.sent; failed += r.failed; rest = r.remaining;
        if (again) { list.splice(0, list.length, ...list.slice(r.sent + r.failed)); if (!list.length) rest = 0; }
      }
      toast(`Feedback emailed to ${sent}${failed ? `. ${failed} couldn't be sent (see the audit log).` : '.'}`, failed ? 'warn' : 'ok');
    } catch (e) { toast((sent ? `Sent ${sent}, then: ` : '') + e.message, 'bad'); }
    sync();
  };
  return h('div.panel.stack.no-print.feedback-panel',
    h('h3', 'Contestant feedback'),
    h('p.small.muted', 'Each contestant gets their average score, their average for each category and the quick notes the judges ticked. It never says which judge gave what. Only submitted score sheets count.'),
    h('div', h('label.check', h('input', { type: 'checkbox', checked: fb.comments !== false, onchange: e => set({ comments: e.target.checked }) }), 'Include the judges\' written comments (without names)')),
    h('div', h('label.check', h('input', { type: 'checkbox', checked: !!fb.released, onchange: e => set({ released: e.target.checked }) }), 'Show feedback to contestants (when they sign in, and on their private sign-up page)')),
    h('div.row',
      h('button.btn', { disabled: !scored.length, onclick: () => printPages(scored.map(feedbackSheet)) }, `Print feedback sheets (${scored.length})`),
      S.emailOn ? h('button.btn', { disabled: !unsent.length || S.net !== 'online', onclick: () => sendAll(false) }, unsent.length ? `Email feedback (${unsent.length} not sent yet)` : 'Feedback emailed to everyone') : null,
      S.emailOn && withEmail.length > unsent.length ? h('button.btn.ghost', { disabled: S.net !== 'online', onclick: () => sendAll(true) }, 'Send again to everyone') : null),
    S.emailOn ? h('p.small.muted', `${withEmail.length} of ${scored.length} scored ${scored.length === 1 ? 'entry has' : 'entries have'} an email address.`) : null);
}
// Heats: the top N across all heats combined, as the lead confirms them. Finals start from zero.
function finalistsPanel(rows, judgeCount) {
  const st = settings();
  const N = st.finalists || 3;
  const ranked = rows.filter(r => r.avg != null).sort((a, b) => b.avg - a.avg || byNum(a.p, b.p));
  const top = ranked.slice(0, N);
  const cut = top.length === N ? top[N - 1].avg : null;
  const tied = cut != null ? ranked.slice(N).filter(r => Math.abs(r.avg - cut) < 1e-9) : [];
  const current = participants().filter(p => p.finalist);
  const matches = current.length === top.length && top.every(r => r.p.finalist);
  const waiting = rows.filter(r => r.p.checkedIn && r.n < judgeCount).length;
  const confirm = () => {
    if (!top.length) return;
    if (current.length && !window.confirm(`Replace the current finalists with the top ${top.length}?`)) return;
    for (const p of participants()) {
      const i = top.findIndex(r => r.p.id === p.id);
      if (i >= 0) mutate('participants', p.id, { finalist: true, status: 'checked_in', checkedIn: true, finalOrder: top.length - i }); // lowest qualifier walks first
      else if (p.finalist) mutate('participants', p.id, { finalist: false });
    }
    toast(`${top.length} finalist${top.length === 1 ? '' : 's'} confirmed. Judges can now pick Finals.`, 'ok');
  };
  return h('div.panel.accent.finalists',
    h('div.row.between', h('div', h('span.kicker', 'Finals'), h('h3', { style: { margin: '.2rem 0' } }, `Top ${N} across all heats go to the finals`)),
      manages() ? h('button.btn.primary', { disabled: !top.length || matches, onclick: confirm }, matches ? 'Finalists confirmed' : `Confirm top ${top.length || N} as finalists`) : null),
    top.length ? h('div.list', top.map((r, i) => h('div.item', h('div.num', i + 1), h('div.who', h('div.n', partLabel(r.p)), h('div.c', partSub(r.p))),
      h('span.badge', fmt1(r.avg)), r.p.finalist ? h('span.badge.submitted', 'finalist') : null))) : h('p.muted', 'No heat scores yet.'),
    tied.length ? h('div.banner.warn', h('span.tag', 'Tie'), h('span.grow', `${tied.map(r => partLabel(r.p)).join(', ')} ${tied.length === 1 ? 'is' : 'are'} tied with the last finalist spot. Use the Final column below to choose who goes through.`)) : null,
    waiting ? h('p.small.muted', `${waiting} checked-in ${waiting === 1 ? 'entry is' : 'entries are'} still missing scores from some judges, so this list can still change.`) : null,
    current.length && !matches ? h('p.small.muted', `Current finalists: ${current.map(partLabel).join(', ')}.`) : null);
}
function finalistToggle(p) {
  if (!manages()) return p.finalist ? h('span', { title: 'Finalist' }, '★') : null;
  return h('button.btn.sm.ghost.star', { class: p.finalist ? 'on' : '', title: p.finalist ? 'Remove from finals' : 'Send to finals',
    onclick: e => {
      e.stopPropagation();
      if (p.finalist) mutate('participants', p.id, { finalist: false });
      else mutate('participants', p.id, { finalist: true, status: 'checked_in', checkedIn: true, finalOrder: Math.max(0, ...participants().filter(x => x.finalist).map(x => x.finalOrder || 0)) + 1 });
    } }, p.finalist ? '★' : '☆');
}
function podium(rows) {
  const placed = rows.filter(r => r.rank && r.rank <= 3).sort((a, b) => a.rank - b.rank);
  if (!placed.length) return h('div.panel.muted', 'Finals scores show here as judges submit them.');
  const classic = placed.length === 3 && placed.map(r => r.rank).join() === '1,2,3';
  return h('div.podium', { class: classic ? 'classic' : '' }, placed.map(r => h('div.panel.place', { class: 'p' + r.rank },
    h('div.medal', ordinal(r.rank)), h('div.pname', partLabel(r.p)), h('div.small.muted', partSub(r.p)),
    h('div.score', fmt1(r.avg)), r.tie ? h('span.badge.tie', 'tie') : null)));
}

function exportResults(crits) {
  const W = WORDS();
  const who = isMakers() ? ['Entry', 'Maker', 'Materials'] : ['Name', 'Character', 'Series'];
  const whoOf = p => isMakers() ? [p.title, p.name, p.materials] : [p.name, p.character, p.series];
  const H = heatsOn();
  const lines = [[H ? 'Round' : W.division, 'Rank', 'Tie', 'Number', ...who, ...(H ? ['Heat', W.division, 'Finalist'] : []), 'Judges', ...crits.map(c => c.name + ' (avg)'), 'Average total', 'Quick notes'].map(csvCell).join(',')];
  for (const round of H ? [null, 'final'] : [null]) {
    const { byDiv } = computeResults(ui.includeDrafts, round);
    for (const [div, list] of Object.entries(byDiv)) for (const r of list) {
      lines.push([div, r.rank ?? '', r.tie ? 'yes' : '', r.p.number, ...whoOf(r.p), ...(H ? [r.p.heat || '', r.p.division || '', r.p.finalist ? 'yes' : ''] : []), r.n, ...crits.map(c => r.critAvg[c.id] == null ? '' : r.critAvg[c.id].toFixed(2)), r.avg == null ? '' : r.avg.toFixed(2), tallyText(noteTally(r.scores))].map(csvCell).join(','));
    }
  }
  // Second section: raw score sheets (comments are not sent to view-only accounts)
  lines.push('', [...(H ? ['Round'] : []), 'Number', who[0], 'Judge', 'Counts', 'Submitted', ...crits.map(c => c.name), 'Total', 'Quick notes', 'Comment'].map(csvCell).join(','));
  for (const s of Object.values(S.data.scores).filter(x => !x.deleted && inCur(x))) {
    const p = S.data.participants[s.participantId]; if (!p || p.deleted) continue;
    lines.push([...(H ? [s.round === 'final' ? 'Finals' : (p.heat ? 'Heat ' + p.heat : 'Heats')] : []), p.number, p.title || p.name, userName(s.judgeId), countsScore(s) ? 'yes' : 'no (guest judge)', s.submitted ? 'yes' : 'no', ...crits.map(c => s.values?.[c.id] ?? ''), scoreTotal(s, crits).total, (s.tags || []).join('; '), s.comment || ''].map(csvCell).join(','));
  }
  const slug = settings().name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'results';
  download(`${slug}-results-${new Date().toISOString().slice(0, 10)}.csv`, lines.join('\n'));
}

// ============================================================ score review & adjust (admin)
function viewReview(pid) {
  const list = participants().filter(p => p.checkedIn || p.status === 'done' || Object.values(S.data.scores).some(s => s.participantId === p.id)).sort(byNum);
  const p = S.data.participants[pid] || null;
  const search = h('input', { type: 'search', placeholder: `Find ${WORDS().one}…`, oninput: e => { const q = e.target.value.toLowerCase(); listEl.querySelectorAll('.item').forEach(it => it.classList.toggle('hidden', !it.textContent.toLowerCase().includes(q))); } });
  const listEl = h('div.list', list.map(x => {
    const n = Object.values(S.data.scores).filter(s => s.participantId === x.id && s.submitted && !s.deleted).length;
    return h('div.item', { class: x.id === pid ? 'sel' : '', onclick: () => { location.hash = '#/review/' + x.id; } },
      h('div.num', x.number || '–'), h('div.who', h('div.n', x.title || x.name), h('div.c', partSub(x))), h('span.badge', n === 1 ? '1 sheet' : n + ' sheets'));
  }));
  return h('div.grid.cols-2',
    h('div.panel.stack', h('h3', WORDS().Many), search, listEl),
    p && inCur(p) ? reviewDetail(p) : h('div.panel.muted', `Select ${isMakers() ? 'an entry' : 'a contestant'} to see every judge's sheet.`));
}

function reviewDetail(p) {
  const crits = criteria();
  const js = judges();
  const round = heatsOn() && p.finalist && ui.reviewRound === 'final' ? 'final' : null;
  const sid = j => p.id + '__' + j.id + (round === 'final' ? '__final' : '');
  const scoreFor = j => S.data.scores[sid(j)];
  const extra = Object.values(S.data.scores).filter(s => s.participantId === p.id && roundOf(s) === round && !js.some(j => j.id === s.judgeId)).map(s => ({ id: s.judgeId, displayName: userName(s.judgeId) }));
  const rowsJ = [...js, ...extra];
  const history = Object.values(S.data.audit).filter(a => a.participantId === p.id || a.target === p.id).sort((a, b) => b.ts - a.ts);

  return h('div.stack',
    h('div.panel',
      h('div.row.between', h('div', h('h2', { style: { margin: 0 } }, partLabel(p)), h('div.muted', partSub(p))),
        h('div.row', manages() && feedbackFor(p, { comments: false }).length ? h('button.btn.sm', { onclick: () => printPages([feedbackSheet(p)]) }, 'Print feedback') : null,
          h('span.badge', { class: p.status }, (p.status || '').replace('_', ' ')))),
      photoStrip(p),
      heatsOn() && p.finalist ? h('div.round-pick', { style: { marginTop: '1rem' } }, [[null, p.heat ? heatLabel(p.heat) : 'Heat'], ['final', 'Finals']].map(([k, label]) =>
        h('button', { type: 'button', class: round === k ? 'on' : '', onclick: () => { ui.reviewRound = k; render(); } }, label))) : null,
      h('div.table-wrap', { style: { marginTop: '1rem' } }, h('table',
        h('thead', h('tr', h('th', 'Judge'), crits.map(c => h('th.r', c.name.split(/[ /]/)[0])), h('th.r', 'Total'), h('th', 'Status'), h('th', ''))),
        h('tbody', rowsJ.map(j => {
          const s = scoreFor(j); const live = s && !s.deleted ? s : null;
          return h('tr',
            h('td', j.displayName, j.active === false ? h('span.muted.small', ' (inactive)') : null,
              (live ? !countsScore(live) : isGuestJudge(S.data.users[j.id])) ? h('span.badge.guest', { style: { marginLeft: '6px' }, title: 'Guest judge: shown here, not counted in results' }, 'guest') : null),
            crits.map(c => h('td.r', live?.values?.[c.id] ?? h('span.muted', '–'))),
            h('td.r', h('b', live ? fmt1(scoreTotal(live, crits).total) : '–')),
            h('td', live ? h('span.badge', { class: live.submitted ? 'submitted' : 'draft' }, live.submitted ? 'submitted' : 'draft') : h('span.muted.small', s?.deleted ? 'cleared' : 'not scored'),
              s && s.updatedBy && s.updatedBy !== j.id ? h('div.small.muted', 'edited by ' + userName(s.updatedBy)) : null),
            h('td', h('button.btn.sm', { onclick: () => editScore(p, j, s, round) }, live ? 'Adjust' : 'Enter')));
        })))),
      (() => {
        const live = rowsJ.map(scoreFor).filter(s => s && !s.deleted);
        const tally = noteTally(live);
        if (!tally.length) return null;
        return h('div', { style: { marginTop: '1rem' } }, h('h3', 'Quick notes'),
          h('div.note-tally', tally.map(([tag, n]) => h('span.qtag', { title: live.filter(s => (s.tags || []).includes(tag)).map(s => userName(s.judgeId)).join(', ') }, tag, h('b', ` ${n}/${live.length}`)))),
          h('p.small.muted', 'Count = how many judges ticked it. Hover or long-press a note to see who.'));
      })(),
      rowsJ.some(j => scoreFor(j)?.comment) ? h('div', { style: { marginTop: '1rem' } }, h('h3', 'Judge comments'),
        rowsJ.filter(j => scoreFor(j)?.comment).map(j => h('p', h('b', j.displayName + ': '), scoreFor(j).comment))) : null),
    h('div.panel', h('h3', 'History'), history.length ? h('div.list', history.map(a => h('div.small', h('span.muted', fmtTime(a.ts) + ' · '), describeAudit(a)))) : h('p.muted.small', 'No changes recorded.')));
}

function editScore(p, j, s, round = null) {
  const sid = p.id + '__' + j.id + (round === 'final' ? '__final' : '');
  const crits = criteria();
  const inputs = {};
  const reason = h('textarea', { rows: 2, placeholder: 'Why is this being changed? (required — kept in the audit log)' });
  const submitted = h('input', { type: 'checkbox', checked: s ? !!s.submitted : true });
  // The judge's quick notes and comment, editable too (e.g. tidying feedback before it's released).
  const live = s && !s.deleted ? s : null;
  const oldTags = live?.tags || [], oldComment = live?.comment || '';
  const tags = new Set(oldTags);
  const noteList = [...quickNotes(), ...oldTags.filter(t => !quickNotes().includes(t))];
  const chips = h('div.chips');
  const drawChips = () => chips.replaceChildren(...noteList.map(t => h('button.chip.qn', {
    type: 'button', class: tags.has(t) ? 'on' : '', 'aria-pressed': tags.has(t) ? 'true' : 'false',
    onclick: () => { tags.has(t) ? tags.delete(t) : tags.add(t); drawChips(); } }, tags.has(t) ? '✓ ' : '', t)));
  drawChips();
  const comment = h('textarea', { rows: 3, maxlength: 2000, value: oldComment, placeholder: 'No comment' });
  comment.value = oldComment;
  const close = openModal(`${j.displayName} → ${partLabel(p)}`, h('div.stack',
    h('div.form-grid', crits.map(c => h('label.field', h('span', `${c.name} (0–${c.max})`),
      inputs[c.id] = h('input', { type: 'number', min: 0, max: c.max, step: 0.5, value: s && !s.deleted ? (s.values?.[c.id] ?? '') : '' })))),
    h('label.check', submitted, 'Counts as submitted'),
    noteList.length ? h('div.quicknotes', h('div.head', h('b', 'Quick notes')), chips) : null,
    h('label.field', h('span', 'Comment'), comment),
    reason),
  [
    s && !s.deleted ? h('button.btn.danger', {
      onclick: () => {
        if (!reason.value.trim()) { toast('Enter a reason first', 'bad'); return; }
        if (!confirm('Clear this judge\'s sheet for this contestant?')) return;
        mutate('scores', sid, { deleted: true, reason: reason.value.trim() }); close();
      },
    }, 'Clear sheet') : null,
    h('button.btn.ghost', { onclick: () => close() }, 'Cancel'),
    h('button.btn.primary', {
      onclick: () => {
        if (!reason.value.trim()) { toast('Enter a reason for the change', 'bad'); reason.focus(); return; }
        const values = {};
        for (const c of crits) { const v = inputs[c.id].value; values[c.id] = v === '' ? null : Math.max(0, Math.min(c.max, Number(v))); }
        // Notes and comment are sent only if they were changed here, so nothing else on the sheet is touched.
        const newTags = noteList.filter(t => tags.has(t)), extra = {};
        if (newTags.join('\n') !== oldTags.join('\n') && !(newTags.length === oldTags.length && newTags.every(t => oldTags.includes(t)))) extra.tags = newTags;
        if (comment.value.trim() !== oldComment.trim()) extra.comment = comment.value.trim();
        mutate('scores', sid, { values, submitted: submitted.checked, deleted: false, ...extra, reason: reason.value.trim(), ...(round === 'final' ? { round: 'final', participantId: p.id, judgeId: j.id } : {}) });
        toast('Score updated', 'ok'); close();
      },
    }, 'Save change'),
  ]);
}

// ============================================================ audit log (admin, contest lead)
function describeAudit(a) {
  const p = S.data.participants[a.participantId || a.target];
  const pl = p ? partLabel(p) : (a.label || '');
  const crits = Object.values(S.data.criteria).filter(c => c.contestId === (a.contestId || curId()) && !c.deleted).sort((x, y) => (x.order ?? 0) - (y.order ?? 0));
  const vals = v => v ? crits.map(c => `${c.name.split(/[ /]/)[0]} ${v[c.id] ?? '–'}`).join(', ') : '';
  const kv2 = o => Object.entries(o || {}).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('/') : v}`).join(', ');
  switch (a.action) {
    case 'score.edit': return h('span', h('b', a.username), ` changed ${userName(a.judgeId)}'s score for ${pl}`, a.reason ? h('span', ' — “', h('i', a.reason), '”') : '',
      h('div.muted', 'before: ', vals(a.before?.values) || 'none', ' → after: ', vals(a.after?.values), a.after?.submitted === false ? ' (not submitted)' : ''),
      a.before && (a.before.tags || []).join(', ') !== (a.after?.tags || []).join(', ') ? h('div.muted', 'quick notes: ', (a.before.tags || []).join(', ') || 'none', ' → ', (a.after?.tags || []).join(', ') || 'none') : null,
      a.before && (a.before.comment || '') !== (a.after?.comment || '') ? h('div.muted', 'comment: “', a.before.comment || '', '” → “', a.after?.comment || '', '”') : null);
    case 'score.submit': return h('span', h('b', a.username), ` submitted a score for ${pl}`);
    case 'participant.checkin': return h('span', h('b', a.username), ` checked in ${a.label}`);
    case 'participant.signup': return h('span', h('b', 'Online sign-up: '), a.label);
    case 'participant.waitlist': return h('span', h('b', a.username), ` put ${a.label} on the waitlist`);
    case 'participant.approve': return h('span', h('b', a.username), ` approved the sign-up for ${a.label}`);
    case 'participant.decline': return h('span', h('b', a.username), ` declined the sign-up for ${a.label}`);
    case 'email.failed': return h('span', h('b', { style: { color: 'var(--bad)' } }, 'Email not sent: '), a.label);
    case 'user.forgot': return h('span', h('b', a.label), ' asked for a password reset email');
    case 'participant.withdraw': return h('span', h('b', 'Online: '), a.label);
    case 'participant.checkout': return h('span', h('b', a.username), ` undid check-in for ${a.label}`);
    case 'participant.delete': return h('span', h('b', a.username), ` deleted ${a.label}`);
    case 'event.create': return h('span', h('b', a.username), ` created the event ${a.label}`);
    case 'event.update': return h('span', h('b', a.username), ` changed the event ${a.label}`);
    case 'data.import': return h('span', h('b', a.username), ` ${a.label}`);
    case 'participant.finalist': return h('span', h('b', a.username), ` sent ${a.label} to the finals`);
    case 'participant.unfinalist': return h('span', h('b', a.username), ` removed ${a.label} from the finals`);
    case 'settings.update': return h('span', h('b', a.username), ' changed the event name: ', kv2(a.after));
    case 'contest.create': return h('span', h('b', a.username), ` created contest ${a.label}`);
    case 'contests.update': return h('span', h('b', a.username), ' changed contest settings: ', kv2(a.after));
    case 'criteria.update': return h('span', h('b', a.username), ` changed criterion ${S.data.criteria[a.target]?.name || a.target}`);
    case 'user.create': return h('span', h('b', a.username), ` created account ${a.label}`);
    case 'access.update': return h('span', h('b', a.username), ` changed access: ${a.label}`);
    case 'user.update': return h('span', h('b', a.username), ` updated account ${a.label}`);
    case 'user.password': return h('span', h('b', a.username), ' changed their password');
    case 'user.support': return h('span', h('b', 'Spotlight support'), ' opened this organization', a.label?.match(/\((.+)\)/) ? ` (${a.label.match(/\((.+)\)/)[1]})` : '');
    case 'user.reset': return h('span', h('b', 'Spotlight support'), ` reset the password for ${String(a.label || '').replace(/ \(by Spotlight support\)$/, '')}`);
    case 'data.restore': return h('span', h('b', a.username), ' ', a.label);
    default: return h('span', h('b', a.username), ' ', a.action, ' ', a.label || '');
  }
}
function viewAudit() {
  // This contest's entries; admins also see account changes (no contest attached).
  const all = Object.values(S.data.audit).filter(a => a.contestId === curId() || (isAdmin() && !a.contestId)).sort((a, b) => b.ts - a.ts);
  const listEl = h('div.list');
  const draw = () => {
    const q = ui.auditQ.toLowerCase();
    const items = all.map(a => ({ a, node: h('div.item', { style: { cursor: 'default', alignItems: 'flex-start' } }, h('div.small.muted', { style: { minWidth: '110px' } }, fmtTime(a.ts)), h('div.who.small', describeAudit(a))) }))
      .filter(x => !q || x.node.textContent.toLowerCase().includes(q)).slice(0, 500);
    listEl.replaceChildren(...(items.length ? items.map(x => x.node) : [h('p.muted', 'Nothing logged yet.')]));
  };
  draw();
  return h('div.panel.stack', h('div.row.between', h('h3', 'Audit log'), h('span.muted.small', all.length + ' entries')),
    h('input', { type: 'search', placeholder: 'Filter (name, judge, action)…', value: ui.auditQ, oninput: e => { ui.auditQ = e.target.value; draw(); } }), listEl);
}

// ============================================================ contest setup (admin, contest lead)
const TYPE_INFO = {
  cosplay: { label: 'Cosplay', hint: 'Stage walk with timer and confidence monitor' },
  makers: { label: 'Makers', hint: 'Judged at tables; no stage or timer' },
};
const DEFAULT_DIVISIONS = { cosplay: ['Novice', 'Journeyman', 'Master'], makers: ['Props', 'Armor', 'Wearables', 'Other'] };

function viewSetup() {
  const st = settings();
  const W = WORDS();
  const cid = curId();
  const ed = ui.eventDraft;
  const keep = k => e => { ed[k] = e.target.value; };
  const name = h('input', { type: 'text', value: ed.name ?? (st.name || ''), oninput: keep('name') });
  const type = h('select', { onchange: keep('type'), disabled: !isEventAdmin(st.eventId) }, Object.entries(TYPE_INFO).map(([k, v]) => h('option', { value: k, selected: (ed.type ?? st.type) === k }, `${v.label} — ${v.hint}`)));
  const secs = h('input', { type: 'number', min: 5, value: ed.secs ?? st.stageSeconds, oninput: keep('secs') });
  const warn = h('input', { type: 'number', min: 0, value: ed.warn ?? st.warnSeconds, oninput: keep('warn') });
  const divs = h('input', { type: 'text', value: ed.divs ?? (st.divisions || []).join(', '), oninput: keep('divs') });
  const notes = h('textarea', { rows: 6, placeholder: 'One per line, e.g. Exceptional electronics', oninput: keep('notes') }, ed.notes ?? (st.quickNotes || []).join('\n'));
  const heats = h('input', { type: 'number', min: 0, max: 12, value: ed.heats ?? (st.heats || 0), oninput: keep('heats') });
  const finalists = h('input', { type: 'number', min: 1, max: 50, value: ed.finalists ?? (st.finalists || 3), oninput: keep('finalists') });
  const hsize = h('input', { type: 'number', min: 1, max: 500, value: ed.hsize ?? (st.heatSize ?? 14), oninput: keep('hsize') });
  const walks = h('input', { type: 'number', min: 0, max: 100, value: ed.walks ?? (st.walkUps ?? 4), oninput: keep('walks') });
  const crits = criteria();
  const online = S.net === 'online';

  return h('div.stack',
    h('div.panel.stack', h('h3', 'Contest'),
      h('div.form-grid',
        h('label.field', h('span', 'Contest name'), name),
        h('label.field', h('span', 'Type' + (isEventAdmin(st.eventId) ? '' : ' (set by an admin)')), type)),
      isMakers() ? null : h('div.form-grid',
        h('label.field', h('span', 'Stage time per contestant (seconds)'), secs),
        h('label.field', h('span', 'Warning when this many seconds remain'), warn)),
      h('label.field', h('span', `${W.divisions} (comma separated)`), divs),
      h('div.form-grid',
        h('label.field', h('span', 'Heats (0 = no heats)'), heats,
          h('span.small.muted', 'Split the first round into heats. Judges pick the heat they are scoring.')),
        h('label.field', h('span', 'Finalists from all heats combined'), finalists,
          h('span.small.muted', 'The top scorers across every heat go to a finals round, scored again from zero.')),
        h('label.field', h('span', 'Max contestants per heat'), hsize,
          h('span.small.muted', 'Places for pre-registered and imported entries.')),
        h('label.field', h('span', 'Extra walk-up slots per heat'), walks,
          h('span.small.muted', 'Kept free for people who sign up on the day. Walk-ups can also use unused regular places.'))),
      h('label.field', h('span', 'Quick notes for judges (one per line)'), notes,
        h('span.small.muted', 'Judges tick these while scoring. Removing one here keeps any ticks already made.')),
      h('div', h('button.btn.primary', {
        onclick: () => {
          const patch = { name: name.value.trim() || st.name, divisions: divs.value.split(',').map(x => x.trim()).filter(Boolean), quickNotes: notes.value.split('\n').map(x => x.trim()).filter(Boolean),
            heats: Math.max(0, Math.min(12, Math.round(Number(heats.value) || 0))), finalists: Math.max(1, Math.min(50, Math.round(Number(finalists.value) || 3))),
            heatSize: Math.max(1, Math.min(500, Math.round(Number(hsize.value) || 14))), walkUps: Math.max(0, Math.min(100, Math.round(Number(walks.value) || 0))) };
          if (patch.heats < (st.heats || 0) && participants().some(p => p.heat > patch.heats) && !confirm(`Some entries are in heats above ${patch.heats}. They will show as "No heat" until you move them. Continue?`)) return;
          if (!isMakers()) Object.assign(patch, { stageSeconds: Number(secs.value) || 90, warnSeconds: Number(warn.value) || 0 });
          if (isEventAdmin(st.eventId) && type.value !== st.type) {
            if (!confirm(`Switch this contest to ${TYPE_INFO[type.value].label}? Existing ${W.many} and scores are kept; the screens and wording change.`)) return;
            patch.type = type.value;
          }
          ui.eventDraft = {};
          mutate('contests', cid, patch);
          toast('Contest settings saved', 'ok');
        },
      }, 'Save contest settings'))),

    h('div.panel.stack', h('h3', 'Judging criteria'),
      h('p.small.muted', 'Each judge scores every criterion from 0 to its max. Weight multiplies that criterion in the total. Changing criteria after judging starts affects every total — lock in before the show.'),
      h('div.table-wrap', h('table.edit-table',
        h('thead', h('tr', h('th', 'Order'), h('th', 'Name'), h('th', 'Description'), h('th', 'Max'), h('th', 'Weight'), h('th', ''))),
        h('tbody', crits.map(c => {
          const upd = (k, conv = x => x) => e => mutate('criteria', c.id, { [k]: conv(e.target.value) });
          return h('tr',
            h('td', { style: { width: '80px' } }, h('input', { type: 'number', value: c.order ?? 0, onchange: upd('order', Number) })),
            h('td', h('input', { type: 'text', value: c.name, onchange: upd('name') })),
            h('td', h('input', { type: 'text', value: c.description || '', onchange: upd('description') })),
            h('td', { style: { width: '90px' } }, h('input', { type: 'number', min: 1, value: c.max, onchange: upd('max', Number) })),
            h('td', { style: { width: '90px' } }, h('input', { type: 'number', min: 0, step: 0.1, value: c.weight ?? 1, onchange: upd('weight', Number) })),
            h('td', h('button.btn.sm.danger', { onclick: () => { if (confirm(`Remove "${c.name}"? Existing scores for it will stop counting.`)) mutate('criteria', c.id, { deleted: true }); } }, 'Remove')));
        })))),
      h('div.row', h('button.btn', { onclick: () => mutate('criteria', newId(), { contestId: cid, name: 'New criterion', description: '', max: 10, weight: 1, order: (crits.at(-1)?.order ?? 0) + 1 }) }, '+ Add criterion'),
        crits.length ? h('button.btn.ghost', { onclick: paperCardsModal, title: 'Print score cards for judges to fill in by hand' }, 'Print paper score cards') : null)),

    accessPanel(cid, online),

    manages() ? signupPanel(cid, online) : null,
    manages() ? contestantLoginsPanel(online) : null,

    h('div.panel.stack', h('h3', `Import ${W.many}`),
      h('p.small.muted', 'Paste rows from a spreadsheet or choose a CSV file. First row must be headers. Recognised columns: ' + (isMakers()
        ? 'number, entry title, maker, category, materials, judge notes, notes, email, phone, contact, checked in.'
        : 'number, name, character, series, division, judge notes, notes, email, phone, contact, music, lighting, intro, pronunciation, checked in.') + ' To add details such as email addresses to entries you already have, choose "Update" below and include a number column.'),
      importBox(),
      h('div', h('button.btn.ghost.sm', { onclick: () => download(isMakers() ? 'makers-entries-template.csv' : 'contestant-template.csv', isMakers()
        ? 'number,entry title,maker,category,materials,judge notes,notes,contact\n1,Mjolnir replica,Sam Lee,Props,"EVA foam, resin, LEDs","Build log in binder",Fragile - table 4,sam@example.com\n'
        : 'number,name,character,series,division,judge notes,notes,contact,music,lighting,intro,pronunciation\n1,Jane Doe,Aloy,Horizon Zero Dawn,Novice,"EVA foam bow, 3D printed focus",Needs ramp,jane@example.com,"Track 3, start 0:42",Warm amber,"From Boston, bringing the Nora huntress to life",JAYN doh\n') }, 'Download CSV template'))),

    afterEventPanel(cid, online));
}

/** Clear personal data (admins, leads) and delete the contest (admins). */
// ---------- Setup → Contestant logins (contest leads and admins)
const contestantSignInUrl = id => `${appBaseUrl()}me${id ? '/' + id : ''}`;
function loginSlips(list) {
  const st = settings(), ev = eventName();
  const slips = list.map(l => {
    const qr = h('div.slip-qr'); qr.innerHTML = qrSvg(contestantSignInUrl(l.loginId), { size: 96, margin: 1 });
    return h('div.slip',
      h('div.slip-main',
        h('div.slip-kicker', [ev, st.name].filter(Boolean).join(' · ')),
        h('div.slip-who', h('b', '#' + (l.number || '?') + ' '), l.title || l.name, l.character ? h('span', ' as ' + l.character) : null),
        h('div.slip-creds', h('div', h('span', 'Contestant ID'), h('b', l.loginId)), h('div', h('span', 'Password'), h('b', l.password))),
        h('div.slip-how', 'Scan the code or go to ', h('b', contestantSignInUrl().replace(/^https?:\/\//, '')), ' to tell the emcee how to say your name, write your intro, and see your feedback after the show.')),
      qr);
  });
  const pages = [];
  for (let i = 0; i < slips.length; i += 8) pages.push(h('section.sheet.slip-page', slips.slice(i, i + 8)));
  printPages(pages);
}
function loginsCsv(list) {
  const head = ['Number', isMakers() ? 'Entry' : 'Name', isMakers() ? 'Maker' : 'Character', 'Email', 'Contestant ID', 'Password', 'Sign-in link'];
  const rows = list.map(l => [l.number, l.title || l.name, l.title ? l.name : l.character, l.email, l.loginId, l.password, contestantSignInUrl(l.loginId)]);
  download(`contestant-logins-${slug(settings().name)}.csv`, [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n') + '\n', 'text/csv');
}
function showNewLogins(list, title) {
  openModal(title, h('div.stack',
    h('p.small.muted', 'These passwords are shown only now. Print the slips or download the list before you close this. (You can always make a new password for someone from their entry.)'),
    h('div.row', h('button.btn.primary', { onclick: () => loginSlips(list) }, `Print slips (${list.length})`), h('button.btn', { onclick: () => loginsCsv(list) }, 'Download CSV')),
    h('div.ct-table', h('table.data', h('thead', h('tr', h('th', '#'), h('th', 'Name'), h('th', 'Contestant ID'), h('th', 'Password'), h('th', ''))),
      h('tbody', list.map(l => h('tr', h('td', l.number), h('td', l.title || l.name), h('td.mono', l.loginId), h('td.mono', l.password), h('td.small.muted', l.emailed ? 'emailed' : ''))))))));
}
async function makeLogins(opts, title) {
  const all = [];
  try {
    for (let guard = 0; guard < 50; guard++) {
      const r = await api('/api/contestants/logins', { contestId: curId(), appBase: appBaseUrl(), ...opts }, { token: S.account.token, timeout: 60000 });
      all.push(...r.logins);
      if (!opts.email || !r.remaining || !r.logins.length) break;
    }
  } catch (e) { toast(e.status ? e.message : 'You need to be online to make logins', 'bad'); }
  sync();
  if (all.length) showNewLogins(all, title);
  else if (opts.resend) toast('Nobody left to email: everyone with an email address has signed in or been emailed already.', 'ok');
  else if (!opts.email) toast('Everyone already has a login. Use New password on someone\'s entry to reset theirs.', 'ok');
  return all;
}
function contestantLoginsPanel(online) {
  const ps = participants().filter(p => !['withdrawn', 'declined'].includes(p.status));
  const have = ps.filter(p => p.loginId).length, missing = ps.filter(p => !p.loginId), missingEmail = missing.filter(p => p.email);
  const signedIn = ps.filter(p => p.ctSignedInAt).length, emailed = ps.filter(p => p.loginEmailedAt).length;
  // People who have a login but haven't used it or been emailed it: email them (with a new password, since passwords aren't kept).
  const toResend = ps.filter(p => p.loginId && p.email && !p.ctSignedInAt && !p.loginEmailedAt);
  const noEmail = ps.filter(p => !p.email).length;
  return h('div.panel.stack',
    h('h3', 'Contestant logins'),
    h('p.small.muted', `Contestants sign in at ${contestantSignInUrl().replace(/^https?:\/\//, '')} with an ID and password${isMakers() ? ' to see their feedback after the show.' : ' to tell the emcee how to say their name, write their intro, and see their feedback after the show.'} People who sign up online get theirs straight away. Feedback is shown once you turn it on in Results.`),
    h('p.small', `${have} of ${ps.length} ${ps.length === 1 ? 'entry has' : 'entries have'} a login.${emailed ? ` ${emailed} emailed.` : ''}${signedIn ? ` ${signedIn} signed in.` : ''}${noEmail ? ` ${noEmail} without an email address.` : ''}`),
    h('div.row',
      S.emailOn && toResend.length ? h('button.btn', { disabled: !online, onclick: () => {
        if (confirm(`Email logins to ${toResend.length} ${toResend.length === 1 ? 'contestant' : 'contestants'} who already have one but haven't signed in?\n\nThey'll each get a new password by email, so any slips you've printed for them stop working. People who have already signed in aren't touched.`)) makeLogins({ email: true, resend: true }, 'Logins emailed');
      } }, `Email logins to ${toResend.length} who haven't signed in`) : null,
      S.emailOn && missingEmail.length ? h('button.btn', { disabled: !online, onclick: () => { if (confirm(`Email logins to ${missingEmail.length} ${missingEmail.length === 1 ? 'contestant' : 'contestants'} who have an email address?`)) makeLogins({ email: true }, 'Logins emailed'); } }, `Email logins (${missingEmail.length} with an email)`) : null,
      h('button.btn', { disabled: !online || !missing.length, onclick: () => makeLogins({}, 'New contestant logins') }, missing.length ? `Make logins for the rest (${missing.length})` : 'Everyone has a login')),
    !online ? h('p.small.muted', 'You need to be online to make logins.') : null,
    ps.length ? loginTracker(ps) : null);
}
// Who has been emailed and who has signed in, per contestant. Read-only.
function loginTracker(ps) {
  const f = ui.loginFilter || 'all';
  const when = t => t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const groups = { all: ['Everyone', () => true], in: ['Signed in', p => p.ctSignedInAt], out: ['Not signed in', p => !p.ctSignedInAt],
    nosay: ['Missing pronunciation', p => !p.pronunciation], nointro: ['Missing intro', p => !p.intro] };
  const list = ps.filter(groups[f][1]).sort(byNum);
  const tick = (v, label) => v ? h('span.ok-tick', { title: label }, '✓') : h('span.muted', '–');
  const csv = () => download(`contestant-sign-ins-${slug(settings().name)}.csv`, [
    ['Number', 'Name', 'Character', 'Email', 'Contestant ID', 'Login emailed', 'First signed in', 'Pronunciation', 'Intro'],
    ...ps.slice().sort(byNum).map(p => [p.number, p.name, p.character || '', p.email || '', p.loginId || '', when(p.loginEmailedAt), when(p.ctSignedInAt), p.pronunciation || '', p.intro || ''])].map(r => r.map(csvCell).join(',')).join('\n') + '\n', 'text/csv');
  return h('details.login-tracker', { open: !!ui.loginTrackerOpen, ontoggle: e => { ui.loginTrackerOpen = e.target.open; } },
    h('summary', 'Who has signed in'),
    h('div.row.wrap', { style: { margin: '8px 0' } },
      Object.entries(groups).map(([k, [label, fn]]) => h('button.btn.sm', { class: k === f ? 'primary' : 'ghost', onclick: () => { ui.loginFilter = k; render(); } }, `${label} (${ps.filter(fn).length})`)),
      h('button.btn.sm.ghost', { onclick: csv }, 'Download CSV')),
    list.length ? h('div.table-wrap', h('table.data.login-tbl', h('thead', h('tr', h('th', '#'), h('th', 'Name'), h('th', 'Email'), h('th', 'Login emailed'), h('th', 'Signed in'), h('th.c', 'Say it'), h('th.c', 'Intro'))),
      h('tbody', list.map(p => h('tr',
        h('td', p.number || '–'), h('td', p.name, p.character ? h('div.muted.small', p.character) : null),
        h('td.small', p.email || h('span.muted', 'none')),
        h('td.small', p.loginEmailedAt ? when(p.loginEmailedAt) : h('span.muted', p.loginId ? 'not emailed' : 'no login yet')),
        h('td.small', p.ctSignedInAt ? h('b', when(p.ctSignedInAt)) : h('span.muted', 'not yet')),
        h('td.c', tick(p.pronunciation, p.pronunciation)), h('td.c', tick(p.intro, 'Has an intro')))))))
      : h('p.small.muted', 'Nobody in this group.'),
    h('p.small.muted', '"Login emailed" means Spotlight handed the email to the mail service. It can\'t tell whether it reached their inbox or was opened; check spam with anyone who says they didn\'t get it, or reset their password from their entry and give it to them directly.'));
}

// ---------- Setup → Sign-ups (contest leads and admins)
const randKey = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), b => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'[b % 56]).join('');
const toLocalInput = t => { if (!t) return ''; const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
function downloadQrPng(text, name) {
  const m = qrMatrix(text), n = m.length + 8, px = Math.max(8, Math.ceil(1200 / n));
  const cv = document.createElement('canvas'); cv.width = cv.height = n * px;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#000';
  m.forEach((row, y) => row.forEach((v, x) => { if (v) g.fillRect((x + 4) * px, (y + 4) * px, px, px); }));
  cv.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }, 'image/png');
}
function signupPanel(cid, online) {
  const c = S.data.contests[cid];
  const saved = c?.signup;
  if (!saved) return h('div.panel.stack', h('h3', 'Sign-ups'), h('p.small.muted', 'Sign-ups appear here once this device has synced with the server.'));
  const d = (ui.sg ||= {})[cid] ||= JSON.parse(JSON.stringify(saved));
  const dirty = JSON.stringify(d) !== JSON.stringify(saved);
  // Save the form editor's draft…
  const save = (patch, msg) => { Object.assign(d, patch || {}); if (d.enabled && !d.key) d.key = randKey(); mutate('contests', cid, { signup: JSON.parse(JSON.stringify(d)) }); ui.sg[cid] = null; if (msg) toast(msg, 'ok'); };
  // …or change just one setting (open/closed, new link), leaving any unsaved form edits as a draft.
  const quick = (patch, msg) => {
    const next = { ...JSON.parse(JSON.stringify(saved)), ...patch };
    if (next.enabled && !next.key) next.key = randKey();
    mutate('contests', cid, { signup: next });
    if (dirty) Object.assign(d, { enabled: next.enabled, key: next.key }); else ui.sg[cid] = null;
    if (msg) toast(msg, 'ok');
  };
  const link = saved.key ? signupHref(saved.key) : '';
  // Typing only updates the Save button. Redrawing the panel would swap out the box the person taps next.
  const saveBtn = h('button.btn.primary', { disabled: !dirty, onclick: () => save(null, 'Sign-up form saved') }, dirty ? 'Save form & settings' : 'Saved');
  const discardBtn = h('button.btn.ghost', { hidden: !dirty, onclick: () => { ui.sg[cid] = null; render(); } }, 'Discard changes');
  const touch = () => { const dd = JSON.stringify(d) !== JSON.stringify(saved); saveBtn.disabled = !dd; saveBtn.textContent = dd ? 'Save form & settings' : 'Saved'; discardBtn.hidden = !dd; };
  const mine = participants().filter(p => p.source === 'signup');
  const pending = mine.filter(p => p.status === 'pending').length;
  const waitlisted = participants().filter(p => p.status === 'waitlisted').length;
  const qr = h('div.qr-box'); if (link && saved.enabled) qr.innerHTML = qrSvg(link, { size: 168 });
  const STATE = [['required', 'Required'], ['optional', 'Optional'], ['hidden', 'Off']];
  const fieldRow = (f, i) => {
    const custom = /^q_/.test(f.id);
    return h('div.sg-field', { class: f.state === 'hidden' ? 'off' : '' },
      h('input', { type: 'text', value: f.label, 'aria-label': 'Question', oninput: e => { f.label = e.target.value; touch(); } }),
      custom ? h('select', { 'aria-label': 'Answer type', onchange: e => { f.type = e.target.value; render(); } },
        [['text', 'Short answer'], ['long', 'Long answer'], ['choice', 'Choose one'], ['check', 'Tick box']].map(([v, l]) => h('option', { value: v, selected: (f.type || 'text') === v }, l)))
        : h('span.small.muted.sg-kind', f.id === 'photos' ? 'Photos (up to 3)' : f.id === 'division' ? `Pick from ${WORDS().divisions.toLowerCase()}` : 'Built in'),
      h('select', { 'aria-label': 'Required?', onchange: e => { f.state = e.target.value; render(); } }, STATE.map(([v, l]) => h('option', { value: v, selected: f.state === v }, l))),
      custom ? h('button.btn.sm.ghost', { title: 'Remove this question', onclick: () => { d.fields.splice(i, 1); render(); } }, '✕') : h('span'),
      custom && f.type === 'choice' ? h('input.sg-options', { type: 'text', placeholder: 'Choices, separated by commas', value: (f.options || []).join(', '),
        oninput: e => { f.options = e.target.value.split(',').map(x => x.trim()).filter(Boolean); touch(); } }) : null);
  };
  const exportCsv = () => {
    const qs = (saved.fields || []).filter(f => /^q_/.test(f.id));
    const head = ['Number', 'Status', isMakers() ? 'Entry title' : 'Name', isMakers() ? 'Maker' : 'Character', 'Series', WORDS().division, 'Email', 'Phone', 'Heat', ...qs.map(q => q.label), 'Signed up'];
    const rows = mine.sort(byNum).map(p => [p.number, statusWord(p.status), isMakers() ? p.title : p.name, isMakers() ? p.name : p.character, p.series, p.division, p.email, p.phone, p.heat || '',
      ...qs.map(q => { const v = p.answers?.[q.id]; return v === true ? 'yes' : v === false ? 'no' : v || ''; }), p.signupAt ? new Date(p.signupAt).toLocaleString() : '']);
    download(`signups-${slug(c.name)}.csv`, [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n') + '\n', 'text/csv');
  };
  return h('div.panel.stack.signup-panel',
    h('div.row.between', h('h3', 'Sign-ups'),
      h('label.check.switch', h('input', { type: 'checkbox', checked: !!saved.enabled, disabled: !online && !saved.enabled, onchange: e => quick({ enabled: e.target.checked }, e.target.checked ? 'Sign-ups are open' : 'Sign-ups are closed') }),
        saved.enabled ? 'Open' : 'Closed')),
    h('p.small.muted', 'Contestants sign up on their phone with a private link. They go straight into this contest' + (saved.review ? ', waiting for your review in Check-in.' : '.')),
    saved.enabled && link ? h('div.signup-link',
      qr,
      h('div.stack.grow',
        h('div.local-addr', h('code', link), h('button.btn.sm.ghost', { onclick: () => navigator.clipboard?.writeText(link).then(() => toast('Link copied', 'ok'), () => {}) }, 'Copy')),
        h('div.row', h('a.btn.sm', { href: link, target: '_blank', rel: 'noopener' }, 'Open the form ↗'),
          h('button.btn.sm', { onclick: () => downloadQrPng(link, `signup-qr-${slug(c.name)}.png`) }, 'Download QR code'),
          h('button.btn.sm.ghost', { onclick: () => { if (confirm('Make a new link? The current link and QR code stop working straight away.')) quick({ key: randKey() }, 'New link ready. Share the new one.'); } }, 'New link')),
        h('p.small.muted', `${mine.filter(p => !['withdrawn', 'declined'].includes(p.status)).length} signed up online${pending ? `, ${pending} waiting for review` : ''}${waitlisted ? `, ${waitlisted} on the waitlist` : ''}.`,
          mine.length ? h('button.btn.sm.ghost', { style: { marginLeft: '6px' }, onclick: exportCsv }, 'Download sign-ups (CSV)') : null))) : null,
    h('details.sg-settings', { open: !!ui.sgOpen?.[cid], ontoggle: e => { (ui.sgOpen ||= {})[cid] = e.target.open; } },
      h('summary', 'Form & settings'),
      h('div.stack',
        h('label.check', h('input', { type: 'checkbox', checked: d.review, onchange: e => { d.review = e.target.checked; render(); } }), 'Hold sign-ups for review (approve them in Check-in)'),
        h('div.form-grid',
          h('label.field', h('span', 'Close sign-ups at (optional)'), h('input', { type: 'datetime-local', value: toLocalInput(d.closesAt), oninput: e => { d.closesAt = e.target.value ? new Date(e.target.value).getTime() : null; touch(); } })),
          h('label.field', h('span', 'Most sign-ups (optional)'), h('input', { type: 'number', min: 1, value: d.max || '', placeholder: heatsOn() ? 'Heat places limit it already' : 'No limit', oninput: e => { d.max = Number(e.target.value) || null; touch(); } }))),
        h('label.field', h('span', 'Message at the top of the form (optional)'), h('textarea', { rows: 2, placeholder: 'e.g. Pre-judging is Saturday 10am in Hall B. Bring your reference photos.', oninput: e => { d.message = e.target.value; touch(); } }, d.message || '')),
        h('label.field', h('span', 'Rules / photo-release box (optional; they must tick it)'), h('textarea', { rows: 2, placeholder: 'e.g. I have read the contest rules and agree that photos of my entry may be shared.', oninput: e => { d.consent = e.target.value; touch(); } }, d.consent || '')),
        h('b', 'Questions on the form'),
        h('div.sg-fields', d.fields.map(fieldRow)),
        h('div', h('button.btn.sm', { onclick: () => { d.fields.push({ id: 'q_' + randKey().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8), label: 'New question', type: 'text', state: 'optional' }); render(); } }, icon('plus'), 'Add a question')),
        h('div.row', saveBtn, discardBtn))));
}

function afterEventPanel(cid, online) {
  const st = settings();
  const box = (label, on) => { const i = h('input', { type: 'checkbox', checked: on }); return { i, el: h('label.check', i, label) }; };
  const o = { contact: box('Contact details', true), notes: box('Private staff notes', true), photos: box('Reference photos', false), comments: box('Judge comments', false) };
  const ask = verb => prompt(`${verb}\n\nType the contest name to confirm:\n${st.name}`);
  return h('div.panel.stack.danger-zone', h('div.row.between', h('h3', 'After the event'), online ? null : h('span.badge.draft', 'Needs connection')),
    h('p.small.muted', 'Clear personal data once the contest is over. Names, scores and results are kept.'),
    h('div.row', Object.values(o).map(x => x.el)),
    h('div', h('button.btn.warn', {
      disabled: !online,
      onclick: async () => {
        const picked = Object.entries(o).filter(([, x]) => x.i.checked).map(([k]) => k);
        if (!picked.length) { toast('Tick at least one thing to clear', 'bad'); return; }
        const t = ask(`This permanently clears ${picked.join(', ')} from every ${WORDS().one} in "${st.name}".`);
        if (t === null) return;
        try {
          const r = await api(`/api/contests/${encodeURIComponent(cid)}/purge`, { confirm: t, contact: o.contact.i.checked, notes: o.notes.i.checked, photos: o.photos.i.checked, comments: o.comments.i.checked }, { token: S.account.token });
          toast(`Cleared personal data (${r.changed} ${r.changed === 1 ? WORDS().one : WORDS().many} changed)`, 'ok'); sync();
        } catch (e) { toast(e.status ? e.message : 'You need to be online', 'bad'); }
      },
    }, 'Clear personal data…')),
    isAdmin() ? h('div.stack', h('h3', 'Delete contest'),
      h('p.small.muted', `Deletes "${st.name}" and everything in it: ${WORDS().many}, scores, photos, audit log, and everyone's access to it. This can't be undone. To hide a contest but keep its data, use Archive on the Admin page instead.`),
      h('div', h('button.btn.danger', {
        disabled: !online,
        onclick: async () => {
          const t = ask(`Permanently delete "${st.name}" and all of its data?`);
          if (t === null) return;
          try {
            await api(`/api/contests/${encodeURIComponent(cid)}/delete`, { confirm: t }, { token: S.account.token });
            purgeContestLocal(cid);
            toast(`Deleted ${st.name}`, 'ok');
            await sync();
            location.hash = '#/' + home(); render();
          } catch (e) { toast(e.status ? e.message : 'You need to be online', 'bad'); }
        },
      }, 'Delete contest…'))) : null,
    h('p.small.muted', 'The private GitHub repo keeps earlier versions of the data file in its history. The README explains how to remove them from there as well.'));
}

/** Who can see this contest, and as what. Admins manage everyone; leads manage judges, coordinators and viewers. */
function accessPanel(cid, online) {
  const ROLE_NOTE = { lead: 'runs this contest', coordinator: 'check-in & stage', judge: 'scores', guest: 'scores, but they don\'t count', viewer: 'read-only results', tech: 'sound & lighting cues', emcee: 'MC intros' };
  const full = isEventAdmin(S.data.contests[cid]?.eventId); // org admins and this event's admins can manage leads
  const grantable = (full ? ['judge', 'guest', 'coordinator', 'lead', 'viewer', 'tech', 'emcee'] : ['judge', 'guest', 'coordinator', 'viewer', 'tech', 'emcee'])
    .filter(r => !(isMakers() && (r === 'tech' || r === 'emcee'))); // no stage in makers contests
  const everyone = Object.values(S.data.users).sort((a, b) => a.displayName.localeCompare(b.displayName));
  const members = everyone.filter(u => u.role !== 'admin' && (u.contests || {})[cid]);
  // People who work here through a role for the whole event (changed on the Admin page, under the event's crew).
  const viaEvent = everyone.filter(u => u.role !== 'admin' && !(u.contests || {})[cid] && crewRoleIn(u, cid));
  const admins = everyone.filter(u => u.role === 'admin' && u.active);
  const cap = r => { const n = roleName(r); return n[0].toUpperCase() + n.slice(1); };
  const roleSelect = (value, onchange, roles = grantable) => h('select.role-select', { disabled: !online, onchange },
    roles.map(r => h('option', { value: r, selected: value === r }, `${cap(r)} — ${ROLE_NOTE[r]}`)));
  const post = (path, body) => api(`/api/contests/${encodeURIComponent(cid)}/${path}`, body, { token: S.account.token });
  const done = msg => { toast(msg, 'ok'); sync(); };
  const fail = e => { toast(e.status ? e.message : 'You need to be online to change access', 'bad'); render(); };
  const setRole = (u, r) => post('members', { userId: u.id, role: r || null })
    .then(() => done(r ? `${u.displayName}: ${roleName(r)}` : `${u.displayName} removed from ${settings().name}`), fail);

  // ---- add row: existing account, or a brand-new one
  const NEW = '__new__';
  const pick = h('select', { disabled: !online }, h('option', { value: '' }, online ? 'Loading people…' : 'Connect to add people'));
  const pickRole = roleSelect('judge', null);
  const nf = {
    displayName: h('input', { type: 'text', placeholder: 'Display name' }),
    username: h('input', { type: 'text', placeholder: 'username', autocapitalize: 'none', autocomplete: 'off' }),
    password: h('input', { type: 'text', placeholder: 'Temporary password (8+)', autocomplete: 'off' }),
  };
  const newForm = h('div.form-grid.hidden', nf.displayName, nf.username, nf.password);
  pick.addEventListener('change', () => newForm.classList.toggle('hidden', pick.value !== NEW));
  if (online) post('candidates').then(r => {
    pick.replaceChildren(
      h('option', { value: '' }, r.candidates.length ? 'Choose a person…' : 'No one else yet — create a new person'),
      ...r.candidates.map(u => h('option', { value: u.id }, `${u.displayName} (${u.username})`)),
      h('option', { value: NEW }, '＋ New person…'));
  }).catch(() => { pick.replaceChildren(h('option', { value: '' }, 'Couldn\'t load people')); });
  const addBtn = h('button.btn.primary', {
    disabled: !online,
    onclick: async () => {
      if (pick.value === NEW) {
        try {
          await post('accounts', { displayName: nf.displayName.value.trim(), username: nf.username.value.trim(), password: nf.password.value, role: pickRole.value });
          done(`Created ${nf.displayName.value.trim() || nf.username.value.trim()} as ${pickRole.value}. Give them the username and temporary password; they'll choose their own at first sign-in.`);
        } catch (e) { toast(e.status ? e.message : 'You need to be online to add people', 'bad'); }
        return;
      }
      if (!pick.value) { toast('Choose a person first', 'bad'); return; }
      const label = pick.selectedOptions[0].textContent.replace(/ \(.*\)$/, '');
      post('members', { userId: pick.value, role: pickRole.value }).then(() => done(`${label} added as ${pickRole.value}`), fail);
    },
  }, icon('plus'), 'Add');

  const rows = members.map(u => {
    const r = u.contests[cid];
    const locked = !full && r === 'lead'; // leads can't change or remove leads (including themselves)
    return h('div.item.access-row', { style: { cursor: 'default', opacity: u.active ? 1 : .5 } },
      h('div.who', h('div.n', u.displayName, u.id === S.account.user.id ? h('span.badge', { style: { marginLeft: '6px' } }, 'you') : null,
        u.active ? null : h('span.badge.no_show', { style: { marginLeft: '6px' } }, 'disabled')), h('div.c', u.username)),
      locked ? h('span.badge.checked_in', 'Lead — runs this contest') : roleSelect(r, e => setRole(u, e.target.value)),
      locked ? null : h('button.btn.sm.danger', { disabled: !online, onclick: () => { if (confirm(`Remove ${u.displayName} from ${settings().name}? Their scores are kept.`)) setRole(u, null); } }, 'Remove'));
  });

  return h('div.panel.stack', h('div.row.between', h('h3', 'Who has access'), online ? null : h('span.badge.draft', 'Needs connection')),
    h('div.access-add', pick, pickRole, addBtn),
    newForm,
    h('p.small.muted', full
      ? 'Pick an existing account or "New person…". To give someone a role across a whole event, use the event\'s crew on the Admin page.'
      : 'Add judges, coordinators and viewers to this contest, or create a new person. Only admins can add or change leads.'),
    rows.length ? h('div.list', rows) : h('p.muted', viaEvent.length ? 'Nobody has been added to just this contest.' : 'Nobody has been added to this contest yet.'),
    viaEvent.length ? h('div.stack',
      h('h3', `Through ${eventOf(S.data.contests[cid])?.name || 'the event'}`),
      h('p.small.muted', 'These people have a role for the whole event, so they work on every contest in it. ' + (full ? 'Change their event role on the Admin page, or give them a different role for just this contest above.' : 'Event roles are changed by an admin.')),
      h('div.list', viaEvent.map(u => { const er = evRoleOf(u, S.data.contests[cid].eventId); return h('div.item.access-row', { style: { cursor: 'default', opacity: u.active ? 1 : .5 } },
        h('div.who', h('div.n', u.displayName), h('div.c', u.username)),
        h('span.badge', er === 'admin' ? 'Event admin (lead here)' : `${cap(er)} for the event`)); }))) : null,
    admins.length ? h('p.small.muted', `Admins always have full access: ${admins.map(u => u.displayName).join(', ')}.`) : null);
}

const LOCAL_DL = 'https://github.com/jw-networks/contest_judging/releases/download/local-server/';
const LOCAL_BUILDS = [
  ['windows', 'Windows', 'spotlight-local-server-windows.zip'],
  ['mac-arm64', 'Mac with Apple silicon (M1 or newer)', 'spotlight-local-server-mac-arm64.zip'],
  ['mac-x64', 'Mac with Intel', 'spotlight-local-server-mac-x64.zip'],
  ['linux-x64', 'Linux PC', 'spotlight-local-server-linux-x64.zip'],
  ['linux-arm64', 'Raspberry Pi / ARM Linux (64-bit)', 'spotlight-local-server-linux-arm64.zip'],
];
function guessLocalBuild() {
  const ua = navigator.userAgent, plat = navigator.userAgentData?.platform || navigator.platform || '';
  if (/Win/i.test(plat) || /Windows/.test(ua)) return 'windows';
  if (/Mac/i.test(plat) || /Macintosh/.test(ua)) return 'mac-arm64'; // most Macs sold since 2020; Intel is listed too
  if (/Linux/i.test(plat) && /aarch64|arm/i.test(ua + plat)) return 'linux-arm64';
  if (/Linux/i.test(plat)) return 'linux-x64';
  return null;
}

// Running on the local network server (local/server.mjs): where the data lives and the addresses to use.
function localServerPanel(st) {
  const addrs = h('div.stack', h('p.small.muted', 'Looking up this server\'s addresses…'));
  fetch(serverBase() + '/local-info', { cache: 'no-store' }).then(r => r.json()).then(info => addrs.replaceChildren(
    h('p.small.muted', 'Open one of these on every tablet, phone and laptop. They must be on the same Wi-Fi or network as the server computer.'),
    ...(info.addresses?.length ? info.addresses : [location.origin]).map(a => h('div.local-addr', h('code', a), h('button.btn.sm.ghost', { onclick: () => { navigator.clipboard?.writeText(a).then(() => toast('Copied', 'ok'), () => {}); } }, 'Copy')))))
    .catch(() => addrs.replaceChildren(h('p.small.muted', `Devices connect to ${location.origin}`)));
  return h('div.panel.stack', h('h3', 'Local server'),
    h('div.banner.info', h('span.tag', 'Local'), h('span.grow', 'Spotlight is running on a computer on your own network. No internet is needed: every device syncs through that computer.')),
    addrs,
    h('p.small.muted', 'Data is saved on the server computer in its spotlight-data folder, with an automatic backup every few minutes in spotlight-data/backups. Keep the server window open during the event.'),
    st && st.configured ? h('p.small.muted', 'It is also copied to ', h('b', `${st.repo}/${st.path}`), ' on GitHub whenever that computer has internet.') : null,
    !location.protocol.startsWith('https') ? h('p.small.muted', 'Over plain http, browsers don\'t keep an offline copy of the app itself, so keep the app open on each tablet rather than closing it while the server is unreachable. Scores are always saved on the tablet either way.') : null);
}

// Shown on the cloud version: how to run the same thing on a private network.
function localDownloadPanel() {
  const best = guessLocalBuild();
  const link = ([key, label, file], primary) => h('a.btn', { class: primary ? 'primary' : '', href: LOCAL_DL + file, rel: 'noopener' }, primary ? `Download for ${label}` : label);
  const rec = LOCAL_BUILDS.find(b => b[0] === best);
  return h('div.panel.stack', h('h3', 'Run on your own network (optional)'),
    h('p.small.muted', 'For venues with no reliable internet: run Spotlight on a laptop or mini-PC at the event. Every device on the same Wi-Fi syncs through it, including the stage clock and confidence monitor. Use Transfer contests below to take your setup there and bring the results back.'),
    h('ol.small.muted.steps',
      h('li', 'Download the version for the computer that will run the server, and unzip it. Nothing else to install.'),
      h('li', 'Double-click the Start file. Allow network access if asked.'),
      h('li', 'Open the address it shows on every device, and sign in as admin with the password it shows.')),
    rec ? h('div', link(rec, true)) : null,
    h('div.row.wrap.dl-list', LOCAL_BUILDS.filter(b => b !== rec).map(b => link(b, false))),
    h('p.small.muted', 'Already have Node.js 22.13 or newer, or using Docker? ', h('a', { href: LOCAL_DL + 'spotlight-local-server.zip', rel: 'noopener' }, 'Small download without Node.js'), '.'));
}

function githubPanel(online) {
  const body = h('div.stack', h('p.muted.small', online ? 'Checking…' : 'Connect to see the status of the GitHub copy.'));
  const call = (method, payload) => api('/api/admin/github', payload, { method, token: S.account.token });
  const draw = st => {
    const pending = st.lastPushRev == null || st.lastPushRev !== st.rev;
    if (st.local && !st.configured) return body.replaceChildren(localServerPanel(st));
    if (st.managed) {
      title.textContent = 'Data storage';
      return body.replaceChildren(...[
        h('p.small.muted', 'Spotlight keeps your organization\'s data and backs it up automatically, photos included, within about a minute of any change. Every version is kept. If you ever need one back, contact Spotlight support. Use Backup below for a copy of your own, or Transfer contests to move contests to a local server.'),
        h('p', h('b', 'Last automatic backup: '), st.on ? fmtAgo(st.lastPushAt) : 'not set up on this server', st.on && !st.upToDate ? h('span.muted', ' · newer changes are on their way') : null),
        st.lastError && (!st.lastPushAt || st.lastErrorAt > st.lastPushAt) ? h('p.small', { style: { color: 'var(--bad)' } }, 'The last backup attempt failed. It retries automatically; Spotlight support has been notified on the platform screen.') : null,
        st.on ? h('div', h('button.btn.sm', { disabled: !online, onclick: async e => { e.target.disabled = true; try { draw(await call('POST', { action: 'push' })); toast('Backed up', 'ok'); } catch (x) { toast(x.message, 'bad'); e.target.disabled = false; } } }, 'Back up now')) : null].filter(Boolean));
    }
    body.replaceChildren(...[
      st.local ? localServerPanel(st) : null,
      h('p.small.muted', 'The live data is kept by the server and copied to the private GitHub repo ', h('b', `${st.repo}/${st.path}`), ` within about ${st.flushSeconds} seconds of any change.`),
      !st.configured ? h('div.banner.bad', 'The server has no GitHub token or data repo configured, so nothing is being copied to GitHub.') : null,
      h('div.tiles',
        h('div.tile', h('div.v', { style: { fontSize: '1.1rem' } }, st.lastPushAt ? fmtTime(st.lastPushAt) : 'never'), h('div.l', 'Last copied to GitHub')),
        h('div.tile', h('div.v', { style: { fontSize: '1.1rem', color: pending ? 'var(--warn)' : 'var(--ok)' } }, pending ? 'Changes waiting' : 'Up to date'), h('div.l', 'GitHub copy'))),
      st.lastError && (!st.lastPushAt || st.lastErrorAt > st.lastPushAt) ? h('div.banner.bad', h('span.tag', 'Failed'), h('span.grow', st.lastError)) : null,
      h('div.row',
        h('button.btn', { disabled: !st.configured, onclick: async () => { try { draw(await call('POST', { action: 'push' })); toast('Copied to GitHub', 'ok'); } catch (e) { toast(e.message, 'bad'); } } }, 'Copy to GitHub now'),
        h('button.btn.danger', {
          disabled: !st.configured,
          onclick: async () => {
            const t = prompt('This REPLACES all live data with the copy stored in GitHub (use it after editing the file by hand, or to roll back). Everyone stays signed in.\n\nType RESTORE to continue:');
            if (t !== 'RESTORE') return;
            try { draw(await call('POST', { action: 'restore', confirm: 'RESTORE' })); toast('Restored from GitHub', 'ok'); sync({ full: true }); } catch (e) { toast(e.message, 'bad'); }
          },
        }, 'Restore from GitHub…'))].filter(Boolean));
  };
  if (online) call('GET').then(draw).catch(e => body.replaceChildren(h('p.small', { style: { color: 'var(--bad)' } }, e.message)));
  else if (CFG.local) body.replaceChildren(localServerPanel(null));
  const title = h('h3', 'GitHub data copy');
  return CFG.local ? body : h('div.panel.stack', title, body);
}

// ============================================================ public sign-up pages
// #/signup/<key>                         the contest's form (from the lead's link or QR code)
// #/signup/<key>/entry/<entryId>/<token>  the contestant's own page: status, and withdraw
let signupShown = null;
// The app's own address for this organization, e.g. https://x.github.io/app/#/o/acme/ (the server only accepts its own site).
const appBaseUrl = () => `${location.origin}${location.pathname}#/${orgCode() ? 'o/' + orgCode() + '/' : ''}`;
const signupHref = (key, extra = '') => `${location.origin}${location.pathname}#/${orgCode() ? 'o/' + orgCode() + '/' : ''}signup/${key}${extra}`;
function renderSignup(app, [key, sub, entryId, token]) {
  signupShown = location.hash;
  app.dataset.shell = '';
  const body = h('div.stack', h('p.muted', 'Loading…'));
  app.replaceChildren(h('div.signup-page', h('div.logo', h('img', { src: 'icons/icon.svg', alt: '' }), h('span.kicker', APP_NAME)), body));
  const fail = msg => body.replaceChildren(h('div.panel.stack', h('h2', 'Sign-up'), h('p', msg)));
  api('/api/signup/' + encodeURIComponent(key || '')).then(info => {
    const head = h('div.signup-head', info.eventName ? h('span.kicker', info.eventName) : null, h('h1', info.contest.name));
    if (sub === 'entry') return signupEntryPage(body, head, key, entryId, token);
    if (!info.open) return body.replaceChildren(head, h('div.panel.stack', h('p', info.reason), h('p.small.muted', 'Questions? Contact the organizers.')));
    signupForm(body, head, key, info);
  }).catch(e => fail(e.message || 'Could not load this sign-up form. Check your connection and try again.'));
}
function signupForm(body, head, key, info) {
  const inputs = {};
  let files = [];
  const thumbs = h('div.signup-thumbs');
  const req = f => f.state === 'required';
  const label = f => h('span', f.label, req(f) ? h('b.req', ' *') : h('span.muted', ' (optional)'));
  const fields = info.fields.map(f => {
    if (f.type === 'photos') {
      const drawThumbs = () => { thumbs.replaceChildren(...files.map((file, i) => h('div.signup-thumb', h('img', { src: URL.createObjectURL(file), alt: '' }),
        h('button', { type: 'button', 'aria-label': 'Remove photo', onclick: () => { files.splice(i, 1); drawThumbs(); } }, '×')))); pick.hidden = files.length >= info.maxPhotos; };
      const fi = h('input', { type: 'file', accept: 'image/*', multiple: true, onchange: e => { files = [...files, ...e.target.files].slice(0, info.maxPhotos); e.target.value = ''; drawThumbs(); } });
      const pick = h('label.btn', icon('plus'), 'Add photos', fi);
      return h('div.field.signup-photos', label(f), h('p.small.muted', `Up to ${info.maxPhotos} photos of your ${info.contest.type === 'makers' ? 'build' : 'costume or reference art'}.`), thumbs, pick);
    }
    const el = f.type === 'long' ? h('textarea', { rows: 3, maxlength: 2000 })
      : f.type === 'choice' ? h('select', h('option', { value: '' }, 'Choose…'), (f.options || []).map(o => h('option', { value: o }, o)))
      : f.type === 'check' ? h('input', { type: 'checkbox' })
      : h('input', { type: f.type === 'email' ? 'email' : f.id === 'phone' ? 'tel' : 'text', maxlength: 300, autocomplete: { name: 'name', email: 'email', phone: 'tel' }[f.id] || 'off' });
    inputs[f.id] = { f, el };
    return f.type === 'check' ? h('label.check', el, f.label, req(f) ? h('b.req', ' *') : null) : h('label.field', label(f), el);
  });
  const trap = h('input', { type: 'text', name: 'website', tabindex: -1, autocomplete: 'off', 'aria-hidden': 'true' });
  const consent = info.consent ? h('input', { type: 'checkbox' }) : null;
  const err = h('p.err');
  const btn = h('button.btn.primary.big', { type: 'submit' }, 'Sign up');
  const form = h('form.panel.stack', {
    onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      const values = {};
      for (const [id, { f, el }] of Object.entries(inputs)) values[id] = f.type === 'check' ? el.checked : el.value.trim();
      const missing = Object.values(inputs).find(({ f, el }) => req(f) && (f.type === 'check' ? !el.checked : !el.value.trim()));
      if (missing) { err.textContent = `Please fill in “${missing.f.label}”.`; missing.el.focus(); return; }
      if (consent && !consent.checked) { err.textContent = 'Please tick the box to agree to the rules.'; return; }
      btn.disabled = true; btn.textContent = 'Sending…';
      try {
        const r = await api('/api/signup/' + key, { values, consent: consent ? consent.checked : true, website: trap.value, appBase: appBaseUrl() }, { timeout: 20000 });
        let sent = 0;
        for (const file of files) {
          btn.textContent = `Uploading photos… ${sent + 1} of ${files.length}`;
          const blob = await shrinkImage(file).catch(() => file);
          const res = await fetch(serverBase() + `/api/signup/${key}/photo?entry=${encodeURIComponent(r.entry)}&token=${encodeURIComponent(r.token)}`, { method: 'POST', headers: orgHeaders({ 'Content-Type': blob.type || 'image/jpeg' }), body: blob }).catch(() => null);
          if (res?.ok) sent++;
        }
        signupDone(body, head, key, r, files.length - sent);
      } catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Sign up'; }
    },
  },
    info.message ? h('p.signup-msg', info.message) : null,
    ...fields,
    h('div.hp', h('label', 'Leave this empty', trap)),
    consent ? h('label.check.consent', consent, h('span', info.consent, h('b.req', ' *'))) : null,
    err, btn,
    h('p.small.muted', info.review ? 'The organizers review every sign-up. You\'ll see your entry number when you submit.' : 'You\'ll get your entry number when you submit.'));
  body.replaceChildren(head, form);
}
function signupDone(body, head, key, r, photoFails) {
  const link = signupHref(key, `/entry/${r.entry}/${r.token}`);
  body.replaceChildren(head, h('div.panel.stack.signup-done',
    h('div.kicker', r.status === 'pending' ? 'Received — waiting for review' : 'You\'re signed up'),
    r.number ? h('div.big-num', '#' + r.number) : null,
    h('p', r.status === 'pending' ? 'Thanks! The organizers will review your sign-up. Your entry number is above.' : 'Thanks! Your entry number is above. Please check in when you arrive.'),
    r.heat ? h('p', `You're in heat ${r.heat}.`) : null,
    r.loginId ? h('div.ct-creds', h('div', h('span.kicker', 'Contestant ID'), h('b', r.loginId)), h('div', h('span.kicker', 'Password'), h('b', r.password)),
      h('p.small.muted', r.emailed ? 'Also in your email. ' : 'Write these down or take a screenshot. ', 'Sign in with them to tell the emcee how to say your name, write your intro, and see your feedback after the show.')) : null,
    photoFails ? h('p.err', `${photoFails} photo${photoFails === 1 ? '' : 's'} didn't upload. You can bring them on the day.`) : null,
    r.emailed ? h('div.banner', h('span.tag', 'Emailed'), h('span.grow', 'We\'ve emailed you this private link. It shows your entry and lets you withdraw. Keep the email.'))
      : h('div.banner.warn', h('span.tag', 'Save this'), h('span.grow', 'This private link shows your entry and lets you withdraw. Bookmark it or copy it somewhere safe: it\'s the only copy.')),
    h('div.local-addr', h('code', link), h('button.btn.sm.ghost', { onclick: () => navigator.clipboard?.writeText(link).then(() => toast('Copied', 'ok'), () => {}) }, 'Copy')),
    h('div.row', h('a.btn', { href: link }, 'Open my entry'), h('button.btn.ghost', { onclick: () => { signupShown = null; render(); } }, 'Sign up another entry'))));
}
// What a contestant sees about their own entry: status, their stage details for the emcee, and (once released)
// their own feedback. e: the server's entry view. save(patch) → updated view (null = can't edit here).
function contestantEntry(e, save) {
  const word = { pending: 'Waiting for review', waitlisted: e.waitlistPos ? `On the waitlist (number ${e.waitlistPos} in line)` : 'On the waitlist', registered: 'Signed up', checked_in: 'Checked in', on_stage: 'On stage', done: 'Competed', withdrawn: 'Withdrawn', declined: 'Not accepted', no_show: 'Marked as not attending' }[e.status] || e.status;
  const out = ['withdrawn', 'declined', 'no_show'].includes(e.status);
  const showFields = e.contestType !== 'makers' && save && !out;
  let stageBox = null;
  if (showFields) {
    const say = h('input', { type: 'text', maxlength: 120, value: e.pronunciation || '', placeholder: 'e.g. AL-iss mo-ROH', disabled: !e.editable });
    const intro = h('textarea', { rows: 4, maxlength: 600, placeholder: 'A sentence or two the emcee can read as you walk on: who you are, what you made, how long it took…', disabled: !e.editable }, e.intro || '');
    const left = h('span.small.muted');
    const count = () => { left.textContent = `${600 - intro.value.length} characters left`; };
    intro.addEventListener('input', count); count();
    const btn = h('button.btn.primary', { type: 'submit', disabled: !e.editable }, 'Save');
    stageBox = h('form.stack.ct-stage', { onsubmit: async ev => {
      ev.preventDefault(); btn.disabled = true;
      try { await save({ pronunciation: say.value.trim(), intro: intro.value.trim() }); toast('Saved. The emcee will see it.', 'ok'); }
      catch (x) { toast(x.message, 'bad'); }
      btn.disabled = false;
    } },
      h('h3', 'For the emcee'),
      h('p.small.muted', e.editable ? 'The emcee reads these as you take the stage. You can change them until you go on stage.' : 'Your entry has been on stage, so these can\'t be changed now.'),
      h('label.field', h('span', 'How to say your name'), say),
      h('label.field', h('span', 'Your intro'), intro, left),
      e.editable ? h('div', btn) : null);
  }
  return [
    // Once feedback is out, a big "#14" next to scores reads like a placing, so the number moves to a plain line.
    h('span.kicker', 'Your entry'), e.feedback?.length ? null : h('div.big-num', '#' + e.number),
    h('h2', e.title || e.name), h('p.muted', [e.character, e.title ? e.name : ''].filter(Boolean).join(' · ')),
    e.feedback?.length && e.number ? h('p', h('b', 'Contestant number: '), e.number) : null,
    h('p', h('b', 'Status: '), word, e.heat ? ` · heat ${e.heat}` : ''),
    e.photos ? h('p.small.muted', `${e.photos} photo${e.photos === 1 ? '' : 's'} sent.`) : null,
    stageBox,
    e.feedback?.length ? h('div.fb-public', h('h2', 'Judges\' feedback'), feedbackBody(e.feedback, e.heats), h('p.small.muted', 'Scores are averaged across all judges.'))
      : out ? null : h('p.small.muted.ct-later', 'Your judges\' feedback will appear here after the show, once the organizers share it.'),
  ];
}
async function signupEntryPage(body, head, key, entryId, token) {
  const q = `?entry=${encodeURIComponent(entryId || '')}&token=${encodeURIComponent(token || '')}`;
  const draw = e => {
    const out = ['withdrawn', 'declined', 'no_show'].includes(e.status);
    body.replaceChildren(head, h('div.panel.stack',
      ...contestantEntry(e, async patch => draw(await api(`/api/signup/${key}/update`, { entry: entryId, token, ...patch }))),
      e.loginId ? h('p.small.muted', `Your contestant ID is ${e.loginId}. Use it with the password you were given to `, h('a', { href: `#/${orgCode() ? 'o/' + orgCode() + '/' : ''}me/${e.loginId}` }, 'sign in as a contestant'), '.') : null,
      out ? h('p.muted', e.status === 'withdrawn' ? 'You\'ve withdrawn from this contest. To sign up again, use the contest\'s sign-up link.' : 'Questions? Contact the organizers.')
        : ['on_stage', 'done'].includes(e.status) ? null
        : h('button.btn.danger', { onclick: async ev => {
          if (!confirm(e.status === 'waitlisted' ? 'Take yourself off the waitlist? This can\'t be undone here.' : 'Withdraw from this contest? Your place goes to someone else. This can\'t be undone here.')) return;
          ev.target.disabled = true;
          try { await api(`/api/signup/${key}/withdraw`, { entry: entryId, token }); toast('You\'ve withdrawn', 'ok'); load(); } catch (x) { ev.target.disabled = false; toast(x.message, 'bad'); }
        } }, e.status === 'waitlisted' ? 'Leave the waitlist' : 'Withdraw my entry')));
  };
  const load = () => api(`/api/signup/${key}/entry${q}`).then(draw).catch(e => body.replaceChildren(head, h('div.panel.stack', h('p', e.message))));
  load();
}

// #/me[/<contestant ID>]: contestants sign in with the ID and password from their slip or email.
const ctKey = () => 'cj-ct:' + (orgCode() || '');
function renderContestant(app, presetId) {
  signupShown = location.hash;
  app.dataset.shell = '';
  const body = h('div.stack');
  app.replaceChildren(h('div.signup-page', h('div.logo', h('img', { src: 'icons/icon.svg', alt: '' }), h('span.kicker', APP_NAME)), body));
  let token = null; try { token = localStorage.getItem(ctKey()); } catch { /* private mode */ }
  const signOut = async () => {
    if (token) api('/api/contestant/logout', {}, { token }).catch(() => {});
    try { localStorage.removeItem(ctKey()); } catch { /* ignore */ }
    token = null; showLogin();
  };
  const showMine = e => {
    body.replaceChildren(
      h('div.signup-head', e.eventName ? h('span.kicker', e.eventName) : null, h('h1', e.contest)),
      h('div.panel.stack', ...contestantEntry(e, async patch => showMine(await api('/api/contestant/me', patch, { token })))),
      h('p.small', { style: { textAlign: 'center' } }, h('a', { href: '#', onclick: ev => { ev.preventDefault(); signOut(); } }, 'Sign out')));
  };
  const showLogin = (msg = '') => {
    const id = h('input', { type: 'text', autocapitalize: 'characters', autocomplete: 'username', spellcheck: false, value: (presetId || '').toUpperCase(), placeholder: 'e.g. K7P3QX' });
    const pw = h('input', { type: 'password', autocomplete: 'current-password', autocapitalize: 'none', spellcheck: false, placeholder: 'e.g. abcd-2345' });
    const org = CFG.local ? null : h('input', { type: 'text', autocapitalize: 'none', autocomplete: 'organization', value: orgCode(), placeholder: 'Leave empty if you weren\'t given one' });
    const err = h('p.err', msg), btn = h('button.btn.primary.big', { type: 'submit' }, 'Sign in');
    body.replaceChildren(h('form.panel.stack', { onsubmit: async ev => {
      ev.preventDefault(); err.textContent = ''; btn.disabled = true;
      try {
        if (org) { const code = org.value.trim().toLowerCase(); ui.orgOverride = code; }
        const r = await api('/api/contestant/login', { loginId: id.value, password: pw.value });
        token = r.token;
        try { localStorage.setItem(ctKey(), token); } catch { /* private mode: signed in for this visit */ }
        // Keep the organization in the address, so a refresh or bookmark stays signed in.
        history.replaceState(null, '', `#/${orgCode() ? 'o/' + orgCode() + '/' : ''}me`); signupShown = location.hash;
        showMine(r.entry);
      } catch (x) { err.textContent = x.message; btn.disabled = false; }
    } },
      h('h2', 'Contestant sign-in'),
      h('p.small.muted', 'Use the contestant ID and password from your slip or email. Then you can tell the emcee how to say your name, write your intro, and see your judges\' feedback after the show.'),
      org && !orgCode() ? h('label.field', h('span', 'Organization code'), org) : null,
      h('label.field', h('span', 'Contestant ID'), id), h('label.field', h('span', 'Password'), pw), err, btn,
      h('p.small.muted', 'Lost your password? Ask the organizers for a new one.'),
      h('p.small', h('a', { href: '#/' }, 'Staff sign-in'))));
    setTimeout(() => (id.value ? pw : id).focus(), 30);
  };
  if (!token) return showLogin();
  body.replaceChildren(h('p.muted', 'Loading…'));
  api('/api/contestant/me', null, { token }).then(showMine).catch(x => {
    if (x.status === 401) { try { localStorage.removeItem(ctKey()); } catch { /* ignore */ } token = null; showLogin(x.message); }
    else body.replaceChildren(h('div.panel.stack', h('p', x.message || 'Couldn\'t load your entry. Check your connection.'), h('button.btn', { onclick: () => renderContestant(app, presetId) }, 'Try again')));
  });
}

// #/reset/<token>  (from a password-reset email)
function renderReset(app, token) {
  signupShown = location.hash;
  app.dataset.shell = '';
  const pw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'New password (8+ characters)' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Type it again' });
  const err = h('p.err'), btn = h('button.btn.primary.big', { type: 'submit' }, 'Set new password');
  const body = h('form.panel.stack', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (pw.value.length < 8) { err.textContent = 'At least 8 characters, please.'; return; }
    if (pw.value !== pw2.value) { err.textContent = 'The two passwords don\'t match.'; return; }
    btn.disabled = true;
    try {
      const r = await api('/api/password/reset', { token, newPassword: pw.value });
      const org = orgCode();
      if (org) localStorage.setItem('cj-org', org);
      body.replaceChildren(h('h2', 'Password changed'), h('p', `You can sign in now as ${r.username}.`), h('button.btn.primary', { type: 'button', onclick: async () => {
        try { location.hash = '#/'; await login(r.username, pw.value, org); } catch (x) { toast(x.message, 'bad'); }
      } }, 'Sign in'));
    } catch (x) { err.textContent = x.message; btn.disabled = false; }
  } }, h('h2', 'Choose a new password'), h('label.field', h('span', 'New password'), pw), h('label.field', h('span', 'Again'), pw2), err, btn);
  app.replaceChildren(h('div.signup-page', h('div.logo', h('img', { src: 'icons/icon.svg', alt: '' }), h('span.kicker', APP_NAME)), body));
}
function forgotPassword(orgInput, userInput) {
  const who = h('input', { type: 'text', autocapitalize: 'none', placeholder: 'Your username or email', value: userInput?.value || '' });
  const err = h('p.err');
  const close = openModal('Forgot your password?', h('div.stack',
    h('p.small.muted', 'We\'ll email a link to choose a new password, if your account has an email address. No email on your account? Ask an admin to reset your password.'),
    who, err),
  [h('button.btn.primary', { onclick: async e => {
    const org = CFG.local ? '' : String(orgInput?.value || '').trim().toLowerCase();
    e.target.disabled = true; err.textContent = '';
    try {
      ui.orgOverride = org;
      await api('/api/password/forgot', { who: who.value, appBase: `${location.origin}${location.pathname}#/${org ? 'o/' + org + '/' : ''}` });
      close(); toast('If that account has an email address, a reset link is on its way. Check your inbox (and spam).', 'ok');
    } catch (x) { err.textContent = x.message; e.target.disabled = false; }
    finally { ui.orgOverride = null; }
  } }, 'Email me a link')]);
  setTimeout(() => who.focus(), 50);
}

// ============================================================ platform (Spotlight super-admin)
const orgLink = o => `${location.origin}${location.pathname}#/o/${o.code}`;
const slugCode = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
// Platform admins: open a customer's organization as its "spotlight-support" admin, then come back.
async function enterOrg(o) {
  let r;
  try { r = await api('/api/platform/orgs/' + o.id + '/enter', {}, { token: S.account.token, timeout: 30000 }); } catch (e) { return toast(e.message, 'bad'); }
  await saveNow();
  const acc = { username: r.user.username, org: r.org.code, user: r.user, token: r.token, server: serverBase(),
    support: { orgName: r.org.name, returnTo: accKey(S.account.org, S.account.username) } };
  S.clockOffset = r.serverTime - Date.now();
  await saveAccount(acc);
  location.hash = '#/';
  await startSession(acc);
  toast(`Opened ${r.org.name}`, 'ok');
}
async function leaveSupport() {
  const back = S.account?.support?.returnTo;
  const acc = S.account;
  await saveNow();
  if (acc.token) api('/api/logout', {}, { token: acc.token }).catch(() => {});
  const all = await getAccounts();
  delete all[accKey(acc.org, acc.username)]; // support sign-ins aren't kept on the device
  await kv(DEVICE_DB, 'accounts', all);
  await kv('cj-u-' + accKey(acc.org, acc.username), 'state', null).catch(() => {});
  const mine = back && all[back];
  if (mine?.token) { location.hash = '#/platform'; return startSession(mine); }
  S.account = null; S.data = EMPTY(); S.outbox = []; S.rev = 0;
  try { sessionStorage.removeItem('cj-active'); } catch {}
  location.hash = '#/login'; render();
}

function viewPlatform() {
  const call = (path, body, method) => api('/api/platform' + path, body, { method, token: S.account.token, timeout: 30000 });
  const box = h('div.stack', h('div.panel.muted', S.net === 'online' ? 'Loading organizations…' : 'Connect to the internet to manage organizations.'));
  const d = ui.newOrg ||= { name: '', code: '', codeEdited: false, admin: 'admin', event: '', email: '' };
  const handover = (title, o, username, temp, emailedTo = '') => {
    const text = `Spotlight sign-in for ${o.name}\nLink: ${orgLink(o)}\nOrganization code: ${o.code}\nUsername: ${username}\nTemporary password: ${temp}\n(You'll choose your own password when you sign in.)`;
    openModal(title, h('div.stack',
      emailedTo ? h('div.banner', h('span.tag', 'Emailed'), h('span.grow', `We sent these to ${emailedTo}. Here they are too, in case it doesn't arrive.`))
        : h('p.small.muted', 'Send these to the organization\'s admin. The temporary password is shown only now.'),
      h('pre.handover', text)), [h('button.btn', { onclick: () => navigator.clipboard?.writeText(text).then(() => toast('Copied', 'ok'), () => {}) }, 'Copy')]);
  };
  const backupCell = o => {
    const b = o.stats?.backup;
    if (!o.stats) return h('button.btn.sm.ghost', { onclick: () => backupModal(o) }, h('span', { style: { color: 'var(--bad)' } }, 'Database unreachable'));
    if (!b?.on) return h('span.small.muted', 'Off (no data repo)');
    const failing = b.lastError && (!b.lastPushAt || b.lastErrorAt > b.lastPushAt);
    return h('button.btn.sm.ghost.backup-cell', { title: 'Backup details', onclick: () => backupModal(o) },
      h('span', { style: { color: failing ? 'var(--bad)' : b.lastPushAt ? '' : 'var(--warn)' } }, failing ? 'Failing' : fmtAgo(b.lastPushAt)));
  };
  const backupModal = o => {
    const b = o.stats?.backup || {};
    const failing = b.lastError && (!b.lastPushAt || b.lastErrorAt > b.lastPushAt);
    const close = openModal(`Backups: ${o.name}`, h('div.stack',
      h('p.small.muted', 'Every change is copied to your private data repo within about a minute, photos included. GitHub keeps every earlier version in the repo\'s history.'),
      o.stats ? h('div.stack',
        h('div', h('b', 'Last backup: '), fmtAgo(b.lastPushAt), b.lastPushAt ? h('span.muted', ` (${fmtTime(b.lastPushAt)})`) : null),
        h('div', h('b', 'Photos: '), `${b.photos - (b.photosPending || 0)} of ${b.photos} backed up`),
        b.restoredAt ? h('div.small.muted', 'Last restored ' + fmtTime(b.restoredAt)) : null,
        failing ? h('div.banner.bad', h('span.tag', 'Error'), h('span.grow', b.lastError)) : null)
        : h('div.banner.bad', h('span.tag', 'Problem'), h('span.grow', 'This organization\'s database didn\'t answer. If it was lost, Restore brings it back from the latest backup.')),
      h('p.small.muted', h('b', 'Restore'), ' replaces everything in this organization with its latest backup. Changes made since then are lost. People stay signed in.')),
      [h('button.btn', { onclick: async e => { e.target.disabled = true; const r = await act(() => call('/orgs/' + o.id + '/backup', {}, 'POST'), 'Backed up'); if (r) close(); else e.target.disabled = false; } }, 'Back up now'),
       h('button.btn.danger', { onclick: async () => {
         const v = prompt(`Restore ${o.name} from its latest backup? Everything changed since then is lost.\n\nType the organization code (${o.code}) to confirm:`);
         if (v == null) return;
         if (v.trim().toLowerCase() !== o.code) return toast('The code didn\'t match. Nothing was restored.', 'bad');
         const r = await act(() => call('/orgs/' + o.id + '/restore', { confirm: o.code }, 'POST'));
         if (r?.ok) { close(); toast(`Restored ${o.name} (backup from ${fmtTime(Date.parse(r.savedAt))})`, 'ok'); }
       } }, 'Restore…')]);
  };
  const act = async (fn, msg) => { try { const r = await fn(); if (msg) toast(msg, 'ok'); load(); return r; } catch (e) { toast(e.message, 'bad'); } };
  const draw = orgs => {
    const name = h('input', { type: 'text', placeholder: 'Organization name, e.g. Acme Con', value: d.name, oninput: e => { d.name = e.target.value; if (!d.codeEdited) { d.code = slugCode(d.name); code.value = d.code; } } });
    const code = h('input', { type: 'text', placeholder: 'code', value: d.code, oninput: e => { e.target.value = slugCode(e.target.value); d.code = e.target.value; d.codeEdited = true; } });
    const admin = h('input', { type: 'text', placeholder: 'admin', value: d.admin, oninput: e => { d.admin = e.target.value.trim().toLowerCase(); } });
    const event = h('input', { type: 'text', placeholder: 'First event name (optional), e.g. Acme Con 2027', value: d.event, oninput: e => { d.event = e.target.value; } });
    const aemail = h('input', { type: 'email', placeholder: 'Their email (optional): we send the sign-in', value: d.email, oninput: e => { d.email = e.target.value.trim(); } });
    const create = async () => {
      if (!d.name.trim() || !d.code) return toast('Give it a name and a code', 'bad');
      let r;
      try { r = await call('/orgs', { name: d.name.trim(), code: d.code, adminUsername: d.admin || 'admin', eventName: d.event.trim(), adminEmail: d.email, appBase: `${location.origin}${location.pathname}#/` }); } catch (e) { return toast(e.message, 'bad'); }
      ui.newOrg = null; load();
      handover(`${r.org.name} is ready`, r.org, r.admin.username, r.admin.tempPassword, r.admin.emailed ? r.admin.email : '');
    };
    box.replaceChildren(
      h('div.panel.stack', h('h3', 'Organizations'),
        h('div.table-wrap', h('table',
          h('thead', h('tr', h('th', 'Organization'), h('th', 'Code / sign-in link'), h('th.r', 'Events'), h('th.r', 'Contests'), h('th.r', 'Entries'), h('th.r', 'Accounts'), h('th', 'Backup'), h('th', ''))),
          h('tbody', orgs.map(o => h('tr', { style: { opacity: o.suspended ? .55 : 1 } },
            h('td', h('b', o.name), o.default ? h('span.badge', { style: { marginLeft: '8px' } }, 'yours') : null, o.suspended ? h('span.badge.no_show', { style: { marginLeft: '8px' } }, 'suspended') : null,
              h('div.small.muted', 'since ' + new Date(o.createdAt).toLocaleDateString())),
            h('td', h('code', o.code), ' ', h('button.btn.sm.ghost', { title: orgLink(o), onclick: () => navigator.clipboard?.writeText(orgLink(o)).then(() => toast('Link copied', 'ok'), () => {}) }, 'Copy link')),
            ...['events', 'contests', 'entries', 'accounts'].map(k => h('td.r', o.stats ? o.stats[k] : '—')),
            h('td', backupCell(o)),
            h('td', h('div.row', { style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
              o.default ? null : h('button.btn.sm', { disabled: o.suspended, title: o.suspended ? 'Reactivate it first' : `Open ${o.name} as Spotlight support`, onclick: () => enterOrg(o) }, 'Open'),
              h('button.btn.sm.ghost', { onclick: () => { const v = prompt('Organization name:', o.name); if (v && v.trim() !== o.name) act(() => call('/orgs/' + o.id, { name: v.trim() }, 'PATCH'), 'Renamed'); } }, 'Rename'),
              h('button.btn.sm.ghost', { onclick: () => {
                const v = prompt(`New sign-in code for ${o.name}. Devices using the old code "${o.code}" will need the new one.`, o.code);
                if (v != null && slugCode(v) && slugCode(v) !== o.code) act(() => call('/orgs/' + o.id, { code: slugCode(v) }, 'PATCH'), 'Code changed');
              } }, 'Code'),
              h('button.btn.sm.ghost', { onclick: async () => {
                const u = prompt(`Give an account in ${o.name} a new temporary password. Username:`, 'admin');
                if (!u) return;
                const r = await act(() => call('/orgs/' + o.id + '/reset', { username: u.trim().toLowerCase() }, 'POST'));
                if (r?.tempPassword) handover('New temporary password', o, r.username, r.tempPassword);
              } }, 'Reset password'),
              o.default ? null : h('button.btn.sm', { class: o.suspended ? '' : 'danger', onclick: () => {
                if (!o.suspended && !confirm(`Suspend ${o.name}? Nobody in it can sign in or sync until you reactivate it. Nothing is deleted.`)) return;
                act(() => call('/orgs/' + o.id, { suspended: !o.suspended }, 'PATCH'), o.suspended ? 'Reactivated' : 'Suspended');
              } }, o.suspended ? 'Reactivate' : 'Suspend'))))))))),
      h('div.panel.stack.new-org', h('h3', 'New organization'),
        h('p.small.muted', 'Each organization gets its own separate database, admin and events. Staff sign in with its code, or use its link.'),
        h('div.form-grid', h('label.field', h('span', 'Name'), name), h('label.field', h('span', 'Sign-in code'), code),
          h('label.field', h('span', 'First admin username'), admin), h('label.field', h('span', 'First admin\'s email'), aemail), h('label.field', h('span', 'First event'), event)),
        h('div', h('button.btn.primary', { onclick: create }, icon('plus'), 'Create organization'))));
  };
  const load = () => call('/orgs').then(r => draw(r.orgs)).catch(e => box.replaceChildren(h('div.banner.bad', h('span.tag', 'Error'), h('span.grow', e.message))));
  const mailBox = h('div.panel.stack', h('h3', 'Email'), h('p.small.muted', 'Checking…'));
  const loadMail = () => call('/email').then(m => {
    const to = h('input', { type: 'email', placeholder: 'Send a test to…', value: S.account.user.email || '' });
    mailBox.replaceChildren(h('h3', 'Email'),
      m.on ? h('p.small', 'On. Emails come from ', h('b', m.from), m.replyTo ? ` (replies go to ${m.replyTo})` : '', '. Sign-up confirmations, approvals, password resets and new-organization welcomes are sent automatically.')
        : h('p.small.muted', 'Off. To turn it on: make a free Resend account, verify your domain there, then add the RESEND_API_KEY secret and the EMAIL_FROM variable (e.g. Spotlight <noreply@yourdomain.com>) to the GitHub repo and redeploy the API. See the README.'),
      m.on ? h('div.row.nowrap', to, h('button.btn', { onclick: async e => { e.target.disabled = true; try { await call('/email', { to: to.value.trim() }); toast('Test email sent', 'ok'); } catch (x) { toast(x.message, 'bad'); } e.target.disabled = false; } }, 'Send test')) : null);
  }).catch(() => mailBox.remove());
  // Requests from the website's forms (purchase and support).
  const reqBox = h('div.panel.stack', h('h3', 'Requests'), h('p.small.muted', 'Loading…'));
  const loadReqs = () => call('/requests').then(({ requests, emailTo }) => {
    const showDone = !!ui.reqDone;
    const open = requests.filter(r => !r.done);
    // Open "my show is today" requests first (the support page promises that), then newest first.
    const list = (showDone ? requests : open).slice().sort((x, y) => (!y.done && y.urgent) - (!x.done && x.urgent) || y.at - x.at);
    const KIND = { purchase: 'Purchase', support: 'Support' };
    reqBox.replaceChildren(
      h('div.row.between', h('h3', `Requests${open.length ? ` (${open.length} open)` : ''}`),
        h('label.check', h('input', { type: 'checkbox', checked: showDone, onchange: e => { ui.reqDone = e.target.checked; loadReqs(); } }), 'Show done')),
      h('p.small.muted', 'From the website\'s Get started and Contact forms. ', emailTo ? `Each one is also emailed to ${emailTo}.` : 'To get them by email too, add the CONTACT_TO variable (your address) to the GitHub repo and redeploy the API.'),
      list.length ? h('div.inbox-list', list.map(r => h('div.inbox-item', { class: r.done ? 'done' : '' },
        h('div.inbox-top',
          h('span.badge', { class: r.kind === 'purchase' ? 'registered' : 'checked_in' }, KIND[r.kind] || r.kind),
          r.urgent ? h('span.badge.no_show', 'Show today') : null,
          h('b', r.name), h('a', { href: `mailto:${r.email}?subject=${encodeURIComponent('Spotlight: ' + (r.kind === 'purchase' ? 'getting started' : r.topic || 'your message'))}` }, r.email),
          h('span.grow'), h('span.small.muted', fmtTime(r.at))),
        h('div.small', [r.org && (r.kind === 'purchase' ? 'Organization: ' : 'Org code: ') + r.org, r.plan && 'Plan: ' + r.plan, r.event && 'Event: ' + r.event, r.date && 'Date: ' + r.date, r.entries && 'Entries: ' + r.entries, r.contestType && 'Type: ' + r.contestType, r.topic && 'Topic: ' + r.topic].filter(Boolean).join(' · ')),
        r.message ? h('p.inbox-msg', r.message) : null,
        h('div.row',
          r.kind === 'purchase' && !r.done ? h('button.btn.sm', { onclick: () => {
            ui.newOrg = { name: r.org, code: (r.org || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30), codeEdited: false, admin: 'admin', event: r.event || '', email: r.email };
            render(); setTimeout(() => document.querySelector('.new-org')?.scrollIntoView({ behavior: 'smooth' }), 50);
          } }, 'Set up their organization') : null,
          h('button.btn.sm.ghost', { onclick: async () => { try { await call('/requests/' + r.id, { done: !r.done }, 'PATCH'); loadReqs(); } catch (e) { toast(e.message, 'bad'); } } }, r.done ? 'Reopen' : 'Mark done'))))) 
        : h('p.small.muted', showDone ? 'No requests yet.' : 'Nothing open. New requests from the website appear here.'));
  }).catch(e => reqBox.replaceChildren(h('h3', 'Requests'), h('p.small.muted', e.message)));
  if (S.net === 'online' || S.net === 'syncing') { load(); loadMail(); loadReqs(); }
  return h('div.stack',
    h('div.panel', h('span.kicker', 'Spotlight platform'), h('p.small.muted', { style: { margin: '.3rem 0 0' } }, 'Only you see this. Organizations are your customers: each has its own data, admin, events and contests.')),
    reqBox, box, mailBox);
}

// ============================================================ admin (account-wide)
function viewAdmin() {
  const online = S.net === 'online';
  const ef = eventFilter();
  if (!isAdmin()) {
    // Event admins: their event(s) only. Nothing organization-wide.
    const evs = myAdminEvents().filter(e => !ef || e.id === ef);
    return h('div.stack',
      h('div.panel', h('span.kicker', evs.length === 1 ? 'Your event' : 'Your events'),
        h('p.small.muted', { style: { margin: '.3rem 0 0' } }, 'You\'re an event admin: you manage these events\' contests and crew, and you\'re a lead on every contest in them.')),
      eventsPanel(evs),
      contestsPanel(evs),
      ...evs.map(e => eventCrewPanel(e, online)));
  }
  const evF = ef ? S.data.events[ef] : null;
  return h('div.stack',
    evF ? h('div.banner', h('span.tag', 'Event'), h('span.grow', `Showing ${evF.name || 'one event'}. Accounts, backups and transfers below are for the whole organization.`),
      h('button.btn.sm', { onclick: () => setEventFilter('') }, 'Show all events')) : null,
    eventsPanel(),
    contestsPanel(evF ? [evF] : null),
    evF ? eventCrewPanel(evF, online) : null,
    h('div.panel.stack', h('div.row.between', h('h3', 'Accounts'), online ? null : h('span.badge.draft', 'Needs connection')),
      h('p.small.muted', 'Each account gets roles for whole events or single contests, or is an admin who sees and manages everything. New accounts and password resets must choose their own password at first sign-in.'),
      accountsPanel(online)),
    githubPanel(online),
    CFG.local ? null : localDownloadPanel(),
    transferPanel(online),
    h('div.panel.stack', h('h3', 'Backup'),
      h('div', h('button.btn', {
        disabled: !online,
        onclick: async () => {
          try {
            const res = await fetch(serverBase() + '/api/backup', { headers: authHeaders() });
            if (!res.ok) throw new Error();
            download(`spotlight-backup-${new Date().toISOString().slice(0, 10)}.json`, await res.text(), 'application/json');
          } catch { toast('Backup needs a connection to the server', 'bad'); }
        },
      }, 'Download full backup (no passwords)'))));
}

// ============================================================ transfer files (online <-> local server)
const blobToB64 = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(b); });
const b64ToBytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const slug = t => String(t || 'spotlight').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'spotlight';

function transferPanel(online) {
  const all = Object.values(S.data.contests).filter(c => !c.deleted).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const t = ui.transfer ||= { pick: Object.fromEntries(all.map(c => [c.id, true])), photos: true };
  const status = h('p.small.muted');
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' }, onchange: e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadTransferFile(f); } });
  const exportIt = async () => {
    const cids = all.filter(c => t.pick[c.id]).map(c => c.id);
    if (!cids.length) return toast('Pick at least one contest', 'bad');
    try {
      status.textContent = 'Preparing…';
      const f = await api('/api/transfer?contests=' + encodeURIComponent(cids.join(',')), null, { token: S.account.token, timeout: 60000 });
      if (t.photos && f.photoIds?.length) {
        f.photos = {};
        let n = 0;
        for (const id of f.photoIds) {
          status.textContent = `Adding photos… ${++n} of ${f.photoIds.length}`;
          const r = await fetch(serverBase() + '/api/photos/' + encodeURIComponent(id), { headers: authHeaders() });
          if (r.ok) { const b = await r.blob(); f.photos[id] = { type: b.type || 'image/jpeg', b64: await blobToB64(b) }; }
        }
      }
      download(`spotlight-transfer-${slug(f.eventName || f.data.contests[cids[0]]?.name)}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(f), 'application/json');
      status.textContent = `Downloaded ${cids.length} contest${cids.length === 1 ? '' : 's'}, ${Object.keys(f.data.participants).length} entries, ${Object.keys(f.data.scores).length} score sheets${f.photos ? `, ${Object.keys(f.photos).length} photos` : ''}.`;
    } catch (e) { status.textContent = ''; toast(e.message || 'Export failed', 'bad'); }
  };
  return h('div.panel.stack', h('div.row.between', h('h3', 'Transfer contests'), online ? null : h('span.badge.draft', 'Needs connection')),
    h('p.small.muted', CFG.local
      ? 'Move contests between this local server and the online version. Load the file you downloaded online to bring your setup here, and download one here after the event to take the results back.'
      : 'Move contests between the online version and a local server. Download a file here to set up a local server for the event, and load the file from the local server afterwards to bring the results back.'),
    h('div.transfer-cols',
      h('div.stack',
        h('b', '1. Download a transfer file'),
        h('div.check-list', all.map(c => h('label.check', h('input', { type: 'checkbox', checked: !!t.pick[c.id], onchange: e => { t.pick[c.id] = e.target.checked; } }), c.name, c.archived ? h('span.small.muted', ' (archived)') : null))),
        h('label.check', h('input', { type: 'checkbox', checked: t.photos, onchange: e => { t.photos = e.target.checked; } }), 'Include reference photos (bigger file)'),
        h('div', h('button.btn.primary', { disabled: !online, onclick: exportIt }, 'Download transfer file')),
        h('p.small.muted', 'The file includes the accounts that work on these contests, with their passwords (scrambled, not readable), so everyone signs in the same way on the other server. Keep it private and delete it when you\'re done.')),
      h('div.stack',
        h('b', '2. Load a transfer file'),
        h('p.small.muted', 'Replaces the contests you pick with the copies in the file. Other contests here are not touched. You see exactly what will change first.'),
        h('div', h('button.btn', { disabled: !online, onclick: () => fileIn.click() }, 'Choose transfer file…'), fileIn))),
    status);
}

async function loadTransferFile(fileObj) {
  let f;
  try { f = JSON.parse(await fileObj.text()); } catch { return toast('That file isn\'t a Spotlight transfer file', 'bad'); }
  if (f?.kind !== 'spotlight-transfer' || !f.data?.contests) return toast(f?.format ? 'That\'s a backup, not a transfer file. Download a transfer file from Admin → Transfer contests.' : 'That file isn\'t a Spotlight transfer file', 'bad');
  const cids = (f.contests || Object.keys(f.data.contests)).filter(cid => f.data.contests[cid]);
  const pick = Object.fromEntries(cids.map(cid => [cid, true]));
  const count = (coll, cid) => Object.values(f.data[coll] || {}).filter(r => r.contestId === cid && !r.deleted).length;
  const here = cid => { const c = S.data.contests[cid]; return c && !c.deleted ? c : null; };
  const hereCount = (coll, cid) => Object.values(S.data[coll]).filter(r => r.contestId === cid && !r.deleted).length;
  const known = new Set(Object.values(S.data.users).map(u => String(u.username).toLowerCase()));
  const newAccounts = f.users.filter(u => !known.has(String(u.username).toLowerCase()));
  const confirmIn = h('input', { type: 'text', placeholder: 'Type IMPORT', autocomplete: 'off' });
  const progress = h('p.small.muted');
  const go = h('button.btn.primary', {}, 'Load contests');
  const rows = cids.map(cid => {
    const c = f.data.contests[cid], ex = here(cid);
    return h('label.check.transfer-row', h('input', { type: 'checkbox', checked: true, onchange: e => { pick[cid] = e.target.checked; } }),
      h('div', h('b', c.name), h('div.small.muted', `${count('participants', cid)} entries, ${count('scores', cid)} score sheets in the file`),
        ex ? h('div.small', { style: { color: 'var(--warn)' } }, `Replaces “${ex.name}” here (${hereCount('participants', cid)} entries, ${hereCount('scores', cid)} score sheets)`)
          : h('div.small', { style: { color: 'var(--ok)' } }, 'New contest here')));
  });
  const close = openModal('Load transfer file', h('div.stack',
    h('p.small.muted', `From the ${f.source === 'local' ? 'local server' : 'online version'}${f.eventName ? ` · ${f.eventName}` : ''} · exported ${fmtTime(Date.parse(f.exportedAt))}`),
    h('div.stack', rows),
    h('p.small', `${f.users.length} account${f.users.length === 1 ? '' : 's'} in the file. `,
      newAccounts.length ? h('span', `${newAccounts.length} will be added here with the password they had there: ${newAccounts.map(u => u.username).join(', ')}. `) : 'All of them already exist here. ',
      'Existing accounts keep their password here and get the roles from the file for these contests.'),
    f.photos ? h('p.small.muted', `${Object.keys(f.photos).length} photos included.`) : f.photoIds?.length ? h('p.small.muted', 'Photos were not included in this file; entries will show no photos.') : null,
    h('div.banner.warn', h('span.tag', 'Replaces'), h('span.grow', 'Everything in the ticked contests here is replaced with the file\'s copy, including scores entered here. Make sure no one is still scoring them on this server.')),
    h('label.field', h('span', 'Type IMPORT to confirm'), confirmIn),
    progress), [h('button.btn.ghost', { onclick: () => close() }, 'Cancel'), go]);
  go.onclick = async () => {
    const chosen = cids.filter(cid => pick[cid]);
    if (!chosen.length) return toast('Tick at least one contest', 'bad');
    if (confirmIn.value.trim().toUpperCase() !== 'IMPORT') return toast('Type IMPORT to confirm', 'bad');
    go.disabled = true;
    try {
      progress.textContent = 'Loading contests…';
      const { photos, ...rest } = f;
      const r = await api('/api/transfer/import', { file: rest, contests: chosen, confirm: 'IMPORT' }, { token: S.account.token, timeout: 120000 });
      const need = (r.photosNeeded || []).filter(id => photos?.[id]);
      let n = 0, failed = 0;
      for (const id of need) {
        progress.textContent = `Copying photos… ${++n} of ${need.length}`;
        const res = await fetch(serverBase() + '/api/transfer/photo?id=' + encodeURIComponent(id), { method: 'PUT', headers: authHeaders({ 'Content-Type': photos[id].type }), body: b64ToBytes(photos[id].b64) }).catch(() => null);
        if (!res?.ok) failed++;
      }
      clearPhotoCache?.();
      close();
      await sync({ full: true });
      toast(`Loaded ${r.names}: ${r.entries} entries, ${r.scores} score sheets` + (r.accountsAdded ? `, ${r.accountsAdded} new account${r.accountsAdded === 1 ? '' : 's'}` : '') + (need.length ? `, ${need.length - failed} photos` : '') + (failed ? ` (${failed} photos failed)` : '') + '.', failed ? 'bad' : 'ok');
    } catch (e) { go.disabled = false; progress.textContent = ''; toast(e.message || 'Import failed', 'bad'); }
  };
}

function eventsPanel(only) {
  const org = !only; // org admins: all events, create/archive/delete. Event admins: rename their own.
  const evs = only || eventsList();
  const d = ui.newEvent ||= { name: '' };
  const name = h('input', { type: 'text', placeholder: 'e.g. Halo Fest 2027', value: d.name, oninput: e => { d.name = e.target.value; } });
  const n = e => Object.values(S.data.contests).filter(c => c.eventId === e.id && !c.deleted).length;
  return h('div.panel.stack', h('h3', 'Events'),
    h('p.small.muted', 'Each event holds its own contests. The event name shows in the title bar and on the confidence monitors.'),
    evs.length ? h('div.list', evs.map(e => h('div.item.event-row', { style: { cursor: 'default', opacity: e.archived ? .55 : 1 } },
      h('div.who', h('input.event-name', { type: 'text', value: e.name, placeholder: 'Name this event, e.g. Halo Fest 2026', 'aria-label': 'Event name',
        onchange: ev => { const v = ev.target.value.trim(); if (v !== e.name) { mutate('events', e.id, { name: v }); toast(v ? 'Event renamed' : 'Event name cleared', 'ok'); } } }),
        h('div.c', `${n(e)} contest${n(e) === 1 ? '' : 's'}`, e.archived ? ' · archived' : '')),
      org && pickableEvents().length > 1 && eventFilter() !== e.id && !e.archived ? h('button.btn.sm', { title: 'Show just this event: its contests and crew', onclick: () => setEventFilter(e.id) }, 'Open') : null,
      org ? h('button.btn.sm.ghost', { onclick: () => {
        if (!e.archived && !confirm(`Archive "${e.name || 'this event'}"? Its contests disappear for everyone except admins. Nothing is deleted, and you can restore it any time.`)) return;
        mutate('events', e.id, { archived: !e.archived });
      } }, e.archived ? 'Restore' : 'Archive') : null,
      org && !n(e) && evs.length > 1 ? h('button.btn.sm.ghost', { onclick: () => { if (confirm(`Delete the empty event "${e.name || 'unnamed'}"?`)) mutate('events', e.id, { deleted: true }); } }, 'Delete') : null)))
      : h('p.muted', 'No events yet.'),
    !org ? null : h('div.row', h('div.grow', name), h('button.btn.primary', { onclick: () => {
      const nm = name.value.trim();
      if (!nm) return toast('Give the event a name', 'bad');
      const id = newId();
      mutate('events', id, { name: nm, order: Math.max(0, ...evs.map(e => e.order || 0)) + 1 });
      ui.newEvent = { name: '' }; ui.newContest = { ...(ui.newContest || { name: '', type: 'cosplay' }), eventId: id };
      toast(`Created ${nm}. Add its contests below.`, 'ok');
    } }, icon('plus'), 'New event')));
}

// An event's crew: people with a role for the whole event (org admins and that event's admins manage it).
function eventCrewPanel(e, online) {
  const orgAdmin = isAdmin();
  const post = (path, body) => api(`/api/events/${encodeURIComponent(e.id)}/${path}`, body, { token: S.account.token });
  const done = msg => { toast(msg, 'ok'); sync(); };
  const fail = x => { toast(x.status ? x.message : 'You need to be online to change the crew', 'bad'); render(); };
  const everyone = Object.values(S.data.users).filter(u => u.role !== 'admin').sort((a, b) => a.displayName.localeCompare(b.displayName));
  const crew = everyone.filter(u => (u.events || {})[e.id]);
  const evContests = Object.values(S.data.contests).filter(c => c.eventId === e.id && !c.deleted);
  const singles = everyone.filter(u => !(u.events || {})[e.id] && evContests.some(c => (u.contests || {})[c.id]));
  const rows = crew.map(u => {
    const cur = u.events[e.id], ended = cur.until && serverNow() > cur.until;
    const locked = !orgAdmin && cur.role === 'admin'; // only org admins change event admins
    const rs = eventRoleSelect(cur.role, { withAdmin: orgAdmin || cur.role === 'admin', noneLabel: null, disabled: !online || locked });
    const until = h('input', { type: 'date', value: dayInput(cur.until), disabled: !online || locked, title: 'Optional: the role stops working after this day' });
    const save = () => post('members', { userId: u.id, role: rs.value, until: endOfDay(until.value) }).then(() => done(`${u.displayName}: ${rs.value === 'admin' ? 'event admin' : rs.value}${until.value ? ` until ${fmtDay(endOfDay(until.value))}` : ''}`), fail);
    rs.onchange = save; until.onchange = save;
    return h('div.item.access-row.crew-row', { style: { cursor: 'default', opacity: u.active && !ended ? 1 : .55 } },
      h('div.who', h('div.n', u.displayName, u.id === S.account.user.id ? h('span.badge', { style: { marginLeft: '6px' } }, 'you') : null,
        ended ? h('span.badge.no_show', { style: { marginLeft: '6px' } }, 'ended') : null, u.active ? null : h('span.badge.no_show', { style: { marginLeft: '6px' } }, 'disabled')),
        h('div.c', u.username, u.email ? ` · ${u.email}` : '')),
      rs, h('label.until', h('span.small.muted', 'until'), until),
      locked ? null : h('button.btn.sm.danger', { disabled: !online, onclick: () => { if (confirm(`Remove ${u.displayName} from ${e.name || 'this event'}? Their scores are kept.`)) post('members', { userId: u.id, role: null }).then(() => done(`${u.displayName} removed from ${e.name || 'the event'}`), fail); } }, 'Remove'));
  });
  // Add someone: an existing account, or a new one.
  const NEW = '__new__';
  const pick = h('select', { disabled: !online }, h('option', { value: '' }, online ? 'Loading people…' : 'Connect to add people'));
  const role = eventRoleSelect('judge', { withAdmin: orgAdmin, noneLabel: null });
  const until = h('input', { type: 'date', title: 'Optional: the role stops working after this day' });
  const nf = { displayName: h('input', { type: 'text', placeholder: 'Display name' }), username: h('input', { type: 'text', placeholder: 'username', autocapitalize: 'none', autocomplete: 'off' }),
    password: h('input', { type: 'text', placeholder: 'Temporary password (8+)', autocomplete: 'off' }), email: h('input', { type: 'email', placeholder: 'Email (optional)' }) };
  const newForm = h('div.form-grid.hidden', nf.displayName, nf.username, nf.password, nf.email);
  pick.addEventListener('change', () => newForm.classList.toggle('hidden', pick.value !== NEW));
  if (online) post('candidates').then(r => pick.replaceChildren(
    h('option', { value: '' }, r.candidates.length ? 'Choose a person…' : 'No one else yet: create a new person'),
    ...r.candidates.map(u => h('option', { value: u.id }, `${u.displayName} (${u.username})`)), h('option', { value: NEW }, '＋ New person…'))).catch(() => pick.replaceChildren(h('option', { value: '' }, 'Couldn\'t load people')));
  const add = h('button.btn.primary', { disabled: !online, onclick: async () => {
    const r = role.value, u8 = endOfDay(until.value), what = `${r === 'admin' ? 'event admin' : r}${u8 ? ` until ${fmtDay(u8)}` : ''}`;
    if (pick.value === NEW) {
      try { await post('accounts', { displayName: nf.displayName.value.trim(), username: nf.username.value.trim(), password: nf.password.value, email: nf.email.value.trim(), role: r, until: u8 });
        done(`Created ${nf.displayName.value.trim() || nf.username.value.trim()} as ${what}. Give them the username and temporary password; they'll choose their own at first sign-in.`); } catch (x) { fail(x); }
      return;
    }
    if (!pick.value) return toast('Choose a person first', 'bad');
    const label = pick.selectedOptions[0].textContent.replace(/ \(.*\)$/, '');
    post('members', { userId: pick.value, role: r, until: u8 }).then(() => done(`${label} added as ${what}`), fail);
  } }, icon('plus'), 'Add');
  return h('div.panel.stack', h('div.row.between', h('h3', `Crew: ${e.name || 'unnamed event'}`), online ? null : h('span.badge.draft', 'Needs connection')),
    h('p.small.muted', 'A role here covers every contest in the event, including ones added later. A role for a single contest (in that contest\'s Setup) overrides it there.' + (orgAdmin ? ' Event admins run the event: its contests, crew and sign-ups.' : '')),
    h('div.access-add.crew-add', pick, role, h('label.until', h('span.small.muted', 'until'), until), add),
    newForm,
    rows.length ? h('div.list', rows) : h('p.muted', 'Nobody has a role for this whole event yet.'),
    singles.length ? h('p.small.muted', 'Also working on single contests in this event: ', singles.map(u => `${u.displayName} (${evContests.filter(c => (u.contests || {})[c.id]).map(c => `${c.name}: ${u.contests[c.id]}`).join(', ')})`).join('; '), '.') : null);
}

function contestsPanel(onlyEvents) {
  const evs = onlyEvents || eventsList();
  const inEvs = c => !onlyEvents || onlyEvents.some(e => e.id === c.eventId);
  const all = Object.values(S.data.contests).filter(c => !c.deleted && inEvs(c)).sort((a, b) => (evs.indexOf(eventOf(a)) - evs.indexOf(eventOf(b))) || (!!a.archived - !!b.archived) || (a.order ?? 0) - (b.order ?? 0));
  const d = ui.newContest ||= { name: '', type: 'cosplay' };
  if (!d.eventId || !evs.some(e => e.id === d.eventId)) d.eventId = (evs.find(e => !e.archived) || evs[0])?.id || newestEventId();
  const evPick = h('select', { onchange: e => { d.eventId = e.target.value; } }, evs.map(e => h('option', { value: e.id, selected: d.eventId === e.id }, (e.name || 'Unnamed event') + (e.archived ? ' (archived)' : ''))));
  const name = h('input', { type: 'text', placeholder: 'Contest name, e.g. Saturday Masquerade', value: d.name, oninput: e => { d.name = e.target.value; } });
  const type = h('select', { onchange: e => { d.type = e.target.value; } }, Object.entries(TYPE_INFO).map(([k, v]) => h('option', { value: k, selected: d.type === k }, `${v.label} — ${v.hint}`)));
  const count = (coll, c, f = () => true) => Object.values(S.data[coll]).filter(x => x.contestId === c.id && !x.deleted && f(x)).length;
  const people = (c, r) => Object.values(S.data.users).filter(u => crewRoleIn(u, c.id) === r).length;
  return h('div.panel.stack', h('h3', 'Contests'),
    all.length ? h('div.table-wrap', h('table',
      h('thead', h('tr', h('th', 'Contest'), h('th', 'Type'), h('th.r', 'Entries'), h('th.r', 'Judges'), h('th.r', 'Leads'), h('th', ''))),
      h('tbody', all.flatMap((c, i) => [
        evs.length > 1 && (i === 0 || eventOf(all[i - 1]) !== eventOf(c)) ? h('tr.event-head', h('td', { colspan: 6 }, eventOf(c)?.name || 'Unnamed event')) : null,
        h('tr', { style: { opacity: c.archived ? .55 : 1 } },
        h('td', h('b', c.name), c.archived ? h('span.badge', { style: { marginLeft: '8px' } }, 'archived') : null, c.id === curId() ? h('span.badge.checked_in', { style: { marginLeft: '8px' } }, 'open now') : null),
        h('td', TYPE_INFO[c.type]?.label || c.type),
        h('td.r', count('participants', c)),
        h('td.r', people(c, 'judge')),
        h('td.r', people(c, 'lead')),
        h('td', h('div.row', { style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
          isAdmin() && eventsList().length > 1 ? h('select.move-event', { title: 'Move to another event', onchange: e => { mutate('contests', c.id, { eventId: e.target.value }); toast(`Moved ${c.name}`, 'ok'); } },
            eventsList().map(e => h('option', { value: e.id, selected: c.eventId === e.id }, e.name || 'Unnamed event'))) : null,
          c.archived ? null : h('button.btn.sm', { onclick: () => setContest(c.id) }, 'Open'),
          h('button.btn.sm.ghost', {
            onclick: () => {
              if (!c.archived && !confirm(`Archive "${c.name}"? It disappears for everyone except admins. Its data is kept and you can restore it any time.`)) return;
              mutate('contests', c.id, { archived: !c.archived });
            },
          }, c.archived ? 'Restore' : 'Archive'))))]).filter(Boolean))))
      : h('p.muted', 'No contests yet. Create the first one below.'),
    h('h3', 'New contest'),
    h('div.form-grid', name, type, evs.length > 1 ? h('label.field', h('span', 'Event'), evPick) : null),
    h('div', h('button.btn.primary', {
      onclick: () => {
        const nm = name.value.trim();
        if (!nm) { toast('Give the contest a name', 'bad'); return; }
        const id = newId();
        // Defaults mirror the server's, so the contest is usable right away (the server adds the criteria).
        mutate('contests', id, { name: nm, type: d.type, eventId: d.eventId || undefined, stageSeconds: 90, warnSeconds: 15, divisions: DEFAULT_DIVISIONS[d.type], scoresLocked: false, order: all.length + 1 });
        ui.newContest = { name: '', type: 'cosplay', eventId: d.eventId };
        toast(`Created ${nm}. Default criteria arrive with the next sync; give people access in its Contest setup.`, 'ok');
        setContest(id);
      },
    }, icon('plus'), 'Create contest')));
}

function accountsPanel(online) {
  const users = Object.values(S.data.users).sort((a, b) => (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1) || a.displayName.localeCompare(b.displayName));
  const contests = Object.values(S.data.contests).filter(c => !c.deleted).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const call = async (fn, okMsg) => {
    try { await fn(); toast(okMsg, 'ok'); sync(); } catch (e) { toast(e.status ? e.message : 'You need to be online to manage accounts', 'bad'); }
  };
  const access = u => u.role === 'admin' ? [h('span.badge.checked_in', 'admin · all contests')]
    : [...Object.entries(u.events || {}).filter(([eid]) => S.data.events?.[eid] && !S.data.events[eid].deleted)
        .map(([eid, e]) => { const ended = e.until && serverNow() > e.until; return h('span.badge', { class: ended ? 'no_show' : 'checked_in', style: { marginRight: '4px' }, title: ended ? 'This event role has ended' : '' },
          `${S.data.events[eid].name || 'Unnamed event'}: ${e.role === 'admin' ? 'event admin' : roleName(e.role)}${e.until ? (ended ? ' (ended)' : ` until ${fmtDay(e.until)}`) : ''}`); }),
      ...Object.entries(u.contests || {}).filter(([cid]) => S.data.contests[cid] && !S.data.contests[cid].deleted)
        .map(([cid, r]) => h('span.badge', { style: { marginRight: '4px' } }, `${S.data.contests[cid].name}: ${roleName(r)}`))];
  const d = ui.newUser;
  const keep = k => e => { d[k] = e.target.value; };
  const nu = {
    displayName: h('input', { type: 'text', placeholder: 'Display name', value: d.displayName || '', oninput: keep('displayName') }),
    username: h('input', { type: 'text', placeholder: 'username', autocapitalize: 'none', autocomplete: 'off', value: d.username || '', oninput: keep('username') }),
    password: h('input', { type: 'text', placeholder: 'Temporary password (8+, changed at first sign-in)', autocomplete: 'off', value: d.password || '', oninput: keep('password') }),
    email: h('input', { type: 'email', placeholder: 'Email (optional, for password resets)', autocomplete: 'off', value: d.email || '', oninput: keep('email') }),
    kind: h('select', { onchange: keep('kind') }, h('option', { value: 'member', selected: d.kind !== 'admin' }, 'Member — access per contest'), h('option', { value: 'admin', selected: d.kind === 'admin' }, 'Admin — sees and manages everything')),
    cid: h('select', { onchange: keep('cid') }, h('option', { value: '' }, 'Add to contest… (optional)'), contests.filter(c => !c.archived).map(c => h('option', { value: c.id, selected: d.cid === c.id }, c.name))),
    crole: h('select', { onchange: keep('crole') }, ['judge', 'guest', 'coordinator', 'lead', 'viewer', 'tech', 'emcee'].map(r => h('option', { value: r, selected: (d.crole || 'judge') === r }, 'as ' + roleName(r)))),
  };
  return h('div.stack',
    h('div.table-wrap', h('table.edit-table',
      h('thead', h('tr', h('th', 'Name'), h('th', 'Access'), h('th', ''))),
      h('tbody', users.map(u => h('tr', { style: { opacity: u.active ? 1 : .5 } },
        h('td', h('div', u.displayName, u.active ? null : h('span.badge.no_show', { style: { marginLeft: '6px' } }, 'disabled')), h('div.small.muted', u.username, u.email ? ` · ${u.email}` : '')),
        h('td', access(u).length ? access(u) : h('span.muted.small', 'no contests')),
        h('td', h('div.row', { style: { gap: '.3rem', flexWrap: 'nowrap', justifyContent: 'flex-end' } },
          h('button.btn.sm', { disabled: !online, onclick: () => editAccess(u, contests, call) }, 'Access'),
          h('button.btn.sm.ghost', { disabled: !online, onclick: () => { const pw = prompt(`Temporary password for ${u.displayName} (8+ characters). They'll be asked to change it when they sign in:`); if (pw) call(() => api('/api/users/' + u.id, { password: pw }, { method: 'PATCH', token: S.account.token }), 'Password reset'); } }, 'Reset password'),
          h('button.btn.sm.ghost', { disabled: !online || u.id === S.account.user.id, onclick: () => call(() => api('/api/users/' + u.id, { active: !u.active }, { method: 'PATCH', token: S.account.token }), u.active ? 'Account disabled' : 'Account enabled') }, u.active ? 'Disable' : 'Enable')))))))),
    h('h3', 'New account'),
    h('div.form-grid', nu.displayName, nu.username, nu.password, nu.email),
    h('div.form-grid', nu.kind, nu.cid, nu.crole),
    h('div', h('button.btn.primary', {
      disabled: !online,
      onclick: () => call(async () => {
        const contestsMap = nu.kind.value !== 'admin' && nu.cid.value ? { [nu.cid.value]: nu.crole.value } : {};
        await api('/api/users', { username: nu.username.value.trim(), displayName: nu.displayName.value.trim(), password: nu.password.value, role: nu.kind.value, contests: contestsMap, email: nu.email.value.trim() }, { token: S.account.token });
        ui.newUser = { kind: nu.kind.value, cid: nu.cid.value, crole: nu.crole.value };
        nu.username.value = nu.displayName.value = nu.password.value = nu.email.value = '';
      }, 'Account created'),
    }, icon('plus'), 'Create account')));
}

// Event roles: a <select> and an optional end date ("until"), stored as the end of that day on this device's clock.
const EVENT_ROLE_LABELS = { admin: 'Event admin: runs the whole event', lead: 'Lead on every contest', coordinator: 'Coordinator (check-in & stage)', judge: 'Judge', guest: 'Guest judge (scores don\'t count)', viewer: 'Viewer (read-only results)', tech: 'Tech booth', emcee: 'Emcee' };
const fmtDay = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const dayInput = t => { if (!t) return ''; const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const endOfDay = v => v ? new Date(v + 'T23:59:59').getTime() : null;
function eventRoleSelect(value, { withAdmin, noneLabel = 'No event role', disabled } = {}) {
  return h('select', { disabled }, noneLabel ? h('option', { value: '' }, noneLabel) : null,
    Object.entries(EVENT_ROLE_LABELS).filter(([k]) => withAdmin || k !== 'admin').map(([k, v]) => h('option', { value: k, selected: value === k }, v)));
}
function editAccess(u, contests, call) {
  const admin = h('input', { type: 'checkbox', checked: u.role === 'admin', disabled: u.id === S.account.user.id });
  const email = h('input', { type: 'email', value: u.email || '', placeholder: 'Email (optional, for password resets)' });
  const evSel = {}, evUntil = {};
  const evRows = eventsList().map(e => { const cur = (u.events || {})[e.id]; return h('div.ev-role-row',
    h('b', e.name || 'Unnamed event', e.archived ? h('span.small.muted', ' (archived)') : null),
    evSel[e.id] = eventRoleSelect(cur?.role, { withAdmin: true }),
    h('label.until', h('span.small.muted', 'until'), evUntil[e.id] = h('input', { type: 'date', value: dayInput(cur?.until), title: 'Optional: the role stops working after this day' }))); });
  const sel = {};
  const rows = contests.map(c => h('label.field', h('span', c.name + (c.archived ? ' (archived)' : '')),
    sel[c.id] = h('select', h('option', { value: '' }, 'No access'), ['lead', 'coordinator', 'judge', 'guest', 'viewer', ...(c.type === 'makers' ? [] : ['tech', 'emcee'])].map(r => h('option', { value: r, selected: (u.contests || {})[c.id] === r }, roleName(r))))));
  const close = openModal(`Access · ${u.displayName}`, h('div.stack',
    h('label.field', h('span', 'Email'), email),
    h('label.check', admin, 'Admin — sees and manages every contest and all accounts'),
    evRows.length ? h('div.stack', h('h3', 'Event roles'),
      h('p.small.muted', 'A role for an event covers every contest in it, including ones added later. Add an end date to have it stop working after the show. (Ignored while Admin is ticked.)'),
      h('div.ev-roles', evRows)) : null,
    h('h3', 'Single contests'),
    h('p.small.muted', 'A role for one contest overrides their event role there. (Ignored while Admin is ticked.)'),
    contests.length ? h('div.form-grid', rows) : h('p.muted', 'No contests yet.')),
  [
    h('button.btn.ghost', { onclick: () => close() }, 'Cancel'),
    h('button.btn.primary', {
      onclick: () => {
        const map = {}; for (const c of contests) map[c.id] = sel[c.id].value || null;
        const events = {}; for (const e of eventsList()) events[e.id] = evSel[e.id].value ? { role: evSel[e.id].value, until: endOfDay(evUntil[e.id].value) } : null;
        close();
        call(() => api('/api/users/' + u.id, { role: admin.checked ? 'admin' : 'member', contests: map, events, ...(email.value.trim() !== (u.email || '') ? { email: email.value.trim() } : {}) }, { method: 'PATCH', token: S.account.token }), 'Access updated');
      },
    }, 'Save access'),
  ]);
}

function importBox() {
  const makers = isMakers();
  const W = WORDS();
  const ta = h('textarea', { rows: 6, placeholder: makers ? 'number,entry title,maker,category,materials\n1,Mjolnir replica,Sam Lee,Props,EVA foam' : heatsOn() ? 'number,name,character,series,division,heat\n1,Jane Doe,Aloy,Horizon Zero Dawn,Novice,2' : 'number,name,character,series,division\n1,Jane Doe,Aloy,Horizon Zero Dawn,Novice', oninput: e => { ui.importText = e.target.value; } }, ui.importText);
  const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt', onchange: async e => { ta.value = ui.importText = await e.target.files[0].text(); } });
  const preview = h('div.small.muted');
  const COMMON = { number: 'number', '#': 'number', 'entry #': 'number', 'contestant #': 'number', 'judge notes': 'judgeNotes', judgenotes: 'judgeNotes', 'build notes': 'judgeNotes', notes: 'notes', 'staff notes': 'notes', contact: 'contact', email: 'email', 'e-mail': 'email', 'email address': 'email', phone: 'phone', 'phone number': 'phone', 'checked in': 'checkedIn', checkedin: 'checkedIn', division: 'division', category: 'division',
    heat: 'heat', 'heat #': 'heat', 'heat number': 'heat', 'heat no': 'heat', 'walk-up': 'walkUp', 'walk up': 'walkUp', walkup: 'walkUp', 'walk-in': 'walkUp', 'walk in': 'walkUp' };
  const MAP = makers
    ? { ...COMMON, entry: 'title', 'entry title': 'title', title: 'title', piece: 'title', maker: 'name', name: 'name', 'maker name': 'name', materials: 'materials', 'materials & techniques': 'materials', techniques: 'materials' }
    : { ...COMMON, entry: 'number', name: 'name', cosplayer: 'name', 'badge name': 'name', 'cosplay name': 'name', character: 'character', series: 'series', source: 'series', franchise: 'series',
      music: 'music', 'music cue': 'music', sound: 'music', lighting: 'lighting', lights: 'lighting', intro: 'intro', 'emcee intro': 'intro', pronunciation: 'pronunciation', 'say it': 'pronunciation' };
  const updating = () => ui.importMode === 'update';
  const parse = () => {
    const rows = parseCSV(ta.value.trim());
    if (rows.length < 2) return [];
    const cols = rows[0].map(c => MAP[c.trim().toLowerCase()] || null);
    return rows.slice(1).map(r => { const o = {}; cols.forEach((k, i) => { if (k && r[i] != null && r[i].trim() !== '') o[k] = r[i].trim(); }); return o; })
      .filter(o => updating() ? o.number : (o.name || o.title));
  };
  // Update mode: fill in details on entries you already have, matched by number. Blank cells change nothing.
  const byNumber = () => new Map(participants().map(p => [String(p.number).trim(), p]));
  const runUpdate = r => {
    const have = byNumber();
    const hits = r.filter(o => have.has(String(o.number))), misses = r.filter(o => !have.has(String(o.number)));
    const fields = [...new Set(hits.flatMap(o => Object.keys(o)))].filter(k => !['number', 'heat', 'walkUp', 'checkedIn'].includes(k));
    if (!hits.length) { toast(`None of those numbers match an entry in ${settings().name}`, 'bad'); return; }
    if (!fields.length) { toast('Nothing to update: add a column such as email next to the number', 'bad'); return; }
    if (!confirm(`Update ${hits.length} ${hits.length === 1 ? W.one : W.many} in ${settings().name}? This fills in: ${fields.join(', ')}.${misses.length ? `\n\n${misses.length} row${misses.length === 1 ? '' : 's'} (#${misses.map(o => o.number).join(', #')}) don't match an entry and will be skipped.` : ''}`)) return;
    let changed = 0;
    for (const o of hits) {
      const p = have.get(String(o.number)), patch = {};
      for (const k of fields) if (o[k] != null && o[k] !== (p[k] ?? '')) patch[k] = o[k];
      if (Object.keys(patch).length) { mutate('participants', p.id, patch); changed++; }
    }
    ta.value = ui.importText = '';
    toast(`Updated ${changed} ${changed === 1 ? W.one : W.many}${hits.length - changed ? ` (${hits.length - changed} already up to date)` : ''}${misses.length ? `. Skipped ${misses.length} that didn't match` : ''}`, misses.length ? 'bad' : 'ok');
  };
  const mode = h('select', { 'aria-label': 'What to do', onchange: e => { ui.importMode = e.target.value; } },
    h('option', { value: 'add', selected: !updating() }, `Add as new ${W.many}`),
    h('option', { value: 'update', selected: updating() }, `Update ${W.many} I already have (matched by number)`));
  return h('div.stack', file, ta, h('label.field', h('span', 'Rows are'), mode), preview, h('div.row',
    h('button.btn', { onclick: () => { const r = parse(); if (updating()) { const have = byNumber(); const n = r.filter(o => have.has(String(o.number))).length; preview.textContent = r.length ? `${n} of ${r.length} rows match an existing ${W.one} by number.` : 'Nothing recognised: check the header row has a "number" column.'; return; } preview.textContent = r.length ? `${r.length} ${W.many} found. First: ${partLabel(r[0])}${partSub(r[0]) ? ' · ' + partSub(r[0]) : ''}` : `Nothing recognised — check the header row has a "${makers ? 'entry title or maker' : 'name'}" column.`; } }, 'Preview'),
    h('button.btn.primary', {
      onclick: () => {
        const r = parse();
        if (!r.length) { toast('Nothing to import', 'bad'); return; }
        if (updating()) { runUpdate(r); return; }
        const existing = new Set(participants().map(p => String(p.number)));
        const dup = r.filter(o => o.number && existing.has(String(o.number))).length;
        const H = settings().heats || 0;
        const yes = v => /^(y|yes|true|1|x)$/i.test(v || '');
        const badHeat = H ? r.filter(o => o.heat && !(Number(o.heat) >= 1 && Number(o.heat) <= H && Number.isInteger(Number(o.heat)))).length : 0;
        const noHeat = H ? r.filter(o => !o.heat).length : 0;
        const notes = [dup ? `${dup} have numbers that already exist (they'll be added as duplicates).` : '',
          badHeat ? `${badHeat} have a heat that isn't 1–${H}; they'll be placed automatically.` : '',
          noHeat ? `${noHeat} have no heat; they'll go to the heat with the most room.` : '',
          !H && r.some(o => o.heat) ? 'Heat numbers are ignored because this contest has no heats (set them in Contest settings first).' : ''].filter(Boolean);
        if (!confirm(`Import ${r.length} ${W.many} into ${settings().name}?${notes.length ? '\n\n' + notes.join('\n') : ''}`)) return;
        let n = parseInt(nextNumber()), over = new Map(), unplaced = 0;
        r.forEach(o => {
          const ci = yes(o.checkedIn), wu = yes(o.walkUp);
          const rec = { ...o, contestId: curId(), number: o.number || String(n++), checkedIn: ci, status: ci ? 'checked_in' : 'registered' };
          delete rec.heat; delete rec.walkUp;
          if (H) {
            let hv = Number(o.heat);
            if (!(Number.isInteger(hv) && hv >= 1 && hv <= H)) { hv = nextFreeHeat(wu); if (!hv) unplaced++; }
            else if (!heatHasRoom(hv, wu)) over.set(hv, (over.get(hv) || 0) + 1);
            Object.assign(rec, { heat: hv || null, walkUp: wu });
          }
          mutate('participants', newId(), rec); // applied locally at once, so the next row sees the updated heat counts
        });
        ta.value = ui.importText = '';
        const warn = [...over].map(([hv, k]) => `${heatLabel(hv)} is over its limit by ${k}`).concat(unplaced ? [`${unplaced} couldn't be placed because every heat is full`] : []);
        toast(`Imported ${r.length} ${W.many}` + (warn.length ? '. ' + warn.join('; ') + '.' : ''), warn.length ? 'bad' : 'ok');
      },
    }, 'Import')));
}

// ============================================================ app updates
// The app is saved on the device so it works offline. When a new version is published, the service worker
// downloads it in the background; once it's ready we offer a reload (never forced: someone may be mid-score).
const APP_VERSION = 'spotlight-v54'; // keep in step with VERSION in sw.js
function showUpdateBar() {
  if (document.getElementById('update-bar')) return;
  const bar = h('div#update-bar.update-bar', { role: 'status' },
    h('span', 'A new version of Spotlight is ready.'),
    h('button.btn.sm.primary', { onclick: async () => { try { await saveNow(); } catch { /* reload anyway */ } location.reload(); } }, 'Reload now'),
    h('button.btn.sm.ghost', { onclick: () => bar.remove() }, 'Later'));
  document.body.appendChild(bar);
}
function watchForUpdates() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const hadController = !!navigator.serviceWorker.controller; // first visit: nothing to replace
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) showUpdateBar(); });
  navigator.serviceWorker.register('sw.js').then(reg => {
    let last = Date.now();
    const check = () => { if (navigator.onLine !== false) { last = Date.now(); reg.update().catch(() => {}); } };
    setInterval(check, 30 * 60 * 1000);                       // apps left open all day still hear about updates
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - last > 5 * 60 * 1000) check(); });
  }).catch(() => {});
}

// ============================================================ boot
(async function boot() {
  watchForUpdates();
  connectEvents();
  try {
    let tabUser = null; try { tabUser = sessionStorage.getItem('cj-active'); } catch {}
    const active = tabUser || await kv(DEVICE_DB, 'active');
    const acc = active && (await getAccounts())[active];
    if (acc) { await startSession(acc); return; }
  } catch (e) { console.error(e); }
  render();
})();
