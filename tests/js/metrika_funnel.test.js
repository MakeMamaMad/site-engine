'use strict';
// Funnel goals in frontend/metrika.js, run in a vm sandbox with DOM mocks.
// Run: node --test tests/js/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const METRIKA_SRC = fs.readFileSync(path.join(ROOT, 'frontend', 'metrika.js'), 'utf8');
const COUNTER = 106240080;
const CALC_IDS = ['axle', 'load_distribution', 'fuel', 'rto'];

class El {
  constructor(tag, attrs, parent, base) {
    this.tagName = tag;
    this.nodeType = 1;
    this.attrs = attrs || {};
    this.parentNode = parent || null;
    if (tag === 'A' && this.attrs.href != null) {
      try { this.href = new URL(this.attrs.href, base || 'https://spec-avtoportal.ru/').href; } catch (e) { this.href = String(this.attrs.href); }
    }
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? String(this.attrs[name]) : null;
  }
}

function makeEvent(type, target, extra) {
  return Object.assign({
    type, target, isTrusted: true, button: 0, detail: 1, defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stopped = true; },
  }, extra || {});
}

// Loads the real metrika.js. opts: path, search, ua, webdriver, storage.
function load(opts) {
  opts = opts || {};
  const pathname = opts.path || '/tools/nagruzka-na-os/';
  const href = 'https://spec-avtoportal.ru' + pathname + (opts.search || '');
  const listeners = {};
  const inserted = [];
  const timers = [];
  let timerSeq = 0;
  const store = Object.assign({}, opts.storage || {});
  const document = {
    addEventListener(type, fn, capture) { (listeners[type] = listeners[type] || []).push({ fn, capture }); },
    createElement(tag) { return { tagName: String(tag).toUpperCase() }; },
    getElementsByTagName() { return [{ parentNode: { insertBefore(el) { inserted.push(el); } } }]; },
  };
  const sandbox = {
    document,
    location: { pathname, search: opts.search || '', href },
    navigator: { webdriver: !!opts.webdriver, userAgent: opts.ua || 'Mozilla/5.0 (Windows NT 10.0) Chrome/130 Safari/537.36' },
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; },
    },
    URL, URLSearchParams,
    setTimeout(fn, ms) { const id = ++timerSeq; timers.push({ id, fn, ms }); return id; },
    clearTimeout(id) { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(METRIKA_SRC, sandbox, { filename: 'metrika.js' });
  const calls = [];
  const env = {
    w: sandbox, listeners, inserted, timers, calls, store,
    initQueue: () => (sandbox.ym && sandbox.ym.a ? Array.from(sandbox.ym.a, a => Array.from(a)) : []),
    // Replace the queue stub with a recorder; ret is what ym returns.
    record(ret) { sandbox.ym = function () { calls.push(Array.from(arguments)); return ret; }; return env; },
    // Objects come from the sandbox realm; JSON makes them comparable here.
    goals: () => calls.filter(c => c[1] === 'reachGoal').map(c => [c[2], JSON.parse(JSON.stringify(c[3]))]),
    dispatch(type, ev) {
      ev.type = type;
      (listeners[type] || []).forEach(l => l.fn.call(document, ev));
      return ev;
    },
    flush() { const due = timers.splice(0); due.forEach(t => t.fn()); return due; },
  };
  return env;
}

function calcDom(id) {
  const box = new El('SECTION', { 'data-specavto-calc': id });
  const wrap = new El('DIV', { class: 'calc-row' }, box);
  const input = new El('INPUT', { id: 'f-km' }, wrap);
  const select = new El('SELECT', { id: 'calc-road' }, wrap);
  const preset = new El('BUTTON', { 'data-preset': 'p1' }, box);
  const presetLabel = new El('SPAN', {}, preset);
  const mode = new El('DIV', { 'data-mode': 'dist' }, box);
  const text = new El('P', { class: 'calc-note' }, box);
  return { box, input, select, preset, presetLabel, mode, text };
}

function link(href) {
  const a = new El('A', { href });
  const label = new El('SPAN', {}, a);
  return { a, label };
}

// ---- existing behaviour -------------------------------------------------

test('existing init 106240080 is kept with the same options and loads tag.js', () => {
  const env = load();
  const init = env.initQueue().find(a => a[1] === 'init');
  assert.ok(init, 'init call queued');
  assert.equal(init[0], COUNTER);
  assert.deepEqual(JSON.parse(JSON.stringify(init[2])), { clickmap: true, trackLinks: true, accurateTrackBounce: true });
  assert.equal(env.inserted.length, 1);
  assert.equal(env.inserted[0].src, 'https://mc.yandex.ru/metrika/tag.js');
  assert.equal(typeof env.w.SpecAvtoFunnel.start, 'function');
  assert.equal(typeof env.w.SpecAvtoFunnel.result, 'function');
});

test('loading the page sends no funnel goal by itself', () => {
  const env = load();
  assert.equal(env.initQueue().filter(a => a[1] === 'reachGoal').length, 0);
});

test('opt-out ?notrack=1: no init, no funnel goals, API stays a safe no-op', () => {
  const env = load({ search: '?notrack=1' });
  assert.equal(env.store.specavto_notrack, '1');
  assert.equal(env.w.ym, undefined);
  assert.equal(env.inserted.length, 0);
  const d = calcDom('axle');
  env.dispatch('input', makeEvent('input', d.input));
  assert.equal(env.w.SpecAvtoFunnel.start('axle', makeEvent('input', d.input)), false);
  env.w.SpecAvtoFunnel.result('axle', true);
  assert.equal(env.timers.length, 0);
  // even if some other script defines ym later, opt-out still blocks goals
  env.record();
  env.dispatch('input', makeEvent('input', d.input));
  env.dispatch('click', makeEvent('click', link('https://satpricep.by/').a));
  env.w.SpecAvtoFunnel.result('axle', true);
  env.flush();
  assert.deepEqual(env.goals(), []);
});

test('headless browsers and the legacy redirect page are not tracked', () => {
  for (const opts of [{ ua: 'Mozilla/5.0 HeadlessChrome/120' }, { webdriver: true }, { path: '/article.html' }]) {
    const env = load(opts);
    assert.equal(env.w.ym, undefined, JSON.stringify(opts));
    env.record();
    env.dispatch('input', makeEvent('input', calcDom('fuel').input));
    assert.deepEqual(env.goals(), []);
  }
});

// ---- calc_start / calc_complete -------------------------------------------

test('trusted input in a marked calculator sends calc_start with only the id', () => {
  const env = load().record();
  const d = calcDom('axle');
  const ev = env.dispatch('input', makeEvent('input', d.input));
  assert.deepEqual(env.goals(), [['calc_start', { calc: 'axle' }]]);
  assert.equal(env.calls[0][0], COUNTER);
  assert.equal(ev.defaultPrevented, false);
  assert.equal(ev.stopped, false);
});

test('untrusted (scripted) events never start the funnel', () => {
  const env = load().record();
  const d = calcDom('axle');
  env.dispatch('input', makeEvent('input', d.input, { isTrusted: false }));
  env.dispatch('change', makeEvent('change', d.select, { isTrusted: undefined }));
  env.dispatch('click', makeEvent('click', d.preset, { isTrusted: 'true' }));
  assert.equal(env.w.SpecAvtoFunnel.start('axle', { isTrusted: false }), false);
  assert.equal(env.w.SpecAvtoFunnel.start('axle'), false);
  env.w.SpecAvtoFunnel.result('axle', true);
  env.flush();
  assert.deepEqual(env.goals(), []);
});

test('automatic calculation at load (valid result without interaction) is not counted', () => {
  const env = load().record();
  env.w.SpecAvtoFunnel.result('axle', true);
  env.w.SpecAvtoFunnel.result('axle', true);
  assert.equal(env.timers.length, 0);
  env.flush();
  assert.deepEqual(env.goals(), []);
});

test('no start means no complete, even after many valid results', () => {
  const env = load().record();
  const d = calcDom('fuel');
  env.dispatch('click', makeEvent('click', d.text)); // not a control
  for (let i = 0; i < 3; i++) env.w.SpecAvtoFunnel.result('fuel', true);
  env.flush();
  assert.deepEqual(env.goals(), []);
});

test('valid result after start sends calc_complete after ~1200 ms, once', () => {
  const env = load().record();
  const d = calcDom('rto');
  env.dispatch('change', makeEvent('change', d.select));
  env.w.SpecAvtoFunnel.result('rto', true);
  assert.deepEqual(env.goals(), [['calc_start', { calc: 'rto' }]]);
  assert.equal(env.timers.length, 1);
  assert.ok(env.timers[0].ms >= 1000 && env.timers[0].ms <= 1500, 'delay about 1200 ms');
  env.flush();
  env.w.SpecAvtoFunnel.result('rto', true);
  env.dispatch('input', makeEvent('input', d.input));
  env.flush();
  assert.deepEqual(env.goals(), [['calc_start', { calc: 'rto' }], ['calc_complete', { calc: 'rto' }]]);
});

test('an overload verdict on correct data counts as complete (valid=true)', () => {
  // Calculators report validity of the data, not whether the verdict is "ok".
  const env = load().record();
  const d = calcDom('load_distribution');
  env.dispatch('click', makeEvent('click', d.presetLabel));
  env.w.SpecAvtoFunnel.result('load_distribution', true);
  env.flush();
  assert.deepEqual(env.goals().map(g => g[0]), ['calc_start', 'calc_complete']);
});

test('invalid result cancels a pending complete; a later valid one completes', () => {
  const env = load().record();
  const d = calcDom('axle');
  env.dispatch('input', makeEvent('input', d.input));
  env.w.SpecAvtoFunnel.result('axle', true);
  env.w.SpecAvtoFunnel.result('axle', false);
  assert.equal(env.timers.length, 0);
  env.flush();
  assert.deepEqual(env.goals().map(g => g[0]), ['calc_start']);
  for (const bad of [0, 1, 'true', null, undefined, {}]) env.w.SpecAvtoFunnel.result('axle', bad);
  env.flush();
  assert.deepEqual(env.goals().map(g => g[0]), ['calc_start']);
  env.w.SpecAvtoFunnel.result('axle', true);
  env.flush();
  assert.deepEqual(env.goals().map(g => g[0]), ['calc_start', 'calc_complete']);
});

test('repeated valid results restart the delay instead of stacking timers', () => {
  const env = load().record();
  env.dispatch('input', makeEvent('input', calcDom('fuel').input));
  for (let i = 0; i < 5; i++) env.w.SpecAvtoFunnel.result('fuel', true);
  assert.equal(env.timers.length, 1);
  env.flush();
  assert.equal(env.goals().filter(g => g[0] === 'calc_complete').length, 1);
});

test('duplicate interactions send calc_start once per calculator', () => {
  const env = load().record();
  const d = calcDom('axle');
  for (let i = 0; i < 4; i++) {
    env.dispatch('input', makeEvent('input', d.input));
    env.dispatch('change', makeEvent('change', d.select));
    env.dispatch('click', makeEvent('click', d.preset));
  }
  assert.deepEqual(env.goals(), [['calc_start', { calc: 'axle' }]]);
});

test('all four calculator ids are tracked independently', () => {
  const env = load().record();
  for (const id of CALC_IDS) {
    env.dispatch('input', makeEvent('input', calcDom(id).input));
    env.w.SpecAvtoFunnel.result(id, true);
  }
  env.flush();
  for (const id of CALC_IDS) {
    assert.equal(env.goals().filter(g => g[0] === 'calc_start' && g[1].calc === id).length, 1, id);
    assert.equal(env.goals().filter(g => g[0] === 'calc_complete' && g[1].calc === id).length, 1, id);
  }
});

test('preset buttons and mode tabs count as controls, plain text does not', () => {
  const env = load().record();
  const a = calcDom('rto');
  env.dispatch('click', makeEvent('click', a.text));
  assert.deepEqual(env.goals(), []);
  env.dispatch('click', makeEvent('click', a.mode));
  assert.deepEqual(env.goals(), [['calc_start', { calc: 'rto' }]]);
});

test('bogus calculator ids and elements outside a container are ignored', () => {
  const env = load().record();
  for (const id of ['', 'evil', '__proto__', 'constructor', 'toString', 'AXLE', 'axle ']) {
    env.dispatch('input', makeEvent('input', calcDom(id).input));
    assert.equal(env.w.SpecAvtoFunnel.start(id, makeEvent('input', null)), false);
    env.w.SpecAvtoFunnel.result(id, true);
  }
  env.w.SpecAvtoFunnel.result({}, true);
  env.dispatch('input', makeEvent('input', new El('INPUT', {})));
  env.dispatch('input', makeEvent('input', null));
  (env.listeners.input || []).forEach(l => l.fn(null));
  (env.listeners.click || []).forEach(l => l.fn(undefined));
  env.flush();
  assert.deepEqual(env.goals(), []);
});

test('missing ym: nothing is sent and start is not marked, so it is retried later', () => {
  const env = load();
  env.w.ym = undefined;
  const d = calcDom('fuel');
  env.dispatch('input', makeEvent('input', d.input));
  env.w.SpecAvtoFunnel.result('fuel', true);
  env.flush();
  env.record();
  env.w.SpecAvtoFunnel.result('fuel', true);
  env.flush();
  assert.deepEqual(env.goals(), [], 'no complete without a sent start');
  env.dispatch('input', makeEvent('input', d.input));
  env.w.SpecAvtoFunnel.result('fuel', true);
  env.flush();
  assert.deepEqual(env.goals().map(g => g[0]), ['calc_start', 'calc_complete']);
});

test('throwing ym on start: no exception, not started, no complete later', () => {
  const env = load();
  env.w.ym = () => { throw new Error('blocked'); };
  const d = calcDom('axle');
  assert.doesNotThrow(() => env.dispatch('input', makeEvent('input', d.input)));
  env.w.SpecAvtoFunnel.result('axle', true);
  assert.equal(env.timers.length, 0);
  env.record();
  env.w.SpecAvtoFunnel.result('axle', true);
  env.flush();
  assert.deepEqual(env.goals(), []);
});

test('throwing ym on complete: not counted as sent, retried on the next valid result', () => {
  const env = load().record();
  const d = calcDom('rto');
  env.dispatch('input', makeEvent('input', d.input));
  env.w.SpecAvtoFunnel.result('rto', true);
  const ok = env.w.ym;
  env.w.ym = () => { throw new Error('blocked'); };
  assert.doesNotThrow(() => env.flush());
  env.w.ym = ok;
  env.w.SpecAvtoFunnel.result('rto', true);
  env.flush();
  assert.deepEqual(env.goals().map(g => g[0]), ['calc_start', 'calc_complete']);
});

test('the return value of ym is not used as a success signal (queue stub returns undefined)', () => {
  for (const ret of [undefined, false, null, 0]) {
    const env = load().record(ret);
    env.dispatch('input', makeEvent('input', calcDom('axle').input));
    env.dispatch('input', makeEvent('input', calcDom('axle').input));
    env.w.SpecAvtoFunnel.result('axle', true);
    env.flush();
    assert.deepEqual(env.goals().map(g => g[0]), ['calc_start', 'calc_complete'], String(ret));
  }
});

test('funnel goals go through the real queue stub with counter 106240080', () => {
  const env = load(); // keep the stub created by the existing init
  env.dispatch('input', makeEvent('input', calcDom('fuel').input));
  const q = env.initQueue();
  assert.deepEqual(q.map(a => a[1]), ['init', 'reachGoal']);
  assert.equal(q[1][0], COUNTER);
  assert.equal(q[1][2], 'calc_start');
});

// ---- /embed/ -------------------------------------------------------------

test('embed iframe: page analytics unchanged, but no funnel goals at all', () => {
  const env = load({ path: '/embed/nagruzka-na-os/' });
  const init = env.initQueue().find(a => a[1] === 'init');
  assert.ok(init && init[0] === COUNTER, 'existing init still runs on embed');
  assert.equal(env.inserted.length, 1);
  for (const t of ['input', 'change', 'auxclick']) assert.equal((env.listeners[t] || []).length, 0, t);
  const d = calcDom('axle');
  const ev = makeEvent('input', d.input);
  (env.listeners.input || []).forEach(l => l.fn(ev));
  assert.equal(env.w.SpecAvtoFunnel.start('axle', ev), false);
  env.w.SpecAvtoFunnel.result('axle', true);
  env.flush();
  (env.listeners.click || []).forEach(l => l.fn(makeEvent('click', link('https://satpricep.by/').a)));
  assert.deepEqual(env.initQueue().filter(a => a[1] === 'reachGoal'), []);
  env.record();
  env.w.SpecAvtoFunnel.start('axle', ev);
  env.w.SpecAvtoFunnel.result('axle', true);
  env.flush();
  assert.deepEqual(env.goals(), []);
});

test('only paths starting with /embed/ are treated as embed', () => {
  const env = load({ path: '/tools/embed/x/' }).record();
  env.dispatch('input', makeEvent('input', calcDom('axle').input));
  assert.deepEqual(env.goals(), [['calc_start', { calc: 'axle' }]]);
});

// ---- partner links -------------------------------------------------------

test('exact SAT hosts send partner_click once per page with target only', () => {
  const env = load().record();
  for (const href of ['https://satpricep.by/', 'https://www.satpricep.by/catalog/?utm_source=x', 'http://SATPRICEP.BY/a']) {
    const l = link(href);
    env.dispatch('click', makeEvent('click', l.label));
  }
  assert.deepEqual(env.goals(), [['partner_click', { target: 'sat' }]]);
});

test('spoofed, credentialed or non-http links are not counted', () => {
  const env = load().record();
  const bad = [
    'https://satpricep.by.evil.example/', 'https://evil.example/?go=satpricep.by', 'https://evilsatpricep.by/',
    'https://user:pw@satpricep.by/', 'https://user@www.satpricep.by/', 'https://satpricep.by@evil.example/',
    'ftp://satpricep.by/', 'javascript:alert(1)//satpricep.by', 'https://satpricep.by:8443/',
    'https://pricepvtest.online.evil.example/', 'https://www.pricepvtest.online/', 'https://m.satpricep.by/',
    '/go?to=https://satpricep.by/', '',
  ];
  for (const href of bad) env.dispatch('click', makeEvent('click', link(href).a));
  env.dispatch('click', makeEvent('click', new El('A', {})));
  assert.deepEqual(env.goals(), []);
});

test('test-drive site sends its own test_drive_click, separate from SAT', () => {
  const env = load().record();
  env.dispatch('click', makeEvent('click', link('https://pricepvtest.online/form').a));
  env.dispatch('click', makeEvent('click', link('http://pricepvtest.online/').a));
  env.dispatch('click', makeEvent('click', link('https://satpricep.by/').a));
  assert.deepEqual(env.goals(), [['test_drive_click', { target: 'test_drive' }], ['partner_click', { target: 'sat' }]]);
});

test('keyboard activation and middle click are counted; right click and fake clicks are not', () => {
  const kb = load().record();
  kb.dispatch('click', makeEvent('click', link('https://satpricep.by/').a, { detail: 0, button: 0 }));
  assert.deepEqual(kb.goals(), [['partner_click', { target: 'sat' }]]);

  const mid = load().record();
  mid.dispatch('auxclick', makeEvent('auxclick', link('https://pricepvtest.online/').a, { button: 1 }));
  assert.deepEqual(mid.goals(), [['test_drive_click', { target: 'test_drive' }]]);

  const other = load().record();
  other.dispatch('auxclick', makeEvent('auxclick', link('https://satpricep.by/').a, { button: 2 }));
  other.dispatch('click', makeEvent('click', link('https://satpricep.by/').a, { button: 2 }));
  other.dispatch('click', makeEvent('click', link('https://satpricep.by/').a, { isTrusted: false }));
  assert.deepEqual(other.goals(), []);
});

test('partner click never blocks or stops navigation, even when ym throws', () => {
  const env = load();
  env.w.ym = () => { throw new Error('blocked'); };
  const ev = env.dispatch('click', makeEvent('click', link('https://satpricep.by/').a));
  assert.equal(ev.defaultPrevented, false);
  assert.equal(ev.stopped, false);
  env.record();
  const ev2 = env.dispatch('click', makeEvent('click', link('https://satpricep.by/').a));
  assert.equal(ev2.defaultPrevented, false);
  assert.deepEqual(env.goals(), [['partner_click', { target: 'sat' }]], 'failed send is not deduplicated');
});

test('partner clicks are not sent with opt-out or when ym is missing', () => {
  const off = load({ storage: { specavto_notrack: '1' } });
  assert.doesNotThrow(() => off.dispatch('click', makeEvent('click', link('https://satpricep.by/').a)));
  off.record();
  off.dispatch('click', makeEvent('click', link('https://satpricep.by/').a));
  assert.deepEqual(off.goals(), []);

  const missing = load();
  delete missing.w.ym;
  assert.doesNotThrow(() => missing.dispatch('click', makeEvent('click', link('https://satpricep.by/').a)));
});

test('payloads are enums only: no URLs, user input, numbers or contacts', () => {
  const env = load().record();
  for (const id of CALC_IDS) {
    const d = calcDom(id);
    d.input.value = '12345 ivan@example.com +7 900 000-00-00';
    env.dispatch('input', makeEvent('input', d.input));
    env.w.SpecAvtoFunnel.result(id, true);
  }
  env.flush();
  env.dispatch('click', makeEvent('click', link('https://satpricep.by/?email=ivan@example.com&phone=79000000000').a));
  env.dispatch('auxclick', makeEvent('auxclick', link('https://pricepvtest.online/?name=Ivan').a, { button: 1 }));
  const allowed = { calc: CALC_IDS, target: ['sat', 'test_drive'] };
  const goals = ['calc_start', 'calc_complete', 'partner_click', 'test_drive_click'];
  assert.equal(env.calls.length, 10);
  for (const c of env.calls) {
    assert.equal(c.length, 4);
    assert.equal(c[0], COUNTER);
    assert.equal(c[1], 'reachGoal');
    assert.ok(goals.includes(c[2]), c[2]);
    const keys = Object.keys(c[3]);
    assert.equal(keys.length, 1);
    assert.ok(allowed[keys[0]] && allowed[keys[0]].includes(c[3][keys[0]]), JSON.stringify(c[3]));
  }
  const blob = JSON.stringify(env.calls.map(c => c.slice(1)));
  assert.doesNotMatch(blob, /http|@|\d|ivan|example/i);
});

// ---- real calculator code: fuel raw inputs -------------------------------

function pyRaw(src, re) {
  const m = src.match(re);
  assert.ok(m, 'raw JS block found: ' + re);
  return m[1];
}

const FUEL_PY = fs.readFileSync(path.join(ROOT, 'tools', 'fuel_calculator.py'), 'utf8');
const FUEL_PAGE_JS = pyRaw(FUEL_PY, /FUEL_JS = r"""([\s\S]*?)"""/) + pyRaw(FUEL_PY, /return FUEL_JS \+ r"""([\s\S]*?)"""/);
const FUEL_DEFAULTS = { km: '1500', loadedKm: '1500', winterPct: '0', emptyL: '26', fullL: '34', payload: '20', cargo: '16', price: '70', tank: '600' };

function fuelPage(funnel) {
  const els = {};
  const inputs = [];
  for (const [k, v] of Object.entries(FUEL_DEFAULTS)) {
    const listeners = {};
    const el = { value: v, addEventListener(t, fn) { listeners[t] = fn; }, fire(t) { listeners[t](); } };
    els['#f-' + k] = el;
    inputs.push(el);
  }
  for (const id of ['#f-result', '#calc-verdict', '#f-warn']) els[id] = { innerHTML: '', textContent: '', className: '' };
  const sandbox = {
    document: {
      querySelector: s => els[s] || null,
      querySelectorAll: s => (s === '#fuel-form input' ? inputs : []),
    },
  };
  if (funnel !== undefined) sandbox.SpecAvtoFunnel = funnel;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(FUEL_PAGE_JS, sandbox, { filename: 'fuel_page.js' });
  return {
    set(k, v) { els['#f-' + k].value = v; els['#f-' + k].fire('input'); },
    verdict: () => els['#calc-verdict'].innerHTML,
  };
}

test('fuel calculator page JS runs without the funnel API and with a throwing one', () => {
  assert.doesNotThrow(() => fuelPage(undefined).set('km', '900'));
  assert.doesNotThrow(() => fuelPage({ result() { throw new Error('x'); } }).set('km', '900'));
  assert.doesNotThrow(() => fuelPage({ result: 'not a function' }).set('km', '900'));
});

test('fuel calculator reports invalid raw inputs and valid strict numbers', () => {
  const cases = [
    [{}, true],
    [{ km: ' 1500 ' }, true],
    [{ price: '70,5' }, true],
    [{ winterPct: '' }, true],
    [{ cargo: '0', loadedKm: '0' }, true],
    [{ tank: '' }, true],
    [{ km: '12abc' }, false],
    [{ km: '' }, false],
    [{ km: '0' }, false],
    [{ km: '-100' }, false],
    [{ km: 'Infinity' }, false],
    [{ km: '1 500' }, false],
    [{ price: '' }, false],
    [{ price: '70р' }, false],
    [{ emptyL: '0' }, false],
    [{ fullL: 'abc' }, false],
    [{ winterPct: '-5' }, false],
    [{ cargo: '5x' }, false],
    [{ tank: '1,2,3' }, false],
  ];
  for (const [patch, expected] of cases) {
    const seen = [];
    const page = fuelPage({ result: (id, ok) => seen.push([id, ok]) });
    assert.deepEqual(seen, [['fuel', true]], 'initial auto calc reports defaults as valid');
    for (const [k, v] of Object.entries(patch)) page.set(k, v);
    if (!Object.keys(patch).length) page.set('km', '1500');
    const last = seen[seen.length - 1];
    assert.equal(last[0], 'fuel');
    assert.equal(last[1], expected, JSON.stringify(patch));
  }
});

test('fuel page with real metrika.js: auto calc at load sends nothing, typing then completes', () => {
  const env = load({ path: '/tools/rashod-topliva/' }).record();
  // The inline calculator runs before the deferred counter script in a browser;
  // here the API already exists, so the load-time result must still be ignored.
  const page = fuelPage(env.w.SpecAvtoFunnel);
  env.flush();
  assert.deepEqual(env.goals(), []);
  const box = calcDom('fuel');
  env.dispatch('input', makeEvent('input', box.input));
  page.set('km', '1200');
  env.flush();
  assert.deepEqual(env.goals().map(g => g[0]), ['calc_start', 'calc_complete']);
  page.set('km', 'abc');
  env.flush();
  assert.equal(env.goals().length, 2);
});
