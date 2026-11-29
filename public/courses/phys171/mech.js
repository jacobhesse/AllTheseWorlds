/* Mechanics Engine 1.0.0 — shared mechanics models for the Aerospace Engineering B.S. course modules.
   Mech   : models (no DOM).
            V2 (2D vectors), forces (weight, inverse-square gravity, spring, linear and quadratic drag, friction), airDensity, reynolds;
            integrate (fixed-step RK4 with located events), particle, rigid2D;
            kin (constant acceleration, projectiles with and without drag, falls with exact solutions);
            dyn (incline, connected bodies, elevator, banked and coordinated turns, loop);
            energy, collide, rot (moments of inertia, parallel axis, torque, rolling), grav (circular orbits, escape, two-body), osc (SHM, pendulum, damped);
            data (seeded prng, hash, gauss, linear and power-law fits, one-parameter fit), lab.filterDrop (the PHYS 171 signature lab's virtual track);
            lab.elevator and lab.inclineSlip (1.2.0, labs L2 and L3), lab.rollingRace (1.3.0, lab L5);
            fbd (force types, scene library, checker, encode/decode, answer; builders from 1.1.0, rigid-mode builders and the pin force from 1.3.0).
   MechUI : the panels course pages embed: MechUI.fbd(el, opts), MechUI.fit(el, opts), MechUI.plot(el, spec).
            Uses the program stylesheet classes (.tool, .tool-h, .tool-b, .row, .seg, .stats, .stat, .msg, .tbl, label.l) and its color tokens.
   Angles are in degrees, counterclockwise from +x, in a frame with x to the right and y up, unless a function says otherwise.
   PHYS 171 uses g = 9.81 m/s² (Mech.G); the standard value 9.80665 m/s² is Mech.G0.
   Exposes the globals Mech and MechUI. */
(function(root){
'use strict';
const G = 9.81, G0 = 9.80665, G_UNIV = 6.6743e-11, GM_EARTH = 3.986004418e14, R_EARTH = 6.371e6, RHO_AIR = 1.204, MU_AIR = 1.81e-5;
const D2R = Math.PI/180, R2D = 180/Math.PI;

/* ===================== 2D vectors (arrays [x, y]) ===================== */
const norm360 = d => ((d % 360) + 360) % 360;
const V2 = {
  of:(x, y) => [x, y],
  add:(a, b) => [a[0] + b[0], a[1] + b[1]],
  sub:(a, b) => [a[0] - b[0], a[1] - b[1]],
  scale:(a, k) => [a[0]*k, a[1]*k],
  dot:(a, b) => a[0]*b[0] + a[1]*b[1],
  cross:(a, b) => a[0]*b[1] - a[1]*b[0],              // z-component of a × b
  mag:a => Math.hypot(a[0], a[1]),
  unit:a => { const m = Math.hypot(a[0], a[1]); return m ? [a[0]/m, a[1]/m] : [0, 0]; },
  polar:(r, deg) => [r*Math.cos(deg*D2R), r*Math.sin(deg*D2R)],
  angle:a => norm360(Math.atan2(a[1], a[0])*R2D),      // degrees in [0, 360)
  rot:(a, deg) => { const c = Math.cos(deg*D2R), s = Math.sin(deg*D2R); return [c*a[0] - s*a[1], s*a[0] + c*a[1]]; },
  perp:a => [-a[1], a[0]],
  sum:list => list.reduce((s, a) => [s[0] + a[0], s[1] + a[1]], [0, 0]),
  /* components of a along an axis at deg and along the axis 90° counterclockwise from it */
  comps:(a, deg) => { const u = [Math.cos(deg*D2R), Math.sin(deg*D2R)]; return [a[0]*u[0] + a[1]*u[1], -a[0]*u[1] + a[1]*u[0]]; },
  angDiff:(a, b) => { const d = Math.abs(norm360(a) - norm360(b)) % 360; return d > 180 ? 360 - d : d; },
  norm360
};

/* ===================== forces ===================== */
function airDensity(h = 0){
  if (root.Vehicle && typeof root.Vehicle.atmos === 'function') return root.Vehicle.atmos(h).rho;
  return RHO_AIR;   // room air, about 20 °C at sea level; use the Vehicle Sandbox Engine for altitude
}
const forces = {
  weight:(m, g = G) => [0, -m*g],
  /* inverse-square gravity on mass m at position r from a body of gravitational parameter GM at the origin */
  gravity:(GM, r, m = 1) => { const d = Math.hypot(r[0], r[1]); const k = -GM*m/(d*d*d); return [k*r[0], k*r[1]]; },
  /* spring from anchor to point p, natural length L0: positive when stretched pulls p toward the anchor */
  spring:(k, L0, anchor, p) => { const d = V2.sub(p, anchor), L = V2.mag(d); return V2.scale(V2.unit(d), -k*(L - L0)); },
  dragLinear:(b, v) => [-b*v[0], -b*v[1]],
  dragQuadratic:(c, v) => { const s = Math.hypot(v[0], v[1]); return [-c*s*v[0], -c*s*v[1]]; },
  /* c = ½ ρ C_D A, the coefficient in F = c v² */
  dragCoef:(rho, Cd, A) => 0.5*rho*Cd*A,
  terminal:{ linear:(m, b, g = G) => m*g/b, quadratic:(m, c, g = G) => Math.sqrt(m*g/c) },
  /* friction along a surface, as a signed component along the surface tangent.
     N normal force (≥ 0); vRel the body's sliding speed along the tangent (signed); Ft the sum of the other tangential forces (signed).
     Returns {kind:'kinetic'|'static', f, slipping, fsMax}. */
  friction:({N, mus = 0, muk = 0, vRel = 0, Ft = 0, eps = 1e-9}) => {
    const fsMax = mus*N;
    if (Math.abs(vRel) > eps) return {kind:'kinetic', f:-Math.sign(vRel)*muk*N, slipping:true, fsMax};
    if (Math.abs(Ft) <= fsMax + 1e-12) return {kind:'static', f:-Ft, slipping:false, fsMax};
    return {kind:'kinetic', f:-Math.sign(Ft)*muk*N, slipping:true, fsMax};
  }
};
const reynolds = (rho, V, L, mu = MU_AIR) => rho*V*L/mu;

/* ===================== integrator: fixed-step RK4 with located events =====================
   f(t, y) returns dy/dt (array). events: [{name, g:(t, y) => number, dir: +1 | −1 | 0, terminal}] — an event fires when g
   crosses zero in direction dir (0 = either); it is located by bisection on a re-integrated sub-step, to about 1e-12 of the step.
   Returns {t, y, events, status}. record: keep every nth step (the start, the end and events are always kept). */
function rk4Step(f, t, y, h){
  const n = y.length, k1 = f(t, y), y2 = new Array(n), y3 = new Array(n), y4 = new Array(n);
  for (let i = 0; i < n; i++) y2[i] = y[i] + 0.5*h*k1[i];
  const k2 = f(t + 0.5*h, y2);
  for (let i = 0; i < n; i++) y3[i] = y[i] + 0.5*h*k2[i];
  const k3 = f(t + 0.5*h, y3);
  for (let i = 0; i < n; i++) y4[i] = y[i] + h*k3[i];
  const k4 = f(t + h, y4), out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = y[i] + h*(k1[i] + 2*k2[i] + 2*k3[i] + k4[i])/6;
  return out;
}
function integrate(f, y0, o = {}){
  const t0 = o.t0 || 0, tEnd = o.tEnd, dt = o.dt || (tEnd - t0)/1000, events = o.events || [], record = Math.max(1, o.record || 1), maxSteps = o.maxSteps || 2e6;
  let t = t0, y = y0.slice(), steps = 0;
  const T = [t], Y = [y.slice()], fired = [];
  let gPrev = events.map(e => e.g(t, y));
  let status = 'end';
  while (t < tEnd - 1e-15){
    if (++steps > maxSteps){ status = 'maxSteps'; break; }
    const h = Math.min(dt, tEnd - t);
    const yn = rk4Step(f, t, y, h), tn = t + h;
    let stop = null;
    const gNew = events.map(e => e.g(tn, yn));
    // the earliest event in this step
    let first = null;
    events.forEach((e, k) => {
      const a = gPrev[k], b = gNew[k];
      const up = a < 0 && b >= 0, dn = a > 0 && b <= 0;
      if ((e.dir > 0 && up) || (e.dir < 0 && dn) || (!e.dir && (up || dn))){
        let lo = 0, hi = h;
        for (let it = 0; it < 60; it++){ const m = 0.5*(lo + hi), gm = e.g(t + m, rk4Step(f, t, y, m)); if ((gm < 0) === (a < 0) && gm !== 0) lo = m; else hi = m; }
        if (!first || hi < first.hh) first = {e, hh:hi};
      }
    });
    if (first){
      const ye = rk4Step(f, t, y, first.hh), te = t + first.hh;
      fired.push({name:first.e.name, t:te, y:ye.slice()});
      if (first.e.terminal){ T.push(te); Y.push(ye.slice()); t = te; y = ye; status = first.e.name; stop = true; }
    }
    if (stop) break;
    t = tn; y = yn; gPrev = gNew;
    if (steps % record === 0 || t >= tEnd - 1e-15) { T.push(t); Y.push(y.slice()); }
  }
  return {t:T, y:Y, events:fired, status};
}

/* particle in a plane: state [x, y, vx, vy]. o: {m, r0, v0, force:(t, r, v) => [Fx, Fy], tEnd, dt, ground (stop at y = ground going down), events, record} */
function particle(o){
  const m = o.m, F = o.force;
  const f = (t, s) => { const a = F(t, [s[0], s[1]], [s[2], s[3]]); return [s[2], s[3], a[0]/m, a[1]/m]; };
  const ev = (o.events || []).slice();
  if (o.ground !== undefined && o.ground !== null) ev.push({name:'ground', g:(t, s) => s[1] - o.ground, dir:-1, terminal:true});
  if (o.apex) ev.push({name:'apex', g:(t, s) => s[3], dir:-1, terminal:false});
  const r = integrate(f, [o.r0[0], o.r0[1], o.v0[0], o.v0[1]], {tEnd:o.tEnd || 60, dt:o.dt || 1e-3, events:ev, record:o.record});
  return {t:r.t, x:r.y.map(s => s[0]), y:r.y.map(s => s[1]), vx:r.y.map(s => s[2]), vy:r.y.map(s => s[3]), events:r.events, status:r.status,
          end:r.y[r.y.length - 1], at:name => r.events.find(e => e.name === name)};
}

/* planar rigid body: state [x, y, θ (rad), vx, vy, ω]. loads(t, s) returns [{F:[Fx, Fy], at:[x, y] world point}] plus optional torques [{tau}].
   o: {m, I (about the center of mass), s0, loads, tEnd, dt, events, record}. */
function rigid2D(o){
  const f = (t, s) => {
    let Fx = 0, Fy = 0, tau = 0;
    (o.loads(t, s) || []).forEach(L => {
      if (L.F){ Fx += L.F[0]; Fy += L.F[1]; if (L.at) tau += V2.cross([L.at[0] - s[0], L.at[1] - s[1]], L.F); }
      if (L.tau) tau += L.tau;
    });
    return [s[3], s[4], s[5], Fx/o.m, Fy/o.m, tau/o.I];
  };
  const r = integrate(f, o.s0.slice(), {tEnd:o.tEnd, dt:o.dt || 1e-3, events:o.events || [], record:o.record});
  return {t:r.t, s:r.y, events:r.events, status:r.status};
}

/* ===================== kinematics ===================== */
const kin = {
  /* constant acceleration in one dimension */
  constAccel:({x0 = 0, v0 = 0, a = 0}, t) => ({x:x0 + v0*t + 0.5*a*t*t, v:v0 + a*t}),
  /* projectile without drag from height h0 over level ground */
  projectile:({v0, angle, h0 = 0, g = G}) => {
    const vx = v0*Math.cos(angle*D2R), vy = v0*Math.sin(angle*D2R);
    const tApex = Math.max(0, vy/g), hMax = h0 + (vy > 0 ? vy*vy/(2*g) : 0);
    const tFlight = (vy + Math.sqrt(vy*vy + 2*g*h0))/g;
    return {vx, vy, tApex, hMax, tFlight, range:vx*tFlight, impact:{vx, vy:vy - g*tFlight, speed:Math.hypot(vx, vy - g*tFlight)},
            pos:t => [vx*t, h0 + vy*t - 0.5*g*t*t]};
  },
  /* projectile with drag, solved numerically. Give c (quadratic, F = c v²) or b (linear, F = b v), or both. */
  projectileDrag:({m, v0, angle, h0 = 0, c = 0, b = 0, g = G, dt = 1e-3}) => {
    const p = particle({m, r0:[0, h0], v0:V2.polar(v0, angle), dt, ground:0, apex:true,
      force:(t, r, v) => V2.add(V2.add(forces.weight(m, g), forces.dragQuadratic(c, v)), forces.dragLinear(b, v))});
    const land = p.at('ground'), ap = p.at('apex');
    const clean = kin.projectile({v0, angle, h0, g});
    return {path:p, range:land ? land.y[0] : NaN, tFlight:land ? land.t : NaN, hMax:ap ? ap.y[1] : Math.max(h0, ...p.y),
            impactSpeed:land ? Math.hypot(land.y[2], land.y[3]) : NaN, noDrag:clean};
  },
  /* vertical fall from rest with drag; exact solutions for one law at a time, and a numerical fall for both together.
     Downward positive: y is the distance fallen, v the downward speed. */
  fallExact:{
    quadratic:(vt, t, g = G) => ({v:vt*Math.tanh(g*t/vt), y:(vt*vt/g)*Math.log(Math.cosh(g*t/vt)), a:g*(1 - Math.tanh(g*t/vt)**2)}),
    linear:(vt, t, g = G) => { const tau = vt/g, e = Math.exp(-t/tau); return {v:vt*(1 - e), y:vt*(t - tau*(1 - e)), a:g*e}; },
    /* time to fall a distance y (inverts the exact solutions) */
    tQuadratic:(vt, y, g = G) => (vt/g)*Math.acosh(Math.exp(g*y/(vt*vt))),
    tLinear:(vt, y, g = G) => { let lo = 0, hi = y/vt + 10*vt/g + 1; for (let i = 0; i < 100; i++){ const m = 0.5*(lo + hi); if (kin.fallExact.linear(vt, m, g).y < y) lo = m; else hi = m; } return 0.5*(lo + hi); }
  },
  fall:({m, c = 0, b = 0, h, v0 = 0, g = G, dt = 2e-4, tEnd = 120}) => {
    const f = (t, s) => [s[1], g - (c*Math.abs(s[1])*s[1] + b*s[1])/m];
    const r = integrate(f, [0, v0], {tEnd, dt, events:h ? [{name:'land', g:(t, s) => s[0] - h, dir:1, terminal:true}] : []});
    const T = r.t, Y = r.y.map(s => s[0]), Vv = r.y.map(s => s[1]);
    return {t:T, y:Y, v:Vv, tLand:h ? (r.events[0] ? r.events[0].t : NaN) : NaN, vLand:Vv[Vv.length - 1],
            vt:(b === 0 && c === 0) ? Infinity : terminalBoth(m, c, b, g)};
  }
};
/* terminal speed when F = c v² + b v balances m g */
function terminalBoth(m, c, b, g = G){ if (c === 0) return m*g/b; return (-b + Math.sqrt(b*b + 4*c*m*g))/(2*c); }

/* ===================== dynamics: the standard Newton's-law systems ===================== */
const dyn = {
  /* block on an incline of angle theta. along > 0 is up the slope. Fapp: extra force along the slope (up positive). v0 along the slope (up positive). */
  incline:({m, theta, mus = 0, muk = 0, g = G, v0 = 0, Fapp = 0}) => {
    const W = m*g, N = W*Math.cos(theta*D2R), Wpar = -W*Math.sin(theta*D2R);   // gravity component along the slope (down = negative)
    const fr = forces.friction({N, mus, muk, vRel:v0, Ft:Wpar + Fapp});
    const net = Wpar + Fapp + fr.f, a = fr.slipping || Math.abs(v0) > 1e-9 ? net/m : 0;
    return {W, N, Wpar, Wperp:W*Math.cos(theta*D2R), friction:fr.f, kind:fr.kind, slipping:fr.slipping, a,
            state:Math.abs(v0) > 1e-9 ? (v0 > 0 ? 'sliding up' : 'sliding down') : fr.slipping ? (net < 0 ? 'starts down' : 'starts up') : 'at rest',
            slipAngle:Math.atan(mus)*R2D};
  },
  /* Atwood machine, massless string and frictionless massless pulley. a > 0: m2 descends. */
  atwood:({m1, m2, g = G}) => { const a = (m2 - m1)*g/(m1 + m2); return {a, T:m1*(g + a)}; },
  /* block m1 on a level table, string over a pulley to hanging m2. */
  tableHanger:({m1, m2, mus = 0, muk = 0, g = G, v0 = 0}) => {
    const pull = m2*g, N = m1*g;
    if (Math.abs(v0) < 1e-9 && pull <= mus*N + 1e-12) return {state:'at rest', a:0, T:pull, friction:pull, kind:'static', N};
    const f = muk*N, a = (pull - f)/(m1 + m2);
    return {state:'moving', a, T:m2*(g - a), friction:f, kind:'kinetic', N};
  },
  /* block m1 on an incline (angle theta), string over a pulley at the top to hanging m2. a > 0: m2 descends (m1 goes up the slope). */
  inclineHanger:({m1, m2, theta, mus = 0, muk = 0, g = G, v0 = 0}) => {
    const s = Math.sin(theta*D2R), c = Math.cos(theta*D2R), N = m1*g*c, drive = m2*g - m1*g*s;
    if (Math.abs(v0) < 1e-9 && Math.abs(drive) <= mus*N + 1e-12) return {state:'at rest', a:0, T:m2*g, friction:-drive, kind:'static', N};
    const dir = Math.abs(v0) > 1e-9 ? Math.sign(v0) : Math.sign(drive);
    const a = (drive - dir*muk*N)/(m1 + m2);
    return {state:dir > 0 ? 'hanging mass descends' : 'hanging mass rises', a, T:m2*(g - a), friction:-dir*muk*N, kind:'kinetic', N};
  },
  /* apparent weight on a scale in an elevator accelerating at a (up positive) */
  elevator:({m, a, g = G}) => ({N:m*(g + a), ratio:(g + a)/g, W:m*g}),
  /* car on a banked curve of radius r at speed v, bank angle theta, friction mus (static, sideways). */
  bankedTurn:({v, r, theta, mus = 0, m = 1, g = G}) => {
    const t = theta*D2R, s = Math.sin(t), c = Math.cos(t);
    const ac = v*v/r;
    // f is the friction along the road surface, positive pointing down the bank (toward the center of the turn).
    // toward the center: N s + f c = m ac;  vertical: N c − f s = m g
    const N = m*(g*c + ac*s), f = m*(ac*c - g*s);
    const vDesign = Math.sqrt(r*g*Math.tan(t));
    const vMax = c - mus*s > 0 ? Math.sqrt(r*g*(s + mus*c)/(c - mus*s)) : Infinity;
    const vMin = (s - mus*c) > 0 ? Math.sqrt(r*g*(s - mus*c)/(c + mus*s)) : 0;
    return {ac, N, f, fRequired:f, holds:Math.abs(f) <= mus*N + 1e-12, vDesign, vMin, vMax, loadFactor:N/(m*g)};
  },
  /* steady level coordinated turn at true airspeed V and bank angle phi */
  coordinatedTurn:({V, phi, g = G}) => { const n = 1/Math.cos(phi*D2R), r = V*V/(g*Math.tan(phi*D2R)); return {n, r, omega:V/r, rateDeg:V/r*R2D, period:2*Math.PI*r/V}; },
  /* vertical loop: normal force at the top and at the bottom (track inside), speed v there */
  loop:({m, v, r, g = G}) => ({Ntop:m*(v*v/r - g), Nbottom:m*(v*v/r + g), vMinTop:Math.sqrt(g*r)})
};

/* ===================== work and energy ===================== */
const energy = {
  ke:(m, v) => 0.5*m*v*v,
  peGrav:(m, h, g = G) => m*g*h,
  peSpring:(k, x) => 0.5*k*x*x,
  peGravR:(GM, m, r) => -GM*m/r,
  /* work of force field F(p) along a polyline path [[x, y], …] (trapezoid rule on segments) */
  workAlong:(F, path) => { let W = 0; for (let i = 1; i < path.length; i++){ const a = path[i - 1], b = path[i], d = V2.sub(b, a), Fm = V2.scale(V2.add(F(a), F(b)), 0.5); W += V2.dot(Fm, d); } return W; },
  /* work of a 1D force record F(x) sampled at xs (trapezoid) */
  work1D:(xs, Fs) => { let W = 0; for (let i = 1; i < xs.length; i++) W += 0.5*(Fs[i] + Fs[i - 1])*(xs[i] - xs[i - 1]); return W; },
  /* turning points and equilibria of a 1D potential U(x) on [a, b] at total energy E (sampled, then refined by bisection) */
  scanPotential:(U, a, b, E, n = 2000) => {
    const turn = [], eq = [], h = (b - a)/n, dU = x => (U(x + 1e-6*(b - a)) - U(x - 1e-6*(b - a)))/(2e-6*(b - a));
    const bis = (f, lo, hi) => { let fl = f(lo); for (let i = 0; i < 80; i++){ const m = 0.5*(lo + hi), fm = f(m); if ((fm < 0) === (fl < 0)){ lo = m; fl = fm; } else hi = m; } return 0.5*(lo + hi); };
    const off = 0.318309886*h;                       // an irrational offset keeps grid points off exact roots
    for (let i = 0; i <= n + 1; i++){
      const x0 = Math.max(a, a + off + (i - 1)*h), x1 = Math.min(b, a + off + i*h);
      if (x1 <= x0) continue;
      if (E !== undefined && (U(x0) - E)*(U(x1) - E) < 0) turn.push(bis(x => U(x) - E, x0, x1));
      const d0 = dU(x0), d1 = dU(x1);
      if (d0*d1 < 0){ const x = bis(dU, x0, x1); eq.push({x, U:U(x), stable:d0 < 0}); }
    }
    return {turningPoints:turn, equilibria:eq};
  },
  power:(F, v) => V2.dot(F, v)
};

/* ===================== momentum and collisions ===================== */
const collide = {
  /* head-on collision with coefficient of restitution e (1 elastic, 0 perfectly inelastic) */
  oneD:({m1, m2, u1, u2, e = 1}) => {
    const P = m1*u1 + m2*u2, M = m1 + m2;
    const v1 = (P - m2*e*(u1 - u2))/M, v2 = (P + m1*e*(u1 - u2))/M;
    const K0 = 0.5*m1*u1*u1 + 0.5*m2*u2*u2, K1 = 0.5*m1*v1*v1 + 0.5*m2*v2*v2;
    return {v1, v2, vcm:P/M, P, K0, K1, lost:K0 - K1, fracLost:K0 > 0 ? (K0 - K1)/K0 : 0};
  },
  /* smooth spheres in 2D: impulse along the line of centers n (vector from 1 to 2) */
  twoD:({m1, m2, u1, u2, n, e = 1}) => {
    const nh = V2.unit(n), t = V2.perp(nh);
    const a1 = V2.dot(u1, nh), a2 = V2.dot(u2, nh), r = collide.oneD({m1, m2, u1:a1, u2:a2, e});
    const v1 = V2.add(V2.scale(nh, r.v1), V2.scale(t, V2.dot(u1, t))), v2 = V2.add(V2.scale(nh, r.v2), V2.scale(t, V2.dot(u2, t)));
    const K0 = 0.5*m1*V2.dot(u1, u1) + 0.5*m2*V2.dot(u2, u2), K1 = 0.5*m1*V2.dot(v1, v1) + 0.5*m2*V2.dot(v2, v2);
    return {v1, v2, P:V2.add(V2.scale(u1, m1), V2.scale(u2, m2)), K0, K1, lost:K0 - K1};
  },
  /* impulse of a force record F(t) (trapezoid) */
  impulse:(ts, Fs) => { let J = 0; for (let i = 1; i < ts.length; i++) J += 0.5*(Fs[i] + Fs[i - 1])*(ts[i] - ts[i - 1]); return J; },
  /* center of mass of point masses [{m, r:[x, y]}] */
  centerOfMass:pts => { const M = pts.reduce((s, p) => s + p.m, 0); return {M, r:V2.scale(V2.sum(pts.map(p => V2.scale(p.r, p.m))), 1/M)}; }
};

/* ===================== rotation ===================== */
/* k = I/(m R²) about the symmetry axis through the center of mass (rod: about its center, perpendicular; plate: a×b about its center, perpendicular) */
const SHAPES = {
  point:{label:'Point mass at radius R', k:1},
  hoop:{label:'Thin hoop or ring', k:1},
  shell:{label:'Thin-walled hollow cylinder', k:1},
  disk:{label:'Solid disk or cylinder', k:0.5},
  sphere:{label:'Solid sphere', k:0.4},
  sphereShell:{label:'Thin spherical shell', k:2/3},
  rodCenter:{label:'Thin rod about its center (R = length)', k:1/12},
  rodEnd:{label:'Thin rod about one end (R = length)', k:1/3}
};
const rot = {
  SHAPES,
  inertia:(shape, m, R) => {
    if (shape === 'annulus') throw new Error('use rot.annulus');
    const s = SHAPES[shape]; if (!s) throw new Error('unknown shape ' + shape); return s.k*m*R*R;
  },
  annulus:(m, Rin, Rout) => 0.5*m*(Rin*Rin + Rout*Rout),          // thick-walled cylinder
  plate:(m, a, b) => m*(a*a + b*b)/12,                              // rectangle about its center, perpendicular axis
  parallelAxis:(Icm, m, d) => Icm + m*d*d,
  torque:(r, F) => V2.cross(r, F),
  /* rolling without slipping down an incline (k = I/(m R²)); slips if tanθ > μs(1 + k)/k */
  rolling:({shape, k, theta, mus = Infinity, g = G}) => {
    const kk = k !== undefined ? k : SHAPES[shape].k, s = Math.sin(theta*D2R), c = Math.cos(theta*D2R);
    const a = g*s/(1 + kk), fNeed = kk/(1 + kk)*g*s;                  // friction needed per unit mass
    const rolls = fNeed <= mus*g*c + 1e-12, critTan = isFinite(mus) ? mus*(1 + kk)/kk : Infinity;
    if (rolls) return {a, k:kk, rolls, fPerMass:fNeed, critTan, vAfter:L => Math.sqrt(2*a*L)};
    const aS = g*(s - mus*c);                                         // slipping: kinetic friction taken equal to static
    return {a:aS, k:kk, rolls, fPerMass:mus*g*c, critTan, vAfter:L => Math.sqrt(2*aS*L)};
  },
  keRolling:(m, v, k) => 0.5*m*v*v*(1 + k),
  angMom:(I, w) => I*w,
  /* conservation of angular momentum: new spin rate when I changes */
  spinUp:(I1, w1, I2) => ({w2:I1*w1/I2, K1:0.5*I1*w1*w1, K2:0.5*I2*(I1*w1/I2)**2})
};

/* ===================== gravitation and orbits ===================== */
const grav = {
  G:G_UNIV, GM_EARTH, R_EARTH,
  force:(m1, m2, r) => G_UNIV*m1*m2/(r*r),
  gAt:(GM, r) => GM/(r*r),
  circular:(GM, r) => { const v = Math.sqrt(GM/r); return {v, T:2*Math.PI*r/v, E:-GM/(2*r), h:r*v}; },
  escape:(GM, r) => Math.sqrt(2*GM/r),
  /* semi-major axis and eccentricity from a state (vis-viva and angular momentum) */
  elements:(GM, r, v) => {
    const R = V2.mag(r), E = 0.5*V2.dot(v, v) - GM/R, h = V2.cross(r, v);
    const a = -GM/(2*E), e = Math.sqrt(Math.max(0, 1 + 2*E*h*h/(GM*GM)));
    return {E, h, a, e, rp:isFinite(a) && E < 0 ? a*(1 - e) : h*h/(GM*(1 + e)), ra:E < 0 ? a*(1 + e) : Infinity, T:E < 0 ? 2*Math.PI*Math.sqrt(a*a*a/GM) : Infinity};
  },
  /* two-body orbit by RK4 (central body fixed at the origin). Stops at the surface if R is given. */
  twoBody:({GM, r0, v0, tEnd, dt, R}) => {
    const ev = R ? [{name:'impact', g:(t, s) => Math.hypot(s[0], s[1]) - R, dir:-1, terminal:true}] : [];
    const p = particle({m:1, r0, v0, tEnd, dt:dt || tEnd/20000, events:ev, force:(t, r) => forces.gravity(GM, r, 1)});
    const E = p.t.map((_, i) => 0.5*(p.vx[i]**2 + p.vy[i]**2) - GM/Math.hypot(p.x[i], p.y[i]));
    const H = p.t.map((_, i) => p.x[i]*p.vy[i] - p.y[i]*p.vx[i]);
    const rr = p.t.map((_, i) => Math.hypot(p.x[i], p.y[i]));
    const drift = arr => Math.max(...arr.map(x => Math.abs(x - arr[0])))/Math.abs(arr[0]);
    return {path:p, rmin:Math.min(...rr), rmax:Math.max(...rr), energyDrift:drift(E), angMomDrift:drift(H), impact:p.at('impact')};
  }
};

/* ===================== oscillations ===================== */
const osc = {
  shm:({m, k}) => { const w = Math.sqrt(k/m); return {omega:w, f:w/(2*Math.PI), T:2*Math.PI/w}; },
  shmState:({A, omega, phase = 0}, t) => ({x:A*Math.cos(omega*t + phase), v:-A*omega*Math.sin(omega*t + phase), a:-A*omega*omega*Math.cos(omega*t + phase)}),
  /* simple pendulum released from rest at amplitude theta0 (degrees): exact period by numerical integration, the small-angle period and the series correction */
  pendulum:({L, theta0, g = G, dt}) => {
    const T0 = 2*Math.PI*Math.sqrt(L/g), th = theta0*D2R;
    const r = integrate((t, s) => [s[1], -(g/L)*Math.sin(s[0])], [th, 0], {tEnd:3*T0, dt:dt || T0/4000,
      events:[{name:'turn', g:(t, s) => s[1], dir:1, terminal:true}]});   // ω crosses zero going up: the far turning point, half a period
    const Thalf = r.events.length ? r.events[0].t : NaN;
    return {T:2*Thalf, T0, Tseries:T0*(1 + th*th/16 + 11*th**4/3072), ratio:2*Thalf/T0};
  },
  /* damped oscillator m x'' + b x' + k x = 0 */
  damped:({m, k, b = 0, x0 = 1, v0 = 0, tEnd, dt}) => {
    const w0 = Math.sqrt(k/m), zeta = b/(2*Math.sqrt(k*m));
    const tE = tEnd || 10*2*Math.PI/w0;
    const r = integrate((t, s) => [s[1], -(b*s[1] + k*s[0])/m], [x0, v0], {tEnd:tE, dt:dt || tE/5000});
    return {omega0:w0, zeta, regime:zeta < 1 - 1e-9 ? 'underdamped' : zeta > 1 + 1e-9 ? 'overdamped' : 'critically damped',
            omegaD:zeta < 1 ? w0*Math.sqrt(1 - zeta*zeta) : 0, t:r.t, x:r.y.map(s => s[0]), v:r.y.map(s => s[1])};
  }
};

/* ===================== data: seeded randomness and fitting ===================== */
/* prng and hash are the same algorithms as Vehicle.flightSim's (mulberry32 and FNV-1a), so a seed means the same thing in both engines. */
function prng(seed){ let a = (seed >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0)/4294967296; }; }
function hash(...xs){ let h = 2166136261 >>> 0; xs.forEach(x => { const s = String(x); for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } h ^= 0x9e; h = Math.imul(h, 16777619) >>> 0; }); return h; }
const gauss = r => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); };
const U = (r, a, b) => a + (b - a)*r();

const data = {
  prng, hash, gauss,
  uniform:U,
  mean:xs => xs.reduce((s, x) => s + x, 0)/xs.length,
  /* sample standard deviation and standard uncertainty of the mean */
  stats:xs => { const n = xs.length, m = data.mean(xs), s = n > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - m)**2, 0)/(n - 1)) : NaN; return {n, mean:m, sd:s, sem:s/Math.sqrt(n)}; },
  /* least-squares line y = a + b x, with standard errors */
  linfit:(xs, ys) => {
    const n = xs.length, mx = data.mean(xs), my = data.mean(ys);
    let sxx = 0, sxy = 0, syy = 0; for (let i = 0; i < n; i++){ sxx += (xs[i] - mx)**2; sxy += (xs[i] - mx)*(ys[i] - my); syy += (ys[i] - my)**2; }
    const b = sxy/sxx, a = my - b*mx, sse = Math.max(0, syy - b*sxy), s2 = n > 2 ? sse/(n - 2) : NaN;
    return {a, b, slope:b, intercept:a, seSlope:Math.sqrt(s2/sxx), seIntercept:Math.sqrt(s2*(1/n + mx*mx/sxx)), r2:syy > 0 ? 1 - sse/syy : 1, n};
  },
  /* power law y = A x^p by a straight line in log–log coordinates */
  powerFit:(xs, ys) => { const L = data.linfit(xs.map(Math.log), ys.map(Math.log)); return {p:L.b, A:Math.exp(L.a), seP:L.seSlope, r2:L.r2}; },
  /* one-parameter least squares: minimize the sum of squared residuals of model(p, x) over p in [lo, hi] (golden section; log steps if log).
     Returns {p, sse, rms, se, n} where se is the standard error of p from the curvature of the sum of squares. */
  fit1:(model, xs, ys, {lo, hi, log = false, iters = 120} = {}) => {
    const n = xs.length, map = log ? u => Math.exp(u) : u => u, inv = log ? Math.log : u => u;
    const S = p => { let s = 0; for (let i = 0; i < n; i++){ const d = ys[i] - model(p, xs[i]); s += d*d; } return s; };
    // coarse scan first, so a multimodal sum of squares does not trap the golden section
    let a = inv(lo), b = inv(hi), best = a, bestS = Infinity; const N = 60;
    for (let i = 0; i <= N; i++){ const u = a + (b - a)*i/N, s = S(map(u)); if (s < bestS){ bestS = s; best = u; } }
    const w = (b - a)/N; a = Math.max(inv(lo), best - w); b = Math.min(inv(hi), best + w);
    const gr = (Math.sqrt(5) - 1)/2; let c = b - gr*(b - a), d = a + gr*(b - a), fc = S(map(c)), fd = S(map(d));
    for (let i = 0; i < iters; i++){ if (fc < fd){ b = d; d = c; fd = fc; c = b - gr*(b - a); fc = S(map(c)); } else { a = c; c = d; fc = fd; d = a + gr*(b - a); fd = S(map(d)); } }
    const p = map(0.5*(a + b)), sse = S(p), hstep = Math.abs(p)*1e-3 || 1e-6;
    const curv = (S(p + hstep) - 2*sse + S(p - hstep))/(hstep*hstep), s2 = n > 1 ? sse/(n - 1) : NaN;
    return {p, sse, rms:Math.sqrt(sse/n), se:curv > 0 ? Math.sqrt(2*s2/curv) : NaN, n};
  },
  /* finite-difference velocity (central inside, one-sided at the ends) */
  diff:(ts, ys) => ys.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(ys.length - 1, i + 1); return (ys[b] - ys[a])/(ts[b] - ts[a]); })
};

/* ===================== virtual lab: falling coffee filters (signature assessment, L4) =====================
   A hidden "true" filter for each seed: mass per filter, a drag law that is mostly quadratic with a small linear part, and a
   drag coefficient that grows slightly as filters are nested; a camera with a small scale error, frame timing and position noise.
   Coefficients are illustrative, tuned so one filter reaches about 1.0–1.4 m/s (to verify against real drops). */
const filterDrop = (function(){
  const LAW = {quadratic:'Quadratic (F ∝ v²)', linear:'Linear (F ∝ v)'};
  function truth(seed){
    const r = prng(hash('filterDrop', seed));
    const m1 = U(r, 0.95, 1.20)*1e-3, vt1 = U(r, 1.05, 1.40), s = U(r, 0.03, 0.10), grow = U(r, 0, 0.03);
    const c1 = (1 - s)*m1*G/(vt1*vt1), b1 = s*m1*G/vt1;
    const scale = 1 + Math.max(-0.04, Math.min(0.04, 0.015*gauss(r))), noise = U(r, 0.002, 0.004);
    return {seed, m1, vt1, linShare:s, grow, c1, b1, scale, noise};
  }
  const coef = (T, n) => ({c:T.c1*(1 + T.grow*(n - 1)), b:T.b1});
  /* the true terminal speed of a stack of n filters */
  const trueVt = (T, n) => { const k = coef(T, n); return terminalBoth(n*T.m1, k.c, k.b, G); };
  /* one measured drop: o = {n (filters), trial, h (drop height, m), fps}. Times start at the first frame after release (t = 0 there);
     positions are distances fallen as read from video, in metres, with the camera's scale error and per-frame noise. */
  function drop(seed, o = {}){
    const T = truth(seed), n = o.n || 1, trial = o.trial || 0, h = o.h || 2.0, fps = o.fps || 30;
    const r = prng(hash('filterDrop', seed, n, trial, h, fps));
    const k = coef(T, n), wob = 1 + 0.02*gauss(r);                    // flutter: each drop's drag differs a little
    const m = n*T.m1, sim = kin.fall({m, c:k.c*wob, b:k.b*wob, h, dt:2e-4});
    const offset = r()/fps;                                            // release falls somewhere inside a frame
    const ts = [], ys = [], vTrue = [];
    const interp = tq => { let i = 1; while (i < sim.t.length && sim.t[i] < tq) i++; if (i >= sim.t.length) return null; const t0 = sim.t[i - 1], t1 = sim.t[i], u = (tq - t0)/(t1 - t0); return [sim.y[i - 1] + u*(sim.y[i] - sim.y[i - 1]), sim.v[i - 1] + u*(sim.v[i] - sim.v[i - 1])]; };
    for (let j = 0; ; j++){
      const tq = offset + j/fps; const s = interp(tq); if (!s) break;
      ts.push(j/fps); ys.push(Math.max(0, s[0]*T.scale + T.noise*gauss(r))); vTrue.push(s[1]);
    }
    return {seed, n, trial, h, fps, mass:m, t:ts, y:ys, tLand:sim.tLand, _vTrue:vTrue, _offset:offset};
  }
  /* what the camera cannot tell the learner */
  function reveal(seed){
    const T = truth(seed);
    return {seed, massPerFilter:T.m1, law:`F = c v² + b v, with the linear part ${(100*T.linShare).toFixed(0)}% of the drag at one filter's terminal speed`,
      c1:T.c1, b1:T.b1, vt:[1, 2, 3, 4, 5].map(n => trueVt(T, n)), nestGrowth:T.grow, cameraScale:T.scale, noise:T.noise,
      exponent:data.powerFit([1, 2, 3, 4, 5], [1, 2, 3, 4, 5].map(n => trueVt(T, n))).p};
  }
  /* fit a drop to one drag law: free parameters terminal speed vt and the release time t0 (the drop started t0 before the first frame).
     Returns {law, vt, se, t0, c or b (from the mass), rms}. */
  function fit(d, law = 'quadratic', mass){
    const m = mass || d.mass, Y = law === 'linear' ? kin.fallExact.linear : kin.fallExact.quadratic;
    const best0 = vt => { const r = data.fit1((t0, t) => Y(vt, t + t0).y, d.t, d.y, {lo:0, hi:2/d.fps, iters:60}); return r; };
    const S = vt => best0(vt).sse;
    // golden section on vt of the profiled sum of squares
    let a = 0.2, b = 6, bestU = a, bestS = Infinity; for (let i = 0; i <= 80; i++){ const u = a + (b - a)*i/80, s = S(u); if (s < bestS){ bestS = s; bestU = u; } }
    const w = (b - a)/80; a = Math.max(0.2, bestU - w); b = bestU + w;
    const gr = (Math.sqrt(5) - 1)/2; let c = b - gr*(b - a), e = a + gr*(b - a), fc = S(c), fe = S(e);
    for (let i = 0; i < 60; i++){ if (fc < fe){ b = e; e = c; fe = fc; c = b - gr*(b - a); fc = S(c); } else { a = c; c = e; fc = fe; e = a + gr*(b - a); fe = S(e); } }
    const vt = 0.5*(a + b), inner = best0(vt), n = d.t.length, hs = vt*1e-3;
    const curv = (S(vt + hs) - 2*inner.sse + S(vt - hs))/(hs*hs), s2 = inner.sse/(n - 2);
    return {law, vt, se:curv > 0 ? Math.sqrt(2*s2/curv) : NaN, t0:inner.p, rms:Math.sqrt(inner.sse/n),
            c:law === 'quadratic' ? m*G/(vt*vt) : NaN, b:law === 'linear' ? m*G/vt : NaN, model:t => Y(vt, t + inner.p).y};
  }
  return {LAW, truth:seed => { const T = truth(seed); return {seed:T.seed}; }, drop, reveal, fit, trueVt:(seed, n) => trueVt(truth(seed), n)};
})();
/* ===================== 1.2.0: virtual lab L2, the elevator weighed by a phone =====================
   Moved from PHYS 171 Unit 4 unchanged, so recorded rides reproduce. Each seed hides a building (floor height), an elevator (top speed,
   acceleration, smoothness of its ramps) and a phone (local g, offset, scale error, noise). The phone lies flat: it reads g + a. */
const elevator = (function(){
  function truth(seed){ const r = prng(hash('L2', seed));
    return {floor:+(3.0 + 1.2*r()).toFixed(3), vmax:1.0 + 1.5*r(), amax:0.6 + 0.7*r(), jt:0.4 + 0.6*r(), g:9.780 + 0.052*r(), bias:(r() - 0.5)*0.30, scale:1 + (r() - 0.5)*0.02, noise:0.02 + 0.04*r(), hz:50, tape:(r() - 0.5)*0.04}; }
  /* the motion: raised-cosine ramps of the acceleration, a cruise if the ride is long enough; D the travel in metres */
  function profile(T0, D){
    const A = T0.amax; let j = T0.jt, v = T0.vmax;
    const shortV = jj => (-jj + Math.sqrt(jj*jj + 4*D/A))*A/2;
    if (v*(v/A + j) > D) v = shortV(j);
    if (j > v/A){ j = v/A; v = Math.min(T0.vmax, shortV(j)); }
    const Ta = v/A + j, Tc = Math.max(0, D/v - Ta);
    const pulse = t => t <= 0 || t >= Ta ? 0 : t < j ? A*(1 - Math.cos(Math.PI*t/j))/2 : t > Ta - j ? A*(1 - Math.cos(Math.PI*(Ta - t)/j))/2 : A;
    return {A, j, Ta, Tc, v, Tm:2*Ta + Tc, a:t => pulse(t) - pulse(t - Ta - Tc)};
  }
  /* one recorded ride: o = {seed, floors, dir ('up' | 'down'), rest (s at rest before and after)}; idx numbers repeat rides.
     T0 is the hidden truth (truth(o.seed) if omitted; a page may pass its own for a figure). */
  function ride(o, idx = 0, T0){
    T0 = T0 || truth(o.seed);
    const D = o.floors*T0.floor, P = profile(T0, D), sgn = o.dir === 'up' ? 1 : -1, hz = T0.hz, Tt = 2*o.rest + P.Tm;
    const r = prng(hash('L2ride', o.seed, o.floors, o.dir, o.rest, idx));
    const t = [], f = [];
    for (let i = 0; i/hz <= Tt + 1e-9; i++){ const ti = i/hz, a = sgn*P.a(ti - o.rest); t.push(+ti.toFixed(3)); f.push(+((T0.g + a)*T0.scale + T0.bias + T0.noise*gauss(r)).toFixed(3)); }
    return {t, f, D, P, sgn};
  }
  const reveal = seed => { const T = truth(seed); return Object.assign({tapeReading:+(T.floor + T.tape).toFixed(2), restReading:T.g*T.scale + T.bias}, T); };
  return {truth, profile, ride, reveal};
})();

/* ===================== 1.2.0: virtual lab L3, friction from the slip angle of an incline =====================
   Each seed hides three surface pairs (a hardcover book, a rubber eraser and a coin, each on a wooden board), each with a static and a
   kinetic coefficient and a spot-to-spot scatter of its slip angle; a phone inclinometer with a zero offset and 0.1° resolution; and a
   stopwatch with a reaction-time scatter. Coefficients are illustrative (to verify against real surfaces). */
const inclineSlip = (function(){
  const PAIRS = {book:{label:'Hardcover book on a wooden board', ms:[0.30, 0.45], kr:[0.70, 0.85]}, eraser:{label:'Rubber eraser on a wooden board', ms:[0.55, 0.85], kr:[0.75, 0.90]}, coin:{label:'Coin on a wooden board', ms:[0.20, 0.35], kr:[0.75, 0.90]}};
  function truth(seed){ const r = prng(hash('L3', seed)), out = {seed, offset:(r() - 0.5)*1.6, react:0.05 + 0.07*r(), pairs:{}};
    Object.keys(PAIRS).forEach(k => { const P = PAIRS[k], ms = U(r, P.ms[0], P.ms[1]); out.pairs[k] = {label:P.label, mus:ms, muk:ms*U(r, P.kr[0], P.kr[1]), sdeg:U(r, 1.0, 2.5)}; }); return out; }
  const r1 = x => Math.round(x*10)/10;
  /* the phone lying on the board while it is level: what it reads */
  function zero(seed, trial = 0){ const T = truth(seed), r = prng(hash('L3zero', seed, trial)); return r1(T.offset + 0.08*gauss(r)); }
  /* tilt slowly until the object slips: the phone's reading at that moment */
  function slip(seed, o = {}){ const T = truth(seed), P = T.pairs[o.pair || 'book'], r = prng(hash('L3slip', seed, o.pair || 'book', o.trial || 0));
    const th = Math.atan(P.mus)/D2R + P.sdeg*gauss(r); return r1(th + T.offset + 0.05*gauss(r)); }
  /* set the board so the phone reads o.reading degrees, nudge the object and time it over o.d metres: the stopwatch time (or stuck) */
  function slide(seed, o = {}){ const T = truth(seed), P = T.pairs[o.pair || 'book'], r = prng(hash('L3slide', seed, o.pair || 'book', o.reading, o.d, o.trial || 0));
    const th = (o.reading - T.offset)*D2R, mk = P.muk*(1 + 0.04*gauss(r)), a = G*(Math.sin(th) - mk*Math.cos(th));
    if (a <= 0.02) return {stuck:true, a};
    return {stuck:false, t:Math.round((Math.sqrt(2*o.d/a) + T.react*gauss(r))*100)/100, a}; }
  const reveal = seed => truth(seed);
  return {PAIRS, truth:seed => ({seed}), zero, slip, slide, reveal};
})();
/* ===================== 1.3.0: virtual lab L5, the rolling race =====================
   Five household objects rolled from rest down a board. Each seed hides, per object, the true k = I/(mR²) (a wooden hoop has a
   finite rim thickness, a tennis ball a thick wall, and the broth in a full can barely turns with it), a rolling-resistance
   coefficient, a little air drag and the static friction against the board (a hoop on a steep board skids); a phone
   inclinometer with a zero offset and 0.1° resolution; and the timer: a stopwatch (reaction scatter and a habit of stopping
   late) or phone video (frame rate, ±1 frame judging). Coefficients are illustrative (to verify against real rolls). */
const rollingRace = (function(){
  const OBJECTS = {
    hoop:{label:'Wooden embroidery hoop', shape:'thin hoop', k:1, R:0.10, m:0.060},
    coins:{label:'Roll of coins', shape:'solid cylinder', k:0.5, R:0.0125, m:0.227},
    marble:{label:'Glass marble', shape:'solid sphere', k:0.4, R:0.008, m:0.0053},
    tennis:{label:'Tennis ball', shape:'thin spherical shell', k:2/3, R:0.033, m:0.057},
    can:{label:'Can of broth, unopened', shape:'solid cylinder (if the broth turned with the can)', k:0.5, R:0.037, m:0.45}
  };
  function truth(seed){
    const r = prng(hash('L5', seed)), out = {seed, offset:(r() - 0.5)*1.2, react:U(r, 0.05, 0.10), late:U(r, 0.00, 0.04), objects:{}};
    const qh = U(r, 0.86, 0.93), qt = U(r, 0.84, 0.88);
    const K = {hoop:(1 + qh*qh)/2, coins:0.5*(1 + U(r, -0.01, 0.01)), marble:0.4*(1 + U(r, -0.01, 0.01)), tennis:0.4*(1 - qt**5)/(1 - qt**3), can:U(r, 0.08, 0.14)};
    const CRR = {hoop:U(r, 0.002, 0.005), coins:U(r, 0.002, 0.005), marble:U(r, 0.001, 0.003), tennis:U(r, 0.008, 0.018), can:U(r, 0.004, 0.010)};
    const CD = {hoop:0.018, coins:0.0006, marble:0.011, tennis:0.020, can:0.011};          // drag per unit mass, ½ρC_DA/m, 1/m
    const MUS = {hoop:U(r, 0.35, 0.50), coins:U(r, 0.25, 0.35), marble:U(r, 0.30, 0.45), tennis:U(r, 0.60, 0.80), can:U(r, 0.25, 0.35)};
    Object.keys(OBJECTS).forEach(k => { out.objects[k] = Object.assign({}, OBJECTS[k], {kTrue:K[k], crr:CRR[k], cd:CD[k], mus:MUS[k], muk:0.8*MUS[k], qh:k === 'hoop' ? qh : undefined, qt:k === 'tennis' ? qt : undefined}); });
    return out;
  }
  const r1 = x => Math.round(x*10)/10;
  /* the true motion down a board at true angle th (degrees) over d metres from rest: time, speed at the end, and whether it skidded */
  function run(o, th, d){
    const s = Math.sin(th*D2R), c = Math.cos(th*D2R), rolls = Math.tan(th*D2R) <= o.mus*(1 + o.kTrue)/o.kTrue;
    let x = 0, v = 0, t = 0; const dt = 2e-4;
    const acc = vv => rolls ? (G*(s - o.crr*c) - o.cd*vv*vv)/(1 + o.kTrue) : G*(s - o.muk*c) - o.cd*vv*vv;
    if (acc(0) <= 0) return {stuck:true};
    while (x < d){ const a1 = acc(v), v2 = v + a1*dt, a2 = acc(v2), vn = v + 0.5*(a1 + a2)*dt, xn = x + 0.5*(v + vn)*dt;
      if (xn >= d){ const f = (d - x)/(xn - x); t += f*dt; v = v + f*(vn - v); x = d; break; } x = xn; v = vn; t += dt; if (t > 60) return {stuck:true}; }
    return {t, v, slipped:!rolls};
  }
  /* the phone lying on the board while it is level */
  function zero(seed, trial = 0){ const T = truth(seed), r = prng(hash('L5zero', seed, trial)); return r1(T.offset + 0.08*gauss(r)); }
  /* release the object from rest with the board set so the phone reads o.reading, over o.d metres; o.method 'stopwatch' or 'video' (o.fps) */
  function roll(seed, o = {}){
    const T = truth(seed), ob = T.objects[o.obj || 'marble'], r = prng(hash('L5roll', seed, o.obj || 'marble', o.reading, o.d, o.method || 'stopwatch', o.fps || 0, o.trial || 0));
    const th = o.reading - T.offset, d = o.d + 0.003*gauss(r), q = run(ob, th, Math.max(0.05, d));
    if (q.stuck) return {stuck:true};
    let t;
    if ((o.method || 'stopwatch') === 'video'){ const f = o.fps || 60, ph = r(); t = (Math.round(q.t*f + ph + 0.5*gauss(r)) - Math.round(ph + 0.5*gauss(r)))/f; t = Math.round(t*10000)/10000; }
    else t = Math.round((q.t + T.late + T.react*gauss(r))*100)/100;
    return {stuck:false, t, slipped:q.slipped};
  }
  /* the ideal race: time over d at true angle th for a given k (no losses), for comparisons */
  const ideal = (k, th, d) => Math.sqrt(2*d*(1 + k)/(G*Math.sin(th*D2R)));
  const reveal = seed => truth(seed);
  return {OBJECTS, truth:seed => ({seed}), zero, roll, run:(seed, obj, th, d) => run(truth(seed).objects[obj], th, d), ideal, reveal};
})();
const lab = {filterDrop, elevator, inclineSlip, rollingRace};

root.__MechCore = {G, G0, G_UNIV, GM_EARTH, R_EARTH, RHO_AIR, MU_AIR, D2R, R2D, V2, forces, airDensity, reynolds, integrate, rk4Step, particle, rigid2D,
  kin, dyn, energy, collide, rot, grav, osc, data, lab, terminalBoth};
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* Mechanics Engine — free-body diagrams: force types, the scene library and the checker (no DOM). */
(function(root){
'use strict';
const M = root.__MechCore, V2 = M.V2;

/* ---------- force types ----------
   real: forces exerted by another object. trap: entries learners often add that are not forces on the body (offered in the
   builder on purpose, because choosing one is the misconception the checker diagnoses). */
const TYPES = {
  weight:{label:'Weight (gravitational force)', sym:'W', contact:false, dirRule:'Weight points straight down, toward the center of the Earth.'},
  normal:{label:'Normal force', sym:'N', contact:true, dirRule:'A normal force is perpendicular to the surface of contact and pushes away from it.'},
  friction:{label:'Friction', sym:'f', contact:true, dirRule:'Friction acts along the surface of contact: opposite the sliding (kinetic) or opposite the way the body would slide without it (static).'},
  tension:{label:'Tension', sym:'T', contact:true, dirRule:'A rope or string can only pull: tension acts along it, away from the body.'},
  spring:{label:'Spring force', sym:'F_s', contact:true, dirRule:'A spring force acts along the spring: a stretched spring pulls, a compressed spring pushes.'},
  applied:{label:'Applied force (push or pull)', sym:'F_A', contact:true, dirRule:'Check which way the hand pushes or pulls.'},
  drag:{label:'Drag (air resistance)', sym:'D', contact:true, dirRule:'Drag is opposite the velocity relative to the air.'},
  lift:{label:'Lift', sym:'L', contact:true, dirRule:'Lift is perpendicular to the velocity relative to the air.'},
  thrust:{label:'Thrust', sym:'F_T', contact:true, dirRule:'Thrust acts along the engine axis.'},
  /* 1.3.0: offered only in rigid-mode scenes (a pin or hinge has no direction of its own) */
  pin:{label:'Pin or hinge force', sym:'R', contact:true, rigidOnly:true, dirRule:'A pin or hinge can push or pull in any direction in the plane; equilibrium decides which. When only three forces act on a body at rest, their lines of action meet at one point.'},
  motion:{label:'Force of motion', sym:'F_motion', trap:true},
  centripetal:{label:'Centripetal force', sym:'F_c', trap:true},
  net:{label:'Net force (ma)', sym:'ma', trap:true}
};
const TRAP_TEXT = {
  motion:'There is no "force of motion." A body keeps moving with no force pushing it along (Newton\'s first law); forces change motion, they do not keep it going. Every force on the diagram must be exerted by some other object.',
  centripetal:'Centripetal force is not a separate force. It is the name for the net force toward the center, and here it is supplied by real forces you can name. Draw those, not a "centripetal force."',
  net:'The net force, ma, is the result of adding the forces, not one more force. Draw only forces exerted by other objects; Newton\'s second law then says what they add up to.'
};

/* ---------- scene library ----------
   A scene: {id, unit, title, prompt, system, mode ('particle' | 'rigid'), objects {id: label}, contacts [ids touching the system],
   forces [{type, by, dir | dirs, mag, at (rigid), id, why, optional}], sizes [[idA, '<' | '=' | '>', idB]], net ('zero' or a direction),
   sketch {…} for the panel, extra {type: text} for scene-specific messages}.
   dir is the true direction (degrees, counterclockwise from +x); dirs lists acceptable alternatives. mag is a relative size (largest = 1). */
const S = [];
const add = s => { s.mode = s.mode || 'particle'; s.objects = Object.assign({earth:'Earth'}, s.objects); S.push(s); };
const sin = d => Math.sin(d*M.D2R), cos = d => Math.cos(d*M.D2R);

add({id:'table', unit:4, title:'Book on a table', system:'book',
  prompt:'A book rests on a level table. Draw the free-body diagram of the book.',
  objects:{book:'book', table:'table', floor:'floor'}, contacts:['table'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'table', dir:90, mag:1}],
  sizes:[['normal', '=', 'weight']], net:'zero', sketch:{kind:'level', body:'book', surface:'table'}});

add({id:'puck', unit:4, title:'Puck coasting on ice', system:'puck',
  prompt:'A hockey puck slides to the right across frictionless ice after the stick has lost contact with it. Draw the free-body diagram of the puck while it slides.',
  objects:{puck:'puck', ice:'ice', stick:'hockey stick', air:'air'}, contacts:['ice'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'ice', dir:90, mag:1}],
  sizes:[['normal', '=', 'weight']], net:'zero', sketch:{kind:'level', body:'puck', surface:'ice', vel:0},
  extra:{applied:'The stick is no longer touching the puck, so it exerts no force on it. The push ended when contact ended.', friction:'The ice is frictionless in this problem.', drag:'Air resistance is neglected here.'}});

add({id:'incline-rest', unit:4, title:'Block at rest on a ramp', system:'block',
  prompt:'A block sits at rest on a rough ramp inclined at 30°. The ramp rises to the left. Draw the free-body diagram of the block.',
  objects:{block:'block', ramp:'ramp'}, contacts:['ramp'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'ramp', dir:60, mag:cos(30)},
          {type:'friction', by:'ramp', dir:150, mag:sin(30), why:'Without friction the block would slide down the ramp, so static friction points up the slope.'}],
  sizes:[['normal', '<', 'weight']], net:'zero', sketch:{kind:'incline', theta:30}});

add({id:'incline-slide', unit:5, title:'Block sliding down a ramp', system:'block',
  prompt:'A block slides down a rough ramp inclined at 30° (the ramp rises to the left). Draw the free-body diagram of the block while it slides.',
  objects:{block:'block', ramp:'ramp'}, contacts:['ramp'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'ramp', dir:60, mag:cos(30)},
          {type:'friction', by:'ramp', dir:150, mag:0.3*cos(30), why:'The block slides down the slope, so kinetic friction points up the slope.'}],
  sizes:[['normal', '<', 'weight']], net:330, sketch:{kind:'incline', theta:30, vel:'down'}});

add({id:'incline-up', unit:5, title:'Block shoved up a ramp', system:'block',
  prompt:'A block was shoved up a rough ramp inclined at 25° (the ramp rises to the left). It is still sliding up the ramp and slowing down. Draw its free-body diagram.',
  objects:{block:'block', ramp:'ramp', hand:'hand'}, contacts:['ramp'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'ramp', dir:65, mag:cos(25)},
          {type:'friction', by:'ramp', dir:335, mag:0.3*cos(25), why:'The block slides up the slope, so kinetic friction points down the slope, opposite the sliding.'}],
  sizes:[['normal', '<', 'weight']], net:335, sketch:{kind:'incline', theta:25, vel:'up'},
  extra:{applied:'The hand let go before this moment; it no longer touches the block.'}});

add({id:'rope-pull', unit:5, title:'Crate dragged by a rope', system:'crate',
  prompt:'A crate is dragged to the right at constant speed across a rough floor by a rope pulling at 30° above the horizontal. Draw the free-body diagram of the crate.',
  objects:{crate:'crate', floor:'floor', rope:'rope', person:'person'}, contacts:['floor', 'rope'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'floor', dir:90, mag:0.8},
          {type:'tension', by:'rope', dir:30, mag:0.4}, {type:'friction', by:'floor', dir:180, mag:0.4*cos(30), why:'The crate slides to the right, so kinetic friction points to the left.'}],
  sizes:[['normal', '<', 'weight']], net:'zero', sketch:{kind:'level', body:'crate', surface:'floor', vel:0, rope:30},
  extra:{applied:'The person pulls the rope, not the crate; the rope is what touches the crate, and its pull is tension.'}});

add({id:'hang2', unit:4, title:'Sign hanging from two ropes', system:'sign',
  prompt:'A sign hangs at rest from two ropes. The left rope makes 40° with the horizontal and the right rope 60°. Draw the free-body diagram of the sign.',
  objects:{sign:'sign', ropeL:'left rope', ropeR:'right rope', ceiling:'ceiling'}, contacts:['ropeL', 'ropeR'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'tension', by:'ropeL', id:'TL', dir:140, mag:0.5076}, {type:'tension', by:'ropeR', id:'TR', dir:60, mag:0.7777}],
  sizes:[['TL', '<', 'TR']], net:'zero', sketch:{kind:'hang2', a1:140, a2:60}});

add({id:'atwood', unit:4, title:'Atwood machine', system:'m1',
  prompt:'Two masses hang from a string over a light, frictionless pulley. The left mass m₁ is lighter than the right mass m₂, so m₁ accelerates upward. Draw the free-body diagram of m₁.',
  objects:{m1:'mass m₁', m2:'mass m₂', string:'string', pulley:'pulley'}, contacts:['string'],
  forces:[{type:'weight', by:'earth', dir:270, mag:0.8}, {type:'tension', by:'string', dir:90, mag:1}],
  sizes:[['tension', '>', 'weight']], net:90, sketch:{kind:'atwood'},
  extra:{weight:'Only the Earth pulls m₁ by gravity on this diagram; m₂ is not touching m₁. Its weight reaches m₁ only through the string\'s tension.'}});

add({id:'table-hanger', unit:5, title:'Block pulled across a table by a hanging mass', system:'block',
  prompt:'A block on a rough table is tied by a string that runs over a pulley at the table\'s edge to a hanging mass. The block slides to the right and speeds up. Draw the free-body diagram of the block.',
  objects:{block:'block', table:'table', string:'string', hanging:'hanging mass', pulley:'pulley'}, contacts:['table', 'string'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'table', dir:90, mag:1}, {type:'tension', by:'string', dir:0, mag:0.5},
          {type:'friction', by:'table', dir:180, mag:0.3, why:'The block slides to the right, so kinetic friction points to the left.'}],
  sizes:[['normal', '=', 'weight'], ['tension', '>', 'friction']], net:0, sketch:{kind:'tableHanger'}});

add({id:'elevator-up', unit:4, title:'Rider in an elevator speeding up on the way up', system:'person',
  prompt:'A person stands in an elevator that is moving upward and speeding up. Draw the free-body diagram of the person.',
  objects:{person:'person', floor:'elevator floor', cable:'elevator cable'}, contacts:['floor'],
  forces:[{type:'weight', by:'earth', dir:270, mag:0.8}, {type:'normal', by:'floor', dir:90, mag:1}],
  sizes:[['normal', '>', 'weight']], net:90, sketch:{kind:'elevator', moving:'up', accel:'up'},
  extra:{tension:'The cable pulls the elevator car, not the person. Only the floor touches the person.'}});

add({id:'elevator-down', unit:4, title:'Rider in an elevator speeding up on the way down', system:'person',
  prompt:'A person stands in an elevator that is moving downward and speeding up. Draw the free-body diagram of the person.',
  objects:{person:'person', floor:'elevator floor', cable:'elevator cable'}, contacts:['floor'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'floor', dir:90, mag:0.8}],
  sizes:[['normal', '<', 'weight']], net:270, sketch:{kind:'elevator', moving:'down', accel:'down'},
  extra:{tension:'The cable pulls the elevator car, not the person. Only the floor touches the person.'}});

add({id:'ball', unit:4, title:'Ball on the way up', system:'ball',
  prompt:'A ball has been thrown and is moving up and to the right, still rising. Neglect air resistance. Draw the free-body diagram of the ball.',
  objects:{ball:'ball', hand:'hand', air:'air'}, contacts:[],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}],
  net:270, sketch:{kind:'air', body:'ball', vel:45},
  extra:{applied:'The hand stopped touching the ball when it was released, so it exerts no force now.', drag:'Air resistance is neglected in this problem.'}});

add({id:'filter-early', unit:5, title:'Coffee filter just after release', system:'filter',
  prompt:'A paper coffee filter was released from rest a moment ago and is falling and still speeding up. Draw its free-body diagram.',
  objects:{filter:'filter', air:'air', hand:'hand'}, contacts:['air'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'drag', by:'air', dir:90, mag:0.4, why:'The filter moves down through the air, so drag points up.'}],
  sizes:[['drag', '<', 'weight']], net:270, sketch:{kind:'air', body:'filter', vel:270}});

add({id:'filter-terminal', unit:5, title:'Coffee filter at terminal speed', system:'filter',
  prompt:'A paper coffee filter falls straight down at its terminal speed. Draw its free-body diagram.',
  objects:{filter:'filter', air:'air'}, contacts:['air'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'drag', by:'air', dir:90, mag:1, why:'The filter moves down through the air, so drag points up.'}],
  sizes:[['drag', '=', 'weight']], net:'zero', sketch:{kind:'air', body:'filter', vel:270}});

add({id:'bank', unit:5, title:'Car on a banked curve', system:'car',
  prompt:'A car rounds a frictionless curve banked at 20°, at exactly the speed the bank is designed for. You are behind the car; the center of the curve is to your left. Draw the free-body diagram of the car.',
  objects:{car:'car', road:'road'}, contacts:['road'],
  forces:[{type:'weight', by:'earth', dir:270, mag:0.94}, {type:'normal', by:'road', dir:110, mag:1}],
  sizes:[['normal', '>', 'weight']], net:180, sketch:{kind:'bank', theta:20},
  extra:{friction:'The road is frictionless in this problem; the bank alone turns the car.'}});

add({id:'wall', unit:5, title:'Book pressed against a wall', system:'book',
  prompt:'You hold a book still against a vertical wall (on its left) by pushing it horizontally toward the wall with your hand. Draw the free-body diagram of the book.',
  objects:{book:'book', wall:'wall', hand:'hand', floor:'floor'}, contacts:['wall', 'hand'],
  forces:[{type:'weight', by:'earth', dir:270, mag:0.5}, {type:'applied', by:'hand', dir:180, mag:1}, {type:'normal', by:'wall', dir:0, mag:1},
          {type:'friction', by:'wall', dir:90, mag:0.5, why:'Without friction the book would slide down the wall, so static friction points up.'}],
  sizes:[['normal', '=', 'applied'], ['friction', '=', 'weight']], net:'zero', sketch:{kind:'wall'}});

add({id:'spring', unit:4, title:'Mass hanging from a spring', system:'mass',
  prompt:'A mass hangs at rest from a vertical spring attached to the ceiling. Draw the free-body diagram of the mass.',
  objects:{mass:'mass', spring:'spring', ceiling:'ceiling'}, contacts:['spring'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'spring', by:'spring', dir:90, mag:1}],
  sizes:[['spring', '=', 'weight']], net:'zero', sketch:{kind:'spring'},
  extra:{tension:'Call the spring\'s pull a spring force: its size depends on how far the spring is stretched.'}});

add({id:'glider', unit:6, title:'Glider in a steady glide', system:'glider',
  prompt:'A glider descends in a steady, straight glide, moving to the right along a path 10° below the horizontal. Draw its free-body diagram (treat it as a particle).',
  objects:{glider:'glider', air:'air'}, contacts:['air'],
  forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'lift', by:'air', dir:80, mag:0.98}, {type:'drag', by:'air', dir:170, mag:0.17}],
  sizes:[['drag', '<', 'lift']], net:'zero', sketch:{kind:'air', body:'glider', vel:350},
  extra:{thrust:'A glider has no engine. Gravity, pulling along the descending path, does the work that thrust does in powered flight.'}});

add({id:'ladder', unit:8, mode:'rigid', title:'Ladder against a wall', system:'ladder',
  prompt:'A uniform ladder leans at rest against a frictionless wall (on the right). Its foot stands on a rough floor. Draw the free-body diagram of the ladder, with each force at the point where it acts.',
  objects:{ladder:'ladder', floor:'floor', wall:'wall'}, contacts:['floor', 'wall'],
  body:{kind:'rod', a:[-0.45, -0.8], b:[0.45, 0.8]}, points:{foot:[-0.45, -0.8], top:[0.45, 0.8], center:[0, 0]},
  forces:[{type:'weight', by:'earth', dir:270, mag:1, at:[0, 0]},
          {type:'normal', by:'floor', id:'Nfloor', dir:90, mag:1, at:[-0.45, -0.8]},
          {type:'friction', by:'floor', dir:0, mag:0.28, at:[-0.45, -0.8], why:'Without friction the foot would slide away from the wall, so static friction on the foot points toward the wall.'},
          {type:'normal', by:'wall', id:'Nwall', dir:180, mag:0.28, at:[0.45, 0.8]}],
  sizes:[['Nfloor', '=', 'weight'], ['friction', '=', 'Nwall']], net:'zero', sketch:{kind:'ladder'},
  extra:{friction:'The wall is frictionless; only the floor exerts friction.'}});

/* ---------- 1.1.0: scene builders ----------
   Parametric scenes (from PHYS 171 Unit 4): each call returns a fresh scene object in the library's format, so generated
   items can vary angles and situations. Mech.fbd.build.<name>(...) ; the fixed versions are also in the library below. */
const norm = s => { s.mode = s.mode || 'particle'; s.objects = Object.assign({earth:'Earth'}, s.objects); s.forces.forEach(f => { f.id = f.id || f.type; }); return s; };
const build = {
  /* block on a ramp rising to the left: at rest on a rough ramp (static friction up the slope) or sliding down a frictionless one */
  incline:(th, slide) => norm({id:slide ? 'incline-smooth' : 'incline-rest', unit:4, title:slide ? 'Block sliding down a frictionless ramp' : 'Block at rest on a ramp', system:'block',
    prompt:slide ? `A block slides down a frictionless ramp inclined at ${th}° (the ramp rises to the left). Draw the free-body diagram of the block while it slides.`
                 : `A block sits at rest on a rough ramp inclined at ${th}° (the ramp rises to the left). Draw the free-body diagram of the block.`,
    objects:{block:'block', ramp:'ramp'}, contacts:['ramp'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'ramp', dir:90 - th, mag:cos(th), why:'The normal force is perpendicular to the ramp\'s surface, tilted away from vertical by the ramp angle.'}]
      .concat(slide ? [] : [{type:'friction', by:'ramp', dir:180 - th, mag:sin(th), why:'Without friction the block would slide down the ramp, so static friction points up the slope.'}]),
    sizes:th >= 15 ? [['normal', '<', 'weight']] : [], net:slide ? 360 - th : 'zero', sketch:{kind:'incline', theta:th, vel:slide ? 'down' : undefined},
    extra:slide ? {friction:'The ramp is frictionless here.', motion:'Nothing pushes the block down the slope. The weight has a component along the slope, and that is what accelerates it.'} : {}}),
  /* rider in an elevator: moving 'up' or 'down', speeding up or slowing down */
  elevator:(moving, speeding) => { const aUp = (moving === 'up') === speeding;
    return norm({id:`elevator-${moving}-${speeding ? 'faster' : 'slower'}`, unit:4, title:`Rider in an elevator ${speeding ? 'speeding up' : 'slowing down'} on the way ${moving}`, system:'person',
      prompt:`A person stands in an elevator that is moving ${moving === 'up' ? 'upward' : 'downward'} and ${speeding ? 'speeding up' : 'slowing down'}. Draw the free-body diagram of the person, with arrow lengths that show which force is larger.`,
      objects:{person:'person', floor:'elevator floor', cable:'elevator cable'}, contacts:['floor'],
      forces:[{type:'weight', by:'earth', dir:270, mag:aUp ? 0.8 : 1}, {type:'normal', by:'floor', dir:90, mag:aUp ? 1 : 0.8}],
      sizes:[['normal', aUp ? '>' : '<', 'weight']], net:aUp ? 90 : 270, sketch:{kind:'elevator', moving, accel:aUp ? 'up' : 'down'},
      extra:{tension:'The cable pulls the elevator car, not the person. Only the floor touches the person.'}}); },
  /* sign on two ropes making a1 (left) and a2 (right) with the horizontal; relative sizes from equilibrium */
  hang2:(a1, a2) => { const c1 = cos(a1), s1 = sin(a1), c2 = cos(a2), s2 = sin(a2), TL = c2/(s1*c2 + c1*s2), TR = c1/(s1*c2 + c1*s2), mx = Math.max(1, TL, TR);
    return norm({id:'hang2', unit:4, title:'Sign hanging from two ropes', system:'sign',
      prompt:`A sign hangs at rest from two ropes. The left rope makes ${a1}° with the horizontal and the right rope ${a2}°. Draw the free-body diagram of the sign.`,
      objects:{sign:'sign', ropeL:'left rope', ropeR:'right rope', ceiling:'ceiling'}, contacts:['ropeL', 'ropeR'],
      forces:[{type:'weight', by:'earth', dir:270, mag:1/mx}, {type:'tension', by:'ropeL', id:'TL', dir:180 - a1, mag:TL/mx}, {type:'tension', by:'ropeR', id:'TR', dir:a2, mag:TR/mx}],
      sizes:[['TL', TL < TR ? '<' : TL > TR ? '>' : '=', 'TR']], net:'zero', sketch:{kind:'hang2', a1:180 - a1, a2}}); },
  /* crate pulled to the right on a frictionless floor by a rope at al above horizontal, speeding up */
  rope:(al) => norm({id:'rope-smooth', unit:4, title:'Crate pulled by a rope', system:'crate',
    prompt:`A crate is pulled to the right across a frictionless floor by a rope at ${al}° above the horizontal, and it speeds up. Draw the free-body diagram of the crate.`,
    objects:{crate:'crate', floor:'floor', rope:'rope', person:'person'}, contacts:['floor', 'rope'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'floor', dir:90, mag:1 - 0.5*sin(al)}, {type:'tension', by:'rope', dir:al, mag:0.5, why:'A rope can only pull, along its own direction.'}],
    sizes:[['normal', '<', 'weight']], net:0, sketch:{kind:'level', body:'crate', surface:'floor', vel:0, rope:al},
    extra:{friction:'The floor is frictionless in this problem.', applied:'The person pulls the rope, not the crate; the rope is what touches the crate, and its pull is tension.'}}),
  rocket:() => norm({id:'rocket', unit:4, title:'Rocket just after liftoff', system:'rocket',
    prompt:'A rocket has just cleared its launch tower, rising straight up and speeding up. It is still moving slowly, so air resistance is negligible. Draw the free-body diagram of the rocket.',
    objects:{rocket:'rocket', gas:'exhaust gas', pad:'launch pad', air:'air'}, contacts:['gas', 'air'],
    forces:[{type:'weight', by:'earth', dir:270, mag:0.7}, {type:'thrust', by:'gas', dir:90, mag:1, why:'The engine pushes the exhaust gas down; by the third law the gas pushes the rocket up.'}],
    sizes:[['thrust', '>', 'weight']], net:90, sketch:{kind:'rocket'},
    extra:{normal:'The rocket has left the pad; nothing under it touches it now.', drag:'The rocket is still moving slowly, so drag is negligible here.', applied:'Nothing pushes the rocket by hand. The upward push comes from the exhaust gas: name it as thrust.'}}),
  cruise:() => norm({id:'cruise', unit:4, title:'Airliner in steady level flight', system:'aircraft',
    prompt:'An airliner flies straight and level to the right at constant speed. Treat it as a particle, and count the air flowing through the engines as part of the air. Draw its free-body diagram.',
    objects:{aircraft:'aircraft', air:'air', ground:'ground'}, contacts:['air'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'lift', by:'air', dir:90, mag:1, why:'Lift is perpendicular to the motion through the air, here straight up.'},
            {type:'thrust', by:'air', dir:0, mag:0.25, why:'The engines push air backward; by the third law the air pushes the aircraft forward.'},
            {type:'drag', by:'air', dir:180, mag:0.25, why:'Drag is opposite the velocity through the air.'}],
    sizes:[['lift', '=', 'weight'], ['thrust', '=', 'drag']], net:'zero', sketch:{kind:'cruise'}, extra:{normal:'Nothing solid touches the aircraft in flight.'}}),
  press:() => norm({id:'press', unit:4, title:'Book pressed down on a table', system:'book',
    prompt:'A book rests on a level table while your hand pushes straight down on its top cover. Draw the free-body diagram of the book.',
    objects:{book:'book', table:'table', hand:'hand', floor:'floor'}, contacts:['table', 'hand'],
    forces:[{type:'weight', by:'earth', dir:270, mag:0.5}, {type:'applied', by:'hand', dir:270, mag:0.5, why:'The hand pushes down on the book.'}, {type:'normal', by:'table', dir:90, mag:1}],
    sizes:[['normal', '>', 'weight']], net:'zero', sketch:{kind:'press'}, extra:{normal:'Only the table supports the book. The floor touches the table, not the book.'}}),
  ballTop:() => norm({id:'ball-top', unit:4, title:'Ball at the top of its flight', system:'ball',
    prompt:'A ball thrown at an angle is at the highest point of its flight, moving horizontally to the right. Neglect air resistance. Draw its free-body diagram.',
    objects:{ball:'ball', hand:'hand', air:'air'}, contacts:[],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}], net:270, sketch:{kind:'air', body:'ball', vel:0},
    extra:{applied:'The hand stopped touching the ball when it was released.', drag:'Air resistance is neglected here.'}}),
  atwoodHeavy:() => norm({id:'atwood-heavy', unit:4, title:'Atwood machine: the heavier mass', system:'m2',
    prompt:'Two masses hang from a string over a light, frictionless pulley. The right mass m₂ is heavier than the left mass m₁, so m₂ accelerates downward. Draw the free-body diagram of m₂, with arrow lengths that show which force is larger.',
    objects:{m2:'mass m₂', m1:'mass m₁', string:'string', pulley:'pulley'}, contacts:['string'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'tension', by:'string', dir:90, mag:0.8}],
    sizes:[['tension', '<', 'weight']], net:270, sketch:{kind:'atwood'}, extra:{weight:'Only the Earth pulls m₂ by gravity on this diagram; m₁ reaches m₂ only through the string.'}}),
  tableBlock:() => norm({id:'table-block', unit:4, title:'Block pulled by a hanging mass', system:'block',
    prompt:'A block on a frictionless table is tied by a string that runs over a pulley at the table\'s edge to a hanging mass. The block slides to the right and speeds up. Draw the free-body diagram of the block.',
    objects:{block:'block', table:'table', string:'string', hanging:'hanging mass', pulley:'pulley'}, contacts:['table', 'string'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'table', dir:90, mag:1}, {type:'tension', by:'string', dir:0, mag:0.4}],
    sizes:[['normal', '=', 'weight']], net:0, sketch:{kind:'tableHang'},
    extra:{friction:'The table is frictionless here.', weight:'The hanging mass does not pull the block by gravity; its pull reaches the block through the string, as tension.'}}),
  tableHanging:() => norm({id:'table-hanging', unit:4, title:'The hanging mass', system:'hanging',
    prompt:'A block on a frictionless table is tied by a string that runs over a pulley at the table\'s edge to a hanging mass. The hanging mass falls and speeds up. Draw the free-body diagram of the hanging mass, with arrow lengths that show which force is larger.',
    objects:{hanging:'hanging mass', block:'block', table:'table', string:'string', pulley:'pulley'}, contacts:['string'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'tension', by:'string', dir:90, mag:0.75}],
    sizes:[['tension', '<', 'weight']], net:270, sketch:{kind:'tableHang'}, extra:{normal:'Nothing pushes on the hanging mass from below; only the string touches it.'}}),
  /* block on a frictionless ramp rising to the right, string up the slope over a pulley to a hanging mass; up: the block moves up the slope */
  inclineHanger:(th, up) => norm({id:'incline-hanger', unit:4, title:'Block on a ramp tied to a hanging mass', system:'block',
    prompt:`A block on a frictionless ramp inclined at ${th}° (rising to the right) is tied by a string, parallel to the ramp, that runs over a pulley at the top to a hanging mass. The block slides ${up ? 'up' : 'down'} the ramp. Draw the free-body diagram of the block.`,
    objects:{block:'block', ramp:'ramp', string:'string', hanging:'hanging mass', pulley:'pulley'}, contacts:['ramp', 'string'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'ramp', dir:90 + th, mag:cos(th), why:'The normal force is perpendicular to the ramp, tilted away from vertical by the ramp angle.'},
            {type:'tension', by:'string', dir:th, mag:0.6, why:'The string pulls along itself, up the slope toward the pulley, whichever way the block moves.'}],
    sketch:{kind:'inclineH', theta:th, up:!!up},   /* no net direction: the tension's size depends on the masses */
    extra:{friction:'The ramp is frictionless here.', motion:'Nothing pushes the block along the slope except the string and the component of its weight.'}}),
  /* load on a cable under a helicopter flying level and speeding up to the right; th: cable angle back from vertical */
  heliLoad:(th) => norm({id:'heli-load', unit:4, title:'Load under an accelerating helicopter', system:'load',
    prompt:`A helicopter flies level and speeds up to the right, carrying a load on a cable that hangs ${th}° back from the vertical. Neglect air resistance on the load. Draw the free-body diagram of the load.`,
    objects:{load:'load', cable:'cable', helicopter:'helicopter', air:'air'}, contacts:['cable', 'air'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'tension', by:'cable', dir:90 - th, mag:1/cos(th), why:'The cable pulls along itself, up toward the helicopter, which is ahead of the load.'}],
    net:0, sketch:{kind:'heli', theta:th}, extra:{drag:'Air resistance on the load is neglected here.', applied:'The helicopter pulls the load only through the cable: its pull is tension.'}})
};
[build.ballTop(), build.press(), build.rocket(), build.cruise(), build.incline(25, true), build.rope(30), build.elevator('up', false), build.elevator('down', false),
 build.atwoodHeavy(), build.tableBlock(), build.tableHanging(), build.inclineHanger(30, true), build.heliLoad(12)].forEach(add);

/* ---------- 1.2.0: Unit 5 builders (friction, curves, turns) ---------- */
Object.assign(build, {
  /* block sliding on a rough ramp rising to the left: down the slope (friction up it) or shoved up it (friction down it) */
  inclineKinetic:(th, up) => norm({id:up ? 'incline-up' : 'incline-slide', unit:5, title:up ? 'Block shoved up a ramp' : 'Block sliding down a ramp', system:'block',
    prompt:up ? `A block was shoved up a rough ramp inclined at ${th}° (the ramp rises to the left). It is still sliding up the ramp and slowing down. Draw its free-body diagram.`
              : `A block slides down a rough ramp inclined at ${th}° (the ramp rises to the left). Draw the free-body diagram of the block while it slides.`,
    objects:up ? {block:'block', ramp:'ramp', hand:'hand'} : {block:'block', ramp:'ramp'}, contacts:['ramp'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'ramp', dir:90 - th, mag:cos(th)},
            {type:'friction', by:'ramp', dir:up ? 360 - th : 180 - th, mag:up ? 0.3*cos(th) : 0.6*sin(th), why:up ? 'The block slides up the slope, so kinetic friction points down the slope, opposite the sliding.' : 'The block slides down the slope, so kinetic friction points up the slope.'}],
    sizes:th >= 15 ? [['normal', '<', 'weight']] : [], net:360 - th, sketch:{kind:'incline', theta:th, vel:up ? 'up' : 'down'},
    extra:up ? {applied:'The hand let go before this moment; it no longer touches the block.'} : {}}),
  /* crate dragged to the right across a rough floor by a rope at al above horizontal, at constant speed or speeding up */
  dragged:(al, speeding) => { const T = 0.4, fk = speeding ? 0.7*T*cos(al) : T*cos(al);
    return norm({id:'rope-pull', unit:5, title:'Crate dragged by a rope', system:'crate',
      prompt:`A crate is dragged to the right ${speeding ? 'and speeds up' : 'at constant speed'} across a rough floor by a rope pulling at ${al}° above the horizontal. Draw the free-body diagram of the crate.`,
      objects:{crate:'crate', floor:'floor', rope:'rope', person:'person'}, contacts:['floor', 'rope'],
      forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'floor', dir:90, mag:1 - T*sin(al)}, {type:'tension', by:'rope', dir:al, mag:T},
              {type:'friction', by:'floor', dir:180, mag:fk, why:'The crate slides to the right, so kinetic friction points to the left.'}],
      sizes:[['normal', '<', 'weight']], net:speeding ? 0 : 'zero', sketch:{kind:'level', body:'crate', surface:'floor', vel:0, rope:al},
      extra:{applied:'The person pulls the rope, not the crate; the rope is what touches the crate, and its pull is tension.'}}); },
  /* crate pushed horizontally but not hard enough to move it */
  pushRest:() => norm({id:'push-rest', unit:5, title:'Crate pushed but not moving', system:'crate',
    prompt:'You push horizontally to the right on a heavy crate resting on a rough floor, but not hard enough to make it move. Draw the free-body diagram of the crate.',
    objects:{crate:'crate', floor:'floor', hand:'hand'}, contacts:['floor', 'hand'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'floor', dir:90, mag:1}, {type:'applied', by:'hand', dir:0, mag:0.3, why:'The hand pushes to the right.'},
            {type:'friction', by:'floor', dir:180, mag:0.3, why:'The crate would slide to the right without friction, so static friction points left and matches the push.'}],
    sizes:[['normal', '=', 'weight'], ['friction', '=', 'applied']], net:'zero', sketch:{kind:'level', body:'crate', surface:'floor'},
    extra:{motion:'Nothing is moving, and nothing needs a force to stay still: the push and friction balance.'}}),
  /* car rounding a level curve, seen from behind; the center of the curve is to the left */
  flatCurve:() => norm({id:'flat-curve', unit:5, title:'Car on a level curve', system:'car',
    prompt:'A car rounds a level (unbanked) curve at constant speed without skidding. You are behind the car; the center of the curve is to your left. Draw the free-body diagram of the car.',
    objects:{car:'car', road:'road', air:'air'}, contacts:['road', 'air'],
    forces:[{type:'weight', by:'earth', dir:270, mag:1}, {type:'normal', by:'road', dir:90, mag:1},
            {type:'friction', by:'road', dir:180, mag:0.5, why:'Static friction from the road points toward the center of the curve; it is what turns the car.'}],
    sizes:[['normal', '=', 'weight']], net:180, sketch:{kind:'bank', theta:0},
    extra:{drag:'Drag acts along the car\'s path, into the page here; leave it off this end-on view.', motion:'Nothing pushes the car outward; it tends to go straight, and the road\'s friction turns it.'}}),
  /* car on a curve banked at th: at the design speed (no friction), faster (friction down the bank) or slower (friction up the bank) */
  bank:(th, regime) => {
    /* sizes from Newton's second law on the bank (engine dyn.bankedTurn): toward the center N sin θ + f cos θ = a_c, vertically N cos θ − f sin θ = g (per unit mass) */
    const G = M.G, D2R = M.D2R, ac = G*Math.tan(th*D2R)*(regime === 'design' ? 1 : regime === 'fast' ? 1.5 : 0.5) + (regime === 'fast' ? 0.2*G : 0), c = cos(th), sn = sin(th);
    const Nn = G*c + ac*sn, fd = ac*c - G*sn, mx = Math.max(G, Nn, Math.abs(fd));   // fd > 0: friction down the bank
    const f = regime === 'design' ? [] : [{type:'friction', by:'road', dir:fd > 0 ? 180 + th : th, mag:Math.abs(fd)/mx,
      why:regime === 'fast' ? 'Faster than the design speed the car would slide up and out, so static friction points down the bank, toward the inside.' : 'Slower than the design speed the car would slide down the bank, so static friction points up the bank.'}];
    return norm({id:regime === 'design' ? 'bank' : 'bank-' + regime, unit:5, title:`Car on a banked curve${regime === 'design' ? '' : regime === 'fast' ? ', faster than the design speed' : ', slower than the design speed'}`, system:'car',
      prompt:`A car rounds a curve banked at ${th}°${regime === 'design' ? ', frictionless, at exactly the speed the bank is designed for' : regime === 'fast' ? ' faster than its design speed, without skidding' : ' slower than its design speed, without skidding'}. You are behind the car; the center of the curve is to your left. Draw the free-body diagram of the car.`,
      objects:{car:'car', road:'road'}, contacts:['road'],
      forces:[{type:'weight', by:'earth', dir:270, mag:G/mx}, {type:'normal', by:'road', dir:90 + th, mag:Nn/mx}].concat(f),
      sizes:Nn/G > 1.06 ? [['normal', '>', 'weight']] : [], net:180, sketch:{kind:'bank', theta:th},
      extra:regime === 'design' ? {friction:'At the design speed the bank alone turns the car; friction is not needed (and the road is frictionless here).'} : {}}); },
  /* car (or cart) on the inside of a vertical loop, at the top or the bottom */
  loop:(pos) => norm({id:'loop-' + pos, unit:5, title:`Cart at the ${pos} of a vertical loop`, system:'cart',
    prompt:`A roller-coaster cart runs on the inside of a vertical loop. It is at the ${pos} of the loop, moving ${pos === 'top' ? 'to the left' : 'to the right'}. Neglect friction and air resistance. Draw the free-body diagram of the cart, with arrow lengths that show which force is larger.`,
    objects:{cart:'cart', track:'track'}, contacts:['track'],
    forces:[{type:'weight', by:'earth', dir:270, mag:pos === 'top' ? 0.6 : 0.5}, {type:'normal', by:'track', dir:pos === 'top' ? 270 : 90, mag:pos === 'top' ? 0.4 : 1,
      why:pos === 'top' ? 'The track is above the cart at the top, so it pushes down, toward the center of the loop.' : 'At the bottom the track pushes up, toward the center, and harder than the weight.'}],
    sizes:pos === 'top' ? [] : [['normal', '>', 'weight']], net:pos === 'top' ? 270 : 90, sketch:{kind:'loop', pos},
    extra:{centripetal:'The centripetal force is the net force toward the center, here the weight and the normal force together. Draw only those.'}}),
  /* aircraft in a level coordinated turn to the left at bank angle phi, seen from behind */
  coordTurn:(phi) => norm({id:'turn', unit:5, title:'Aircraft in a level coordinated turn', system:'aircraft',
    prompt:`An aircraft flies a level turn to the left at constant speed, banked at ${phi}°. You are behind it. Draw its free-body diagram in this end-on view, with arrow lengths that show which force is larger.`,
    objects:{aircraft:'aircraft', air:'air'}, contacts:['air'],
    forces:[{type:'weight', by:'earth', dir:270, mag:cos(phi)}, {type:'lift', by:'air', dir:90 + phi, mag:1, why:'Lift is perpendicular to the wings, so banking tilts it toward the inside of the turn.'}],
    sizes:[['lift', '>', 'weight']], net:180, sketch:{kind:'turn', phi},
    extra:{thrust:'Thrust and drag act along the flight path, into the page; in this end-on view they balance and are left off.', drag:'Thrust and drag act along the flight path, into the page; in this end-on view they balance and are left off.'}})
});
[build.pushRest(), build.flatCurve(), build.bank(20, 'fast'), build.bank(20, 'slow'), build.loop('top'), build.loop('bottom'), build.coordTurn(30)].forEach(add);
/* ---------- 1.3.0: rigid-mode builders (from PHYS 171 Unit 8) ----------
   Planar rigid bodies drawn as a rod with marked points; every force has a point of application, sizes follow from the two
   equilibrium conditions, and the points carry names for the answer in words. Where a pin's direction is set by equilibrium
   rather than by a rule, the force may carry its own tolerance (t.tol). */
const rigid = s => { s.mode = 'rigid'; s.ptTol = s.ptTol || 0.15; return norm(s); };
const mags = (list) => { const mx = Math.max(...list.map(f => Math.abs(f.mag))); list.forEach(f => { f.mag = Math.abs(f.mag)/mx; }); return list; };
const rel = (a, b, tol = 0.08) => Math.abs(a/b - 1) <= tol ? '=' : a < b ? '<' : '>';
Object.assign(build, {
  /* uniform ladder at th degrees to a rough floor, against a frictionless wall on the right; optionally a person (weight wP ladders) a fraction s up */
  ladder:(th, s, wP = 2.5) => { const L = 1.8, c = cos(th), sn = sin(th), foot = [-L/2*c, -L/2*sn], top = [L/2*c, L/2*sn], per = s !== undefined && s !== null;
    const rung = per ? [foot[0] + s*(top[0] - foot[0]), foot[1] + s*(top[1] - foot[1])] : null, P = per ? wP : 0, Nw = (0.5 + (per ? P*s : 0))*c/sn, Nf = 1 + P;
    const F = mags([{type:'weight', by:'earth', dir:270, mag:1, at:[0, 0]}, {type:'normal', by:'floor', id:'Nfloor', dir:90, mag:Nf, at:foot},
      {type:'friction', by:'floor', dir:0, mag:Nw, at:foot, why:'Without friction the foot would slide away from the wall, so static friction on the foot points toward the wall.'},
      {type:'normal', by:'wall', id:'Nwall', dir:180, mag:Nw, at:top, why:'The wall pushes perpendicular to its surface, away from the wall.'}]
      .concat(per ? [{type:'normal', by:'person', id:'Nperson', dir:270, mag:P, at:rung, why:'The person\'s feet push down on the rung: a normal force from the person.'}] : []));
    const pts = {foot, top, center:[0, 0]}; if (per) pts.rung = rung;
    return rigid({id:per ? 'ladder-person' : 'ladder-' + th, unit:8, title:per ? 'Ladder with a person on it' : `Ladder at ${th}°`, system:'ladder',
      prompt:`A uniform ladder leans at ${th}° to the floor against a frictionless wall (on the right); its foot stands on a rough floor${per ? `, and a person stands on a rung ${Math.round(s*100)}% of the way up` : ''}. Draw the free-body diagram of the ladder, with each force at the point where it acts.`,
      objects:Object.assign({ladder:'ladder', floor:'floor', wall:'wall'}, per ? {person:'person'} : {}), contacts:['floor', 'wall'].concat(per ? ['person'] : []),
      body:{kind:'rod', a:foot, b:top}, points:pts, pointNames:{foot:'the foot', top:'the top', center:'the middle', rung:'the person\'s rung'}, pointLabels:{rung:'rung'}, forces:F,
      sizes:[['friction', '=', 'Nwall'], ['Nwall', '<', 'Nfloor']].concat(per ? [['Nfloor', '>', 'weight']] : [['Nfloor', '=', 'weight']]), net:'zero', sketch:{kind:'ladderP', theta:th, s:per ? s : null},
      extra:Object.assign({friction:'The wall is frictionless; only the floor exerts friction.'}, per ? {weight:'The person\'s weight acts on the person, not on the ladder. What the ladder feels is the push of the person\'s feet on the rung: a normal force from the person.'} : {})}); },
  /* uniform plank on two sawhorses at xa < xb, a crate (weight w planks) resting at xL; x from −1.3 to 1.3 */
  beam:(xa, xb, xL, w) => { const NB = (-xa + w*(xL - xa))/(xb - xa), NA = 1 + w - NB;
    if (NA <= 0 || NB <= 0) throw new Error('beam: the plank would tip; move the crate or the supports');
    const F = mags([{type:'weight', by:'earth', dir:270, mag:1, at:[0, 0]}, {type:'normal', by:'sawA', id:'NA', dir:90, mag:NA, at:[xa, 0]}, {type:'normal', by:'sawB', id:'NB', dir:90, mag:NB, at:[xb, 0]},
      {type:'normal', by:'crate', id:'Ncrate', dir:270, mag:w, at:[xL, 0], why:'The crate presses down on the plank\'s surface: a normal force from the crate, pointing down.'}]);
    return rigid({id:'beam', unit:8, title:'Plank on two sawhorses with a crate', system:'plank',
      prompt:`A uniform plank rests on two sawhorses, A and B, as shown, and a crate sits on it. Draw the free-body diagram of the plank, with each force at the point where it acts and arrow lengths that show which sawhorse pushes harder.`,
      objects:{plank:'plank', sawA:'sawhorse A', sawB:'sawhorse B', crate:'crate', floor:'floor'}, contacts:['sawA', 'sawB', 'crate'],
      body:{kind:'rod', a:[-1.3, 0], b:[1.3, 0]}, points:{left:[-1.3, 0], right:[1.3, 0], center:[0, 0], A:[xa, 0], B:[xb, 0], crate:[xL, 0]},
      pointNames:{left:'the left end', right:'the right end', center:'the middle', A:'sawhorse A', B:'sawhorse B', crate:'the crate'}, pointLabels:{left:'end', right:'end', A:'A', B:'B'}, forces:F,
      sizes:[['NA', rel(NA, NB), 'NB']], net:'zero', sketch:{kind:'beam', xa, xb, xL},
      extra:{weight:'The crate\'s weight acts on the crate. The plank feels the crate pressing on its surface: a normal force from the crate.', friction:'Nothing pushes the plank sideways, so neither sawhorse needs to exert friction.'}}); },
  /* uniform horizontal boom, hinged to a wall at its left end and held by a cable from its right end at phi degrees above the boom (a three-force body) */
  boom:(phi) => { const T = 0.5/sin(phi);
    const F = mags([{type:'weight', by:'earth', dir:270, mag:1, at:[0, 0]}, {type:'tension', by:'cable', dir:180 - phi, mag:T, at:[1.2, 0], why:'The cable can only pull, along itself, toward the wall.'},
      {type:'pin', by:'hinge', dir:phi, mag:T, at:[-1.2, 0], why:'Three forces hold the boom, so their lines of action meet at one point: above the middle of the boom, where the weight\'s line crosses the cable\'s. The hinge\'s force points from the hinge toward that point, up and away from the wall at the same angle as the cable.'}]);
    return rigid({id:'boom', unit:8, title:'Boom held by a hinge and a cable', system:'boom',
      prompt:`A uniform boom sticks out horizontally from a wall. Its left end is held by a hinge on the wall, and a cable runs from its right end back up to the wall, making ${phi}° with the boom. Draw the free-body diagram of the boom, with each force at the point where it acts. Draw the hinge's force as a single arrow in its actual direction.`,
      objects:{boom:'boom', hinge:'hinge', cable:'cable', wall:'wall'}, contacts:['hinge', 'cable'],
      body:{kind:'rod', a:[-1.2, 0], b:[1.2, 0]}, points:{hinge:[-1.2, 0], end:[1.2, 0], center:[0, 0]}, pointNames:{hinge:'the hinge', end:'the outer end', center:'the middle'}, forces:F,
      sizes:[['pin', '=', 'tension']].concat(Math.abs(T - 1) > 0.12 ? [['tension', T > 1 ? '>' : '<', 'weight']] : []), net:'zero', sketch:{kind:'boom', phi},
      extra:{normal:'The wall touches the boom only through the hinge. Draw the hinge\'s force (a pin or hinge force), in whatever direction equilibrium requires.'}}); },
  /* aircraft on three weighing scales (side view, nose to the right): main wheels at xm, nose wheel at xn, center of gravity at xc */
  weigh:(xc, xm = -0.25, xn = 1.15) => { const NM = (xn - xc)/(xn - xm), NN = (xc - xm)/(xn - xm);
    const F = mags([{type:'weight', by:'earth', dir:270, mag:1, at:[xc, 0]}, {type:'normal', by:'scaleM', id:'NM', dir:90, mag:NM, at:[xm, 0]}, {type:'normal', by:'scaleN', id:'NN', dir:90, mag:NN, at:[xn, 0]}]);
    return rigid({id:'weigh', unit:8, title:'Aircraft on weighing scales', system:'aircraft',
      prompt:'An aircraft stands on three scales for weighing: one under the nose wheel and two under the main wheels (one in this side view). Its center of gravity is marked. Draw the free-body diagram of the aircraft, with each force at the point where it acts and arrow lengths that show which scale pushes harder.',
      objects:{aircraft:'aircraft', scaleN:'nose-wheel scale', scaleM:'main-wheel scales', floor:'hangar floor'}, contacts:['scaleN', 'scaleM'],
      body:{kind:'rod', a:[-1.3, 0], b:[1.3, 0]}, points:{main:[xm, 0], center:[xc, 0], nose:[xn, 0]}, pointNames:{main:'the main wheels', center:'the center of gravity', nose:'the nose wheel'}, pointLabels:{main:'mains', center:'CG', nose:'nose'}, forces:F,
      sizes:[['NM', rel(NM, NN), 'NN']], net:'zero', sketch:{kind:'gear', xc, xm, xn},
      extra:{normal:'The aircraft touches only the scales; the hangar floor pushes on the scales, not on the aircraft.'}}); },
  /* a strut-braced high wing in level flight (right wing, seen from behind): lift at 40% of the semispan, weight at the middle, strut from 65% to the lower fuselage */
  strutWing:(wW = 0.12) => { const xr = -1.2, xL = -0.24, xs = 0.36, sd = 210, Tm = ((xL - xr)*1 - (0 - xr)*wW)/((xs - xr)*Math.abs(sin(sd))), Rx = -Tm*cos(sd), Ry = wW + Tm*Math.abs(sin(sd)) - 1;
    const Rd = (Math.atan2(Ry, Rx)/M.D2R + 360) % 360;
    const F = mags([{type:'lift', by:'air', dir:90, mag:1, at:[xL, 0]}, {type:'weight', by:'earth', dir:270, mag:wW, at:[0, 0]},
      {type:'tension', by:'strut', dir:sd, mag:Tm, at:[xs, 0], why:'In flight the lift bends the wing up and the strut holds it: the strut is in tension and pulls along itself, toward the lower fuselage.'},
      {type:'pin', by:'fuselage', dir:Rd, mag:Math.hypot(Rx, Ry), at:[xr, 0], tol:30, why:'The root fitting can push or pull in any direction. The strut pulls the wing inward, so the fitting pushes the root outward; and the lift is more than the strut and the weight take, so the fitting also pulls the root down a little. Any direction within about 30° of that counts.'}]);
    return rigid({id:'strut-wing', unit:8, title:'Strut-braced wing in level flight', system:'wing',
      prompt:'A high-wing light aircraft flies level at constant speed. Each wing is pinned to the top of the fuselage at its root and braced by a strut that runs from the lower fuselage to a point about two-thirds of the way out. Treat the lift on the right wing as one force acting about 40% of the way out, and the wing as uniform. Draw the free-body diagram of the right wing (seen from behind), with each force at the point where it acts.',
      objects:{wing:'wing', air:'air', strut:'strut', fuselage:'fuselage'}, contacts:['air', 'strut', 'fuselage'],
      body:{kind:'rod', a:[xr, 0], b:[1.2, 0]}, points:{root:[xr, 0], lift:[xL, 0], center:[0, 0], strut:[xs, 0], tip:[1.2, 0]}, pointNames:{root:'the root', lift:'40% of the semispan', center:'the middle', strut:'the strut fitting', tip:'the tip'}, pointLabels:{lift:'40%', strut:'strut'}, forces:F,
      sizes:[['lift', '>', 'weight']], net:'zero', sketch:{kind:'strutWing'},
      extra:{drag:'Drag and thrust act along the flight path, into the page in this view.', thrust:'Drag and thrust act along the flight path, into the page in this view.'}}); }
});
[build.ladder(65, 0.75, 2.5), build.beam(-1.1, 1.1, 0.5, 1.5), build.boom(35), build.weigh(0.1), build.strutWing()].forEach(add);

const SCENES = {}; S.forEach(s => { s.forces.forEach(f => { f.id = f.id || f.type; }); SCENES[s.id] = s; });

/* ---------- checker ----------
   diagram: {forces:[{type, by, on, dir, len, at}]} — on defaults to the system; len (relative arrow length) and at (rigid mode) optional.
   opts: {tol (degrees, default 10), ptTol (default 0.15), sizes (check relative lengths and the vector sum, default false), hints ('full' | 'brief')}.
   Returns {correct, score, errors, diagnoses:[{code, severity, i (learner force index), id (true force id), text}], matched:[{i, id}]}. */
function minAng(d, t){ const list = t.dirs || [t.dir]; return Math.min(...list.map(x => V2.angDiff(d, x))); }
function check(scene, diagram, opts = {}){
  const sc = typeof scene === 'string' ? SCENES[scene] : scene;
  const tol = opts.tol !== undefined ? opts.tol : (sc.tol || 10), ptTol = opts.ptTol !== undefined ? opts.ptTol : (sc.ptTol || 0.15);
  const brief = opts.hints === 'brief', sys = sc.system, name = id => sc.objects[id] || id || 'nothing';
  const Lf = ((diagram && diagram.forces) || []).map((f, i) => Object.assign({}, f, {i, on:f.on || sys}));
  const D = [], pool = [];
  Lf.forEach(f => {
    const ty = TYPES[f.type];
    if (!ty) D.push({code:'unknown', severity:'error', i:f.i, text:`Unknown force type "${f.type}".`});
    else if (f.on !== sys) D.push({code:'pair', severity:'error', i:f.i, text:brief ? `That force acts on the ${name(f.on)}, not on the ${name(sys)}.` :
      `That force is exerted on the ${name(f.on)}, so it belongs on the ${name(f.on)}'s diagram. Its third-law partner, exerted on the ${name(sys)}${f.by && f.by !== sys ? ' by the ' + name(f.by) : ''}, is what goes here.`});
    else if (ty.trap) D.push({code:'trap-' + f.type, severity:'error', i:f.i, text:brief ? `"${ty.label}" is not a force exerted by another object.` : TRAP_TEXT[f.type]});
    else pool.push(f);
  });
  // candidate pairs of the same type; exact agent first, then the closest direction
  const cand = [];
  pool.forEach(f => sc.forces.forEach(t => { if (f.type !== t.type) return; const ad = minAng(f.dir, t), ok = f.by === t.by; cand.push({f, t, ad, ok, cost:(ok ? 0 : 1000) + ad}); }));
  cand.sort((a, b) => a.cost - b.cost);
  const mF = new Map(), mT = new Map();
  cand.forEach(c => { if (mF.has(c.f.i) || mT.has(c.t.id)) return; mF.set(c.f.i, c); mT.set(c.t.id, c); });
  const good = new Set();
  mT.forEach(c => {
    const t = c.t, ty = TYPES[t.type]; let fine = true;
    if (!c.ok){ fine = false; D.push({code:'agent', severity:'error', i:c.f.i, id:t.id, text:brief ? `Right kind of force, wrong source: check who exerts the ${ty.label.toLowerCase()}.` :
      `${ty.label} is right, but it is exerted by the ${name(t.by)}, not by ${c.f.by ? 'the ' + name(c.f.by) : 'nothing'}.`}); }
    if (c.ad > (t.tol !== undefined ? t.tol : tol)){ fine = false; D.push({code:'direction', severity:'error', i:c.f.i, id:t.id, text:brief ? `The ${ty.label.toLowerCase()} points the wrong way.` :
      `The ${ty.label.toLowerCase()} from the ${name(t.by)} points the wrong way (off by ${Math.round(c.ad)}°). ${t.why || ty.dirRule}`}); }
    if (sc.mode === 'rigid' && t.at){
      if (!c.f.at) { fine = false; D.push({code:'point', severity:'error', i:c.f.i, id:t.id, text:`Place the ${ty.label.toLowerCase()} at the point where it acts.`}); }
      else if (V2.mag(V2.sub(c.f.at, t.at)) > ptTol){ fine = false; D.push({code:'point', severity:'error', i:c.f.i, id:t.id, text:brief ? `The ${ty.label.toLowerCase()} acts at a different point.` :
        t.type === 'weight' ? 'Weight acts at the center of mass, which for a uniform body is its middle.' :
        `The ${ty.label.toLowerCase()} from the ${name(t.by)} acts where the ${name(t.by)} touches the ${name(sys)}.`}); }
    }
    if (fine) good.add(c.f.i);
  });
  sc.forces.forEach(t => { if (mT.has(t.id) || t.optional) return; const ty = TYPES[t.type];
    D.push({code:'missing', severity:'error', id:t.id, text:brief ? 'Your diagram is missing a force.' :
      t.type === 'weight' ? 'Missing: the Earth\'s gravitational pull on the ' + name(sys) + '. Every body near the Earth has a weight.' :
      `Missing a force from the ${name(t.by)}, which ${(sc.contacts || []).includes(t.by) ? 'touches' : 'acts on'} the ${name(sys)}. List everything that touches it.`}); void ty; });
  pool.forEach(f => { if (mF.has(f.i)) return; const ty = TYPES[f.type];
    let text;
    if (sc.extra && sc.extra[f.type]) text = sc.extra[f.type];
    else if (sc.forces.some(t => t.type === f.type && t.by === f.by)) text = `There is only one ${ty.label.toLowerCase()} from the ${name(f.by)}.`;
    else if (f.by && f.by !== 'earth' && !(sc.contacts || []).includes(f.by)) text = `The ${name(f.by)} does not touch the ${name(sys)}. Apart from gravity, a force needs contact.`;
    else if (!f.by || f.by === 'none') text = `Every force is exerted by some object. Which object exerts this one? If none, it is not a force.`;
    else text = `Nothing in this situation exerts a${/^[aeiou]/i.test(ty.label) ? 'n' : ''} ${ty.label.toLowerCase()} on the ${name(sys)}.`;
    D.push({code:'extra', severity:'error', i:f.i, text:brief ? 'Your diagram has a force that is not there.' : text});
  });
  // relative sizes and the vector sum (only when asked: arrow lengths are the learner's claim about sizes)
  if (opts.sizes){
    const lenOf = id => { const c = mT.get(id); return c && good.has(c.f.i) ? (c.f.len || 1) : null; };
    (sc.sizes || []).forEach(([a, rel, b]) => {
      const la = lenOf(a), lb = lenOf(b); if (la === null || lb === null) return;
      const ok = rel === '=' ? Math.abs(la/lb - 1) <= 0.15 : rel === '<' ? la < lb*0.97 : la > lb*1.03;
      if (!ok){ const ta = sc.forces.find(t => t.id === a), tb = sc.forces.find(t => t.id === b);
        const nm = t => (t.id !== t.type ? `the ${TYPES[t.type].label.toLowerCase()} from the ${name(t.by)}` : `the ${TYPES[t.type].label.toLowerCase()}`);
        D.push({code:'size', severity:'error', id:a, text:`Arrow lengths: ${nm(ta)} should be ${rel === '=' ? 'the same size as' : rel === '<' ? 'smaller than' : 'larger than'} ${nm(tb)}.`}); }
    });
    if (good.size === sc.forces.filter(t => !t.optional).length && good.size > 0){
      const vs = [...good].map(i => { const f = Lf[i]; return V2.polar(f.len || 1, f.dir); });
      const sum = V2.sum(vs), mx = Math.max(...vs.map(V2.mag)), sm = V2.mag(sum);
      if (sc.net === 'zero' && sm > 0.2*mx) D.push({code:'net', severity:'error', text:'The body is not accelerating, so the arrows must add to zero: adjust their lengths until they would close into a polygon.'});
      if (typeof sc.net === 'number' && (sm < 0.08*mx || V2.angDiff(V2.angle(sum), sc.net) > 30)) D.push({code:'net', severity:'error', text:`The body accelerates toward ${Math.round(sc.net)}°, so your arrows must add up to a vector pointing that way (Newton's second law).`});
    }
  }
  const required = sc.forces.filter(t => !t.optional).length, extras = pool.filter(f => !mF.has(f.i)).length + D.filter(d => d.code === 'pair' || /^trap-|^unknown/.test(d.code)).length;
  const errors = D.filter(d => d.severity === 'error').length;
  return {correct:errors === 0, score:required + extras ? good.size/(required + extras) : 1, errors, diagnoses:D,
          matched:[...mT.values()].map(c => ({i:c.f.i, id:c.t.id, ok:good.has(c.f.i)}))};
}

/* the correct diagram for a scene (relative lengths from mag) */
function answer(scene){
  const sc = typeof scene === 'string' ? SCENES[scene] : scene;
  /* 1.2.0: arrows keep their proportions when the smallest force is shorter than the shortest arrow (0.25), as far as the longest (1.45) allows */
  const ls = sc.forces.filter(t => !t.optional).map(t => t.mag || 1), mn = Math.min(...ls), mx = Math.max(...ls), k = mn < 0.25 ? Math.min(0.25/mn, 1.45/mx) : 1;
  return {forces:sc.forces.filter(t => !t.optional).map(t => ({type:t.type, by:t.by, on:sc.system, dir:t.dir, len:Math.max(0.25, (t.mag || 1)*k), at:t.at ? t.at.slice() : undefined}))};
}
/* compact, stable encoding of a learner's diagram for attempt records (Phase A: response field) */
function encode(diagram){ return JSON.stringify({v:1, f:(diagram.forces || []).map(f => [f.type, f.by || '', f.on || '', Math.round(f.dir*10)/10, Math.round((f.len || 1)*100)/100].concat(f.at ? [f.at.map(x => Math.round(x*1000)/1000)] : []))}); }
function decode(s){ const o = typeof s === 'string' ? JSON.parse(s) : s; return {forces:(o.f || []).map(a => ({type:a[0], by:a[1] || undefined, on:a[2] || undefined, dir:a[3], len:a[4], at:a[5]}))}; }

/* the correct diagram in words: 'weight from the Earth at 270°; normal force from the ramp at 60°' */
function words(scene){ const sc = typeof scene === 'string' ? SCENES[scene] : scene;
  /* 1.3.0: rigid scenes that name their points also say where each force acts */
  const where = t => { if (sc.mode !== 'rigid' || !t.at || !sc.pointNames) return ''; const k = Object.keys(sc.points || {}).find(key => V2.mag(V2.sub(sc.points[key], t.at)) < 1e-6); return k && sc.pointNames[k] ? `, acting at ${sc.pointNames[k]}` : ''; };
  return sc.forces.filter(t => !t.optional).map(t => `${TYPES[t.type].label.replace(/ \(.*\)$/, '').toLowerCase()} from the ${sc.objects[t.by]} at ${Math.round(((t.dir % 360) + 360) % 360)}°${where(t)}`).join('; '); }

M.fbd = {TYPES, TRAP_TEXT, SCENES, list:S.map(s => s.id), check, answer, encode, decode, build, words};
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* Mechanics Engine — the public Mech object. */
(function(root){
'use strict';
const C = root.__MechCore; delete root.__MechCore;
root.Mech = Object.assign({VERSION:'1.3.0'}, C);
})(typeof globalThis !== 'undefined' ? globalThis : this);
/* Mechanics Engine — MechUI: the panels course pages embed. Needs the program stylesheet's classes and color tokens. */
(function(root){
'use strict';
const Mech = root.Mech, V2 = Mech.V2, fbd = Mech.fbd;
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;'}[c]));
const fx = (x, d) => !isFinite(x) ? '—' : Number(x).toLocaleString('en-US', {maximumFractionDigits:d, minimumFractionDigits:d});
function sig(x, n = 3){ if (!isFinite(x)) return '—'; if (x === 0) return '0'; const d = Math.max(0, n - 1 - Math.floor(Math.log10(Math.abs(x)))); return fx(x, Math.min(d, 6)); }
const symHTML = s => esc(s).replace(/_(\w+)/, '<tspan baseline-shift="sub" font-size="70%">$1</tspan>');
const symTxt = s => esc(s).replace(/_(\w+)/, '<sub>$1</sub>');
let uid = 0;

const STYLE = `.me-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
@media (max-width:640px){.me-grid{grid-template-columns:1fr}}
.me-fig{border:1px solid var(--line);border-radius:8px;background:var(--sunk);overflow:hidden}
.me-fig svg{display:block;width:100%;height:auto}
.me-fig .cap{font-family:var(--ui);font-size:11.5px;color:var(--muted);letter-spacing:.05em;text-transform:uppercase;padding:6px 10px;border-bottom:1px solid var(--line);background:var(--surface)}
.me-canvas{touch-action:none;cursor:crosshair;outline:none}
.me-canvas:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.me-add{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px 12px;align-items:end}
.me-add select,.me-list input{width:100%;font:inherit;font-family:var(--ui);font-size:14px;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink);min-height:36px}
.me-list{display:grid;gap:6px;margin:0;padding:0;list-style:none}
.me-list li{display:grid;grid-template-columns:auto minmax(0,1fr) 84px auto;gap:8px;align-items:center;border:1px solid var(--line);border-radius:7px;padding:6px 8px;background:var(--surface);font-family:var(--ui);font-size:14px;cursor:pointer}
.me-list li[aria-selected="true"]{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.me-list li.ok{border-color:var(--ok)} .me-list li.bad{border-color:var(--bad)}
.me-list .sym{font-family:var(--mono);font-weight:600;min-width:2.6em}
.me-list .d{color:var(--muted);font-size:13px;overflow-wrap:anywhere}
.me-list label{display:flex;align-items:center;gap:4px;font-family:var(--mono);font-size:12px;color:var(--muted)}
.me-list input{padding:4px 6px;min-height:32px;font-family:var(--mono);font-size:13px}
.me-x{border:1px solid var(--line);background:var(--bg);color:var(--muted);border-radius:6px;min-width:36px;min-height:32px;cursor:pointer;font-size:15px}
.me-diag{margin:6px 0 0;padding-left:1.1em} .me-diag li{margin:4px 0;font-family:var(--body);font-size:15px;color:var(--ink)}
.me-btns{display:flex;gap:8px;flex-wrap:wrap}
.me-empty{font-family:var(--ui);font-size:13.5px;color:var(--faint);padding:6px 2px}
.me-plot svg{display:block;width:100%;height:auto}
.me-plot text{font-family:var(--mono);font-size:11px;fill:var(--muted)}
.me-plot .ttl{font-family:var(--ui);font-size:12px;fill:var(--ink)}
.me-tbl td,.me-tbl th{font-family:var(--mono);font-size:13px}
.me-paste textarea{width:100%;min-height:110px;font-family:var(--mono);font-size:13px;border:1px solid var(--line);border-radius:6px;padding:8px;background:var(--surface);color:var(--ink)}`;
function ensureStyle(){ if (typeof document === 'undefined' || document.getElementById('mech-ui-style')) return; const st = document.createElement('style'); st.id = 'mech-ui-style'; st.textContent = STYLE; document.head.appendChild(st); }
function btn(id, label, cls = ''){ return `<button type="button" id="${id}" class="${cls}">${esc(label)}</button>`; }

/* ===================== the situation sketch (viewBox 0 0 240 170, SVG y down) ===================== */
const INK = 'var(--ink)', MUT = 'var(--muted)', FAINT = 'var(--faint)', BODY = 'var(--accent-soft)', EDGE = 'var(--accent)';
function hatch(x1, y1, x2, y2, side = 1, n = 12, up = false){ // ground hatching under a line (above it if up)
  let s = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${INK}" stroke-width="2"/>`;
  for (let i = 0; i <= n; i++){ const x = x1 + (x2 - x1)*i/n, y = y1 + (y2 - y1)*i/n; s += `<line x1="${x}" y1="${y}" x2="${x - 7*side}" y2="${y + (up ? -8 : 8)}" stroke="${FAINT}" stroke-width="1"/>`; }
  return s;
}
function vArrow(x, y, deg, len = 34, label = 'v'){ // dashed velocity or acceleration cue
  const ex = x + len*Math.cos(deg*Math.PI/180), ey = y - len*Math.sin(deg*Math.PI/180), a = Math.atan2(ey - y, ex - x);
  const h1 = [ex - 7*Math.cos(a - 0.45), ey - 7*Math.sin(a - 0.45)], h2 = [ex - 7*Math.cos(a + 0.45), ey - 7*Math.sin(a + 0.45)];
  return `<g stroke="${MUT}" fill="none" stroke-width="1.6"><line x1="${x}" y1="${y}" x2="${ex}" y2="${ey}" stroke-dasharray="4 3"/><path d="M${h1} L${ex},${ey} L${h2}"/></g><text x="${ex + 5*Math.cos(a) + (Math.abs(Math.cos(a)) < 0.3 ? 6 : 0)}" y="${ey + 5*Math.sin(a) + 4}" font-family="var(--mono)" font-size="12" font-style="italic" fill="${MUT}">${label}</text>`;
}
function box(cx, cy, w, h, rot = 0, label = ''){
  return `<g transform="translate(${cx} ${cy}) rotate(${rot})"><rect x="${-w/2}" y="${-h/2}" width="${w}" height="${h}" rx="3" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/>${label ? `<text x="0" y="4" text-anchor="middle" font-family="var(--ui)" font-size="11" fill="${INK}">${esc(label)}</text>` : ''}</g>`;
}
const txt = (x, y, t, anchor = 'start') => `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="var(--ui)" font-size="11" fill="${MUT}">${esc(t)}</text>`;
function sketch(sc){
  const k = sc.sketch || {}, sys = sc.objects[sc.system] || sc.system;
  let s = '';
  switch (k.kind){
    case 'level': {
      if (k.surface === 'table'){ s += `<rect x="40" y="110" width="160" height="8" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/><line x1="52" y1="118" x2="52" y2="158" stroke="${INK}" stroke-width="3"/><line x1="188" y1="118" x2="188" y2="158" stroke="${INK}" stroke-width="3"/>` + hatch(10, 158, 230, 158); s += box(120, 99, 56, 22, 0, sys); }
      else if (k.surface === 'ice'){ s += `<rect x="10" y="120" width="220" height="14" fill="var(--accent-soft)" opacity=".6"/>` + hatch(10, 120, 230, 120); s += `<rect x="96" y="108" width="48" height="12" rx="6" fill="${INK}" opacity=".85"/>`; s += vArrow(150, 114, 0, 40); s += `<text x="40" y="150" font-family="var(--ui)" font-size="11" fill="${MUT}">ice (no friction)</text>`; }
      else { s += hatch(10, 125, 230, 125); s += box(110, 106, 54, 38, 0, sys); if (k.vel !== undefined) s += vArrow(110, 80, k.vel, 34); }
      if (k.rope !== undefined){ const x0 = 137, y0 = 100, L = 80, ex = x0 + L*Math.cos(k.rope*Math.PI/180), ey = y0 - L*Math.sin(k.rope*Math.PI/180);
        s += `<line x1="${x0}" y1="${y0}" x2="${ex}" y2="${ey}" stroke="${INK}" stroke-width="1.6"/><circle cx="${ex}" cy="${ey}" r="4" fill="${INK}"/><text x="${ex - 30}" y="${ey - 8}" font-family="var(--mono)" font-size="11" fill="${MUT}">${k.rope}°</text>`; }
      break; }
    case 'incline': {
      const th = k.theta, rise = 190*Math.tan(th*Math.PI/180), x0 = 25, y0 = 150, xt = x0, yt = y0 - rise, xe = x0 + 190;
      s += `<path d="M${x0},${y0} L${xe},${y0} L${xt},${yt} Z" fill="var(--line)" stroke="${INK}" stroke-width="1.6"/>` + hatch(5, y0, 235, y0, 1, 14);
      s += `<path d="M${xe - 34},${y0} A34,34 0 0 0 ${xe - 34*Math.cos(th*Math.PI/180)},${y0 - 34*Math.sin(th*Math.PI/180)}" fill="none" stroke="${MUT}"/><text x="${xe - 58}" y="${y0 - 6}" font-family="var(--mono)" font-size="11" fill="${MUT}">${th}°</text>`;
      const u = [Math.cos(th*Math.PI/180), Math.sin(th*Math.PI/180)], px = x0 + 0.45*190, py = yt + 0.45*rise, nrm = [u[1], -u[0]];
      const cx = px + nrm[0]*14, cy = py + nrm[1]*14; s += box(cx, cy, 40, 26, th, sys);
      if (k.vel) s += vArrow(cx + nrm[0]*26, cy + nrm[1]*26, k.vel === 'down' ? -th : 180 - th, 34);
      break; }
    case 'hang2': {
      s += hatch(15, 20, 225, 20, 1, 14, true);
      const sx = 120, sy = 115; const at = (deg, len) => [sx + len*Math.cos(deg*Math.PI/180), sy - len*Math.sin(deg*Math.PI/180)];
      const L = at(k.a1, 95/Math.sin(k.a1*Math.PI/180)), R = at(k.a2, 95/Math.sin(k.a2*Math.PI/180));
      s += `<line x1="${sx - 14}" y1="${sy - 10}" x2="${L[0]}" y2="20" stroke="${INK}" stroke-width="1.6"/><line x1="${sx + 14}" y1="${sy - 10}" x2="${R[0]}" y2="20" stroke="${INK}" stroke-width="1.6"/>`;
      s += `<text x="${L[0] + 6}" y="36" font-family="var(--mono)" font-size="11" fill="${MUT}">${180 - k.a1}°</text><text x="${R[0] - 30}" y="36" font-family="var(--mono)" font-size="11" fill="${MUT}">${k.a2}°</text>`;
      s += box(sx, sy, 60, 26, 0, sys); break; }
    case 'atwood': {
      s += `<line x1="120" y1="8" x2="120" y2="30" stroke="${INK}" stroke-width="2"/><circle cx="120" cy="42" r="16" fill="var(--surface)" stroke="${INK}" stroke-width="1.6"/><circle cx="120" cy="42" r="2" fill="${INK}"/>`;
      s += `<line x1="104" y1="42" x2="104" y2="110" stroke="${INK}" stroke-width="1.4"/><line x1="136" y1="42" x2="136" y2="78" stroke="${INK}" stroke-width="1.4"/><path d="M104,42 A16,16 0 0 1 136,42" fill="none" stroke="${INK}" stroke-width="1.4"/>`;
      s += box(104, 120, 30, 20, 0, 'm₁') + box(136, 96, 36, 36, 0, 'm₂') + vArrow(76, 128, 90, 26, 'a') + vArrow(170, 86, 270, 26, 'a'); break; }
    case 'tableHanger': {
      s += `<rect x="10" y="90" width="170" height="8" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/><line x1="24" y1="98" x2="24" y2="160" stroke="${INK}" stroke-width="3"/><line x1="166" y1="98" x2="166" y2="160" stroke="${INK}" stroke-width="3"/>`;
      s += `<circle cx="188" cy="84" r="9" fill="var(--surface)" stroke="${INK}" stroke-width="1.5"/><line x1="111" y1="79" x2="188" y2="75" stroke="${INK}" stroke-width="1.4"/><line x1="197" y1="84" x2="197" y2="118" stroke="${INK}" stroke-width="1.4"/>`;
      s += box(88, 78, 46, 24, 0, sys) + box(197, 128, 24, 22, 0, '') + vArrow(64, 56, 0, 30); break; }
    case 'elevator': {
      s += `<line x1="120" y1="0" x2="120" y2="22" stroke="${INK}" stroke-width="2"/><rect x="62" y="22" width="116" height="138" rx="4" fill="var(--surface)" stroke="${INK}" stroke-width="1.8"/><line x1="62" y1="150" x2="178" y2="150" stroke="${INK}" stroke-width="2"/>`;
      s += `<g stroke="${EDGE}" stroke-width="3" fill="${BODY}" stroke-linecap="round"><circle cx="120" cy="72" r="11"/><line x1="120" y1="83" x2="120" y2="120"/><line x1="120" y1="95" x2="104" y2="110"/><line x1="120" y1="95" x2="136" y2="110"/><line x1="120" y1="120" x2="108" y2="149"/><line x1="120" y1="120" x2="132" y2="149"/></g>`;
      s += vArrow(28, k.moving === 'up' ? 110 : 60, k.moving === 'up' ? 90 : 270, 36, 'v') + vArrow(206, k.accel === 'up' ? 110 : 60, k.accel === 'up' ? 90 : 270, 36, 'a'); break; }
    case 'air': {
      s += hatch(10, 160, 230, 160);
      if (k.body === 'ball'){ s += `<path d="M20,150 Q90,10 200,120" fill="none" stroke="${FAINT}" stroke-dasharray="3 4"/><circle cx="76" cy="66" r="9" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/>` + vArrow(76, 66, k.vel, 38); }
      else if (k.body === 'filter'){ s += `<path d="M98,62 L142,62 L132,80 L108,80 Z" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/><path d="M98,62 l4,-4 M108,62 l2,-5 M120,62 v-5 M132,62 l-2,-5 M142,62 l-4,-4" stroke="${EDGE}"/>` + vArrow(162, 64, 270, 40); }
      else { s += `<line x1="10" y1="40" x2="230" y2="${40 + 220*Math.tan(10*Math.PI/180)}" stroke="${FAINT}" stroke-dasharray="3 4"/><g transform="translate(112 ${40 + 102*Math.tan(10*Math.PI/180)}) rotate(10)"><path d="M-34,0 L30,0 L38,-3 L30,3 L-34,3 Z" fill="${BODY}" stroke="${EDGE}" stroke-width="1.4"/><path d="M-30,0 L-38,-12 L-32,-12 L-22,0" fill="${BODY}" stroke="${EDGE}" stroke-width="1.2"/><ellipse cx="2" cy="1" rx="5" ry="2" fill="${EDGE}"/></g>` + vArrow(150, 66 + 0, k.vel, 40); s += `<text x="16" y="34" font-family="var(--mono)" font-size="11" fill="${MUT}">path 10° below horizontal</text>`; }
      break; }
    case 'bank': {
      const th = k.theta*Math.PI/180, cx = 120, cy = 115, L = 100;
      s += `<path d="M${cx - L*Math.cos(th)},${cy + L*Math.sin(th)} L${cx + L*Math.cos(th)},${cy - L*Math.sin(th)} L${cx + L*Math.cos(th)},160 L${cx - L*Math.cos(th)},160 Z" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/>`;
      s += box(cx, cy - 15, 64, 28, -k.theta, sys) + `<text x="12" y="22" font-family="var(--ui)" font-size="11" fill="${MUT}">← center of the curve</text><text x="${cx + 52}" y="152" font-family="var(--mono)" font-size="11" fill="${MUT}">${k.theta ? k.theta + '°' : 'level road'}</text>`;
      s += `<text x="150" y="22" font-family="var(--ui)" font-size="11" fill="${MUT}">view from behind</text>`; break; }
    case 'wall': {
      s += `<rect x="40" y="10" width="14" height="150" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/>` + hatch(10, 160, 230, 160);
      s += box(68, 80, 28, 50, 0, '') + `<text x="68" y="112" text-anchor="middle" font-family="var(--ui)" font-size="11" fill="${INK}">${esc(sys)}</text>`;
      s += `<g stroke="${INK}" stroke-width="2" fill="none" stroke-linecap="round"><path d="M82,80 L130,80"/><path d="M130,72 q14,8 0,16"/></g><text x="136" y="70" font-family="var(--ui)" font-size="11" fill="${MUT}">hand pushes left</text>`; break; }
    case 'spring': {
      s += hatch(40, 14, 200, 14, 1, 10, true); let z = 'M120,14 L120,24'; for (let i = 0; i < 8; i++) z += ` L${i % 2 ? 108 : 132},${30 + i*8}`; z += ' L120,94 L120,100';
      s += `<path d="${z}" fill="none" stroke="${INK}" stroke-width="1.6"/>` + box(120, 116, 40, 32, 0, sys); break; }
    case 'ladder': {
      s += `<rect x="190" y="8" width="14" height="148" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/>` + hatch(10, 156, 190, 156, 1, 12);
      const A = [110, 156], B = [190, 22]; s += `<line x1="${A[0] - 5}" y1="${A[1]}" x2="${B[0] - 5}" y2="${B[1]}" stroke="${EDGE}" stroke-width="3"/><line x1="${A[0] + 5}" y1="${A[1]}" x2="${B[0] + 5}" y2="${B[1]}" stroke="${EDGE}" stroke-width="3"/>`;
      for (let i = 1; i < 8; i++){ const u = i/8, x = A[0] + (B[0] - A[0])*u, y = A[1] + (B[1] - A[1])*u; s += `<line x1="${x - 5}" y1="${y}" x2="${x + 5}" y2="${y}" stroke="${EDGE}" stroke-width="2"/>`; }
      s += `<text x="20" y="40" font-family="var(--ui)" font-size="11" fill="${MUT}">wall: frictionless</text><text x="20" y="140" font-family="var(--ui)" font-size="11" fill="${MUT}">floor: rough</text>`; break; }
    case 'loop': {
      const cx = 120, cy = 86, R = 66;
      s += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${INK}" stroke-width="2.2"/><circle cx="${cx}" cy="${cy}" r="2" fill="${MUT}"/>` + hatch(10, 162, 230, 162);
      const top = k.pos === 'top', y = top ? cy - R + 11 : cy + R - 11;
      s += box(cx, y, 34, 18, 0, sys) + vArrow(top ? cx - 22 : cx + 22, top ? y + 22 : y - 22, top ? 180 : 0, 30, 'v') + txt(cx + 6, cy + 4, 'center'); break; }
    case 'turn': {
      const ph = k.phi || 30, cx = 130, cy = 86;
      s += `<g transform="translate(${cx} ${cy}) rotate(${-ph})"><line x1="-86" y1="0" x2="86" y2="0" stroke="${EDGE}" stroke-width="5" stroke-linecap="round"/><circle r="13" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/><path d="M0,-13 L-4,-34 L4,-34 Z" fill="${BODY}" stroke="${EDGE}" stroke-width="1.2"/></g>`;
      s += `<line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy + 60}" stroke="${FAINT}" stroke-dasharray="3 3"/>` + txt(12, 20, '← center of the turn') + txt(150, 158, 'view from behind') + `<text x="${cx + 14}" y="${cy + 44}" font-family="var(--mono)" font-size="11" fill="${MUT}">bank ${ph}°</text>`; break; }
    case 'rocket': {
      s += hatch(10, 160, 230, 160, 1, 14);
      s += `<g stroke="${FAINT}" stroke-width="1.4" fill="none"><line x1="52" y1="22" x2="52" y2="160"/><line x1="66" y1="22" x2="66" y2="160"/>${[0,1,2,3,4,5,6].map(i => `<line x1="52" y1="${22 + i*20}" x2="66" y2="${42 + i*20}"/>`).join('')}</g>`;
      s += `<path d="M110,118 L110,40 L120,16 L130,40 L130,118 Z" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/><path d="M110,104 L100,120 L110,118 M130,104 L140,120 L130,118" fill="${BODY}" stroke="${EDGE}" stroke-width="1.4"/>`;
      s += `<path d="M112,120 Q120,162 128,120 Z" fill="var(--warn-soft)" stroke="var(--warn)" stroke-width="1.4"/>` + vArrow(162, 96, 90, 34, 'v') + vArrow(196, 96, 90, 34, 'a') + txt(150, 152, 'exhaust gas'); break; }
    case 'cruise': {
      s += `<line x1="8" y1="92" x2="232" y2="92" stroke="${FAINT}" stroke-dasharray="3 4"/><g transform="translate(118 92)"><path d="M-62,0 C-56,-9 40,-10 54,-4 C62,-1 62,3 54,5 C40,9 -56,9 -62,0 Z" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/>`
        + `<path d="M-54,-3 L-66,-26 L-56,-26 L-38,-4" fill="${BODY}" stroke="${EDGE}" stroke-width="1.4"/><path d="M-8,3 L-26,20 L-14,20 L14,4" fill="${BODY}" stroke="${EDGE}" stroke-width="1.4"/><rect x="-18" y="8" width="20" height="7" rx="3" fill="${BODY}" stroke="${EDGE}" stroke-width="1.2"/></g>`;
      s += vArrow(176, 52, 0, 40) + txt(14, 24, 'steady, level flight') + hatch(10, 160, 230, 160, 1, 14); break; }
    case 'press': {
      s += `<rect x="40" y="110" width="160" height="8" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/><line x1="52" y1="118" x2="52" y2="158" stroke="${INK}" stroke-width="3"/><line x1="188" y1="118" x2="188" y2="158" stroke="${INK}" stroke-width="3"/>` + hatch(10, 158, 230, 158);
      s += box(120, 99, 56, 22, 0, sys) + `<g stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"><path d="M120,30 L120,84"/><path d="M113,76 L120,86 L127,76"/></g>` + txt(130, 50, 'hand pushes'); break; }
    case 'heli': {
      const th = k.theta || 12, hx = 162, hy = 58, L = 78, lx = hx - L*Math.sin(th*Math.PI/180), ly = hy + L*Math.cos(th*Math.PI/180);
      s += `<line x1="118" y1="26" x2="206" y2="26" stroke="${INK}" stroke-width="2.4"/><line x1="162" y1="26" x2="162" y2="34" stroke="${INK}" stroke-width="2"/>`;
      s += `<path d="M138,44 C140,34 176,32 188,40 C194,46 186,56 170,56 L146,56 C138,54 136,50 138,44 Z" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/><path d="M138,46 L96,42 L96,46 L138,50" fill="${BODY}" stroke="${EDGE}" stroke-width="1.2"/><circle cx="96" cy="40" r="7" fill="none" stroke="${FAINT}"/>`;
      s += `<line x1="${hx}" y1="${hy}" x2="${lx}" y2="${ly - 11}" stroke="${INK}" stroke-width="1.6"/><line x1="${hx}" y1="${hy}" x2="${hx}" y2="${hy + 70}" stroke="${FAINT}" stroke-dasharray="3 3"/>`;
      s += box(lx, ly, 30, 22, 0, sys) + `<text x="${hx - 14}" y="${hy + 44}" text-anchor="end" font-family="var(--mono)" font-size="11" fill="${MUT}">${th}°</text>` + vArrow(18, 96, 0, 36, 'a') + txt(14, 16, 'level, speeding up to the right'); break; }
    case 'tableHang': {
      s += `<rect x="10" y="90" width="170" height="8" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/><line x1="24" y1="98" x2="24" y2="160" stroke="${INK}" stroke-width="3"/><line x1="166" y1="98" x2="166" y2="160" stroke="${INK}" stroke-width="3"/>`;
      s += `<circle cx="188" cy="84" r="9" fill="var(--surface)" stroke="${INK}" stroke-width="1.5"/><line x1="111" y1="79" x2="188" y2="75" stroke="${INK}" stroke-width="1.4"/><line x1="197" y1="84" x2="197" y2="118" stroke="${INK}" stroke-width="1.4"/>`;
      s += box(88, 78, 46, 24, 0, 'block') + box(197, 128, 26, 22, 0, '') + `<text x="181" y="152" text-anchor="end" font-family="var(--ui)" font-size="11" fill="${MUT}">hanging mass</text>`;
      s += vArrow(64, 56, 0, 30) + vArrow(222, 120, 270, 26) + txt(14, 16, 'table: frictionless'); break; }
    case 'inclineH': {
      const th = k.theta, r = Math.PI/180, x0 = 20, y0 = 150, rise = Math.min(110, 175*Math.tan(th*r)), base = rise/Math.tan(th*r), xr = x0 + base, yt = y0 - rise;
      s += `<path d="M${x0},${y0} L${xr},${y0} L${xr},${yt} Z" fill="var(--line)" stroke="${INK}" stroke-width="1.6"/>` + hatch(6, y0, 234, y0, 1, 14);
      s += `<path d="M${x0 + 34},${y0} A34,34 0 0 0 ${x0 + 34*Math.cos(th*r)},${y0 - 34*Math.sin(th*r)}" fill="none" stroke="${MUT}"/><text x="${x0 + 40}" y="${y0 - 6}" font-family="var(--mono)" font-size="11" fill="${MUT}">${th}°</text>`;
      const u = [Math.cos(th*r), -Math.sin(th*r)], px = x0 + 0.42*base, py = y0 - 0.42*rise, nx = -Math.sin(th*r), ny = -Math.cos(th*r), cx = px + nx*14, cy = py + ny*14;
      s += box(cx, cy, 40, 26, -th, sys);
      const pX = xr + 4, pY = yt - 8, sx = cx + u[0]*20, sy = cy + u[1]*20, hY = Math.min(pY + 52, 128);
      s += `<circle cx="${pX}" cy="${pY}" r="8" fill="var(--surface)" stroke="${INK}" stroke-width="1.5"/><line x1="${sx}" y1="${sy}" x2="${pX - 8*Math.sin(th*r)}" y2="${pY - 8*Math.cos(th*r)}" stroke="${INK}" stroke-width="1.4"/><line x1="${pX + 8}" y1="${pY}" x2="${pX + 8}" y2="${hY - 11}" stroke="${INK}" stroke-width="1.4"/>`;
      s += box(pX + 8, hY, 24, 22, 0, '') + `<text x="${pX - 6}" y="${Math.min(hY + 4, 140)}" text-anchor="end" font-family="var(--ui)" font-size="11" fill="${MUT}">hanging</text>`;
      s += vArrow(cx + nx*30, cy + ny*30, k.up ? th : 180 + th, 30) + txt(10, 16, 'ramp and pulley: frictionless'); break; }
    /* ---------- 1.3.0: rigid-mode situations ---------- */
    case 'ladderP': {
      const th = k.theta*Math.PI/180, Lp = 150, F = [190 - Lp*Math.cos(th), 156], T = [190, 156 - Lp*Math.sin(th)], p = [5*Math.sin(th), 5*Math.cos(th)];
      s += `<rect x="190" y="8" width="14" height="148" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/>` + hatch(10, 156, 190, 156, 1, 12);
      s += [-1, 1].map(g => `<line x1="${F[0] + g*p[0]}" y1="${F[1] + g*p[1]}" x2="${T[0] + g*p[0]}" y2="${T[1] + g*p[1]}" stroke="${EDGE}" stroke-width="3"/>`).join('');
      for (let i = 1; i < 9; i++){ const u = i/9, x = F[0] + (T[0] - F[0])*u, y = F[1] + (T[1] - F[1])*u; s += `<line x1="${x - p[0]}" y1="${y - p[1]}" x2="${x + p[0]}" y2="${y + p[1]}" stroke="${EDGE}" stroke-width="2"/>`; }
      s += `<path d="M${F[0] + 26},156 A26,26 0 0 0 ${F[0] + 26*Math.cos(th)},${156 - 26*Math.sin(th)}" fill="none" stroke="${MUT}"/><text x="${F[0] + 30}" y="150" font-family="var(--mono)" font-size="11" fill="${MUT}">${k.theta}°</text>`;
      if (k.s !== null && k.s !== undefined){ const x = F[0] + (T[0] - F[0])*k.s, y = F[1] + (T[1] - F[1])*k.s;
        s += `<g stroke="${INK}" stroke-width="1.8" fill="none" stroke-linecap="round"><line x1="${x - 6}" y1="${y}" x2="${x}" y2="${y - 12}"/><line x1="${x + 5}" y1="${y}" x2="${x}" y2="${y - 12}"/><line x1="${x}" y1="${y - 12}" x2="${x}" y2="${y - 28}"/><line x1="${x}" y1="${y - 24}" x2="${x + 9}" y2="${y - 16}"/></g><circle cx="${x}" cy="${y - 33}" r="5" fill="none" stroke="${INK}" stroke-width="1.8"/>`; }
      s += txt(12, 22, 'wall: frictionless') + txt(12, 140, 'floor: rough'); break; }
    case 'beam': {
      const X = x => 120 + 76.9*x;
      s += hatch(10, 156, 230, 156, 1, 14) + `<rect x="20" y="90" width="200" height="8" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/>`;
      [[k.xa, 'A'], [k.xb, 'B']].forEach(([x, l]) => { s += `<path d="M${X(x) - 14},156 L${X(x)},98 L${X(x) + 14},156" fill="none" stroke="${INK}" stroke-width="2.2"/><text x="${X(x)}" y="150" text-anchor="middle" font-family="var(--ui)" font-size="11" font-weight="700" fill="${INK}">${l}</text>`; });
      s += box(X(k.xL), 76, 30, 28, 0, 'crate') + txt(12, 22, 'uniform plank'); break; }
    case 'boom': {
      const ph = k.phi*Math.PI/180, L = Math.min(170, 128/Math.tan(ph)), E = [30 + L, 148], A = [28, 148 - L*Math.tan(ph)];
      s += `<rect x="14" y="8" width="14" height="156" fill="var(--line)" stroke="${INK}" stroke-width="1.5"/>`;
      s += `<line x1="30" y1="148" x2="${E[0]}" y2="148" stroke="${EDGE}" stroke-width="7" stroke-linecap="round" opacity=".85"/><circle cx="31" cy="148" r="5" fill="var(--surface)" stroke="${INK}" stroke-width="1.8"/>`;
      s += `<line x1="${E[0]}" y1="148" x2="${A[0]}" y2="${A[1]}" stroke="${INK}" stroke-width="1.5"/><circle cx="${A[0] + 2}" cy="${A[1]}" r="3" fill="${INK}"/>`;
      s += `<path d="M${E[0] - 24},148 A24,24 0 0 1 ${E[0] - 24*Math.cos(ph)},${148 - 24*Math.sin(ph)}" fill="none" stroke="${MUT}"/><text x="${E[0] - 52}" y="142" font-family="var(--mono)" font-size="11" fill="${MUT}">${k.phi}°</text>`;
      s += txt(36, 166, 'hinge') + txt(Math.min(E[0] - 30, 150), 120 - 30*Math.tan(ph) > 30 ? 104 : 30, 'cable'); break; }
    case 'gear': {
      const X = x => 120 + 76.9*x, xn = X(k.xn), xm = X(k.xm), xc = X(k.xc);
      s += hatch(10, 160, 230, 160, 1, 14);
      s += `<path d="M18,76 L40,70 L190,70 C214,70 226,78 226,84 C226,90 214,96 190,96 L48,94 Z" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/><path d="M20,76 L12,46 L28,46 L48,72" fill="${BODY}" stroke="${EDGE}" stroke-width="1.4"/>`;
      s += `<path d="M${xc - 24},84 L${xc + 26},84 L${xc + 18},90 L${xc - 22},90 Z" fill="var(--accent-soft)" stroke="${EDGE}" stroke-width="1.2"/>`;
      s += `<line x1="${xn}" y1="94" x2="${xn}" y2="134" stroke="${INK}" stroke-width="2.4"/><circle cx="${xn}" cy="140" r="7" fill="${INK}"/><line x1="${xm}" y1="94" x2="${xm}" y2="132" stroke="${INK}" stroke-width="3"/><circle cx="${xm}" cy="138" r="9" fill="${INK}"/>`;
      [xn, xm].forEach(x => { s += `<rect x="${x - 17}" y="147" width="34" height="13" rx="2" fill="var(--line)" stroke="${INK}" stroke-width="1.2"/><line x1="${x - 9}" y1="153.5" x2="${x + 9}" y2="153.5" stroke="${MUT}" stroke-width="1"/>`; });
      s += `<circle cx="${xc}" cy="80" r="6" fill="var(--surface)" stroke="${INK}" stroke-width="1.4"/><path d="M${xc},74 A6,6 0 0 1 ${xc + 6},80 L${xc},80 Z M${xc},86 A6,6 0 0 1 ${xc - 6},80 L${xc},80 Z" fill="${INK}"/><text x="${xc}" y="64" text-anchor="middle" font-family="var(--ui)" font-size="11" fill="${MUT}">CG</text>`;
      break; }
    case 'strutWing': {
      s += `<ellipse cx="40" cy="98" rx="26" ry="42" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/><rect x="60" y="52" width="168" height="8" rx="3" fill="${BODY}" stroke="${EDGE}" stroke-width="1.6"/>`;
      s += `<line x1="170" y1="60" x2="58" y2="126" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><circle cx="62" cy="56" r="4" fill="var(--surface)" stroke="${INK}" stroke-width="1.6"/>`;
      s += txt(66, 44, 'root pin') + txt(112, 110, 'strut') + txt(120, 150, 'seen from behind'); break; }
    default: s += box(120, 85, 50, 30, 0, sys);
  }
  return `<svg viewBox="0 0 240 170" role="img" aria-label="${esc(sc.title)}">${s}</svg>`;
}

/* ===================== MechUI.fbd: the free-body-diagram builder =====================
   opts: {scene (id or object), title, key, sizes (check arrow lengths, default false), tol, allowAnswer (default true), checkButton (default true; false when the
          page grades through its own button and calls check()), sketch (an SVG string replacing the drawing of the situation), hints ('full'|'brief'),
          types (offered force types), initial (a diagram), onCheck(result, diagram, encoded), onChange(diagram)}.
   Returns {get(), set(diagram), check(), scene}. */
const SC = 100;                       // canvas units per diagram unit
function fbdPanel(el, opts = {}){
  ensureStyle();
  const sc = typeof opts.scene === 'string' ? fbd.SCENES[opts.scene] : (opts.scene || fbd.SCENES.table);
  if (!sc) throw new Error('MechUI.fbd: unknown scene ' + opts.scene);
  const id = 'mefbd' + (++uid), rigid = sc.mode === 'rigid';
  const types = (opts.types || Object.keys(fbd.TYPES).filter(t => rigid || !fbd.TYPES[t].rigidOnly)).filter(t => fbd.TYPES[t]);   // 1.3.0: pin forces only in rigid scenes
  const agents = Object.keys(sc.objects).filter(k => k !== sc.system);
  const onList = [sc.system].concat(agents);
  let D = (opts.initial && opts.initial.forces ? opts.initial.forces : []).map(f => Object.assign({len:0.8, on:sc.system}, f));
  let sel = D.length ? 0 : -1, last = null;
  const nm = k => sc.objects[k] || (k === 'none' ? 'nothing' : k);
  el.innerHTML = `<div class="tool"><div class="tool-h"><span class="t">${esc(opts.title || 'Free-body diagram: ' + sc.title)}</span><span class="k">${esc(opts.key || 'Mechanics Engine ' + Mech.VERSION)}</span></div><div class="tool-b" id="${id}">
    <p style="margin:0">${esc(sc.prompt)}</p>
    <div class="me-grid">
      <div class="me-fig"><div class="cap">The situation</div>${opts.sketch || sketch(sc)}</div>
      <div class="me-fig"><div class="cap">Your diagram of the ${esc(nm(sc.system))}</div><svg class="me-canvas" id="${id}c" viewBox="-160 -160 320 320" tabindex="0" role="application" aria-label="Free-body diagram canvas. Select a force in the list, then use the arrow keys to turn it and change its length."></svg></div>
    </div>
    <div class="me-add">
      <div><label class="l" for="${id}t">Force</label><select id="${id}t">${types.map(t => `<option value="${t}">${esc(fbd.TYPES[t].label)}</option>`).join('')}</select></div>
      <div><label class="l" for="${id}b">Exerted by</label><select id="${id}b">${agents.map(a => `<option value="${a}">${esc(nm(a))}</option>`).join('')}<option value="none">nothing in particular</option></select></div>
      <div><label class="l" for="${id}o">Exerted on</label><select id="${id}o">${onList.map(a => `<option value="${a}">${esc(nm(a))}</option>`).join('')}</select></div>
      <div>${btn(id + 'add', 'Add force')}</div>
    </div>
    <ul class="me-list" id="${id}l" aria-label="Forces on your diagram"></ul>
    <p class="hint" style="margin:0">Drag an arrowhead to set the force's direction and relative size, or tap the canvas to aim the selected force there. With the canvas focused, ← → turn the selected force by 5° (Shift: 1°) and ↑ ↓ change its length. Angles are measured counterclockwise from the +x direction (to the right).${rigid ? ' Drag an arrow\'s tail to the point where the force acts on the body.' : ''}</p>
    <div class="me-btns">${opts.checkButton === false ? '' : btn(id + 'chk', 'Check my diagram')}${btn(id + 'clr', 'Clear', 'ghost')}${opts.allowAnswer === false ? '' : btn(id + 'ans', 'Show the answer', 'ghost')}</div>
    <div id="${id}f" aria-live="polite"></div>
  </div></div>`;
  const $ = s => el.querySelector('#' + id + s), cv = $('c');
  const defaultAt = () => rigid ? (sc.points && sc.points.center ? sc.points.center.slice() : [0, 0]) : undefined;
  const status = i => { if (!last) return ''; const m = last.matched.find(x => x.i === i); const bad = last.diagnoses.some(d => d.i === i); return bad ? 'bad' : m && m.ok ? 'ok' : ''; };
  function drawCanvas(){
    let s = `<g stroke="var(--line)" stroke-width="1">${[-150, -100, -50, 50, 100, 150].map(v => `<line x1="${v}" y1="-160" x2="${v}" y2="160"/><line x1="-160" y1="${v}" x2="160" y2="${v}"/>`).join('')}</g>`;
    s += `<g stroke="var(--faint)" stroke-width="1"><line x1="-160" y1="0" x2="160" y2="0"/><line x1="0" y1="-160" x2="0" y2="160"/></g><text x="148" y="-6" font-family="var(--mono)" font-size="11" fill="var(--faint)">+x</text><text x="6" y="-148" font-family="var(--mono)" font-size="11" fill="var(--faint)">+y</text>`;
    if (rigid && sc.body && sc.body.kind === 'rod'){ const a = sc.body.a, b = sc.body.b; s += `<line x1="${a[0]*SC}" y1="${-a[1]*SC}" x2="${b[0]*SC}" y2="${-b[1]*SC}" stroke="var(--accent)" stroke-width="10" stroke-linecap="round" opacity=".35"/>`;
      Object.values(sc.points || {}).forEach(p => { s += `<circle cx="${p[0]*SC}" cy="${-p[1]*SC}" r="3" fill="var(--accent)"/>`; });
      /* 1.3.0: name the marked points, alternating below and above the body so neighbours do not collide */
      if (sc.pointNames){ const u = V2.unit(V2.sub(b, a)), n = [-u[1], u[0]], lab = k => (sc.pointLabels && sc.pointLabels[k]) || sc.pointNames[k].replace(/^the /, '');
        Object.keys(sc.points || {}).filter(k => sc.pointNames[k]).sort((p, q) => V2.dot(sc.points[p], u) - V2.dot(sc.points[q], u)).forEach((k, i) => { const p = sc.points[k], side = i % 2 ? 1 : -1, q = V2.add(p, V2.scale(n, 0.2*side)), ax = n[0]*side;
          s += `<text x="${q[0]*SC}" y="${-q[1]*SC + 4}" text-anchor="${ax < -0.5 ? 'end' : ax > 0.5 ? 'start' : 'middle'}" font-family="var(--ui)" font-size="10.5" fill="var(--muted)">${esc(lab(k))}</text>`; }); } }
    else s += `<circle cx="0" cy="0" r="9" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="2"/><text x="-14" y="24" text-anchor="end" font-family="var(--ui)" font-size="11" fill="var(--muted)">${esc(nm(sc.system))}</text>`;
    D.forEach((f, i) => {
      const t0 = rigid ? (f.at || [0, 0]) : [0, 0], tip = V2.add(t0, V2.polar(f.len, f.dir));
      const X0 = t0[0]*SC, Y0 = -t0[1]*SC, X1 = tip[0]*SC, Y1 = -tip[1]*SC, a = Math.atan2(Y1 - Y0, X1 - X0);
      const st = status(i), col = st === 'ok' ? 'var(--ok)' : st === 'bad' ? 'var(--bad)' : i === sel ? 'var(--accent)' : 'var(--ink)';
      const h1 = [X1 - 12*Math.cos(a - 0.4), Y1 - 12*Math.sin(a - 0.4)], h2 = [X1 - 12*Math.cos(a + 0.4), Y1 - 12*Math.sin(a + 0.4)];
      const lx = X1 + 14*Math.cos(a), ly = Y1 + 14*Math.sin(a) + 4;
      s += `<g data-i="${i}"><line x1="${X0}" y1="${Y0}" x2="${X1}" y2="${Y1}" stroke="${col}" stroke-width="${i === sel ? 3.4 : 2.6}"/><path d="M${h1} L${X1},${Y1} L${h2} Z" fill="${col}" stroke="${col}"/>`
        + `<text x="${lx}" y="${ly}" text-anchor="middle" font-family="var(--mono)" font-size="14" font-weight="600" fill="${col}">${symHTML(fbd.TYPES[f.type].sym)}</text>`
        + `<circle data-h="head" data-i="${i}" cx="${X1}" cy="${Y1}" r="16" fill="transparent" style="cursor:grab"/>`
        + (rigid ? `<circle data-h="tail" data-i="${i}" cx="${X0}" cy="${Y0}" r="${i === sel ? 7 : 5}" fill="${col}" stroke="var(--surface)" stroke-width="2" style="cursor:move"/>` : '') + '</g>';
    });
    cv.innerHTML = s;
  }
  function drawList(){
    const L = $('l');
    if (!D.length){ L.innerHTML = `<li class="me-empty" style="display:block;border:0;background:none;cursor:default">No forces yet. Choose a force, who exerts it and on what, and press Add force.</li>`; return; }
    L.innerHTML = D.map((f, i) => `<li data-i="${i}" aria-selected="${i === sel}" class="${status(i)}"><span class="sym">${symTxt(fbd.TYPES[f.type].sym)}</span><span class="d">${esc(fbd.TYPES[f.type].label)} by ${esc(nm(f.by))} on ${esc(nm(f.on))}</span><label>θ<input type="number" step="1" value="${Math.round(f.dir)}" data-a="${i}" aria-label="Direction of force ${i + 1}, degrees"></label><button type="button" class="me-x" data-x="${i}" aria-label="Remove force ${i + 1}">×</button></li>`).join('');
    L.querySelectorAll('li[data-i]').forEach(li => li.onclick = e => { if (e.target.closest('input,button')) return; sel = +li.dataset.i; render(); });
    L.querySelectorAll('input[data-a]').forEach(inp => inp.onchange = () => { const i = +inp.dataset.a; const v = parseFloat(inp.value); if (isFinite(v)){ D[i].dir = V2.norm360(v); sel = i; changed(); } });
    L.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { D.splice(+b.dataset.x, 1); sel = Math.min(sel, D.length - 1); changed(); });
  }
  function render(){ drawCanvas(); drawList(); }
  function changed(){ last = null; $('f').innerHTML = ''; render(); if (opts.onChange) opts.onChange(get()); }
  function get(){ return {forces:D.map(f => { const o = {type:f.type, by:f.by, on:f.on, dir:Math.round(f.dir*10)/10, len:Math.round(f.len*100)/100}; if (rigid && f.at) o.at = f.at.map(x => Math.round(x*1000)/1000); return o; })}; }
  function set(dg){ D = (dg && dg.forces ? dg.forces : []).map(f => Object.assign({len:0.8, on:sc.system}, f, {at:f.at ? f.at.slice() : (rigid ? defaultAt() : undefined)})); sel = D.length ? 0 : -1; changed(); }
  function check(){
    const dg = get(), r = fbd.check(sc, dg, {sizes:!!opts.sizes, tol:opts.tol, hints:opts.hints});
    last = r; render();
    const box = $('f');
    box.innerHTML = r.correct ? `<div class="msg ok"><strong>Correct.</strong><p>Every force on the ${esc(nm(sc.system))} is there, from the right object, pointing the right way${opts.sizes ? ', with sensible relative sizes' : ''}${rigid ? ' and acting at the right point' : ''}.</p></div>`
      : `<div class="msg bad"><strong>Not yet: ${r.errors} thing${r.errors === 1 ? '' : 's'} to fix.</strong><ul class="me-diag">${r.diagnoses.map(d => `<li>${d.i !== undefined && D[d.i] ? `<b>${symTxt(fbd.TYPES[D[d.i].type].sym)}:</b> ` : ''}${esc(d.text)}</li>`).join('')}</ul></div>`;
    if (opts.onCheck) opts.onCheck(r, dg, fbd.encode(dg));
    return r;
  }
  // pointer interaction
  let drag = null;
  const pt = e => { const p = cv.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(cv.getScreenCTM().inverse()); return [q.x/SC, -q.y/SC]; };
  const aim = (i, p, fine) => { const f = D[i], t0 = rigid ? (f.at || [0, 0]) : [0, 0], d = V2.sub(p, t0); if (V2.mag(d) < 0.05) return;
    const step = fine ? 1 : 5; f.dir = V2.norm360(Math.round(V2.angle(d)/step)*step); f.len = Math.max(0.25, Math.min(1.45, Math.round(V2.mag(d)*20)/20)); };
  const placeTail = (i, p) => { const f = D[i]; let q = p;
    if (sc.body && sc.body.kind === 'rod'){ const a = sc.body.a, b = sc.body.b, ab = V2.sub(b, a), u = Math.max(0, Math.min(1, V2.dot(V2.sub(p, a), ab)/V2.dot(ab, ab))); q = V2.add(a, V2.scale(ab, u)); }
    Object.values(sc.points || {}).forEach(k => { if (V2.mag(V2.sub(k, q)) < 0.12) q = k.slice(); });
    f.at = q.map(x => Math.round(x*1000)/1000); };
  cv.addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-h]'); cv.focus({preventScroll:true});
    if (h){ sel = +h.dataset.i; drag = {mode:h.dataset.h, i:sel}; cv.setPointerCapture(e.pointerId); e.preventDefault(); render(); return; }
    if (sel >= 0){ aim(sel, pt(e), e.shiftKey); changed(); }
  });
  cv.addEventListener('pointermove', e => { if (!drag) return; e.preventDefault(); const p = pt(e); if (drag.mode === 'head') aim(drag.i, p, e.shiftKey); else placeTail(drag.i, p); last = null; drawCanvas(); });
  const end = () => { if (drag){ drag = null; changed(); } };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('keydown', e => {
    if (sel < 0 || !D[sel]) return; const f = D[sel], st = e.shiftKey ? 1 : 5;
    if (e.key === 'ArrowLeft'){ f.dir = V2.norm360(f.dir + st); } else if (e.key === 'ArrowRight'){ f.dir = V2.norm360(f.dir - st); }
    else if (e.key === 'ArrowUp'){ f.len = Math.min(1.45, f.len + 0.05); } else if (e.key === 'ArrowDown'){ f.len = Math.max(0.25, f.len - 0.05); }
    else if (e.key === 'Delete' || e.key === 'Backspace'){ D.splice(sel, 1); sel = Math.min(sel, D.length - 1); }
    else if (e.key === 'Tab' && D.length > 1 && !e.altKey){ return; }
    else return;
    e.preventDefault(); changed();
  });
  $('add').onclick = () => { D.push({type:$('t').value, by:$('b').value, on:$('o').value, dir:0, len:0.8, at:rigid ? defaultAt() : undefined}); sel = D.length - 1; changed(); cv.focus({preventScroll:true}); };
  $('t').onchange = () => { if ($('t').value === 'weight' && agents.includes('earth')) $('b').value = 'earth'; };
  if ($('chk')) $('chk').onclick = check;
  $('clr').onclick = () => { D = []; sel = -1; changed(); };
  if ($('ans')) $('ans').onclick = () => { set(fbd.answer(sc)); check(); };
  render();
  return {get, set, check, scene:sc};
}

/* ===================== MechUI.plot: a small SVG plot =====================
   spec: {w, h, x:{label, min, max, log}, y:{label, min, max, log}, series:[{x:[], y:[], kind:'line'|'pts', color, label, dash}], title} → SVG string */
function niceTicks(lo, hi, n = 5){ const span = hi - lo || 1, step0 = span/n, p = Math.pow(10, Math.floor(Math.log10(step0))), m = step0/p, step = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10)*p; const out = []; for (let v = Math.ceil(lo/step)*step; v <= hi + 1e-9*span; v += step) out.push(+v.toPrecision(12)); return out; }
function plotSVG(sp){
  const W = sp.w || 560, H = sp.h || 280, ml = 62, mr = 14, mt = sp.title ? 24 : 12, mb = 38;
  const all = (k) => sp.series.flatMap(s => s[k]).filter(isFinite);
  const ax = (a, k) => { const v = all(k), lg = a && a.log; let lo = a && a.min !== undefined ? a.min : Math.min(...v), hi = a && a.max !== undefined ? a.max : Math.max(...v);
    if (lg){ lo = Math.log10(lo); hi = Math.log10(hi); } if (hi === lo){ hi += 1; lo -= lg ? 0 : 0; } const pad = a && (a.min !== undefined || a.max !== undefined) ? 0 : 0.04*(hi - lo); return {lo:lo - pad, hi:hi + pad, lg}; };
  const X = ax(sp.x, 'x'), Y = ax(sp.y, 'y');
  const px = v => ml + ((X.lg ? Math.log10(v) : v) - X.lo)/(X.hi - X.lo)*(W - ml - mr), py = v => H - mb - ((Y.lg ? Math.log10(v) : v) - Y.lo)/(Y.hi - Y.lo)*(H - mt - mb);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(sp.title || 'plot')}">`;
  if (sp.title) s += `<text class="ttl" x="${ml}" y="15">${esc(sp.title)}</text>`;
  const nT = H < 200 ? 4 : 5, tick = v => { const a = Math.abs(v); return a === 0 ? '0' : a >= 1e4 || a < 1e-3 ? v.toExponential(1) : String(+v.toPrecision(3)); };
  const tk = (A, lg) => lg ? niceTicks(A.lo, A.hi, 4).filter(v => Math.abs(v - Math.round(v)) < 1e-9 || A.hi - A.lo < 1.2).map(v => Math.pow(10, v)) : niceTicks(A.lo, A.hi, nT);
  tk(X, X.lg).forEach(v => { const x = px(v); if (x < ml - 1 || x > W - mr + 1) return; s += `<line x1="${x}" y1="${mt}" x2="${x}" y2="${H - mb}" stroke="var(--line)"/><text x="${x}" y="${H - mb + 14}" text-anchor="middle">${tick(v)}</text>`; });
  tk(Y, Y.lg).forEach(v => { const y = py(v); if (y < mt - 1 || y > H - mb + 1) return; s += `<line x1="${ml}" y1="${y}" x2="${W - mr}" y2="${y}" stroke="var(--line)"/><text x="${ml - 6}" y="${y + 4}" text-anchor="end">${tick(v)}</text>`; });
  s += `<rect x="${ml}" y="${mt}" width="${W - ml - mr}" height="${H - mt - mb}" fill="none" stroke="var(--faint)"/>`;
  if (sp.x && sp.x.label) s += `<text x="${(ml + W - mr)/2}" y="${H - 6}" text-anchor="middle">${esc(sp.x.label)}</text>`;
  if (sp.y && sp.y.label) s += `<text transform="translate(12 ${(mt + H - mb)/2}) rotate(-90)" text-anchor="middle">${esc(sp.y.label)}</text>`;
  s += `<clipPath id="mcp${++uid}"><rect x="${ml}" y="${mt}" width="${W - ml - mr}" height="${H - mt - mb}"/></clipPath><g clip-path="url(#mcp${uid})">`;
  sp.series.forEach(se => {
    const col = se.color || 'var(--accent)';
    if (se.kind === 'pts') se.x.forEach((x, i) => { if (isFinite(x) && isFinite(se.y[i])) s += `<circle cx="${px(x)}" cy="${py(se.y[i])}" r="${se.r || 2.6}" fill="${col}"/>`; });
    else { const d = se.x.map((x, i) => isFinite(x) && isFinite(se.y[i]) ? `${px(x).toFixed(1)},${py(se.y[i]).toFixed(1)}` : null).filter(Boolean); s += `<polyline points="${d.join(' ')}" fill="none" stroke="${col}" stroke-width="${se.width || 2}"${se.dash ? ' stroke-dasharray="5 4"' : ''}/>`; }
  });
  s += '</g>';
  const lab = sp.series.filter(se => se.label); lab.forEach((se, i) => { const y = mt + 12 + 15*i, x = ml + 10; s += se.kind === 'pts' ? `<circle cx="${x + 6}" cy="${y - 4}" r="3" fill="${se.color || 'var(--accent)'}"/>` : `<line x1="${x}" y1="${y - 4}" x2="${x + 14}" y2="${y - 4}" stroke="${se.color || 'var(--accent)'}" stroke-width="2"${se.dash ? ' stroke-dasharray="5 4"' : ''}/>`; s += `<text x="${x + 20}" y="${y}" style="fill:var(--ink)">${esc(se.label)}</text>`; });
  return s + '</svg>';
}
function plot(el, sp){ ensureStyle(); el.classList.add('me-plot'); el.innerHTML = plotSVG(sp); }

/* ===================== MechUI.fit: falling filters, data and model =====================
   opts: {seed, n, fps, title, key, allowReveal (default true), allowPaste (default true), onFit(result)}. */
function fitPanel(el, opts = {}){
  ensureStyle();
  const FD = Mech.lab.filterDrop, id = 'mefit' + (++uid);
  const st = {seed:opts.seed || 1, n:opts.n || 1, fps:opts.fps || 30, trial:0, law:'quadratic', vt:null, source:'virtual', paste:null, stacks:null};
  el.innerHTML = `<div class="tool"><div class="tool-h"><span class="t">${esc(opts.title || 'Falling coffee filters: data and drag model')}</span><span class="k">${esc(opts.key || 'Mechanics Engine ' + Mech.VERSION + ' · seed ' + st.seed)}</span></div><div class="tool-b" id="${id}">
    <div class="row"><div class="seg" role="group" aria-label="View" id="${id}v"><button type="button" data-v="one" aria-pressed="true">One drop</button><button type="button" data-v="law" aria-pressed="false">Drag law (1–5 filters)</button></div></div>
    <div id="${id}one">
      <div class="row" style="gap:14px">
        <div><label class="l">Filters nested</label><div class="seg" role="group" id="${id}n">${[1, 2, 3, 4, 5].map(k => `<button type="button" data-v="${k}" aria-pressed="${k === st.n}">${k}</button>`).join('')}</div></div>
        <div><label class="l">Video frame rate</label><div class="seg" role="group" id="${id}fps">${[30, 60, 120].map(k => `<button type="button" data-v="${k}" aria-pressed="${k === st.fps}">${k} fps</button>`).join('')}</div></div>
        <div><label class="l">Drag law in the model</label><div class="seg" role="group" id="${id}lw"><button type="button" data-v="quadratic" aria-pressed="true">F ∝ v²</button><button type="button" data-v="linear" aria-pressed="false">F ∝ v</button></div></div>
      </div>
      <div class="row">${btn(id + 'drop', 'Drop again (new trial)', 'ghost')}${btn(id + 'fit', 'Fit the model to the data')}</div>
      <div><label class="l" for="${id}s">Model terminal speed <span id="${id}sv"></span></label><input type="range" id="${id}s" min="0.4" max="4" step="0.01" style="width:100%"></div>
      <div class="me-plot" id="${id}p"></div><div class="me-plot" id="${id}r"></div>
      <div class="stats" id="${id}st"></div>
      <details><summary style="cursor:pointer;font-family:var(--ui);font-size:14px">The data (time, distance fallen)</summary><div class="tbl me-tbl" id="${id}tbl"></div></details>
      ${opts.allowPaste === false ? '' : `<details class="me-paste"><summary style="cursor:pointer;font-family:var(--ui);font-size:14px">Use my own drop</summary><p class="hint">One line per video frame: time in seconds and distance fallen in metres, separated by a comma, space or tab. Then give the mass of the stack.</p><textarea id="${id}ta" placeholder="0.000, 0.004&#10;0.033, 0.010&#10;…"></textarea><div class="row"><label class="l" for="${id}m" style="margin:0">Mass, g</label><input id="${id}m" type="number" step="0.01" value="1.10" style="width:7em;font-family:var(--mono)"> ${btn(id + 'use', 'Use these data')} ${btn(id + 'back', 'Back to the virtual drop', 'ghost')}</div><div id="${id}pm"></div></details>`}
    </div>
    <div id="${id}law" hidden>
      <p style="margin:0">One drop of each stack, fitted with the drag law chosen above. If drag is quadratic, terminal speed grows as the square root of the mass (slope ½ on log–log axes); if linear, in proportion to it (slope 1).</p>
      <div class="row">${btn(id + 'all', 'Drop and fit all five stacks')}</div>
      <div class="me-plot" id="${id}lp"></div><div id="${id}lt"></div>
    </div>
    ${opts.allowReveal === false ? '' : `<details><summary style="cursor:pointer;font-family:var(--ui);font-size:14px">What the camera could not see (the reveal)</summary><div id="${id}rv"></div></details>`}
  </div></div>`;
  const $ = s => el.querySelector('#' + id + s);
  const seg = (gid, f) => $(gid).querySelectorAll('button').forEach(b => b.onclick = () => { $(gid).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); f(b.dataset.v); });
  let d = null, fitRes = null;
  const curData = () => st.source === 'paste' && st.paste ? st.paste : d;
  function load(){ d = FD.drop(st.seed, {n:st.n, fps:st.fps, trial:st.trial}); fitRes = FD.fit(curData(), st.law); st.vt = fitRes.vt; $('s').value = st.vt; draw(); }
  function draw(){
    const dd = curData(), Y = st.law === 'linear' ? Mech.kin.fallExact.linear : Mech.kin.fallExact.quadratic;
    // best release offset for the slider's speed
    const t0 = Mech.data.fit1((u, t) => Y(st.vt, t + u).y, dd.t, dd.y, {lo:0, hi:2/(dd.fps || 30), iters:50}).p;
    const tm = Array.from({length:120}, (_, i) => i*(dd.t[dd.t.length - 1] || 1)/119), ym = tm.map(t => Y(st.vt, t + t0).y);
    const res = dd.t.map((t, i) => (dd.y[i] - Y(st.vt, t + t0).y)*1000), rms = Math.sqrt(res.reduce((a, r) => a + r*r, 0)/res.length);
    plot($('p'), {h:250, title:'Distance fallen against time', x:{label:'time from the first frame, s', min:0}, y:{label:'distance fallen, m', min:0}, series:[{x:dd.t, y:dd.y, kind:'pts', color:'var(--cat2)', label:'video data'}, {x:tm, y:ym, kind:'line', color:'var(--accent)', label:`model, ${st.law === 'linear' ? 'F ∝ v' : 'F ∝ v²'}, v_t ${sig(st.vt, 3)} m/s`}]});
    const lim = Math.max(8, ...res.map(Math.abs));
    plot($('r'), {h:150, title:'Residual: data minus model', x:{label:'time, s', min:0}, y:{label:'mm', min:-lim, max:lim}, series:[{x:[0, dd.t[dd.t.length - 1]], y:[0, 0], kind:'line', color:'var(--faint)', width:1}, {x:dd.t, y:res, kind:'pts', color:'var(--cat2)'}]});
    const m = dd.mass;
    $('sv').textContent = sig(st.vt, 3) + ' m/s';
    $('st').innerHTML = [[`Stack mass`, `${sig(m*1000, 3)} <span class="u">g</span>`], ['Model terminal speed', `${sig(st.vt, 3)} <span class="u">m/s</span>`],
      [st.law === 'linear' ? 'Drag coefficient b = mg/v_t' : 'Drag coefficient c = mg/v_t²', st.law === 'linear' ? `${sig(m*Mech.G/st.vt, 3)} <span class="u">kg/s</span>` : `${sig(m*Mech.G/(st.vt*st.vt), 3)} <span class="u">kg/m</span>`],
      ['RMS residual', `${sig(rms, 2)} <span class="u">mm</span>`], ['Frames', `${dd.t.length} <span class="u">at ${dd.fps || '?'} fps</span>`],
      fitRes && Math.abs(fitRes.vt - st.vt) < 1e-9 ? ['Fitted v_t uncertainty', `± ${sig(fitRes.se, 2)} <span class="u">m/s (random only)</span>`] : ['Best fit', fitRes ? `${sig(fitRes.vt, 3)} <span class="u">m/s</span>` : '—']]
      .map(([l, v]) => `<div class="stat"><div class="lb">${esc(l)}</div><div class="v">${v}</div></div>`).join('');
    $('tbl').innerHTML = `<table><thead><tr><th class="num">t, s</th><th class="num">distance, m</th></tr></thead><tbody>${dd.t.map((t, i) => `<tr><td class="num">${t.toFixed(4)}</td><td class="num">${dd.y[i].toFixed(4)}</td></tr>`).join('')}</tbody></table>`;
    if ($('rv')){ const r = FD.reveal(st.seed); $('rv').innerHTML = `<p style="margin:6px 0">Mass per filter ${sig(r.massPerFilter*1000, 3)} g. True drag law: ${esc(r.law)}. Nesting raises the drag coefficient by ${(100*r.nestGrowth).toFixed(1)}% per extra filter. The camera reads distances ${r.cameraScale > 1 ? 'long' : 'short'} by ${Math.abs(100*(r.cameraScale - 1)).toFixed(1)}% (parallax), with ${(r.noise*1000).toFixed(1)} mm of noise per frame.</p><p class="hint" style="margin:0">True terminal speeds for 1–5 filters: ${r.vt.map(v => sig(v, 3)).join(', ')} m/s; log–log slope ${r.exponent.toFixed(3)}.</p>`; }
    if (opts.onFit && fitRes) opts.onFit(fitRes);
  }
  function drawLaw(){
    if (!st.stacks){ $('lp').innerHTML = ''; $('lt').innerHTML = ''; return; }
    const ms = st.stacks.map(s => s.m), vs = st.stacks.map(s => s.vt), pf = Mech.data.powerFit(ms, vs);
    const mm = [ms[0]*0.9, ms[ms.length - 1]*1.1];
    plot($('lp'), {h:260, title:'Terminal speed against mass (log–log)', x:{label:'stack mass, kg', log:true, min:mm[0], max:mm[1]}, y:{label:'terminal speed, m/s', log:true, min:Math.min(...vs)*0.8, max:Math.max(...vs)*1.25},
      series:[{x:ms, y:vs, kind:'pts', color:'var(--cat2)', r:4, label:'fitted from each drop'}, {x:mm, y:mm.map(x => pf.A*Math.pow(x, pf.p)), kind:'line', color:'var(--accent)', label:`slope ${pf.p.toFixed(3)} ± ${pf.seP.toFixed(3)}`},
        {x:mm, y:mm.map(x => vs[0]*Math.pow(x/ms[0], 0.5)), kind:'line', color:'var(--faint)', dash:true, label:'slope ½ (quadratic drag)'}, {x:mm, y:mm.map(x => vs[0]*(x/ms[0])), kind:'line', color:'var(--faint)', dash:true, width:1, label:'slope 1 (linear drag)'}]});
    $('lt').innerHTML = `<div class="tbl me-tbl"><table><thead><tr><th class="num">Filters</th><th class="num">Mass, g</th><th class="num">Fitted v_t, m/s</th></tr></thead><tbody>${st.stacks.map(s => `<tr><td class="num">${s.n}</td><td class="num">${sig(s.m*1000, 3)}</td><td class="num">${sig(s.vt, 3)} ± ${sig(s.se, 1)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  seg('v', v => { $('one').hidden = v !== 'one'; $('law').hidden = v !== 'law'; });
  seg('n', v => { st.n = +v; st.trial = 0; st.source = 'virtual'; load(); });
  seg('fps', v => { st.fps = +v; load(); });
  seg('lw', v => { st.law = v; fitRes = FD.fit(curData(), st.law); st.vt = fitRes.vt; $('s').value = st.vt; draw(); st.stacks = null; drawLaw(); });
  $('drop').onclick = () => { st.trial++; st.source = 'virtual'; load(); };
  $('fit').onclick = () => { fitRes = FD.fit(curData(), st.law); st.vt = fitRes.vt; $('s').value = st.vt; draw(); };
  $('s').oninput = () => { st.vt = +$('s').value; draw(); };
  $('all').onclick = () => { st.stacks = [1, 2, 3, 4, 5].map(n => { const dd = FD.drop(st.seed, {n, fps:st.fps, trial:st.trial}), r = FD.fit(dd, st.law); return {n, m:dd.mass, vt:r.vt, se:r.se}; }); drawLaw(); };
  if ($('use')){
    $('use').onclick = () => {
      const rows = $('ta').value.split(/\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(/[\s,;\t]+/).map(Number)).filter(r => r.length >= 2 && isFinite(r[0]) && isFinite(r[1]));
      const mass = parseFloat($('m').value)/1000;
      if (rows.length < 6 || !(mass > 0)){ $('pm').innerHTML = `<div class="msg warn">Give at least six frames of time and distance, and the stack's mass in grams.</div>`; return; }
      rows.sort((a, b) => a[0] - b[0]); const t0 = rows[0][0], dts = rows.slice(1).map((r, i) => r[0] - rows[i][0]);
      st.paste = {t:rows.map(r => r[0] - t0), y:rows.map(r => r[1]), mass, fps:Math.round(1/Mech.data.mean(dts))}; st.source = 'paste';
      fitRes = FD.fit(st.paste, st.law); st.vt = fitRes.vt; $('s').value = st.vt; $('pm').innerHTML = `<div class="msg ok">Using your ${rows.length} frames.</div>`; draw();
    };
    $('back').onclick = () => { st.source = 'virtual'; $('pm').innerHTML = ''; load(); };
  }
  load();
  return {state:st, data:() => curData(), fit:() => fitRes};
}

root.MechUI = {VERSION:Mech.VERSION, fbd:fbdPanel, fit:fitPanel, plot, plotSVG, sketch, sig};
})(typeof globalThis !== 'undefined' ? globalThis : this);
