/* starfield.js: slow drifting stars behind the home page hero.
   Markup: <canvas class="atw-stars" aria-hidden="true"></canvas> placed just before <main class="atw">.
   The canvas is sized to run from the top of <main> to a little past the bottom of .hero, full window width.
   - Three depth layers drift left at different speeds; the mouse nudges them a little (parallax).
   - Now and then a shooting star crosses.
   - prefers-reduced-motion: one still frame, no animation.
   - Pauses when the tab is hidden or the hero is scrolled out of view. */
(function () {
  var canvas = document.querySelector('canvas.atw-stars');
  var main = canvas && canvas.nextElementSibling;
  var hero = main && main.querySelector('.hero, .hero-photo, .hero-split');
  if (!canvas || !hero || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)');
  var COLORS = ['241,236,248', '241,236,248', '241,236,248', '210,201,228', '196,176,255', '126,224,207', '245,200,106'];
  var LAYERS = [ // speed in px/s, size range, alpha range, parallax strength
    { speed: 2.5, r: [0.35, 0.8], a: [0.25, 0.55], par: 4 },
    { speed: 6, r: [0.6, 1.15], a: [0.4, 0.8], par: 10 },
    { speed: 12, r: [0.9, 1.7], a: [0.6, 1], par: 20 }];
  var W = 0, H = 0, dpr = 1, stars = [], shooter = null, nextShot = 0;
  var tx0 = 0, ty0 = 0, tx1 = -1, ty1 = -1; // text block, where stars are dimmed so the copy stays easy to read
  var mx = 0, my = 0, px = 0, py = 0, raf = 0, last = 0, visible = true, onScreen = true;

  function rand(a, b) { return a + Math.random() * (b - a); }

  function place() {
    var top = main.getBoundingClientRect().top + window.scrollY;
    var bottom = hero.getBoundingClientRect().bottom + window.scrollY;
    var w = document.documentElement.clientWidth;
    var h = Math.max(320, Math.round(bottom - top + 160));
    canvas.style.top = top + 'px';
    canvas.style.height = h + 'px';
    var tb = hero.firstElementChild && hero.firstElementChild.getBoundingClientRect(), ct = top - window.scrollY;
    if (tb) { tx0 = tb.left - 32; tx1 = tb.right + 32; ty0 = tb.top - ct - 24; ty1 = tb.bottom - ct + 24; }
    if (w === W && h === H) return;
    var grow = !stars.length || w * h > W * H * 1.15 || w * h < W * H * 0.85;
    W = w; H = h;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (grow) seed();
  }

  function seed() {
    // About one star per 2,600 px², fewer on small screens, capped so big monitors stay cheap.
    var n = Math.min(520, Math.round(W * H / (W < 700 ? 4200 : 2600)));
    stars = [];
    for (var i = 0; i < n; i++) {
      var L = i % 10 < 6 ? 0 : i % 10 < 9 ? 1 : 2; // 60% far, 30% middle, 10% near
      var s = LAYERS[L];
      stars.push({
        x: Math.random() * W, y: Math.random() * H, L: L,
        r: rand(s.r[0], s.r[1]), a: rand(s.a[0], s.a[1]),
        c: COLORS[Math.random() < 0.82 ? 0 : 1 + Math.floor(Math.random() * (COLORS.length - 1))],
        tw: rand(0.4, 1.6), ph: Math.random() * 6.283, amt: Math.random() < 0.3 ? rand(0.25, 0.6) : rand(0, 0.15)
      });
    }
  }

  function draw(t, dt) {
    ctx.clearRect(0, 0, W, H);
    px += (mx - px) * Math.min(1, dt * 2);
    py += (my - py) * Math.min(1, dt * 2);
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i], lay = LAYERS[s.L];
      s.x -= lay.speed * dt;
      if (s.x < -4) { s.x += W + 8; s.y = Math.random() * H; }
      var x = s.x + px * lay.par, y = s.y + py * lay.par;
      var a = s.a * (1 - s.amt + s.amt * Math.sin(t * s.tw + s.ph));
      var behind = x > tx0 && x < tx1 && y > ty0 && y < ty1;
      if (behind) a *= 0.35;
      ctx.fillStyle = 'rgba(' + s.c + ',' + a.toFixed(3) + ')';
      if (s.r > 1.2 && !behind) { // near stars get a faint halo
        ctx.globalAlpha = 0.1;
        ctx.beginPath(); ctx.arc(x, y, s.r * 2.2, 0, 6.283); ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath(); ctx.arc(x, y, s.r, 0, 6.283); ctx.fill();
    }
    shoot(t, dt);
  }

  function shoot(t, dt) {
    if (!shooter) {
      if (t < nextShot) return;
      var ang = rand(0.25, 0.5); // shallow, heading down-left
      shooter = { x: rand(W * 0.35, W * 1.05), y: rand(-20, H * 0.35), vx: -Math.cos(ang), vy: Math.sin(ang),
                  v: rand(520, 760), len: rand(90, 160), life: 0, max: rand(0.7, 1.1) };
    }
    var s = shooter;
    s.life += dt;
    s.x += s.vx * s.v * dt; s.y += s.vy * s.v * dt;
    var k = s.life / s.max, fade = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8;
    if (k >= 1 || s.y > H) { shooter = null; nextShot = t + rand(7, 16); return; }
    var g = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * s.len, s.y - s.vy * s.len);
    g.addColorStop(0, 'rgba(241,236,248,' + (0.85 * fade).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(126,224,207,0)');
    ctx.strokeStyle = g; ctx.lineWidth = 1.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * s.len, s.y - s.vy * s.len); ctx.stroke();
  }

  function frame(now) {
    raf = 0;
    var t = now / 1000, dt = last ? Math.min(0.05, t - last) : 0;
    last = t;
    draw(t, dt);
    loop();
  }
  function loop() {
    if (!raf && visible && onScreen && !(still && still.matches)) raf = requestAnimationFrame(frame);
  }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; last = 0; }

  function refresh() {
    place();
    if (still && still.matches) { stop(); draw(0, 0); } else loop();
  }

  place();
  nextShot = rand(3, 6);
  draw(0, 0);
  refresh();

  var rs; // re-measure on resize and when fonts/images change the hero's height
  function later() { clearTimeout(rs); rs = setTimeout(refresh, 120); }
  window.addEventListener('resize', later);
  if (window.ResizeObserver) new ResizeObserver(later).observe(hero);
  window.addEventListener('load', later);
  if (still && still.addEventListener) still.addEventListener('change', refresh);

  document.addEventListener('visibilitychange', function () {
    visible = !document.hidden;
    if (visible) loop(); else stop();
  });
  if (window.IntersectionObserver) new IntersectionObserver(function (e) {
    onScreen = e[0].isIntersecting;
    if (onScreen) loop(); else stop();
  }).observe(canvas);

  if (window.matchMedia && matchMedia('(pointer: fine)').matches) {
    window.addEventListener('mousemove', function (e) {
      mx = (e.clientX / window.innerWidth - 0.5) * -1;
      my = (e.clientY / window.innerHeight - 0.5) * -1;
    }, { passive: true });
  }
})();
