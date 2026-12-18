// Owner opt-out: open any page with ?notrack=1 once in a browser to stop
// counting visits from it (?notrack=0 turns counting back on).
(function(){
  try {
    var q = new URLSearchParams(location.search).get('notrack');
    if (q === '1') localStorage.setItem('specavto_notrack', '1');
    if (q === '0') localStorage.removeItem('specavto_notrack');
    if (localStorage.getItem('specavto_notrack') === '1') { window.__specavtoNoTrack = true; }
  } catch (e) {}
  // Automated browsers: about half of all "visits" were headless crawlers
  // (Singapore, 1 second, always on /article.html). They skew every report.
  try {
    if (navigator.webdriver || /HeadlessChrome|Lighthouse|PhantomJS|Puppeteer|Playwright/i.test(navigator.userAgent)) {
      window.__specavtoNoTrack = true;
    }
  } catch (e) {}
  // /article.html is only a legacy redirect to /news/<slug>/; a real reader is
  // counted on the page they land on, so the redirect page itself is not.
  if (/\/article\.html$/.test(location.pathname)) window.__specavtoNoTrack = true;
})();
if (!window.__specavtoNoTrack) {
(function(m,e,t,r,i,k,a){
  m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};
  m[i].l=1*new Date();
  k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a);
})(window, document, "script", "https://mc.yandex.ru/metrika/tag.js", "ym");

ym(106240080, "init", {
  clickmap: true,
  trackLinks: true,
  accurateTrackBounce: true
});
}
// Funnel goals: calc_start / calc_complete for four calculators and clicks to
// the partner sites. Only enum values are sent (calculator id or target),
// never what the user typed, numbers or URLs. Iframe pages under /embed/ keep
// the page analytics above but send no funnel goals.
(function(w, d){
  var COUNTER = 106240080;
  var CALCS = {axle: 1, load_distribution: 1, fuel: 1, rto: 1};
  var DELAY = 1200;
  var PARTNERS = {'satpricep.by': 'sat', 'www.satpricep.by': 'sat', 'pricepvtest.online': 'test_drive'};
  var GOALS = {sat: 'partner_click', test_drive: 'test_drive_click'};
  var embed = true;
  try { embed = /^\/embed\//.test(String(w.location.pathname)); } catch (e) {}
  var state = {};
  var clicked = {};

  function own(o, k){ return Object.prototype.hasOwnProperty.call(o, k); }
  function enabled(){ return !embed && !w.__specavtoNoTrack; }
  function emit(goal, params){
    if (!enabled() || typeof w.ym !== 'function') return false;
    try { w.ym(COUNTER, 'reachGoal', goal, params); return true; } catch (e) { return false; }
  }
  function slot(id){
    if (typeof id !== 'string' || !own(CALCS, id)) return null;
    if (!own(state, id)) state[id] = {started: false, done: false, timer: null};
    return state[id];
  }
  function cancel(s){
    if (s.timer !== null) { try { w.clearTimeout(s.timer); } catch (e) {} s.timer = null; }
  }
  function start(id, ev){
    var s = slot(id);
    if (!s || !ev || ev.isTrusted !== true || !enabled()) return false;
    if (s.started) return true;
    if (emit('calc_start', {calc: id})) s.started = true;
    return s.started;
  }
  function result(id, valid){
    var s = slot(id);
    if (!s || s.done) return;
    cancel(s);
    if (valid !== true || !s.started || !enabled()) return;
    try {
      s.timer = w.setTimeout(function(){
        s.timer = null;
        if (s.done || !s.started) return;
        if (emit('calc_complete', {calc: id})) s.done = true;
      }, DELAY);
    } catch (e) { s.timer = null; }
  }

  function attr(el, name){
    try { return el && el.getAttribute ? el.getAttribute(name) : null; } catch (e) { return null; }
  }
  function tag(el){ return el && el.tagName ? String(el.tagName).toUpperCase() : ''; }
  function isControl(el){
    var t = tag(el);
    return t === 'INPUT' || t === 'SELECT' || t === 'TEXTAREA' || t === 'BUTTON' ||
      attr(el, 'data-preset') !== null || attr(el, 'data-mode') !== null;
  }
  function onCalcEvent(ev){
    try {
      if (!ev || ev.isTrusted !== true || !enabled()) return;
      var el = ev.target, ctrl = null, n = 0;
      while (el && n++ < 60) {
        if (!ctrl && isControl(el)) ctrl = el;
        var id = attr(el, 'data-specavto-calc');
        if (id !== null) { if (ctrl) start(id, ev); return; }
        el = el.parentNode;
      }
    } catch (e) {}
  }
  function partnerOf(href){
    try {
      var u = new w.URL(String(href), String(w.location.href));
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      if (u.username || u.password || u.port) return null;
      var host = String(u.hostname).toLowerCase();
      return own(PARTNERS, host) ? PARTNERS[host] : null;
    } catch (e) { return null; }
  }
  function onLinkEvent(ev){
    try {
      if (!ev || ev.isTrusted !== true || !enabled()) return;
      if (ev.type === 'click' && ev.button !== 0 && ev.button !== undefined) return;
      if (ev.type === 'auxclick' && ev.button !== 1) return;
      var el = ev.target, n = 0;
      while (el && n++ < 60 && tag(el) !== 'A') el = el.parentNode;
      if (!el || tag(el) !== 'A') return;
      var href = attr(el, 'href');
      if (!href) return;
      var target = partnerOf(typeof el.href === 'string' && el.href ? el.href : href);
      if (!target || clicked[target]) return;
      if (emit(GOALS[target], {target: target})) clicked[target] = true;
    } catch (e) {}
  }

  w.SpecAvtoFunnel = {
    start: function(id, ev){ try { return start(id, ev); } catch (e) { return false; } },
    result: function(id, valid){ try { result(id, valid); } catch (e) {} }
  };
  if (embed) return;
  try {
    d.addEventListener('input', onCalcEvent, true);
    d.addEventListener('change', onCalcEvent, true);
    d.addEventListener('click', onCalcEvent, true);
    d.addEventListener('click', onLinkEvent, true);
    d.addEventListener('auxclick', onLinkEvent, true);
  } catch (e) {}
})(window, document);
