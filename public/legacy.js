/* Spotlight: help for older browsers (older tablets, older Samsung Internet / Chrome).
 * Written in old-style JavaScript on purpose: this file must run everywhere.
 * 1. Fill in a few newer browser features the app uses.
 * 2. If the app still can't start, show a clear message instead of a blank screen. */
(function () {
  'use strict';
  var w = window;
  if (typeof w.globalThis === 'undefined') w.globalThis = w;

  // element.replaceChildren(...nodes)
  function replaceChildren() {
    while (this.lastChild) this.removeChild(this.lastChild);
    for (var i = 0; i < arguments.length; i++) {
      var n = arguments[i];
      this.appendChild(typeof n === 'string' ? document.createTextNode(n) : n);
    }
  }
  [w.Element, w.Document, w.DocumentFragment].forEach(function (C) {
    if (C && C.prototype && !C.prototype.replaceChildren) C.prototype.replaceChildren = replaceChildren;
  });

  // array.at(i), string.at(i)
  function at(n) {
    n = Math.trunc ? Math.trunc(n) || 0 : (n | 0);
    if (n < 0) n += this.length;
    return n < 0 || n >= this.length ? undefined : this[n];
  }
  if (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', { value: at, writable: true, configurable: true });
  if (!String.prototype.at) Object.defineProperty(String.prototype, 'at', { value: at, writable: true, configurable: true });

  // array.flat(depth), array.flatMap(fn)
  if (!Array.prototype.flat) Object.defineProperty(Array.prototype, 'flat', { configurable: true, writable: true, value: function flat(depth) {
    var d = depth === undefined ? 1 : Number(depth) || 0;
    var out = [];
    (function walk(a, level) {
      for (var i = 0; i < a.length; i++) {
        if (Array.isArray(a[i]) && level > 0) walk(a[i], level - 1); else out.push(a[i]);
      }
    })(this, d);
    return out;
  } });
  if (!Array.prototype.flatMap) Object.defineProperty(Array.prototype, 'flatMap', { configurable: true, writable: true, value: function flatMap(fn, thisArg) {
    return Array.prototype.map.call(this, fn, thisArg).flat(1);
  } });

  // Object.fromEntries(pairs)
  if (!Object.fromEntries) Object.fromEntries = function (it) {
    var o = {};
    Array.from(it).forEach(function (kv) { o[kv[0]] = kv[1]; });
    return o;
  };

  // ---- Older or low-memory devices: html.lite turns off heavy visual effects (see styles.css).
  var oldBrowser = !(w.CSS && w.CSS.supports && w.CSS.supports('inset', '0'));
  var lowMemory = navigator.deviceMemory && navigator.deviceMemory <= 2;
  if (oldBrowser || lowMemory) document.documentElement.className += ' lite';

  // ---- Problems on this device: keep the last few errors (for support), and on older devices show them,
  // so a screenshot tells us what went wrong.
  function report(msg, where) {
    try {
      var list = JSON.parse(localStorage.getItem('cj-errors') || '[]');
      list.push({ at: new Date().toISOString(), msg: String(msg).slice(0, 300), where: where || '', ua: navigator.userAgent });
      localStorage.setItem('cj-errors', JSON.stringify(list.slice(-10)));
    } catch (x) { /* storage full or blocked */ }
    if (!(oldBrowser || lowMemory) || !document.body) return;
    var bar = document.getElementById('err-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'err-bar';
      bar.style.cssText = 'position:fixed;left:8px;right:8px;top:8px;z-index:99;padding:10px 40px 10px 12px;background:#3a1416;border:1px solid #ff6b6f;color:#ffd6d7;font:13px/1.4 sans-serif';
      var x = document.createElement('button');
      x.textContent = '\u00d7'; x.setAttribute('aria-label', 'Dismiss');
      x.style.cssText = 'position:absolute;right:6px;top:4px;background:none;border:0;color:#fff;font-size:22px';
      x.onclick = function () { bar.parentNode && bar.parentNode.removeChild(bar); };
      bar.appendChild(x);
      bar.appendChild(document.createElement('div'));
      document.body.appendChild(bar);
    }
    bar.lastChild.textContent = 'Something went wrong on this device: ' + msg + (where ? ' (' + where + ')' : '') + '. If it keeps happening, send a screenshot of this to Spotlight support.';
  }
  w.addEventListener('error', function (e) {
    if (!e || !e.message) return;
    var f = (e.filename || '').split('/').pop();
    report(e.message, f ? f + ':' + e.lineno + ':' + e.colno : '');
  });
  w.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    var msg = r && (r.message || String(r));
    // Network errors while offline are normal; don't alarm anyone about those.
    if (!msg || /fetch|network|load failed|timeout|abort/i.test(msg)) return;
    report(msg, 'promise');
  });

  // ---- If the app can't start (a browser too old even for this), say so plainly.
  var failed = false;
  function chromeVersion() {
    var m = navigator.userAgent.match(/(?:Chrome|CriOS)\/(\d+)/);
    var s = navigator.userAgent.match(/SamsungBrowser\/([\d.]+)/);
    return s ? 'Samsung Internet ' + s[1] : m ? 'Chrome ' + m[1] : '';
  }
  function showTooOld(detail) {
    if (failed) return;
    var app = document.getElementById('app');
    if (app && app.children.length) return; // the app is running after all
    failed = true;
    var box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'max-width:560px;margin:10vh auto;padding:24px;background:#151515;border:1px solid #2e2d2e;color:#f2f4f5;font:16px/1.5 sans-serif';
    box.innerHTML = '<div style="color:#5ccbe9;font-weight:800;letter-spacing:.12em;text-transform:uppercase;font-size:13px">Spotlight</div>' +
      '<h2 style="margin:.4em 0;font-size:24px">This browser is too old for Spotlight</h2>' +
      '<p>Spotlight needs a newer web browser. On this tablet:</p>' +
      '<ol style="padding-left:20px"><li>Open the <b>Play Store</b> (or Galaxy Store) and update <b>Chrome</b> or <b>Samsung Internet</b>.</li>' +
      '<li>Or install <b>Chrome</b> and open this page in it.</li><li>Then open this page again.</li></ol>' +
      '<p style="color:#a3abae;font-size:14px">This browser: ' + (chromeVersion() || 'unknown') + (detail ? ' &middot; ' + String(detail).replace(/[<>&]/g, '') : '') + '</p>';
    if (app) { app.innerHTML = ''; app.appendChild(box); } else document.body.appendChild(box);
  }
  w.addEventListener('error', function (e) {
    // A syntax error in the app's own files means this browser can't read them.
    var f = (e && e.filename) || '';
    if (/\/(app|qr)\.js/.test(f) && e.message && /Syntax|Unexpected|Invalid|expected/i.test(e.message)) showTooOld(e.message);
  });
  // Belt and braces: if nothing has been drawn after a while, explain instead of showing an empty screen.
  w.addEventListener('load', function () { setTimeout(function () { showTooOld(''); }, 8000); });
})();
