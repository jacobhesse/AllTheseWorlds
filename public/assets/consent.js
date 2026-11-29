/* consent.js: cookie consent for Google Analytics on alltheseworlds.us.

   Google Analytics (gtag.js) is NOT loaded until this script decides it may be:
   - Visitors in the EEA, the UK and Switzerland see a banner. Analytics loads only
     after they click Accept. Reject (or no answer) means no analytics script and no
     cookies at all.
   - Everyone else gets analytics as before, unless they opt out through
     "Cookie settings" (footer link, or the site menu).
   - The visitor's choice is remembered in this browser (localStorage key "atw-consent").

   Country comes from Cloudflare's /cdn-cgi/trace (no extra service). If that can't be
   reached, a Europe/* time zone is treated as needing consent.
   Testing aid: add ?consent-region=DE (or any country code) to a URL to simulate a country.

   Any element with data-atw-cookie-settings opens the banner; so does window.atwConsent.open(). */
(function () {
  'use strict';
  if (window.atwConsent) return;

  var GA_ID = 'G-4RMGC2KP1J';
  var KEY = 'atw-consent', VERSION = 1;
  var REGIONS = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT',
    'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB', 'CH'];

  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') window.gtag = function () { window.dataLayer.push(arguments); };

  function getChoice() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY));
      if (v && v.v === VERSION && (v.choice === 'granted' || v.choice === 'denied')) return v.choice;
    } catch (e) {}
    return null;
  }
  function saveChoice(choice) {
    try { localStorage.setItem(KEY, JSON.stringify({ v: VERSION, choice: choice, at: new Date().toISOString() })); } catch (e) {}
  }

  var loaded = false;
  function loadAnalytics() {
    if (loaded) { gtag('consent', 'update', { analytics_storage: 'granted' }); return; }
    loaded = true;
    gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    gtag('js', new Date());
    gtag('config', GA_ID);
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
    document.head.appendChild(s);
  }
  function stopAnalytics() {
    if (loaded) gtag('consent', 'update', { analytics_storage: 'denied' });
    // Remove any Google Analytics cookies already set on this site.
    var host = location.hostname, domains = ['', host, '.' + host];
    var parts = host.split('.');
    if (parts.length > 2) domains.push('.' + parts.slice(-2).join('.'));
    document.cookie.split(';').forEach(function (c) {
      var name = c.split('=')[0].trim();
      if (name === '_ga' || name.indexOf('_ga_') === 0 || name === '_gid') {
        domains.forEach(function (d) {
          document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' + (d ? '; domain=' + d : '');
        });
      }
    });
  }

  function lookupCountry() {
    var forced = /[?&]consent-region=([A-Za-z]{2})\b/.exec(location.search);
    if (forced) return Promise.resolve(forced[1].toUpperCase());
    try { var cached = sessionStorage.getItem('atw-cc'); if (cached) return Promise.resolve(cached === '-' ? null : cached); } catch (e) {}
    var timeout = new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 1500); });
    var trace = fetch('/cdn-cgi/trace', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.text() : ''; })
      .then(function (t) { var m = /^loc=([A-Z]{2})$/m.exec(t); return m ? m[1] : null; })
      .catch(function () { return null; });
    return Promise.race([trace, timeout]).then(function (cc) {
      try { sessionStorage.setItem('atw-cc', cc || '-'); } catch (e) {}
      return cc;
    });
  }
  function needsConsent(cc) {
    if (cc) return REGIONS.indexOf(cc) !== -1;
    var tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    return /^Europe\//.test(tz) || /^Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe)$/.test(tz);
  }

  /* ---------- banner ---------- */
  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box}',
    '.card{position:fixed;left:calc(16px + env(safe-area-inset-left,0px));bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:2147483002;',
    '  width:min(460px,calc(100vw - 32px));background:#1d1330;color:#f1ecf8;border:1px solid #3d2f5a;border-radius:14px;',
    '  box-shadow:0 12px 40px rgba(0,0,0,.4);padding:18px 18px 16px;font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}',
    '.card[hidden]{display:none}',
    'h2{margin:0 0 6px;font-size:16px;font-weight:700;color:#f1ecf8}',
    'p{margin:0 0 14px;color:#cfc6e0}',
    'a{color:#c4b0ff}',
    '.now{font-size:13px;color:#b9aed0;margin:-6px 0 12px}',
    '.row{display:flex;gap:10px}',
    'button{flex:1;height:40px;border-radius:10px;border:1px solid #6b5a92;background:#2a1d44;color:#f1ecf8;font:inherit;font-weight:600;cursor:pointer}',
    'button:hover{background:#36275a}',
    'button:focus-visible,a:focus-visible{outline:2px solid #c4b0ff;outline-offset:2px}',
    '@media (max-width:600px){.card{bottom:calc(72px + env(safe-area-inset-bottom,0px))}}',
    '@media print{.card{display:none}}'
  ].join('\n');

  var card = null, nowLine = null;
  function buildBanner() {
    if (card) return;
    var host = document.createElement('atw-consent');
    var root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>' + CSS + '</style>' +
      '<section class="card" role="region" aria-label="Cookie consent" hidden>' +
      '<h2>Cookies</h2>' +
      '<p>We’d like to use Google Analytics cookies to see how visitors use this site, so we can improve it. ' +
      'They’re only set if you accept. No advertising cookies are used. ' +
      '<a href="/privacy/#cookies">Privacy policy</a></p>' +
      '<p class="now" hidden></p>' +
      '<div class="row"><button type="button" data-choice="denied">Reject</button>' +
      '<button type="button" data-choice="granted">Accept</button></div></section>';
    document.body.appendChild(host);
    card = root.querySelector('.card');
    nowLine = root.querySelector('.now');
    root.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () { decide(b.getAttribute('data-choice')); });
    });
  }
  function showBanner(fromSettings) {
    buildBanner();
    var c = getChoice();
    nowLine.hidden = !fromSettings;
    nowLine.textContent = c === 'granted' ? 'Current setting: analytics cookies accepted.'
      : c === 'denied' ? 'Current setting: analytics cookies rejected.'
      : loaded ? 'Current setting: analytics on (default for your region).' : '';
    card.hidden = false;
    if (fromSettings) { var btn = card.querySelector('button'); if (btn) btn.focus(); }
  }
  function decide(choice) {
    saveChoice(choice);
    if (card) card.hidden = true;
    if (choice === 'granted') loadAnalytics(); else stopAnalytics();
  }

  window.atwConsent = {
    open: function () { showBanner(true); },
    status: function () { return getChoice() || (loaded ? 'default-on' : 'none'); }
  };
  document.addEventListener('click', function (e) {
    var path = e.composedPath ? e.composedPath() : [e.target];
    for (var i = 0; i < path.length; i++) {
      var el = path[i];
      if (el && el.hasAttribute && el.hasAttribute('data-atw-cookie-settings')) {
        e.preventDefault(); window.atwConsent.open(); return;
      }
    }
  });

  /* ---------- start ---------- */
  var choice = getChoice();
  if (choice === 'granted') loadAnalytics();
  else if (choice === null) {
    lookupCountry().then(function (cc) {
      if (needsConsent(cc)) {
        if (document.body) showBanner(false);
        else document.addEventListener('DOMContentLoaded', function () { showBanner(false); });
      } else {
        loadAnalytics();
      }
    });
  }
})();
