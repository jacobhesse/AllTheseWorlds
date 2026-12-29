/* site-nav.js: the All These Worlds site menu.
   A floating "Menu" button in the bottom-right corner that opens a panel of links.
   It lives inside a Shadow DOM, so page styles can't change it and its styles can't
   leak into the page. It adds no space to the layout, so it works on full-screen
   apps such as the course pages too.

   Regular pages also get a slim top strip (site name + Menu) that scrolls away with
   the page. It is drawn into <div data-atw-topbar> from partials/header.html, so pages
   without that placeholder (the courses) don't get it.

   Menu use is sent to Google Analytics as the events site_menu_open (menu_source:
   button | topbar) and site_menu_click (link_text, link_url, menu_section).

   TO CHANGE THE MENU: edit MENU below, then upload the site. No page needs editing. */
(function () {
  'use strict';
  if (window.__atwSiteNav) return;
  window.__atwSiteNav = true;

  var MENU = [
    { title: 'Project Management', href: '/project-management-3/', links: [
      ['Phases of Project Management', '/phases-of-project-management/'],
      ['AI in Project Management', '/ai-in-project-management/'],
      ['Modern Trends in PM', '/modern-trends-in-project-management/'],
      ['Project Management Services', '/project-management/']
    ]},
    { title: 'Space', href: '/space/', links: [
      ['Spaceflight', '/spaceflight/'],
      ['50 Nearest Stars', '/the-nearest-50-stars/'],
      ['Habitable Zones', '/habitable-zone-calculator/'],
      ["Let's Go to Mars", '/lets-go-to-mars/'],
      ['Stellar Classifications', '/stellar-classes/'],
      ['Solar Wind', '/solar-wind/'],
      ['Space Engines', '/space-engines/'],
      ['Layers of the Sun', '/layers-of-the-sun/'],
      ['Terraforming Venus', '/terraforming-venus/']
    ]},
    { title: 'Compliance & Infosec', href: '/compliance/', links: [
      ['SOC 2 Path', '/soc-2/'],
      ['AI Governance', '/ai-governance/'],
      ['AIGP Course', '/ai-line-of-sight/', 'Free'],
      ['HIPAA Compliance Starter Kit', '/hipaa-kit/', 'Free'],
      ['Fractional CISO Readiness Kit', '/fractional-ciso/', 'Free'],
      ['Throughline AI Governance Kit', '/throughline/'],
      ['AI Governance Scorecard', '/ai-governance-scorecard/'],
      ['Email Retention', '/how-long-will-they-keep-my-emails/'],
      ['Cyber Roles and AI', '/cybersecurity-roles-and-ai/']
    ]},
    { title: 'Digital Transformation', href: '/digital-transformation/', links: [
      ['When DT Fails', '/when-dt-fails/'],
      ['Cultural Misalignment', '/good-leadership-is-not-universally-interpreted/']
    ]},
    { title: 'Courses', href: '/courses/', links: [
      ['MATH 151 Calculus I', '/courses/math151/'],
      ['CHEM 121 Chemistry for Engineers', '/courses/chem121/'],
      ['PHYS 171 Physics I: Mechanics', '/courses/phys171/'],
      ['AE 100 Intro to Aerospace Engineering', '/courses/ae100/']
    ]},
    { title: 'Marketplace', links: [
      ['Solar Sizer', '/solar-sizer/']
    ]}
  ];
  var EXTRA = [['Blog', '/blog/'], ['About', '/about/'], ['Site map', '/site-map/'], ['Cookie settings', '/privacy/#cookies', 'cookies']];

  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box}',
    '.nav{--bg:#1d1330;--bg2:#2a1d44;--ink:#f1ecf8;--muted:#b9aed0;--line:#3d2f5a;--accent:#c4b0ff;',
    '  font:15px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--ink)}',
    '.btn{position:fixed;right:calc(16px + env(safe-area-inset-right,0px));bottom:calc(16px + env(safe-area-inset-bottom,0px));',
    '  z-index:2147483000;display:flex;align-items:center;gap:8px;height:44px;padding:0 16px 0 14px;border-radius:22px;',
    '  background:var(--bg);color:var(--ink);border:1px solid var(--line);box-shadow:0 4px 18px rgba(0,0,0,.28);',
    '  font-family:inherit;font-weight:600;font-size:14px;line-height:1;letter-spacing:.02em;cursor:pointer;opacity:.94;transition:opacity .15s,transform .15s}',
    '.btn:hover{opacity:1;transform:translateY(-1px)}',
    '.btn.tucked{opacity:0;visibility:hidden;transform:translateY(10px);transition:opacity .15s,transform .15s,visibility 0s .15s}',
    '.btn:focus-visible,a:focus-visible,summary:focus-visible,.x:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '.btn svg{width:18px;height:18px}',
    '.panel{position:fixed;right:calc(16px + env(safe-area-inset-right,0px));bottom:calc(70px + env(safe-area-inset-bottom,0px));',
    '  z-index:2147483001;width:min(340px,calc(100vw - 32px));max-height:calc(100vh - 100px);max-height:calc(100dvh - 100px);overflow-y:auto;',
    '  overscroll-behavior:contain;background:var(--bg);border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.4);',
    '  padding:6px 0 10px;transform-origin:bottom right;animation:in .14s ease-out}',
    '.panel[hidden]{display:none}',
    '@keyframes in{from{transform:translateY(6px)}to{transform:none}}',
    '.head{display:flex;align-items:center;justify-content:space-between;padding:8px 10px 8px 18px;border-bottom:1px solid var(--line);margin-bottom:4px}',
    '.home{color:var(--ink);text-decoration:none;font-weight:700;font-size:16px;letter-spacing:.01em}',
    '.x{background:none;border:0;color:var(--muted);width:34px;height:34px;border-radius:8px;cursor:pointer;font:inherit;display:grid;place-items:center}',
    '.x:hover{background:var(--bg2);color:var(--ink)}',
    '.x svg{width:18px;height:18px}',
    '.cta{display:block;margin:6px 12px 8px;padding:11px 14px;border-radius:10px;background:linear-gradient(135deg,#8be3d3,#a99bff);color:#140c22;font-weight:700;text-decoration:none;text-align:center}',
    '.cta:hover{filter:brightness(1.05)}',
    '.cta:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    'details{border-bottom:1px solid var(--line)}',
    'summary{list-style:none;cursor:pointer;padding:11px 18px;font-weight:600;display:flex;justify-content:space-between;align-items:center}',
    'summary::-webkit-details-marker{display:none}',
    'summary::after{content:"";width:7px;height:7px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(45deg);margin:-4px 2px 0 12px;transition:transform .15s}',
    'details[open] summary::after{transform:rotate(-135deg);margin-top:3px}',
    'summary:hover{background:var(--bg2)}',
    'ul{list-style:none;margin:0;padding:0 0 8px}',
    'li a{display:block;padding:7px 18px 7px 30px;color:var(--muted);text-decoration:none}',
    'li a:hover{background:var(--bg2);color:var(--ink)}',
    '.free-label{display:inline-flex;align-items:center;margin-left:7px;padding:2px 6px;border:1px solid #a8894a;border-radius:999px;color:#f5c86a;font-size:10px;font-weight:700;line-height:1;text-transform:uppercase;letter-spacing:.04em}',
    'a[aria-current="page"]{color:var(--accent);font-weight:600}',
    '.extra{display:flex;gap:4px 16px;flex-wrap:wrap;padding:12px 18px 2px}',
    '.extra a{color:var(--muted);text-decoration:none;font-size:14px}',
    '.extra a:hover{color:var(--ink);text-decoration:underline}',
    '.panel.from-top{bottom:auto;top:calc(60px + env(safe-area-inset-top,0px));max-height:calc(100vh - 80px);max-height:calc(100dvh - 80px);transform-origin:top right;animation-name:in-top}',
    '@keyframes in-top{from{transform:translateY(-6px)}to{transform:none}}',
    '@media (prefers-reduced-motion:reduce){.panel{animation:none}.btn{transition:none}}',
    '@media print{.nav{display:none}}'
  ].join('\n');

  var ICON_MENU = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  var ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  var TOP_CSS = [
    ':host{all:initial;display:block}',
    '*{box-sizing:border-box}',
    '.top{display:flex;align-items:center;justify-content:space-between;gap:16px;height:52px;padding:0 max(20px,env(safe-area-inset-right,0px)) 0 max(20px,env(safe-area-inset-left,0px));',
    '  background:#1d1330;border-bottom:1px solid #3d2f5a;color:#f1ecf8;font:15px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}',
    '.brand{color:#f1ecf8;text-decoration:none;font-weight:700;font-size:16px;letter-spacing:.04em;text-transform:uppercase;white-space:nowrap}',
    '.brand:hover{color:#c4b0ff}',
    '.open{display:flex;align-items:center;gap:8px;background:none;border:1px solid #3d2f5a;color:#f1ecf8;height:36px;padding:0 14px 0 12px;border-radius:18px;',
    '  font-family:inherit;font-size:14px;font-weight:600;cursor:pointer}',
    '.open:hover{background:#2a1d44}',
    '.brand:focus-visible,.open:focus-visible{outline:2px solid #c4b0ff;outline-offset:2px}',
    '.open svg{width:18px;height:18px}',
    '.right{display:flex;align-items:center;gap:10px}',
    '.work{display:flex;align-items:center;height:36px;padding:0 16px;border-radius:18px;background:linear-gradient(135deg,#8be3d3,#a99bff);color:#140c22;font-size:14px;font-weight:700;text-decoration:none;white-space:nowrap}',
    '.work:hover{filter:brightness(1.05)}',
    '.work:focus-visible{outline:2px solid #c4b0ff;outline-offset:2px}',
    '@media (max-width:480px){.work{display:none}}',
    '@media print{.top{display:none}}'
  ].join('\n');

  function track(name, params) {
    try {
      var st = window.atwConsent && window.atwConsent.status();
      if ((st === 'granted' || st === 'default-on') && typeof window.gtag === 'function') window.gtag('event', name, params || {});
    } catch (e) {}
  }

  function norm(p) { p = (p || '/').split(/[?#]/)[0]; return p.charAt(p.length - 1) === '/' ? p : p + '/'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function build() {
    var here = norm(location.pathname);
    function link(label, href, badge) {
      var badgeHtml = badge ? '<span class="free-label">' + esc(badge) + '</span>' : '';
      return '<a href="' + esc(href) + '"' + (norm(href) === here ? ' aria-current="page"' : '') + '>' + esc(label) + badgeHtml + '</a>';
    }
    var html = '<div class="nav">' +
      '<button class="btn" type="button" aria-expanded="false" aria-controls="atw-panel">' + ICON_MENU + '<span>Menu</span></button>' +
      '<nav class="panel" id="atw-panel" aria-label="Site menu" hidden>' +
      '<div class="head">' + link('All These Worlds', '/').replace('<a ', '<a class="home" ') +
      '<button class="x" type="button" aria-label="Close menu">' + ICON_X + '</button></div>' +
      link('Work with me →', '/consulting/').replace('<a ', '<a class="cta" ');
    MENU.forEach(function (g) {
      var items = (g.href ? [['Overview', g.href]] : []).concat(g.links);
      var inside = items.some(function (l) { return norm(l[1]) === here; });
      html += '<details data-section="' + esc(g.title) + '"' + (inside ? ' open' : '') + '><summary>' + esc(g.title) + '</summary><ul>' +
        items.map(function (l) { return '<li>' + link(l[0], l[1], l[2]) + '</li>'; }).join('') + '</ul></details>';
    });
    html += '<div class="extra">' + EXTRA.map(function (l) {
      var a = link(l[0], l[1]);
      return l[2] === 'cookies' ? a.replace('<a ', '<a data-atw-cookie-settings ') : a;
    }).join('') + '</div></nav></div>';

    var host = document.createElement('atw-site-nav');
    var root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<style>' + CSS + '</style>' + html;
    document.body.appendChild(host);

    var btn = root.querySelector('.btn'), panel = root.querySelector('.panel'), x = root.querySelector('.x');
    function isOpen() { return !panel.hidden; }
    var opener = btn;
    function open(source) {
      source = source || 'button';
      opener = source === 'topbar' && topBtn ? topBtn : btn;
      panel.classList.toggle('from-top', source === 'topbar');
      panel.hidden = false; btn.setAttribute('aria-expanded', 'true');
      if (topBtn) topBtn.setAttribute('aria-expanded', 'true');
      track('site_menu_open', { menu_source: source });
      var first = panel.querySelector('[aria-current="page"]') || panel.querySelector('.home');
      if (first) first.focus({ preventScroll: true });
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('pointerdown', onOutside, true);
    }
    function close(refocus) {
      panel.hidden = true; btn.setAttribute('aria-expanded', 'false');
      if (topBtn) topBtn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onOutside, true);
      if (refocus) opener.focus();
    }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(true); } }
    function onOutside(e) {
      var path = e.composedPath();
      if (path.indexOf(host) === -1 && (!topHost || path.indexOf(topHost) === -1)) close(false);
    }
    btn.addEventListener('click', function () { isOpen() ? close(true) : open('button'); });
    x.addEventListener('click', function () { close(true); });
    panel.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a');
      if (!a) return;
      if (a.hasAttribute('data-atw-cookie-settings')) { close(false); return; }
      var d = a.closest('details');
      track('site_menu_click', {
        link_text: a.textContent.trim(),
        link_url: a.getAttribute('href'),
        menu_section: d ? d.getAttribute('data-section') : (a.classList.contains('home') ? 'Home' : a.classList.contains('cta') ? 'Consulting CTA' : 'Footer links')
      });
    });

    // Top strip, only where the page has the placeholder (regular pages, not the courses).
    var topHost = document.querySelector('[data-atw-topbar]'), topBtn = null;
    if (topHost && !topHost.shadowRoot) {
      var troot = topHost.attachShadow({ mode: 'open' });
      troot.innerHTML = '<style>' + TOP_CSS + '</style><div class="top" role="banner">' +
        '<a class="brand" href="/">All These Worlds</a>' +
        '<div class="right"><a class="work" href="/consulting/">Work with me</a>' +
        '<button class="open" type="button" aria-expanded="false" aria-controls="atw-panel">' + ICON_MENU + '<span>Menu</span></button></div></div>';
      topBtn = troot.querySelector('.open');
      topBtn.addEventListener('click', function () { isOpen() ? close(true) : open('topbar'); });
      troot.querySelector('.work').addEventListener('click', function () {
        track('site_menu_click', { link_text: 'Work with me', link_url: '/consulting/', menu_section: 'Top strip' });
      });
      troot.querySelector('.brand').addEventListener('click', function () {
        track('site_menu_click', { link_text: 'All These Worlds', link_url: '/', menu_section: 'Top strip' });
      });
      // Hide the floating button while the top strip (with its own Menu button) is on screen.
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (entries) {
          var visible = entries[entries.length - 1].isIntersecting;
          btn.classList.toggle('tucked', visible && !isOpen());
        }).observe(topHost);
      }
    }
  }

  if (document.body) build();
  else document.addEventListener('DOMContentLoaded', build);
})();
