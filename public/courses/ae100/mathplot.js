/* MathPlot 1.0.1 — shared SVG plotting core for the Aerospace Engineering B.S. course modules.
   Axes with nice ticks (or multiples of π), function curves that break at jumps and asymptotes,
   points (open or filled), segments, shaded regions, labels and draggable handles (mouse, touch, keyboard).
   Colors come from the page's CSS custom properties, so plots follow light and dark themes.
   Exposes the global MathPlot. */
(function(root){
'use strict';
const NS = 'http://www.w3.org/2000/svg';
const COL = {ink:'var(--ink,#15202A)', muted:'var(--muted,#566473)', faint:'var(--faint,#8593A1)', grid:'var(--line,#D6DDE4)', bg:'var(--surface,#fff)',
  c1:'var(--cat1,#1D4ED0)', c2:'var(--cat2,#B85A0C)', c3:'var(--cat3,#8A3FB8)', ok:'var(--ok,#1C7F52)', bad:'var(--bad,#B8322B)'};
const col = c => c ? (COL[c] || c) : COL.c1;
function el(tag, attrs={}, parent){ const e = document.createElementNS(NS, tag); for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
function niceStep(range, target){ const raw = range/target; const p = Math.pow(10, Math.floor(Math.log10(raw))); const f = raw/p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p; }
function fmtTick(v, step){ if (Math.abs(v) < step*1e-6) return '0'; const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9)); return (+v.toFixed(d)).toString().replace('-', '−'); }
function piLabel(k, den){ // k multiples of π/den
  const g = (a,b)=>b?g(b,a%b):a; const d = g(Math.abs(k), den) || 1; const n = k/d, dd = den/d;
  if (k === 0) return '0'; const num = (Math.abs(n)===1 ? '' : Math.abs(n)) + 'π'; return (n<0?'−':'') + (dd===1 ? num : num + '/' + dd);
}
let uid = 0;

function create(host, o={}){
  const narrow = !o.w && host && host.clientWidth && host.clientWidth < 560;
  const W = o.w || (narrow ? 420 : 640), H = Math.round((o.h || 380) * (narrow ? (o.narrowH || 0.8) : 1)), pad = Object.assign({l:40, r:12, t:12, b:30}, o.pad||{});
  const id = 'mp' + (++uid);
  const svg = el('svg', {viewBox:`0 0 ${W} ${H}`, class:'mp', role:'img', 'aria-label': o.label || 'Graph', style:'width:100%;height:auto;display:block;touch-action:none;user-select:none;-webkit-user-select:none'});
  if (host) { host.innerHTML = ''; host.appendChild(svg); }
  const defs = el('defs', {}, svg);
  const cp = el('clipPath', {id: id+'c'}, defs); const cr = el('rect', {}, cp);
  const L = {};
  ['grid','axes','fill','curves','marks','labels','handles'].forEach(n=>{ L[n] = el('g', n==='fill'||n==='curves'||n==='marks' ? {'clip-path':`url(#${id}c)`} : {}, svg); });
  const P = {svg, W, H, pad, layers:L, view:{}};
  P.sx = x => pad.l + (x - P.view.xmin)/(P.view.xmax - P.view.xmin)*(W - pad.l - pad.r);
  P.sy = y => H - pad.b - (y - P.view.ymin)/(P.view.ymax - P.view.ymin)*(H - pad.t - pad.b);
  P.ix = px => P.view.xmin + (px - pad.l)/(W - pad.l - pad.r)*(P.view.xmax - P.view.xmin);
  P.iy = py => P.view.ymin + (H - pad.b - py)/(H - pad.t - pad.b)*(P.view.ymax - P.view.ymin);
  P.clear = (...names) => (names.length ? names : ['fill','curves','marks','labels','handles']).forEach(n=>{ L[n].innerHTML = ''; });

  P.setView = v => {
    Object.assign(P.view, v);
    cr.setAttribute('x', pad.l); cr.setAttribute('y', pad.t); cr.setAttribute('width', W-pad.l-pad.r); cr.setAttribute('height', H-pad.t-pad.b);
    drawAxes();
  };
  function drawAxes(){
    const v = P.view; L.grid.innerHTML = ''; L.axes.innerHTML = '';
    const x0 = pad.l, x1 = W - pad.r, y0 = pad.t, y1 = H - pad.b;
    el('rect', {x:x0, y:y0, width:x1-x0, height:y1-y0, style:`fill:${COL.bg};stroke:${COL.grid}`}, L.grid);
    // x ticks
    let xt = [];
    if (o.xticks === 'pi'){
      const den = o.piDen || 2; const step = Math.PI/den;
      for (let k = Math.ceil(v.xmin/step); k*step <= v.xmax + 1e-9; k++) xt.push([k*step, piLabel(k, den)]);
    } else {
      const s = o.xstep || niceStep(v.xmax - v.xmin, Math.max(4, Math.round((x1-x0)/80)));
      for (let t = Math.ceil(v.xmin/s)*s; t <= v.xmax + s*1e-9; t += s) xt.push([t, fmtTick(t, s)]);
    }
    const ys = o.ystep || niceStep(v.ymax - v.ymin, Math.max(3, Math.round((y1-y0)/60)));
    const yt = []; for (let t = Math.ceil(v.ymin/ys)*ys; t <= v.ymax + ys*1e-9; t += ys) yt.push([t, fmtTick(t, ys)]);
    const axY = Math.min(Math.max(0, v.ymin), v.ymax), axX = Math.min(Math.max(0, v.xmin), v.xmax);
    if (o.grid !== false){
      xt.forEach(([t])=> el('line', {x1:P.sx(t), x2:P.sx(t), y1:y0, y2:y1, style:`stroke:${COL.grid};stroke-width:1`}, L.grid));
      yt.forEach(([t])=> el('line', {x1:x0, x2:x1, y1:P.sy(t), y2:P.sy(t), style:`stroke:${COL.grid};stroke-width:1`}, L.grid));
    }
    el('line', {x1:x0, x2:x1, y1:P.sy(axY), y2:P.sy(axY), style:`stroke:${COL.muted};stroke-width:1.3`}, L.axes);
    el('line', {x1:P.sx(axX), x2:P.sx(axX), y1:y0, y2:y1, style:`stroke:${COL.muted};stroke-width:1.3`}, L.axes);
    const fs = o.fontSize || 12;
    xt.forEach(([t,lab])=>{ if (Math.abs(t) < 1e-12 && axX === 0 && v.ymin < 0) return; el('text', {x:P.sx(t), y:y1 + fs + 6, 'text-anchor':'middle', style:`fill:${COL.muted};font-size:${fs}px`}, L.axes).textContent = lab; });
    yt.forEach(([t,lab])=>{ el('text', {x:x0 - 6, y:P.sy(t) + fs*0.35, 'text-anchor':'end', style:`fill:${COL.muted};font-size:${fs}px`}, L.axes).textContent = lab; });
    if (o.xlabel) el('text', {x:x1 - 4, y:P.sy(axY) - 6, 'text-anchor':'end', style:`fill:${COL.muted};font-size:${fs}px;font-style:italic`}, L.axes).textContent = o.xlabel;
    if (o.ylabel) el('text', {x:P.sx(axX) + 6, y:y0 + fs + 2, 'text-anchor':'start', style:`fill:${COL.muted};font-size:${fs}px;font-style:italic`}, L.axes).textContent = o.ylabel;
  }
  function stroke(s={}){ return `fill:none;stroke:${col(s.color)};stroke-width:${s.width||2.4};stroke-linecap:round;stroke-linejoin:round${s.dash?';stroke-dasharray:'+s.dash:''}${s.opacity?';opacity:'+s.opacity:''}`; }

  /* f: x => y. Breaks at non-finite values and at jumps larger than half the view height. */
  P.fn = (f, s={}) => {
    const v = P.view; const a = s.from !== undefined ? Math.max(s.from, v.xmin) : v.xmin, b = s.to !== undefined ? Math.min(s.to, v.xmax) : v.xmax;
    const n = s.n || 700; const span = v.ymax - v.ymin; const lo = v.ymin - 2*span, hi = v.ymax + 2*span;
    let d = '', pen = false, py = null;
    for (let i = 0; i <= n; i++){
      const x = a + (b-a)*i/n; let y; try { y = f(x); } catch(e){ y = NaN; }
      if (!isFinite(y)){ pen = false; py = null; continue; }
      const jump = py !== null && Math.abs(y - py) > span*0.5 && ((y > v.ymax || y < v.ymin) || (py > v.ymax || py < v.ymin) || s.breakJumps);
      if (jump) pen = false;
      const yc = Math.max(lo, Math.min(hi, y));
      d += (pen ? 'L' : 'M') + P.sx(x).toFixed(2) + ',' + P.sy(yc).toFixed(2);
      pen = true; py = y;
    }
    return el('path', {d, style:stroke(s), class:s.cls}, L[s.layer||'curves']);
  };
  P.path = (pts, s={}) => { const d = pts.map((p,i)=>(i?'L':'M')+P.sx(p[0]).toFixed(2)+','+P.sy(p[1]).toFixed(2)).join('') + (s.close?'Z':'');
    return el('path', {d, style: s.fill ? `fill:${col(s.fill)};fill-opacity:${s.fillOpacity||0.18};stroke:${s.color?col(s.color):'none'};stroke-width:${s.width||1}` : stroke(s)}, L[s.layer|| (s.fill?'fill':'curves')]); };
  P.seg = (x1,y1,x2,y2,s={}) => el('line', {x1:P.sx(x1), y1:P.sy(y1), x2:P.sx(x2), y2:P.sy(y2), style:stroke(Object.assign({width:1.6}, s))}, L[s.layer||'marks']);
  P.rect = (x1,y1,x2,y2,s={}) => { const X1 = P.sx(Math.min(x1,x2)), X2 = P.sx(Math.max(x1,x2)), Y1 = P.sy(Math.max(y1,y2)), Y2 = P.sy(Math.min(y1,y2));
    return el('rect', {x:X1, y:Y1, width:Math.max(0,X2-X1), height:Math.max(0,Y2-Y1), style:`fill:${col(s.fill||s.color)};fill-opacity:${s.fillOpacity!==undefined?s.fillOpacity:0.16};stroke:${s.stroke?col(s.stroke):'none'};stroke-width:${s.width||1}${s.dash?';stroke-dasharray:'+s.dash:''}`}, L[s.layer||'fill']); };
  /* 1.0.1: drawn to the view bounds (a rect reaching ±1e9 world units is not rendered by Chromium); redraw after setView */
  P.band = (axis, a, b, s={}) => axis === 'x' ? P.rect(a, P.view.ymin, b, P.view.ymax, s) : P.rect(P.view.xmin, a, P.view.xmax, b, s);
  P.vline = (x, s={}) => P.seg(x, P.view.ymin, x, P.view.ymax, Object.assign({dash:'5 4', width:1.3, color:'muted'}, s));
  P.hline = (y, s={}) => P.seg(P.view.xmin, y, P.view.xmax, y, Object.assign({dash:'5 4', width:1.3, color:'muted'}, s));
  P.pt = (x, y, s={}) => { if (!isFinite(x) || !isFinite(y)) return null; const c = col(s.color);
    return el('circle', {cx:P.sx(x), cy:P.sy(y), r:s.r||4.5, style: s.open ? `fill:${COL.bg};stroke:${c};stroke-width:2` : `fill:${c};stroke:${COL.bg};stroke-width:1.5`}, L[s.layer||'marks']); };
  P.text = (x, y, str, s={}) => { const t = el('text', {x:P.sx(x) + (s.dx||0), y:P.sy(y) + (s.dy||0), 'text-anchor':s.anchor||'start',
      style:`fill:${col(s.color||'ink')};font-size:${s.size||13}px;${s.weight?'font-weight:'+s.weight+';':''}${s.italic?'font-style:italic;':''}paint-order:stroke;stroke:${COL.bg};stroke-width:4px;stroke-linejoin:round`}, L[s.layer||'labels']); t.textContent = str; return t; };

  /* draggable handle in world coordinates; axis 'x', 'y' or 'xy'. Keyboard: arrows move by step. */
  P.handle = (x, y, s={}) => {
    const g = el('g', {tabindex:0, role:'slider', 'aria-label': s.label || 'Drag handle', style:'cursor:grab;outline:none'}, L.handles);
    const halo = el('circle', {r:14, style:`fill:${col(s.color)};fill-opacity:.14`}, g);
    const dot = el('circle', {r:s.r||7, style:`fill:${col(s.color)};stroke:${COL.bg};stroke-width:2`}, g);
    const H_ = {x, y, g};
    const place = () => { [halo, dot].forEach(c=>{ c.setAttribute('cx', P.sx(H_.x)); c.setAttribute('cy', P.sy(H_.y)); }); g.setAttribute('aria-valuetext', `${+H_.x.toFixed(4)}, ${+H_.y.toFixed(4)}`); };
    const clampX = v => Math.max(s.xmin !== undefined ? s.xmin : P.view.xmin, Math.min(s.xmax !== undefined ? s.xmax : P.view.xmax, v));
    const clampY = v => Math.max(s.ymin !== undefined ? s.ymin : P.view.ymin, Math.min(s.ymax !== undefined ? s.ymax : P.view.ymax, v));
    const move = (nx, ny) => { const ax = s.axis || 'xy'; if (ax.includes('x')) H_.x = clampX(nx); if (ax.includes('y')) H_.y = clampY(ny); if (s.snap) { const r = s.snap(H_.x, H_.y); H_.x = r[0]; H_.y = r[1]; } place(); if (s.onDrag) s.onDrag(H_.x, H_.y); };
    H_.set = (nx, ny) => { H_.x = nx; H_.y = ny; place(); };
    const toWorld = e => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const m = svg.getScreenCTM(); if (!m) return null; const q = pt.matrixTransform(m.inverse()); return [P.ix(q.x), P.iy(q.y)]; };
    g.addEventListener('pointerdown', e => { e.preventDefault(); g.setPointerCapture(e.pointerId); g.style.cursor = 'grabbing'; g.focus({preventScroll:true});
      const mv = ev => { const w = toWorld(ev); if (w) move(w[0], w[1]); };
      const up = () => { g.releasePointerCapture(e.pointerId); g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); g.style.cursor = 'grab'; if (s.onEnd) s.onEnd(H_.x, H_.y); };
      g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up); });
    g.addEventListener('keydown', e => { const st = s.step || (P.view.xmax - P.view.xmin)/200; const sy = s.stepY || (P.view.ymax - P.view.ymin)/200;
      const k = {ArrowLeft:[-st,0], ArrowRight:[st,0], ArrowUp:[0,sy], ArrowDown:[0,-sy]}[e.key]; if (!k) return; e.preventDefault(); move(H_.x + k[0]*(e.shiftKey?10:1), H_.y + k[1]*(e.shiftKey?10:1)); if (s.onEnd) s.onEnd(H_.x, H_.y); });
    g.addEventListener('focus', ()=>{ halo.style.fillOpacity = .3; }); g.addEventListener('blur', ()=>{ halo.style.fillOpacity = .14; });
    place(); return H_;
  };
  P.setView({xmin: o.xmin !== undefined ? o.xmin : -5, xmax: o.xmax !== undefined ? o.xmax : 5, ymin: o.ymin !== undefined ? o.ymin : -5, ymax: o.ymax !== undefined ? o.ymax : 5});
  return P;
}
root.MathPlot = {VERSION:'1.0.1', create, niceStep};
})(typeof globalThis !== 'undefined' ? globalThis : this);
