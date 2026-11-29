/* Vehicle Sandbox Engine 1.6.0 — shared first-order vehicle models for the Aerospace Engineering B.S. course modules.
   Vehicle  : models (no DOM). atmos(h), pressureAltitude(p), densityAltitude(rho), offStandard(hp, dT), airspeed(o), aircraft(spec), rocket(spec), rocketSize(spec), ripple(model, spec, key, pct), PRESETS;
              1.2.0: viscosity(T), reynolds(o), skinFriction(Re), liftCurve(spec), polar(o), glider(spec).
              1.3.0: perf (drag, speeds, vmax, climb, ceiling, thrust and power available), mission (plan, maxRange, corners),
                     constraint (lines, check); PRESETS.perf, PRESETS.mission, PRESETS.constraint.
              1.4.0: waterRocket(spec), waterRocketSweep(spec, opts); PRESETS.waterRocket.
              1.5.0: orbit (circ, hohmann, planeChange, combined, geo, escape, launch, rotation, density, decay, lifetime, eclipse, power, eqTemp, radiator, budget); PRESETS.orbit, PRESETS.dvMission.
              1.6.0: flightSim (the virtual flight range: hidden as-built differences, seeded flights with scatter, ground checks, calibration, reveal).
   VehicleUI: the panels course pages embed: VehicleUI.sandbox(el, opts), (1.2.0) VehicleUI.glider(el, opts), (1.4.0) VehicleUI.waterRocket(el, opts), (1.5.0) VehicleUI.orbit(el, opts) and VehicleUI.dvBudget(el, opts). Uses the program stylesheet classes
              (.tool, .tool-h, .tool-b, .row, .seg, .presets, .stats, .stat, .msg, .tbl, label.l) and its color tokens.
   All model coefficients are illustrative first-order values, tuned so the presets land near real vehicles of their class.
   Exposes the globals Vehicle and VehicleUI. */
(function(root){
'use strict';
const G0 = 9.80665, R_AIR = 287.053, GAMMA = 1.4, RHO0 = 1.225;

/* ---------- International Standard Atmosphere, 0–32 km ---------- */
const LAYERS = [
  {h0:0,     T0:288.15, p0:101325,   L:-0.0065},   // troposphere
  {h0:11000, T0:216.65, p0:22632.06, L:0},         // tropopause
  {h0:20000, T0:216.65, p0:5474.889, L:0.001}      // lower stratosphere, to 32 km
];
const H_MIN = -500, H_MAX = 32000;
function atmos(h){
  h = Math.max(H_MIN, Math.min(H_MAX, +h));
  const Ly = h < 11000 ? LAYERS[0] : h < 20000 ? LAYERS[1] : LAYERS[2];
  let T, p;
  if (Ly.L === 0){ T = Ly.T0; p = Ly.p0*Math.exp(-G0*(h - Ly.h0)/(R_AIR*Ly.T0)); }
  else { T = Ly.T0 + Ly.L*(h - Ly.h0); p = Ly.p0*Math.pow(T/Ly.T0, -G0/(Ly.L*R_AIR)); }
  const rho = p/(R_AIR*T);
  return {h, T, p, rho, a:Math.sqrt(GAMMA*R_AIR*T), sigma:rho/RHO0, delta:p/101325, theta:T/288.15};
}

/* ---------- 1.1.0: atmosphere inverses, off-standard days, airspeeds ---------- */
const KX = G0/R_AIR;   // g0/R
/* pressure altitude: the ISA altitude at which the standard pressure equals p (what an altimeter set to 1013.25 hPa reads) */
function pressureAltitude(p){
  p = +p; let h;
  if (p >= LAYERS[1].p0){ const L = LAYERS[0]; const T = L.T0*Math.pow(p/L.p0, -L.L/KX); h = (T - L.T0)/L.L; }
  else if (p >= LAYERS[2].p0){ const L = LAYERS[1]; h = L.h0 - (L.T0/KX)*Math.log(p/L.p0); }
  else { const L = LAYERS[2]; const T = L.T0*Math.pow(p/L.p0, -L.L/KX); h = L.h0 + (T - L.T0)/L.L; }
  return Math.max(H_MIN, Math.min(H_MAX, h));
}
/* density altitude: the ISA altitude whose standard density equals rho */
function densityAltitude(rho){
  rho = +rho; if (rho >= atmos(H_MIN).rho) return H_MIN; if (rho <= atmos(H_MAX).rho) return H_MAX;
  let lo = H_MIN, hi = H_MAX; for (let i = 0; i < 80; i++){ const m = (lo + hi)/2; if (atmos(m).rho > rho) lo = m; else hi = m; } return (lo + hi)/2;
}
/* actual conditions at pressure altitude hp on a day dT kelvin warmer (+) or colder (−) than standard */
function offStandard(hp, dT=0){
  const s = atmos(hp), T = s.T + dT, rho = s.p/(R_AIR*T);
  return {hp:s.h, p:s.p, T, dT, rho, a:Math.sqrt(GAMMA*R_AIR*T), sigma:rho/RHO0, densityAltitude:densityAltitude(rho), Tisa:s.T};
}
/* airspeeds: give one of eas, tas or mach (m/s or a pure number) with hp and dT; returns all three plus q.
   EAS here equals indicated airspeed for an ideal, error-free instrument at low Mach (compressibility ignored). */
function airspeed(o){
  const c = offStandard(o.hp || 0, o.dT || 0); let tas;
  if (o.tas !== undefined) tas = +o.tas; else if (o.eas !== undefined) tas = o.eas/Math.sqrt(c.sigma); else tas = o.mach*c.a;
  return {tas, eas:tas*Math.sqrt(c.sigma), mach:tas/c.a, q:0.5*c.rho*tas*tas, sigma:c.sigma, rho:c.rho, a:c.a, T:c.T, p:c.p, densityAltitude:c.densityAltitude};
}

/* ---------- aircraft: first-order sizing loop ----------
   m0 = payload + fixed + wing + kOther·m0 + fuel(m0)
   wing  = S · wingAreal · sqrt(AR/9)              (heavier per m² at higher aspect ratio)
   fuel  = m0 · (1 − exp(−R c /(V · L/D))) · (1 + reserve)   Breguet, cruise L/D at mid-cruise mass
   L/D   = CL/(CD0 + CL²/(π e AR)),  CL = W_mid/(q S)
   Units: masses kg, range km, V m/s, alt m, S m², tsfc per hour (kg of fuel per hour per kg of thrust), Vapp m/s. */
const AC_DEFAULTS = {payload:18000, fixed:1500, range:5000, V:230, alt:11000, S:125, AR:9.4, CD0:0.020, e:0.80, tsfc:0.55,
  kOther:0.43, wingAreal:45, reserve:0.06, CLmax:2.6, VappMax:72, CLcruiseMax:0.75};
function acSolve(s){
  const at = atmos(s.alt), q = 0.5*at.rho*s.V*s.V, k = 1/(Math.PI*s.e*s.AR), c = s.tsfc/3600, R = s.range*1000;
  const mWing = s.S*s.wingAreal*Math.sqrt(s.AR/9);
  const fixedMass = s.payload + s.fixed + mWing;
  let m0 = fixedMass/Math.max(0.05, 1 - s.kOther - 0.15), ffTrip = 0.15, CL = 0, LD = 0, it = 0, status = 'ok', denom = 1;
  for (it = 1; it <= 300; it++){
    const mMid = m0*(1 - 0.5*ffTrip);
    CL = mMid*G0/(q*s.S);
    LD = CL/(s.CD0 + k*CL*CL);
    ffTrip = 1 - Math.exp(-R*c/(s.V*LD));
    const ff = ffTrip*(1 + s.reserve);
    denom = 1 - s.kOther - ff;
    if (denom <= 0.01 || !isFinite(denom)){ status = 'noclose'; break; }
    const m1 = fixedMass/denom;
    if (!isFinite(m1) || m1 > 1e8){ status = 'noclose'; break; }
    const next = 0.4*m0 + 0.6*m1;
    if (Math.abs(next - m0) < 1e-12*m0){ m0 = next; break; }
    m0 = next;
  }
  if (it > 300) status = 'diverged';
  return {status, m0, CL, LD, ffTrip, mWing, q, k, at, it, denom};
}
function aircraft(spec){
  const s = Object.assign({}, AC_DEFAULTS, spec||{});
  const r = acSolve(s);
  const out = {model:'aircraft', spec:s, status:r.status, iterations:r.it, flags:[], atmos:r.at, q:r.q,
    LDmax: 0.5*Math.sqrt(Math.PI*s.e*s.AR/s.CD0), CLopt: Math.sqrt(s.CD0*Math.PI*s.e*s.AR), mWing:r.mWing};
  if (r.status !== 'ok'){
    const ffNeed = r.ffTrip*(1+s.reserve);
    out.flags.push({level:'bad', text: r.status === 'diverged' ? 'The sizing loop did not settle. Try a less extreme combination.' :
      `The design does not close: structure and systems take ${Math.round(s.kOther*100)}% of takeoff mass and the fuel for this range would take about ${Math.round(Math.min(ffNeed,0.99)*100)}%, leaving nothing for payload, wing and equipment. Shorten the range, improve L/D or fuel consumption, or lighten the structure.`});
    ['m0','mEmpty','mFuel','mFuelTrip','mOther','fracEmpty','fracFuel','fracPayload','growth','wingLoading','CL','LD','Vapp','fuelPerTkm'].forEach(k=>out[k]=NaN);
    return out;
  }
  const m0 = r.m0, mFuelTrip = m0*r.ffTrip, mFuel = mFuelTrip*(1+s.reserve), mOther = s.kOther*m0;
  const mEmpty = s.fixed + r.mWing + mOther;
  const mLand = m0 - mFuelTrip;
  const Vs = Math.sqrt(2*mLand*G0/(RHO0*s.S*s.CLmax));
  // growth factor: d m0 / d payload, by a 1 kg nudge
  const dP = Math.max(1, 1e-3*s.payload), r2 = acSolve(Object.assign({}, s, {payload:s.payload + dP}));
  Object.assign(out, {m0, mEmpty, mFuel, mFuelTrip, mOther, mLand, CL:r.CL, LD:r.LD,
    fracEmpty:mEmpty/m0, fracFuel:mFuel/m0, fracPayload:s.payload/m0, growth: r2.status==='ok' ? (r2.m0 - m0)/dP : NaN,
    wingLoading:m0/s.S, Vstall:Vs, Vapp:1.3*Vs, fuelPerTkm: mFuelTrip/((s.payload/1000)*s.range),
    breakdown:[['Payload', s.payload], ['Fixed equipment', s.fixed], ['Wing', r.mWing], ['Fuselage, engines, systems', mOther], ['Fuel', mFuel]]});
  if (r.CL > s.CLcruiseMax) out.flags.push({level:'warn', text:`Cruise lift coefficient ${r.CL.toFixed(2)} is above about ${s.CLcruiseMax}: the wing is too small for this weight and altitude and would be close to buffet. Add wing area or cruise lower.`});
  if (out.Vapp > s.VappMax) out.flags.push({level:'warn', text:`Approach speed ${out.Vapp.toFixed(0)} m/s (${(out.Vapp/0.514444).toFixed(0)} kt) is above the ${s.VappMax} m/s limit: runways get longer and landings harder. Add wing area or better flaps.`});
  if (r.CL < 0.6*out.CLopt) out.flags.push({level:'info', text:`The wing is large for this weight: cruise lift coefficient ${r.CL.toFixed(2)} is well below the best-L/D value ${out.CLopt.toFixed(2)}, so the aircraft carries wing it does not need in cruise.`});
  return out;
}

/* ---------- rockets ----------
   Stage structural ratio eps = m_structure/(m_structure + m_propellant). Stages listed bottom first.
   Δv_i = Isp·g0·ln(m0_i/mf_i). */
function rocket(spec){
  const s = JSON.parse(JSON.stringify(Object.assign({payload:1000, stages:[{mp:20000, eps:0.1, isp:300}]}, spec||{})));
  const st = s.stages.map(x=>Object.assign({}, x, {ms: x.eps/(1 - x.eps)*x.mp}));
  const rows = []; let above = s.payload;
  for (let i = st.length - 1; i >= 0; i--){
    const x = st[i]; const m0 = above + x.mp + x.ms, mf = above + x.ms; const ve = x.isp*G0;
    rows[i] = {stage:i+1, mp:x.mp, ms:x.ms, eps:x.eps, isp:x.isp, ve, m0, mf, ratio:m0/mf, dv: ve*Math.log(m0/mf), mAbove:above};
    above = m0;
  }
  const dv = rows.reduce((a,r)=>a + r.dv, 0);
  return {model:'rocket', spec:s, stages:rows, dv, m0:above, fracPayload:s.payload/above,
    fracProp: st.reduce((a,x)=>a+x.mp,0)/above, fracStruct: st.reduce((a,x)=>a+x.ms,0)/above, flags:[],
    breakdown:[['Payload', s.payload]].concat(rows.slice().reverse().flatMap(r=>[[`Stage ${r.stage} structure`, r.ms], [`Stage ${r.stage} propellant`, r.mp]]))};
}
/* size n stages for a payload and a Δv target, equal Δv split (illustrative, not the optimum split).
   Per stage (top first): R = exp(dv_i/ve), payload ratio = (1/R − eps)/(1 − eps) must be > 0. */
function rocketSize(spec){
  const s = Object.assign({payload:1000, dv:9400, n:2, eps:0.08, isp:320}, spec||{});
  const eps = Array.isArray(s.eps) ? s.eps : Array(s.n).fill(s.eps), isp = Array.isArray(s.isp) ? s.isp : Array(s.n).fill(s.isp);
  const dvi = s.dv/s.n; let above = s.payload; const rows = [];
  for (let i = s.n - 1; i >= 0; i--){
    const ve = isp[i]*G0, R = Math.exp(dvi/ve), pr = (1/R - eps[i])/(1 - eps[i]);
    if (!(pr > 1e-6)){ return {model:'rocketSize', spec:s, status:'noclose', failStage:i+1, m0:NaN, growth:NaN, stages:rows,
      flags:[{level:'bad', text:`Stage ${i+1} cannot deliver ${(dvi/1000).toFixed(2)} km/s: it would need a mass ratio of ${R.toFixed(1)}, but with ${Math.round(eps[i]*100)}% structure the best possible is ${(1/eps[i]).toFixed(1)}, even with no payload. Add a stage, raise Isp, or lighten the structure.`}]}; }
    const m0 = above/pr, stageMass = m0 - above;
    rows[i] = {stage:i+1, dv:dvi, ratio:R, payloadRatio:pr, m0, mp:(1-eps[i])*stageMass, ms:eps[i]*stageMass, mAbove:above};
    above = m0;
  }
  return {model:'rocketSize', spec:s, status:'ok', stages:rows, m0:above, growth:above/s.payload, fracPayload:s.payload/above, flags:[]};
}

/* ---------- ripple: nudge one input, report every output's percentage change ---------- */
const OUTPUTS = {
  aircraft:[['m0','Takeoff mass','kg'],['mEmpty','Empty mass','kg'],['mFuel','Fuel mass','kg'],['LD','Cruise L/D',''],['CL','Cruise C_L',''],['wingLoading','Wing loading','kg/m²'],['Vapp','Approach speed','m/s'],['growth','Growth factor','kg/kg']],
  rocket:[['m0','Liftoff mass','kg'],['dv','Total Δv','m/s'],['fracPayload','Payload fraction','']]
};
function getPath(o, path){ return path.split('.').reduce((a,k)=>a==null?undefined:a[k], o); }
function setPath(o, path, v){ const ks = path.split('.'); const last = ks.pop(); const t = ks.reduce((a,k)=>a[k], o); t[last] = v; }
function ripple(model, spec, key, pct){
  const f = typeof model === 'function' ? model : {aircraft, rocket}[model];
  const name = typeof model === 'string' ? model : (f === rocket ? 'rocket' : 'aircraft');
  const base = f(spec); const s2 = JSON.parse(JSON.stringify(spec)); const v = getPath(s2, key);
  setPath(s2, key, v*(1 + pct/100)); const pert = f(s2);
  return {base, pert, rows:(OUTPUTS[name]||[]).map(([k,label,unit])=>({key:k, label, unit, base:base[k], pert:pert[k], pct: 100*(pert[k]/base[k] - 1)}))};
}

/* ---------- presets (illustrative, tuned to land near real vehicles of each class) ---------- */
const PRESETS = {
  aircraft:{
    narrowbody:{label:'Single-aisle airliner', spec:{payload:18000, fixed:1500, range:5000, V:230, alt:11000, S:125, AR:9.4, CD0:0.020, e:0.80, tsfc:0.55, kOther:0.43, wingAreal:45}},
    widebody:{label:'Long-haul twin', spec:{payload:40000, fixed:4000, range:13000, V:250, alt:11000, S:430, AR:9.6, CD0:0.018, e:0.82, tsfc:0.52, kOther:0.38, wingAreal:58, VappMax:75}},
    bizjet:{label:'Business jet', spec:{payload:1200, fixed:600, range:6000, V:240, alt:13000, S:38, AR:8.0, CD0:0.022, e:0.80, tsfc:0.60, kOther:0.45, wingAreal:32, VappMax:65}},
    longwing:{label:'Long-wing concept', spec:{payload:18000, fixed:1500, range:5000, V:220, alt:11000, S:125, AR:16, CD0:0.020, e:0.82, tsfc:0.55, kOther:0.43, wingAreal:45}}
  },
  glider:{
    balsa:{label:'Hand-launched balsa glider', spec:{m:0.012, b:0.40, c:0.07, e:0.75, tc:0.03, CDx:0.014, CLmax:0.9, h:2}},
    foam:{label:'Foam glider, 80 cm span', spec:{m:0.060, b:0.80, c:0.13, e:0.80, tc:0.06, CDx:0.012, CLmax:1.0, h:2}},
    dart:{label:'Paper dart', spec:{m:0.005, b:0.12, c:0.14, e:0.60, tc:0.02, CDx:0.030, CLmax:0.7, h:2}},
    sailplane:{label:'18 m sailplane', spec:{m:450, b:18, c:0.61, e:0.90, tc:0.15, CDx:0.002, CLmax:1.4, h:1000}}
  },
  rocket:{
    medium:{label:'Two-stage medium launcher', spec:{payload:15000, stages:[{mp:400000, eps:0.06, isp:300},{mp:100000, eps:0.08, isp:345}]}},
    single:{label:'Same propellant, one stage', spec:{payload:15000, stages:[{mp:500000, eps:0.06, isp:310}]}},
    three:{label:'Three-stage', spec:{payload:15000, stages:[{mp:320000, eps:0.06, isp:300},{mp:120000, eps:0.08, isp:340},{mp:30000, eps:0.10, isp:350}]}},
    sounding:{label:'Sounding rocket', spec:{payload:50, stages:[{mp:300, eps:0.25, isp:230}]}}
  }
};

/* ---------- 1.2.0: lift, drag and gliders (AE 100 Unit 3, project glider track) ----------
   Units: angles in degrees, lengths m, mass kg, speeds m/s. All coefficients are illustrative first-order values. */
/* Sutherland's law for the viscosity of air, Pa·s */
function viscosity(T){ return 1.458e-6*Math.pow(T, 1.5)/(T + 110.4); }
/* Reynolds number of a body of length L at speed V, at pressure altitude h on a day dT off standard */
function reynolds(o){
  const c = offStandard(o.h || 0, o.dT || 0), mu = viscosity(c.T), rho = o.rho || c.rho;
  return {Re: rho*o.V*o.L/mu, mu, nu: mu/rho, rho, T:c.T};
}
/* flat-plate skin-friction coefficient (one side). Laminar (Blasius) below Re 5×10⁵; above it the
   Prandtl–Schlichting transitional form 0.074/Re^0.2 − 1742/Re, which meets the laminar value at 5×10⁵. */
const RE_TR = 5e5;
const cfLam = Re => 1.328/Math.sqrt(Re), cfTurb = Re => 0.074/Math.pow(Re, 0.2);
function skinFriction(Re){ return Re <= RE_TR ? cfLam(Re) : cfTurb(Re) - 1742/Re; }
/* wing section form factor from thickness ratio (Hoerner) */
const formFactor = tc => 1 + 2*tc + 60*Math.pow(tc, 4);

/* lift curve of a finite wing. a0: section lift slope per degree; alpha0: zero-lift angle (deg);
   flaps: trailing-edge flaps shift alpha0 by −10° and add 0.7 to CLmax; slats add 0.4 to CLmax with no shift.
   Linear to within 2° of the stall, a quadratic round-over to the peak, then a fall to about 65% of CLmax. */
const LC_DEFAULTS = {a0:0.108, AR:9.4, e:0.8, alpha0:-2, CLmax:1.5, flaps:false, slats:false, CD0:0.020, dCD0flap:0.045, dCD0slat:0.006};
function liftCurve(spec){
  const s = Object.assign({}, LC_DEFAULTS, spec||{});
  const a = s.a0/(1 + 57.2958*s.a0/(Math.PI*s.e*s.AR));
  const alpha0 = s.alpha0 + (s.flaps ? -10 : 0);
  const CLmax = s.CLmax + (s.flaps ? 0.7 : 0) + (s.slats ? 0.4 : 0);
  const W = 2, aLin = alpha0 + CLmax/a, aPeak = aLin + W;
  const CL = al => al <= aLin - W ? a*(al - alpha0)
    : al <= aPeak ? CLmax - a*(aPeak - al)*(aPeak - al)/(4*W)
    : CLmax*(0.65 + 0.35*Math.exp(-(al - aPeak)/3));
  const k = 1/(Math.PI*s.e*s.AR), CD0 = s.CD0 + (s.flaps ? s.dCD0flap : 0) + (s.slats ? s.dCD0slat : 0);
  const CD = al => { const c = CL(al); return CD0 + k*c*c + (al > aPeak ? 0.04*(al - aPeak) : 0); };   // separated flow after the stall: drag climbs steeply
  return {spec:s, a, a0:s.a0, alpha0, CLmax, alphaStall:aPeak, k, CD0, CL, CD,
    LDmax: 0.5/Math.sqrt(k*CD0), CLstar: Math.sqrt(CD0/k)};
}
/* parabolic drag polar */
function polar(o){
  const k = o.k !== undefined ? o.k : 1/(Math.PI*o.e*o.AR), CD0 = o.CD0;
  return {k, CD0, CD: CL => CD0 + k*CL*CL, LD: CL => CL/(CD0 + k*CL*CL),
    CLstar: Math.sqrt(CD0/k), LDmax: 0.5/Math.sqrt(k*CD0), CLminSink: Math.sqrt(3*CD0/k)};
}

/* ---------- glider in steady gliding flight ----------
   The wing's profile drag comes from skin friction at its own Reynolds number, so CD0 changes with speed. */
const GL_DEFAULTS = {m:0.012, b:0.40, c:0.07, e:0.75, tc:0.03, CDx:0.014, CLmax:0.9, h:2, wind:0, alt:0, dT:0, CLtrim:null};
function gliderAt(s, env, CL){
  let cg = 1, V = 0, Re = 0, CD0 = 0, CD = 0, g = 0;
  for (let i = 0; i < 30; i++){
    V = Math.sqrt(2*env.W*cg/(env.rho*env.S*CL)); Re = env.rho*V*s.c/env.mu;
    CD0 = 2*skinFriction(Re)*formFactor(s.tc) + s.CDx; CD = CD0 + env.k*CL*CL;
    g = Math.atan(CD/CL); const cn = Math.cos(g); if (Math.abs(cn - cg) < 1e-15) { cg = cn; break; } cg = cn;
  }
  const sink = V*Math.sin(g), hz = V*Math.cos(g);
  return {CL, V, Re, CD0, CD, LD:CL/CD, gamma:g*180/Math.PI, sink, hz};
}
function golden(f, a, b, maximize){ const r = (Math.sqrt(5) - 1)/2; let c = b - r*(b - a), d = a + r*(b - a);
  const F = x => maximize ? -f(x) : f(x); let fc = F(c), fd = F(d);
  for (let i = 0; i < 90; i++){ if (fc < fd){ b = d; d = c; fd = fc; c = b - r*(b - a); fc = F(c); } else { a = c; c = d; fc = fd; d = a + r*(b - a); fd = F(d); } }
  return (a + b)/2; }
function glider(spec){
  const s = Object.assign({}, GL_DEFAULTS, spec||{});
  const S = s.b*s.c, AR = s.b/s.c, W = s.m*G0, env0 = offStandard(s.alt, s.dT);
  const env = {S, W, rho:env0.rho, mu:viscosity(env0.T), k:1/(Math.PI*s.e*AR)};
  const lo = 0.05, hi = s.CLmax;
  const best = gliderAt(s, env, golden(CL => gliderAt(s, env, CL).LD, lo, hi, true));
  const minSink = gliderAt(s, env, golden(CL => gliderAt(s, env, CL).sink, lo, hi, false));
  const stall = gliderAt(s, env, s.CLmax);
  const flags = [];
  let fly = best, mode = 'best';
  if (s.CLtrim !== null && s.CLtrim !== undefined){
    if (s.CLtrim >= s.CLmax){ fly = stall; mode = 'stall'; flags.push({level:'bad', text:`Trimmed to C_L ${(+s.CLtrim).toFixed(2)}, at or above the wing's C_L,max of ${s.CLmax}: the glider stalls, pitches down and recovers repeatedly (it "porpoises"). Move the balance point forward or reduce up-elevator.`}); }
    else { fly = gliderAt(s, env, s.CLtrim); mode = 'trim'; }
  }
  if (best.CL > 0.98*s.CLmax) flags.push({level:'warn', text:`The best-L/D lift coefficient is at the stall limit: drag is mostly profile drag, so the glider would like to fly slower than its wing allows. A lighter or larger wing helps.`});
  const t = s.h/fly.sink, dist = Math.max(0, (fly.hz - s.wind)*t);
  if (s.wind > 0 && fly.hz - s.wind <= 0) flags.push({level:'bad', text:`The headwind (${s.wind} m/s) is as fast as the glider's horizontal speed: it makes no progress over the ground.`});
  if (best.Re < 3e4) flags.push({level:'info', text:`Reynolds number ${Math.round(best.Re).toLocaleString('en-US')} at best glide. Below about 30,000 the boundary layer separates easily, so real drag is usually higher than this smooth-flow model predicts: treat the glide ratio as an upper bound and let your flights decide.`});
  if (minSink.CL > 0.98*s.CLmax) minSink.atStall = true;
  /* speed polar: sink against speed, from the stall to C_L = 0.08 */
  const curve = []; for (let i = 0; i <= 80; i++){ const CL = s.CLmax*Math.pow(0.08/s.CLmax, i/80); const p = gliderAt(s, env, CL); curve.push([p.V, p.sink, CL]); }
  return {model:'glider', spec:s, S, AR, W, wingLoading:s.m/S, rho:env.rho, k:env.k, best, minSink, stall, fly, mode,
    time:t, distance:dist, stillDistance:s.h*fly.LD, curve, flags,
    CLstarAnalytic: Math.sqrt(best.CD0/env.k), LDmaxAnalytic: 0.5/Math.sqrt(env.k*best.CD0)};
}

/* ---------- 1.3.0: aircraft performance (AE 100 Unit 4; AE 331) ----------
   Parabolic polar C_D = C_D0 + k C_L², k = 1/(π e AR). Jet thrust available T = T0·σ·(1 − 0.45M), an illustrative
   first-order lapse fitted so the sandbox airliner's ceiling (about 11.5 km at 67 t) and cruise thrust margin land
   near real single-aisle values. Propeller power available P = η·P0·(1.132σ − 0.132), the Gagg–Ferrar fit for a normally aspirated piston engine. Masses kg, speeds m/s, thrust N, power W. */
const perf = (() => {
  const g = 9.80665;
  const k = a => 1/(Math.PI*a.e*a.AR);
  const at = h => atmos(Math.max(0, Math.min(20000, h)));
  function lapse(a, h, V){ const s = at(h); return a.kind === 'prop' ? Math.max(0, 1.132*s.sigma - 0.132) : s.sigma*Math.max(0, 1 - 0.45*V/s.a); }
  function Tav(a, h, V){ const s = at(h); return a.kind === 'prop' ? a.eta*a.P0*lapse(a, h, V)/Math.max(V, 1) : a.T0*lapse(a, h, V); }
  function Pav(a, h, V){ return a.kind === 'prop' ? a.eta*a.P0*lapse(a, h, V) : Tav(a, h, V)*V; }
  const capV = (a, h) => a.MCap ? a.Vcap*at(h).a : a.Vcap;
  function drag(a, m, h, V){ const s = at(h), q = 0.5*s.rho*V*V, W = m*g, CL = W/(q*a.S), kk = k(a);
    const Dp = q*a.S*a.CD0, Di = q*a.S*kk*CL*CL; return {q, CL, Dp, Di, D:Dp + Di, P:(Dp + Di)*V, LD:CL/(a.CD0 + kk*CL*CL)}; }
  function speeds(a, m, h){
    const s = at(h), W = m*g, kk = k(a), Vmd = Math.sqrt(2*W/(s.rho*a.S))*Math.pow(kk/a.CD0, 0.25);
    const LDmax = 0.5/Math.sqrt(kk*a.CD0), Vs = Math.sqrt(2*W/(s.rho*a.S*a.CLmax));
    return {Vmd, Vmp:Vmd/Math.pow(3, 0.25), Vbr:Vmd*Math.pow(3, 0.25), Dmin:W/LDmax, LDmax, Vs, CLstar:Math.sqrt(a.CD0/kk), Pmin:drag(a, m, h, Vmd/Math.pow(3, 0.25)).P};
  }
  /* fastest level speed: largest V with T ≥ D, searched up to the speed cap */
  function vmax(a, m, h){ const sp = speeds(a, m, h), top = capV(a, h); let lo = null;
    for (let V = top; V >= sp.Vs; V -= 0.5){ if (Tav(a, h, V) >= drag(a, m, h, V).D){ lo = V; break; } }
    if (lo === null) return NaN; let A = lo, B = Math.min(top, lo + 0.5); if (Tav(a, h, B) >= drag(a, m, h, B).D) return B;
    for (let i = 0; i < 40; i++){ const c = (A + B)/2; if (Tav(a, h, c) >= drag(a, m, h, c).D) A = c; else B = c; } return A; }
  /* best rate of climb over speeds from 1.2 Vs to the cap */
  function climb(a, m, h){ const sp = speeds(a, m, h), W = m*g, lo = 1.2*sp.Vs, hi = capV(a, h); let best = {RC:-Infinity, V:NaN}, bestG = {G:-Infinity, V:NaN};
    for (let i = 0; i <= 400; i++){ const V = lo + (hi - lo)*i/400; if (V <= 0) continue; const ex = Pav(a, h, V) - drag(a, m, h, V).P; const RC = ex/W, G = ex/(W*V);
      if (RC > best.RC) best = {RC, V}; if (G > bestG.G) bestG = {G, V}; }
    return {RC:best.RC, Vy:best.V, G:bestG.G, Vx:bestG.V}; }
  function ceiling(a, m, rcMin){ if (climb(a, m, 0).RC < rcMin) return 0;
    let lo = 0, hi = 20000; if (climb(a, m, hi).RC >= rcMin) return Infinity;
    for (let i = 0; i < 40; i++){ const c = (lo + hi)/2; if (climb(a, m, c).RC >= rcMin) lo = c; else hi = c; } return lo; }
  return {g, k, at, capV, lapse, Tav, Pav, drag, speeds, vmax, climb, ceiling};
})();

/* aircraft for the performance models (illustrative; the airliner is the narrowbody sizing preset at 67.3 t, with T/W 0.318) */
const PERF_PRESETS = {
  airliner:{label:'Single-aisle airliner', kind:'jet', S:125, AR:9.4, e:0.80, CD0:0.020, CLmax:1.5, T0:210000, m:67300, mMin:45000, mMax:72000, h:11000, Vcap:0.82, MCap:true},
  bizjet:{label:'Business jet', kind:'jet', S:38, AR:8.5, e:0.80, CD0:0.020, CLmax:1.4, T0:70000, m:18000, mMin:12000, mMax:20000, h:12000, Vcap:0.85, MCap:true},
  light:{label:'Light aircraft (propeller)', kind:'prop', S:16.2, AR:7.4, e:0.75, CD0:0.032, CLmax:1.6, P0:119000, eta:0.70, m:1100, mMin:750, mMax:1160, h:1500, Vcap:90, MCap:false}
};

/* ---------- 1.3.0: mission fuel and payload–range (Breguet with fixed segment fractions) ----------
   Takeoff mass W0 → start, taxi and takeoff ×0.990 → climb ×0.985 → cruise exp(−R c/(V·L/D)) → descent and landing ×0.995.
   Reserves are carried to the landing: contingency (a share of trip fuel), an alternate leg flown at cruise conditions,
   and a final reserve hold flown at the best L/D (international policy) or 45 min at cruise consumption (US domestic). */
const mission = (() => {
  const g = 9.80665, FTO = 0.990, FCL = 0.985, FLD = 0.995;
  function cruiseRatio(a, R){ return Math.exp(-R*1000*(a.tsfc/3600)/(a.V*a.LD)); }      // W_end/W_start for R km
  function holdRatio(a, min, LD){ return Math.exp(-(min/60)*a.tsfc/LD); }
  /* fuel needed at the landing beyond the zero-fuel mass, and the mission from takeoff */
  function plan(a, payload, R, pol){
    const p = Object.assign({cont:0.05, alt:370, hold:30, holdLD:'max'}, pol||{});
    const ZFW = a.OEW + payload;
    const LDh = p.holdLD === 'max' ? a.LDmax : a.LD;
    const mHoldStart = ZFW/holdRatio(a, p.hold, LDh), fHold = mHoldStart - ZFW;
    const altRatio = FCL*cruiseRatio(a, p.alt)*FLD;      // go-around and climb, short cruise, landing
    const mAltStart = mHoldStart/altRatio, fAlt = mAltStart - mHoldStart;
    const Pi = FTO*FCL*cruiseRatio(a, R)*FLD;                      // W_land/W0 for the trip
    const A = mAltStart;                                           // landing mass without contingency
    const mLand = A/(1 - p.cont*(1/Pi - 1)), fTrip = mLand*(1/Pi - 1), fCont = p.cont*fTrip;
    const W0 = mLand/Pi;
    const seg = [['Start, taxi and takeoff', W0*(1 - FTO)], ['Climb', W0*FTO*(1 - FCL)], ['Cruise', W0*FTO*FCL*(1 - cruiseRatio(a, R))], ['Descent and landing', W0*FTO*FCL*cruiseRatio(a, R)*(1 - FLD)]];
    return {ZFW, W0, mLand, fTrip, fCont, fAlt, fHold, fRes:fCont + fAlt + fHold, fuel:W0 - ZFW, seg, Pi, ok: W0 <= a.MTOW + 1e-6 && W0 - ZFW <= a.fuelCap + 1e-6 && payload <= a.payMax + 1e-6};
  }
  /* longest range for a payload within MTOW and fuel capacity */
  function maxRange(a, payload, pol){
    const W0lim = Math.min(a.MTOW, a.OEW + payload + a.fuelCap);
    if (plan(a, payload, 0, pol).W0 > W0lim) return {R:NaN, W0lim};
    let lo = 0, hi = 30000; for (let i = 0; i < 60; i++){ const c = (lo + hi)/2; if (plan(a, payload, c, pol).W0 <= W0lim) lo = c; else hi = c; }
    return {R:lo, W0lim, limit: a.MTOW <= a.OEW + payload + a.fuelCap ? 'mtow' : 'fuel'};
  }
  function corners(a, pol){
    const A = {P:a.payMax, R:0};
    const B = {P:a.payMax, R:maxRange(a, a.payMax, pol).R};
    const pC = Math.max(0, Math.min(a.payMax, a.MTOW - a.OEW - a.fuelCap));
    const C = {P:pC, R:maxRange(a, pC, pol).R};
    const D = {P:0, R:maxRange(a, 0, pol).R};
    return {A, B, C, D};
  }
  return {FTO, FCL, FLD, cruiseRatio, holdRatio, plan, maxRange, corners};
})();
/* illustrative aircraft for the mission model; the single-aisle is the narrowbody sizing preset, the regional jet the one sized in AE 100 Unit 4 */
const MISSION_PRESETS = {
  narrow:{label:'Single-aisle airliner', OEW:36200, payMax:20000, MTOW:72000, fuelCap:18500, V:230, LD:16.3, LDmax:17.2, tsfc:0.55, pax:180},
  wide:{label:'Long-haul twin', OEW:135000, payMax:50000, MTOW:290000, fuelCap:110000, V:250, LD:18.5, LDmax:19.5, tsfc:0.52, pax:330},
  regional:{label:'Regional jet, 76 seats', OEW:22200, payMax:9000, MTOW:40000, fuelCap:11000, V:230, LD:13.9, LDmax:16.0, tsfc:0.60, pax:76}
};

/* ---------- 1.3.0: constraint diagram: thrust-to-weight against wing loading (W/S in kg/m², T/W static sea-level) ----------
   approach: (W/S)_max = ρ0 (V_app/1.3)² C_L,max,L /(2g) / (m_land/m_0)
   ground roll: T/W ≥ 1.44 (W/S) /(ρ C_L,max,TO s_g)                (lift-off at 1.2 V_s, friction and drag neglected; ρ at the runway)
   cruise: T/W ≥ (β/α)[q C_D0 /(βgW/S) + k βgW/S /q]                 (β cruise mass fraction, α thrust lapse at cruise)
   engine-out climb: T/W ≥ (N/(N−1)) (G + C_D/C_L)/λ_V2               (at V2 = 1.2 V_s,TO; λ_V2 lapse at V2) */
const constraint = (() => {
  const g = 9.80665, RHO0 = 1.225;
  function lines(c){
    const s = atmos(c.alt), V = c.M*s.a, q = 0.5*s.rho*V*V, alpha = s.sigma*(1 - 0.45*c.M), k = 1/(Math.PI*c.e*c.AR), beta = c.beta || 0.97;
    const rwy = atmos(c.hRwy || 0);
    const wsLand = RHO0*Math.pow(c.Vapp/1.3, 2)*c.CLL/(2*g)/c.mLand;
    const roll = ws => 1.44*ws/(rwy.rho*c.CLTO*c.sg);
    const cruise = ws => (beta/alpha)*(q*c.CD0/(beta*g*ws) + k*beta*g*ws/q);
    const CL2 = c.CLTO/1.44, CD2 = c.CD0 + c.dCD0TO + k*CL2*CL2, V2 = 1.2*Math.sqrt(2*g*400/(RHO0*c.CLTO)), N = c.N || 2;
    const climbTW = ws => { const v2 = 1.2*Math.sqrt(2*g*ws/(RHO0*c.CLTO)), lam = 1 - 0.45*v2/340.29; return (N/(N - 1))*(c.G + CD2/CL2)/lam; };
    return {wsLand, roll, cruise, climbTW, q, alpha, k, V, CL2, CD2, beta};
  }
  function check(c, ws, tw){ const L = lines(c); const r = [
      ['Approach speed', ws <= L.wsLand, `W/S ≤ ${L.wsLand.toFixed(0)}`],
      ['Takeoff ground roll', tw >= L.roll(ws), `T/W ≥ ${L.roll(ws).toFixed(3)}`],
      ['Cruise thrust', tw >= L.cruise(ws), `T/W ≥ ${L.cruise(ws).toFixed(3)}`],
      ['Engine-out climb', tw >= L.climbTW(ws), `T/W ≥ ${L.climbTW(ws).toFixed(3)}`]];
    return r; }
  return {lines, check};
})();
const CONSTRAINT_PRESETS = {
  airliner:{label:'Single-aisle airliner', Vapp:72, CLL:2.6, mLand:0.82, CLTO:2.2, sg:1000, hRwy:0, alt:11000, M:0.78, CD0:0.020, AR:9.4, e:0.80, dCD0TO:0.025, G:0.024, N:2, ws:539, tw:0.318},
  regional:{label:'Regional jet, 76 seats', Vapp:66, CLL:2.4, mLand:0.85, CLTO:2.0, sg:900, hRwy:0, alt:11000, M:0.78, CD0:0.022, AR:9.0, e:0.80, dCD0TO:0.025, G:0.024, N:2, ws:450, tw:0.35},
  bizjet:{label:'Business jet', Vapp:62, CLL:2.2, mLand:0.80, CLTO:1.9, sg:900, hRwy:0, alt:12000, M:0.80, CD0:0.020, AR:8.5, e:0.80, dCD0TO:0.020, G:0.024, N:2, ws:380, tw:0.42}
};

PRESETS.perf = PERF_PRESETS; PRESETS.mission = MISSION_PRESETS; PRESETS.constraint = CONSTRAINT_PRESETS;

/* ---------- 1.4.0: water rocket (AE 100 Unit 5, project water-rocket track) ----------
   A bottle partly filled with water and pressurized with air, flown straight up from rest.
   Phase 1, water: the air expands adiabatically, p·V_air^γ = const, and drives the water out of the nozzle.
     Quasi-steady Bernoulli exit speed u = √(2(p − p_a)/ρ_w), mass flow ṁ = C·ρ_w·A·u, thrust T = ṁu = 2C·A(p − p_a).
   Phase 2, air: whatever pressure is left blows the air out, choked (sonic) above p/p_a = 1.893, isentropic in the bottle.
   Phase 3, coast: gravity and drag, D = ½ρV²C_D·πd²/4, to apogee and back to the ground (nose first, no parachute).
   Neglected (each named in the course text): unsteady and hydrostatic terms in the bottle, a launch tube, heat exchange
   with the bottle wall. Water still in the bottle when the pressure runs out stays aboard as dead mass.
   Units SI: volumes m³, pressure Pa (gauge, above the field's ambient), lengths m, masses kg. */
const WR_DEFAULTS = {Vb:0.002, Vw:0.0007, pg:5e5, dn:0.021, md:0.120, D:0.105, CD:0.40, Cn:1.0, gam:1.4, rhow:998, alt:0, dT:0, g:G0, dt:1e-4, dtCoast:1e-3, descend:true};
const CHOKE = Math.pow((1.4 + 1)/2, 1.4/0.4);   // 1.8929 for air
function waterRocket(spec){
  const s = Object.assign({}, WR_DEFAULTS, spec || {});
  const env = offStandard(s.alt, s.dT), pa = env.p, Tamb = env.T, rhoA = env.rho, g = s.g, gm = s.gam;
  const A = Math.PI*s.dn*s.dn/4, Ab = Math.PI*s.D*s.D/4, kD = 0.5*rhoA*s.CD*Ab;
  const Vw0 = Math.max(0, Math.min(s.Vw, s.Vb*0.999)), Va0 = s.Vb - Vw0, p0 = pa + Math.max(0, s.pg);
  const mw0 = s.rhow*Vw0, ma0 = p0*Va0/(R_AIR*Tamb), m0 = s.md + mw0 + ma0;
  const flags = [];
  const waterT = Va => { const p = p0*Math.pow(Va0/Va, gm), dp = Math.max(0, p - pa), u = Math.sqrt(2*dp/s.rhow), md = s.Cn*s.rhow*A*u; return {p, u, mdot:md, T:md*u}; };
  let air = null;   // bottle state when the water runs out: {p1, rho1}
  const airT = ma => {
    const rho = ma/s.Vb, p = air.p1*Math.pow(rho/air.rho1, gm), Tg = p/(rho*R_AIR);
    if (!(ma > 0) || p <= pa*(1 + 1e-9)) return {p, Tg, mdot:0, T:0, u:0};
    if (p/pa >= CHOKE){ const te = Tg*2/(gm + 1), pe = p*Math.pow(2/(gm + 1), gm/(gm - 1)), ue = Math.sqrt(gm*R_AIR*te), md = s.Cn*pe/(R_AIR*te)*ue*A;
      return {p, Tg, mdot:md, u:ue, T:md*ue + s.Cn*(pe - pa)*A, choked:true}; }
    const Me2 = 2/(gm - 1)*(Math.pow(p/pa, (gm - 1)/gm) - 1), te = Tg/(1 + (gm - 1)/2*Me2), ue = Math.sqrt(Me2*gm*R_AIR*te), md = s.Cn*pa/(R_AIR*te)*ue*A;
    return {p, Tg, mdot:md, u:ue, T:md*ue, choked:false};
  };
  /* state y = [h, v, mw, Va, ma, ∫T/m dt, ∫g dt, ∫D/m dt, ∫T dt]: the last four are the Δv budget and the impulse */
  function deriv(y, phase){
    const v = y[1], m = s.md + y[2] + y[4];
    let T = 0, dmw = 0, dVa = 0, dma = 0;
    if (phase === 'water'){ const w = waterT(y[3]); T = w.T; dmw = -w.mdot; dVa = w.mdot/s.rhow; }
    else if (phase === 'air'){ const a = airT(y[4]); T = a.T; dma = -a.mdot; }
    const D = kD*v*v, sgn = v >= 0 ? 1 : -1;
    const onPad = y[0] <= 0 && v <= 0 && T/m <= g;
    const acc = onPad ? 0 : (T - sgn*D)/m - g;
    return [v, acc, dmw, dVa, dma, onPad ? 0 : T/m, onPad ? 0 : g, onPad ? 0 : sgn*D/m, T];
  }
  function rk4(y, dt, ph){
    const a = deriv(y, ph), b = deriv(y.map((x,i)=>x + dt/2*a[i]), ph), c = deriv(y.map((x,i)=>x + dt/2*b[i]), ph), d = deriv(y.map((x,i)=>x + dt*c[i]), ph);
    return y.map((x,i)=>x + dt/6*(a[i] + 2*b[i] + 2*c[i] + d[i]));
  }
  /* step until stop(y) turns true, landing the last step on the event by bisection */
  function run(y, t, ph, dt0, grow, dtMax, stop, every){
    let dt = dt0, n = 0;
    while (n++ < 3e6){
      if (stop(y)) return [y, t];
      const y2 = rk4(y, dt, ph);
      if (stop(y2)){ let lo = 0, hi = dt; for (let i = 0; i < 60; i++){ const md = (lo + hi)/2; if (stop(rk4(y, md, ph))) hi = md; else lo = md; }
        const yy = rk4(y, hi, ph); rec(yy, t + hi, ph); return [yy, t + hi]; }
      y = y2; t += dt; if (n % every === 0) rec(y, t, ph);
      dt = Math.min(dt*grow, dtMax);
    }
    return [y, t];
  }
  const curve = []; let maxAcc = 0, maxT = 0;
  function rec(y, t, ph){ const d = deriv(y, ph); curve.push([t, y[0], y[1], d[8]]); if (d[1] > maxAcc) maxAcc = d[1]; if (d[8] > maxT) maxT = d[8]; }
  const T0 = mw0 > 0 ? 2*s.Cn*A*(p0 - pa) : NaN, W0 = m0*g;
  const out = {model:'waterRocket', spec:s, pa, Tamb, rhoAir:rhoA, A, Ab, p0, m0, mw0, ma0, Va0, W0, flags};
  let y = [0, 0, mw0, Va0, ma0, 0, 0, 0, 0], t = 0, ph = mw0 > 0 ? 'water' : 'air';
  if (ph === 'air') air = {p1:p0, rho1:ma0/s.Vb};
  const Tstart = ph === 'water' ? T0 : airT(ma0).T;
  Object.assign(out, {T0:Tstart, TW0:Tstart/W0, a0:Tstart/m0 - g});
  if (!(Tstart > W0)){ out.status = 'noliftoff'; out.apogee = 0; out.curve = [[0,0,0,Tstart]];
    flags.push({level:'bad', text:`The starting thrust, ${sig(Tstart,3)} N, is no more than the weight, ${sig(W0,3)} N: the rocket stays on the pad. Raise the pressure, widen the nozzle or lighten the rocket.`}); return out; }
  rec(y, 0, ph);
  const ev = {};
  if (ph === 'water'){
    [y, t] = run(y, t, 'water', s.dt, 1, s.dt, yy => yy[3] >= s.Vb*(1 - 1e-12) || p0*Math.pow(Va0/yy[3], gm) <= pa*(1 + 1e-9), 5);
    const pEnd = p0*Math.pow(Va0/Math.min(y[3], s.Vb), gm);
    ev.water = {t, h:y[0], v:y[1], p:pEnd, J:y[8], left:0};
    if (y[3] < s.Vb*(1 - 1e-9)){
      const left = Math.max(0, s.rhow*(s.Vb - y[3])); ev.water.left = left; y[2] = left;
      flags.push({level:'warn', text:`The air pressure falls to ambient with ${Math.round(left/s.rhow*1e6)} mL of water still in the bottle (${Math.round(100*left/mw0)}% of the fill): too much water for this pressure. That water rides along as dead weight. Use less water or more pressure.`});
      ph = 'coast';
    } else { y[2] = 0; y[3] = s.Vb; air = {p1:pEnd, rho1:y[4]/s.Vb}; ph = 'air'; }
  }
  if (ph === 'air'){
    const t0 = t, J0 = y[8];
    if (airT(y[4]).mdot > 0) [y, t] = run(y, t, 'air', 1e-6, 1.03, 2e-4, yy => airT(yy[4]).mdot <= 0, 10);
    ev.air = {t, h:y[0], v:y[1], dt:t - t0, J:y[8] - J0, m:y[4]};
    ph = 'coast';
  }
  const bo = {t, h:y[0], v:y[1], m:s.md + y[2] + y[4], ideal:y[5], grav:y[6], drag:y[7], J:y[8]};
  let apo;
  if (bo.v <= 0) apo = {t, h:y[0]};
  else { [y, t] = run(y, t, 'coast', s.dtCoast, 1, s.dtCoast, yy => yy[1] <= 0, 10); apo = {t, h:y[0]}; }
  let land = null;
  if (s.descend && apo.h > 0){ [y, t] = run(y, t, 'coast', s.dtCoast, 1, s.dtCoast, yy => yy[0] <= 0, 10); land = {t, v:Math.abs(y[1])}; }
  const mExp = mw0 - (ev.water ? ev.water.left : 0) + ma0 - (ev.air ? ev.air.m : ma0);
  Object.assign(out, {status:'ok', water:ev.water || null, air:ev.air || null, burnout:bo, apogee:apo.h, tApogee:apo.t,
    coastFree: bo.h + bo.v*bo.v/(2*g), tFlight: land ? land.t : NaN, vImpact: land ? land.v : NaN, curve, maxAcc, maxT,
    J: bo.J, Jwater: ev.water ? ev.water.J : 0, Jair: ev.air ? ev.air.J : 0, mExpelled: mExp,
    ue: mExp > 0 ? bo.J/mExp : NaN, Isp: mExp > 0 ? bo.J/(mExp*G0) : NaN,
    massRatio: m0/bo.m, dvRocketEq: mExp > 0 ? bo.J/mExp*Math.log(m0/bo.m) : 0,
    budget:{ideal:bo.ideal, grav:bo.grav, drag:bo.drag, v:bo.v}});
  if (s.pg > 6e5 + 1) flags.push({level:'bad', text:`${sig(s.pg/1e5,3)} bar (${Math.round(s.pg/6894.76)} psi) is above the common guidance for a standard 2 L carbonated-drink bottle, about 90 psi (6 bar). Real bottles vary and weaken with age and scratches: stay below your bottle's rating and your launcher's.`});
  if (ev.water && ev.water.left === 0 && mw0 > 0 && ev.air && ev.air.J > 0.5*ev.water.J) flags.push({level:'info', text:`Most of the impulse comes from the air, not the water: the bottle holds little water for its pressure. More water usually flies higher, up to the best fill shown in the sweep.`});
  if (mw0 === 0) flags.push({level:'info', text:`No water: an air-only rocket. Air is about 800 times less dense than water, so it carries little reaction mass and the rocket gains little speed.`});
  if (out.maxAcc > 60*G0) flags.push({level:'info', text:`Peak acceleration ${Math.round(out.maxAcc/G0)} g, as the last water leaves. Real bottles spray a mix of air and water there, so the true peak is usually lower, but nose cone, fins and any payload must still stay attached under many times their weight.`});
  if (s.CD < 0.25) flags.push({level:'info', text:`A drag coefficient of ${s.CD} is optimistic for a bottle with fins; 0.3 to 0.5 is more typical. Your flights will tell.`});
  if (s.dn > 0.0225) flags.push({level:'info', text:`A ${Math.round(s.dn*1000)} mm nozzle is wider than a standard bottle neck (about 21 to 22 mm inside).`});
  return out;
}
/* apogee against water fill, holding everything else; best fill by golden section on the bracketing grid point */
function waterRocketSweep(spec, o={}){
  const n = o.n || 16, it = o.iter || 28;
  const s = Object.assign({}, WR_DEFAULTS, spec || {}, {dt:o.dt || 4e-4, dtCoast:o.dtCoast || 4e-3}), f = x => waterRocket(Object.assign({}, s, {Vw:x*s.Vb, descend:false})).apogee;
  const pts = []; for (let i = 0; i <= n; i++){ const x = 0.02 + 0.94*i/n; pts.push([x, f(x)]); }
  let bi = 0; pts.forEach((p,i)=>{ if (p[1] > pts[bi][1]) bi = i; });
  let a = pts[Math.max(0, bi - 1)][0], b = pts[Math.min(n, bi + 1)][0]; const r = (Math.sqrt(5) - 1)/2;
  let c = b - r*(b - a), d = a + r*(b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < it; i++){ if (fc > fd){ b = d; d = c; fd = fc; c = b - r*(b - a); fc = f(c); } else { a = c; c = d; fc = fd; d = a + r*(b - a); fd = f(d); } }
  const xb = (a + b)/2;
  return {pts, bestFill:xb, bestApogee:f(xb)};
}
PRESETS.waterRocket = {
  standard:{label:'2 L bottle, 5 bar', spec:{Vb:0.002, Vw:0.0007, pg:5e5, dn:0.021, md:0.120, D:0.105, CD:0.40}},
  narrow:{label:'2 L bottle, 9 mm nozzle', spec:{Vb:0.002, Vw:0.0007, pg:5e5, dn:0.009, md:0.120, D:0.105, CD:0.40}},
  school:{label:'2 L bottle, 3 bar', spec:{Vb:0.002, Vw:0.0007, pg:3e5, dn:0.021, md:0.120, D:0.105, CD:0.40}},
  twin:{label:'Two bottles joined, 4 L', spec:{Vb:0.004, Vw:0.0013, pg:5e5, dn:0.021, md:0.220, D:0.105, CD:0.40}}
};

/* ---------- 1.5.0: orbits (AE 100 Unit 6) ----------
   Two-body, circular orbits about a spherical Earth; Hohmann transfers, plane changes and escape as given formulas;
   launch-site rotation; drag decay in low orbit from a tabulated thermosphere; eclipse, power and thermal sizing for the bus.
   Units SI (m, s, kg, W); angles in degrees at the interface. Coefficients marked illustrative are teaching values. */
const orbit = (() => {
  const MU = 3.986004418e14;          // Earth's gravitational parameter GM, m³/s²
  const RE = 6371000;                 // mean radius: altitudes above a sphere
  const RE_EQ = 6378137;              // equatorial radius: surface rotation speed and altitudes quoted above the equator
  const OMEGA = 7.2921159e-5;         // Earth's rotation rate, rad/s (one turn per sidereal day)
  const DAY_SID = 2*Math.PI/OMEGA;    // 86,164.1 s
  const S0 = 1361;                    // solar irradiance at 1 AU, W/m²
  const SIGMA = 5.670374419e-8;       // Stefan–Boltzmann, W/(m²·K⁴)
  const C = 299792458;                // speed of light, m/s
  const rad = d => d*Math.PI/180;
  const vcirc = (r, mu=MU) => Math.sqrt(mu/r);
  const vis = (r, a, mu=MU) => Math.sqrt(mu*(2/r - 1/a));       // vis-viva
  const period = (a, mu=MU) => 2*Math.PI*Math.sqrt(a*a*a/mu);
  const radiusForPeriod = (T, mu=MU) => Math.cbrt(mu*Math.pow(T/(2*Math.PI), 2));
  /* cylindrical shadow, Sun in the orbit plane (β = 0): the longest eclipse a circular orbit sees */
  function eclipse(h, R=RE){ const r = R + h, f = Math.asin(Math.min(1, R/r))/Math.PI, T = period(r); return {frac:f, te:f*T, td:(1 - f)*T, T}; }
  function circ(h, o={}){
    const R = o.R || RE, mu = o.mu || MU, r = R + h, v = vcirc(r, mu), T = period(r, mu), g = mu/(r*r), g0 = mu/(R*R);
    return {h, r, v, T, perDay:86400/T, n:2*Math.PI/T, g, gRatio:g/g0, energy:-mu/(2*r), ke:v*v/2, pe:mu/R - mu/r,
      keShare:(v*v/2)/(v*v/2 + mu/R - mu/r), vEsc:Math.sqrt(2)*v, dvEsc:(Math.SQRT2 - 1)*v, delay:h/C, ecl:eclipse(h, R),
      groundSpeed:v*R/r, track:360*T/DAY_SID};
  }
  /* Hohmann transfer between circular orbits of radius r1 and r2 (either direction) */
  function hohmann(r1, r2, mu=MU){
    const a = (r1 + r2)/2, v1 = vcirc(r1, mu), v2 = vcirc(r2, mu), vp = vis(r1, a, mu), va = vis(r2, a, mu);
    const dv1 = Math.abs(vp - v1), dv2 = Math.abs(v2 - va);
    return {a, e:Math.abs(r2 - r1)/(r1 + r2), v1, v2, vp, va, dv1, dv2, dv:dv1 + dv2, tof:Math.PI*Math.sqrt(a*a*a/mu)};
  }
  const planeChange = (v, di) => 2*v*Math.sin(rad(di)/2);
  const combined = (v1, v2, di) => Math.sqrt(Math.max(0, v1*v1 + v2*v2 - 2*v1*v2*Math.cos(rad(di))));
  /* eastward speed the ground gives a launch at latitude lat on azimuth az (90 = due east) */
  const rotation = (lat, az=90) => OMEGA*RE_EQ*Math.cos(rad(lat))*Math.sin(rad(az));
  /* lowest inclination reachable by launching directly: the site's latitude (and launching due east gives exactly that) */
  const minInclination = lat => Math.abs(lat);
  /* from a circular parking orbit at h0 and inclination inc to an equatorial geostationary orbit:
     Hohmann perigee burn, then circularize and remove the whole inclination at apogee in one combined burn */
  function geo(h0, inc, o={}){
    const r1 = RE + h0, r2 = o.rGeo || radiusForPeriod(DAY_SID), H = hohmann(r1, r2);
    const dvApo = combined(H.va, H.v2, inc), dvPlain = H.dv2, dvSep = H.dv2 + planeChange(H.v2, inc);
    return {r1, r2, hGeo:r2 - RE_EQ, hoh:H, dvPeri:H.dv1, dvApo, dvApoPlain:dvPlain, dvApoSeparate:dvSep, dvLeo:planeChange(H.v1, inc), total:H.dv1 + dvApo, tof:H.tof};
  }
  /* escape from a circular orbit at h: one burn to √2 v */
  const escape = h => { const c = circ(h); return {v:c.v, vEsc:c.vEsc, dv:c.dvEsc}; };
  /* the launcher's Δv to a circular orbit at h, launching east from latitude lat: orbital speed + losses − rotation (Unit 5) */
  function launch(h, lat, L={}){ const v = vcirc(RE + h), gl = L.grav !== undefined ? L.grav : 1600, dl = L.drag !== undefined ? L.drag : 200, sl = L.steer !== undefined ? L.steer : 200, rot = rotation(lat);
    return {v, grav:gl, drag:dl, steer:sl, rot, dv:v + gl + dl + sl - rot}; }
  /* thermosphere density, kg/m³, log-linear between tabulated altitudes (US Standard Atmosphere 1976, moderate solar activity);
     real values swing several times either way with the solar cycle; 'factor' scales them */
  const DENS = [[100e3,5.604e-7],[120e3,2.222e-8],[150e3,2.076e-9],[200e3,2.541e-10],[250e3,6.073e-11],[300e3,1.916e-11],[350e3,7.014e-12],[400e3,2.803e-12],
    [450e3,1.184e-12],[500e3,5.215e-13],[600e3,1.137e-13],[700e3,3.070e-14],[800e3,1.136e-14],[900e3,5.759e-15],[1000e3,3.561e-15]];
  function density(h, factor=1){
    if (h <= DENS[0][0]) return DENS[0][1]*factor; if (h >= DENS[DENS.length-1][0]){ const [h1,r1] = DENS[DENS.length-2], [h2,r2] = DENS[DENS.length-1]; return r2*Math.exp(Math.log(r2/r1)*(h - h2)/(h2 - h1))*factor; }
    let i = 0; while (DENS[i+1][0] < h) i++; const [h1,r1] = DENS[i], [h2,r2] = DENS[i+1]; return r1*Math.exp(Math.log(r2/r1)*(h - h1)/(h2 - h1))*factor;
  }
  /* drag on a circular orbit; B = m/(C_D A), the ballistic coefficient in kg/m² */
  function decay(h, B, factor=1){
    const r = RE + h, v = vcirc(r), rho = density(h, factor), aD = rho*v*v/(2*B), dadt = -rho*Math.sqrt(MU*r)/B;
    return {rho, aD, dvPerDay:aD*86400, dvPerYear:aD*86400*365.25, dhPerDay:-dadt*86400, drag:B ? aD : 0};
  }
  /* orbital lifetime: integrate dh/dt = −ρ√(μr)/B in altitude steps to 150 km (re-entry follows within days) */
  function lifetime(h, B, factor=1, hEnd=150e3){
    if (h <= hEnd) return 0; let t = 0; const n = 400, lo = Math.log(h - 90e3), hi = Math.log(hEnd - 90e3);
    for (let i = 0; i < n; i++){ const x0 = Math.exp(lo + (hi - lo)*i/n) + 90e3, x1 = Math.exp(lo + (hi - lo)*(i + 1)/n) + 90e3, xm = (x0 + x1)/2;
      t += (x0 - x1)/(density(xm, factor)*Math.sqrt(MU*(RE + xm))/B); }
    return t;
  }
  /* power subsystem: solar array and battery for a circular orbit at h, eclipse at β = 0 (illustrative coefficients) */
  const PW_DEFAULTS = {P:1000, h:400e3, eta:0.29, pack:0.85, deg:0.85, cosT:1, Xe:0.65, Xd:0.85, DoD:0.30, etaB:0.90, spArr:60, spBat:120, geo:false};
  function power(spec){
    const s = Object.assign({}, PW_DEFAULTS, spec || {}), E = eclipse(s.h), te = s.geo ? 72*60 : E.te, td = s.geo ? DAY_SID - te : E.td;
    const Psa = (s.P*te/s.Xe + s.P*td/s.Xd)/td, flux = S0*s.eta*s.pack*s.deg*s.cosT, A = Psa/flux;
    const Wh = s.P*te/3600/(s.DoD*s.etaB);
    return {spec:s, te, td, frac:te/(te + td), Psa, flux, area:A, batWh:Wh, mArr:Psa/s.spArr, mBat:Wh/s.spBat, ratio:Psa/s.P};
  }
  /* thermal: equilibrium temperature of a body absorbing sunlight on A_abs and radiating from A_rad, plus internal heat Q */
  const eqTemp = (alpha, eps, Aabs, Arad, Q=0, S=S0) => Math.pow((alpha*S*Aabs + Q)/(eps*SIGMA*Arad), 0.25);
  const radiator = (Q, T, eps=0.85) => Q/(eps*SIGMA*Math.pow(T, 4));
  /* a Δv budget: legs [{label, dv, by:'launcher'|'craft'}]; the craft's propellant from the rocket equation, worked back from the dry mass */
  function budget(legs, o={}){
    const isp = o.isp || 320, c = isp*G0, dry = o.dry || 1000; let m = dry; const rows = legs.map(l=>Object.assign({}, l));
    for (let i = rows.length - 1; i >= 0; i--){ const l = rows[i]; if (l.by === 'craft'){ const m0 = m*Math.exp(l.dv/c); l.mp = m0 - m; l.mAfter = m; m = m0; } }
    const craft = rows.filter(l=>l.by==='craft').reduce((s,l)=>s + l.dv, 0), launcher = rows.filter(l=>l.by!=='craft').reduce((s,l)=>s + l.dv, 0);
    return {rows, total:craft + launcher, craft, launcher, m0:m, mp:m - dry, dry, isp, R:m/dry};
  }
  return {MU, RE, RE_EQ, OMEGA, DAY_SID, S0, SIGMA, C, vcirc, vis, period, radiusForPeriod, circ, hohmann, planeChange, combined, rotation, minInclination,
    geo, escape, launch, density, DENS, decay, lifetime, eclipse, power, PW_DEFAULTS, eqTemp, radiator, budget};
})();
/* illustrative orbits; ballistic coefficients B = m/(C_D A) */
PRESETS.orbit = {
  station:{label:'Space station, 400 km', h:400e3, B:127, note:'about 420 t, C_D 2.2, 1,500 m² of drag area (illustrative)'},
  hubble:{label:'Space telescope, 540 km', h:540e3, B:200},
  smallsat:{label:'Small satellite, 500 km', h:500e3, B:40},
  sso:{label:'Earth observation, 700 km', h:700e3, B:100},
  gps:{label:'Navigation, 12 h orbit', h:orbit.radiusForPeriod(orbit.DAY_SID/2) - orbit.RE, B:0},
  geo:{label:'Geostationary', h:orbit.radiusForPeriod(orbit.DAY_SID) - orbit.RE, B:0},
  moon:{label:'The Moon’s distance', h:384400e3 - orbit.RE, B:0}
};
/* Δv budget missions for the budget builder: launch site, parking orbit, legs */
PRESETS.dvMission = {
  geoCape:{label:'Comsat to GEO from 28.5°', lat:28.5, legs:[{type:'launch', h:200e3},{type:'gtoPeri', h:200e3},{type:'geoApo', h:200e3, inc:28.5},{type:'keep', years:15, rate:50}]},
  geoKourou:{label:'Comsat to GEO from 5.2°', lat:5.2, legs:[{type:'launch', h:200e3},{type:'gtoPeri', h:200e3},{type:'geoApo', h:200e3, inc:5.2},{type:'keep', years:15, rate:50}]},
  geoBaik:{label:'Comsat to GEO from 45.6°', lat:45.6, legs:[{type:'launch', h:200e3},{type:'gtoPeri', h:200e3},{type:'geoApo', h:200e3, inc:45.6},{type:'keep', years:15, rate:50}]},
  station:{label:'Station resupply, 400 km', lat:45.6, legs:[{type:'launch', h:200e3},{type:'hoh', h:200e3, h2:400e3},{type:'deorbit', h:400e3}]},
  escape:{label:'Escape from low orbit', lat:28.5, legs:[{type:'launch', h:200e3},{type:'escape', h:200e3}]}
};

/* ---------- 1.6.0: the virtual flight range (AE 100 Unit 8; later AE 355, AE 410 and the capstone) ----------
   A seeded "true vehicle" that differs from the design in hidden, physically named ways, flown with per-flight scatter
   and read through instruments with their own errors. Deterministic: the track, the seed, the design and the flight
   number fix every value, so a learner's virtual vehicle stays the same from session to session.
   Built on glider() and waterRocket(). Weathercocking in wind is a small correction to the vertical flight, not a
   two-dimensional trajectory. All magnitudes are illustrative teaching values. */
const flightSim = (() => {
  function prng(seed){ let a = (seed >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0)/4294967296; }; }
  function hash(...xs){ let h = 2166136261 >>> 0; xs.forEach(x => { const s = String(x); for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } h ^= 0x9e; h = Math.imul(h, 16777619) >>> 0; }); return h; }
  const gauss = r => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); };
  const U = (r, a, b) => a + (b - a)*r();
  const pick = (r, list) => { const x = r(); let c = 0; for (const [v, p] of list){ c += p; if (x < c) return v; } return list[list.length - 1][0]; };
  const r2 = (x, q) => Math.round(x/q)*q;

  const CAUSES = {
    glider:{
      drag:{label:'Extra profile drag', detail:'Rough balsa, glue fillets, a slight warp and low-Reynolds-number separation add zero-lift drag that the smooth-flow model does not see.', fix:'smooth', found:'Inferred from the flights: glide ratio low, speed a little low.'},
      trim:{label:'Nose-heavy trim', detail:'The balance point sits well ahead of where the design put it, so the glider trims to a lift coefficient far below the best-glide value and flies fast and steep.', fix:'retrim', found:'Found by checking the balance point; in flight, speed high and glide ratio low.'},
      mass:{label:'Weight growth', detail:'Glue, paint and nose clay have made the glider much heavier than designed.', fix:'lighten', found:'Found by weighing; in flight, speed high and time aloft short with the glide ratio nearly unchanged.'}
    },
    rocket:{
      drag:{label:'Extra drag', detail:'Fins set at slightly different angles, a blunt or rough nose and the step where the nose cone meets the bottle raise the drag coefficient well above the design value.', fix:'fins', found:'Inferred from the flights: apogee low for the flight time and burnout.'},
      gauge:{label:'Gauge reads high', detail:'The pump\'s gauge reads higher than the true pressure, so every flight launches below the pressure you set.', fix:'gauge', found:'Found by checking the gauge against a reference gauge.'},
      leak:{label:'Slow leak at the launcher seal', detail:'The launcher\'s O-ring leaks, so pressure falls during the countdown and every flight leaves below the pressure you pumped to.', fix:'seal', found:'Found by a pressure-hold test: the gauge falls while you wait.'}
    }
  };
  const FIXES = {
    glider:{smooth:'Sand and seal the wing and tail, fair the glue joints and straighten any warp', retrim:'Move the balance point back to the design mark and re-trim for the best glide', lighten:'Strip excess glue and clay, then re-balance to the design mark'},
    rocket:{fins:'Realign the fins with a jig and smooth the nose cone and its joint', gauge:'Calibrate the gauge against a reference and pump to the true pressure', seal:'Replace the launcher\'s O-ring and launch as soon as the pump reaches pressure'}
  };
  const COND = {glider:{site:'indoor', h:2, wind:0, alt:0, dT:0}, rocket:{site:'outdoor', d:50, eye:1.6, wind:1.5, hold:20, alt:0, dT:0}};

  /* the hidden differences, drawn once per (track, seed): one dominant cause and small background ones */
  function hidden(track, seed){
    const r = prng(hash('hidden', track, seed));
    if (track === 'glider'){
      const cause = pick(r, [['drag', 0.5], ['trim', 0.3], ['mass', 0.2]]);
      const h = {cause, massF:1 + U(r, 0.03, 0.08), dCDx:U(r, 0, 0.004), eF:U(r, 0.94, 1), trim:U(r, 0.94, 1.06), cgErr:0};
      if (cause === 'drag') h.dCDx = U(r, 0.014, 0.022);
      if (cause === 'trim') h.trim = U(r, 0.50, 0.58);
      if (cause === 'mass') h.massF = U(r, 1.30, 1.45);
      h.cgErr = (1 - h.trim)*30;                     // mm the balance point sits ahead of the design mark (illustrative mapping)
      return h;
    }
    const cause = pick(r, [['drag', 0.45], ['gauge', 0.3], ['leak', 0.25]]);
    const h = {cause, massF:1 + U(r, 0.04, 0.10), dragF:U(r, 1.04, 1.12), gauge:U(r, 0.04, 0.15)*1e5, leak:U(r, 0.2, 0.8)*1e3, zero:(r() < 0.5 ? -1 : 1)*U(r, 0.3, 1.2)};
    if (cause === 'drag') h.dragF = U(r, 1.40, 1.65);
    if (cause === 'gauge') h.gauge = U(r, 0.6, 1.0)*1e5;
    if (cause === 'leak') h.leak = U(r, 1.6, 2.6)*1e5;  // Pa per minute: a bad seal
    return h;
  }

  const fullDesign = (track, d) => track === 'glider' ? Object.assign({}, GL_DEFAULTS, PRESETS.glider.balsa.spec, d || {}) : Object.assign({}, WR_DEFAULTS, PRESETS.waterRocket.standard.spec, d || {});
  const designKey = d => JSON.stringify(Object.keys(d).sort().filter(k => k !== 'fixes').map(k => [k, typeof d[k] === 'number' ? +d[k].toPrecision(6) : d[k]])) + '|' + ((d.fixes || []).slice().sort().join(','));

  /* the as-built vehicle: the design with the hidden differences, less whatever the applied fixes remove */
  function truth(track, design, seed, cond){
    const H = hidden(track, seed), d = fullDesign(track, design), fx = new Set(d.fixes || []), r = prng(hash('fix', track, seed, [...fx].sort().join(',')));
    if (track === 'glider'){
      let {massF, dCDx, eF, trim} = H;
      if (fx.has('smooth')){ dCDx *= 0.3; eF = 1 - (1 - eF)*0.5; }
      if (fx.has('retrim')) trim = 1 + U(r, -0.03, 0.03);
      if (fx.has('lighten')) massF = 1 + Math.min(massF - 1, U(r, 0.02, 0.04));
      const spec = Object.assign({}, d, {m:d.m*massF, CDx:d.CDx + dCDx, e:Math.min(1, d.e*eF), CLtrim:null, wind:0});
      delete spec.fixes;
      const bestCL = glider(Object.assign({}, spec, {h:2})).best.CL;
      return {track, cause:H.cause, H, design:d, spec, massF, dCDx, eF, trim, cgErr:(1 - trim)*30, CLtrim:Math.min(trim*bestCL, 0.97*spec.CLmax), fixes:[...fx]};
    }
    let {massF, dragF, gauge, leak} = H;
    if (fx.has('fins')) dragF = 1 + (dragF - 1)*0.25;
    if (fx.has('gauge')) gauge = 0;
    if (fx.has('seal')) leak = U(r, 0, 0.3)*1e3;
    const c = Object.assign({}, COND.rocket, cond || {});
    const spec = Object.assign({}, d, {md:d.md*massF, CD:d.CD*dragF, pg:Math.max(0, d.pg - gauge - leak*c.hold/60)});
    delete spec.fixes;
    return {track, cause:H.cause, H, design:d, spec, massF, dragF, gauge, leak, zero:H.zero, fixes:[...fx]};
  }

  /* the model's own prediction for the design as entered (what the learner would compute with the Unit 3 or Unit 5 panel) */
  function predict(track, design, cond){
    const d = fullDesign(track, design);
    if (track === 'glider'){ const c = Object.assign({}, COND.glider, cond || {}); const g = glider(Object.assign({}, d, {h:c.h, wind:0, alt:c.alt, dT:c.dT, CLtrim:null}));
      return {distance:g.distance, time:g.time, LD:g.best.LD, V:g.best.V, CL:g.best.CL, CD0:g.best.CD0, Re:g.best.Re}; }
    const c = Object.assign({}, COND.rocket, cond || {}); const w = waterRocket(Object.assign({}, d, {alt:c.alt, dT:c.dT, dt:2e-4, dtCoast:2e-3}));
    return {apogee:w.apogee, tFlight:w.tFlight, tApogee:w.tApogee, vBurnout:w.burnout ? w.burnout.v : 0, status:w.status};
  }

  /* one flight; k is the flight number. Faults (about 1 flight in 14) are described in a note so a discard rule can be applied */
  function fly(track, design, seed, k, cond){
    const T = truth(track, design, seed, cond), d = T.design, r = prng(hash('flight', track, seed, k, designKey(d), cond ? JSON.stringify(cond) : ''));
    if (track === 'glider'){
      const c = Object.assign({}, COND.glider, cond || {}), outdoor = c.site === 'outdoor';
      const h = c.h + 0.03*gauss(r), wind = outdoor ? (c.wind || 0) + 0.35*gauss(r) : 0.05*gauss(r);
      const CL = Math.min(T.CLtrim*(1 + 0.04*gauss(r)), 0.97*T.spec.CLmax);
      const g = glider(Object.assign({}, T.spec, {h, wind, CLtrim:CL, alt:c.alt, dT:c.dT}));
      const dE = 0.10 + 0.12*gauss(r);              // launch energy height beyond the trim speed, m: a hand launch is a little fast or slow
      let dist = Math.max(0, g.distance + 0.6*dE*g.fly.LD), time = Math.max(0.3, g.time + 0.6*dE/Math.max(g.fly.sink, 1e-3)), note = '', fault = false;
      if (r() < 0.07){ fault = true; const kind = pick(r, [['dive', 0.45], ['stall', 0.35], ['hit', 0.2]]);
        const f = kind === 'dive' ? U(r, 0.35, 0.6) : kind === 'stall' ? U(r, 0.6, 0.8) : U(r, 0.65, 0.9); dist *= f; time *= kind === 'dive' ? f : U(r, 0.8, 1.0);
        note = kind === 'dive' ? 'Released nose-down: it dived into the ground.' : kind === 'stall' ? 'Thrown too slowly: it stalled, dropped and recovered low.' : outdoor ? 'Clipped a tuft of tall grass before the end of the glide.' : 'Brushed the wall at the end of the glide.'; }
      return {k, track, fault, note, measured:{distance:+r2(dist + 0.03*gauss(r), 0.05).toFixed(2), time:+r2(time + 0.08*gauss(r), 0.01).toFixed(2)},
        truth:{distance:dist, time, wind, h, CL, LD:g.fly.LD, V:g.fly.V, dE}};
    }
    const c = Object.assign({}, COND.rocket, cond || {});
    const w = Math.max(0, (c.wind || 0) + 0.6*gauss(r)), pg = Math.max(0, T.spec.pg + 0.04e5*gauss(r)), Vw = Math.max(0, T.spec.Vw + 12e-6*gauss(r)), CD = T.spec.CD*(1 + 0.04*gauss(r));
    const f = waterRocket(Object.assign({}, T.spec, {pg, Vw, CD, alt:c.alt, dT:c.dT, dt:2e-4, dtCoast:2e-3}));
    let note = '', fault = false;
    if (f.status !== 'ok') return {k, track, fault:true, note:'It did not lift off.', measured:{angle:0, height:c.eye, time:0}, truth:{apogee:0, time:0, wind:w, pg}};
    const wc = Math.max(0.7, 1 - 0.008*w*w);         // weathercocking into the wind costs height (illustrative)
    let apo = f.apogee*wc, time = f.tFlight*Math.sqrt(wc);
    if (r() < 0.06){ fault = true; const kind = pick(r, [['nose', 0.4], ['release', 0.35], ['gust', 0.25]]);
      const fa = kind === 'nose' ? U(r, 0.55, 0.75) : kind === 'release' ? U(r, 0.5, 0.7) : U(r, 0.75, 0.9); apo *= fa; time *= Math.sqrt(fa);
      note = kind === 'nose' ? 'The nose cone came off at burnout and the rocket tumbled.' : kind === 'release' ? 'The release let go early, before the pump reached pressure.' : 'A strong gust caught it as it left the launcher.'; }
    const angT = Math.atan(Math.max(0, apo - c.eye)/c.d)*180/Math.PI, ang = Math.max(0, r2(angT + T.zero + 0.5*gauss(r), 0.5));
    return {k, track, fault, note, measured:{angle:ang, height:+(c.d*Math.tan(ang*Math.PI/180) + c.eye).toFixed(2), time:+r2(time + 0.10*gauss(r), 0.01).toFixed(2)},
      truth:{apogee:apo, time, wind:w, pg, CD, angle:angT}};
  }
  function series(track, design, seed, n, cond, start=0){ const out = []; for (let i = 0; i < n; i++) out.push(fly(track, design, seed, start + i, cond)); return out; }

  /* ground checks a careful builder can make; each reading carries its instrument's resolution */
  function inspect(track, design, seed, what, cond){
    const T = truth(track, design, seed, cond), d = T.design, r = prng(hash('inspect', track, seed, what, designKey(d)));
    if (what === 'weigh') return track === 'glider' ? {what, value:+r2(T.spec.m*1000 + 0.05*gauss(r), 0.1).toFixed(1), unit:'g', design:+(d.m*1000).toFixed(1)}
                                                    : {what, value:Math.round(T.spec.md*1000 + 0.8*gauss(r)), unit:'g', design:Math.round(d.md*1000)};
    if (track === 'glider' && what === 'balance') return {what, value:+r2(T.cgErr + 0.8*gauss(r), 0.5).toFixed(1), unit:'mm ahead of the design mark'};
    if (track === 'rocket' && what === 'gauge') return {what, value:+r2((d.pg - T.gauge)/1e5 + 0.02*gauss(r), 0.05).toFixed(2), unit:'bar on the reference when the pump gauge reads ' + (d.pg/1e5).toFixed(2)};
    if (track === 'rocket' && what === 'hold'){ const c = Object.assign({}, COND.rocket, cond || {}); return {what, value:+r2(T.leak/1e5 + 0.01*gauss(r), 0.01).toFixed(2), unit:'bar lost per minute; your countdown lasts ' + c.hold + ' s'}; }
    if (track === 'rocket' && what === 'level') return {what, value:+r2(T.zero + 0.1*gauss(r), 0.1).toFixed(1), unit:'° read by the clinometer on a level surface (its zero error)'};
    return null;
  }

  /* fit one model parameter so the model reproduces a measured value (bisection; the output must be monotonic in it) */
  function calibrate(track, design, target, o={}){
    const d = fullDesign(track, design), param = o.param || (track === 'glider' ? 'CDx' : 'CD'), field = o.field || (track === 'glider' ? 'distance' : 'apogee');
    const lo0 = o.lo !== undefined ? o.lo : (param === 'CDx' ? 0 : param === 'CD' ? 0.05 : param === 'pg' ? 0.5e5 : 0), hi0 = o.hi !== undefined ? o.hi : (param === 'CDx' ? 0.25 : param === 'CD' ? 3 : param === 'pg' ? 8e5 : 1);
    const f = x => predict(track, Object.assign({}, d, {[param]:x}), o.cond)[field] - target;
    let a = lo0, b = hi0, fa = f(a), fb = f(b);
    if (!isFinite(fa) || !isFinite(fb) || fa*fb > 0) return null;
    for (let i = 0; i < 60; i++){ const m = (a + b)/2, fm = f(m); if (fa*fm <= 0){ b = m; fb = fm; } else { a = m; fa = fm; } }
    const x = (a + b)/2; return {param, value:x, field, target, model:predict(track, Object.assign({}, d, {[param]:x}), o.cond)};
  }

  function reveal(track, seed, design, cond){
    const T = truth(track, design, seed, cond), C = CAUSES[track][T.cause], lines = [];
    if (track === 'glider'){ lines.push(`Mass ×${T.massF.toFixed(2)} (${(T.spec.m*1000).toFixed(1)} g built against ${(T.design.m*1000).toFixed(1)} g designed)`, `Extra zero-lift drag +${Math.round(T.dCDx*1e4)} counts`, `Span efficiency ×${T.eF.toFixed(2)}`, `Trim at ${T.trim.toFixed(2)} × the best-glide lift coefficient (balance point ${T.cgErr.toFixed(1)} mm ahead of the mark)`); }
    else { lines.push(`Dry mass ×${T.massF.toFixed(2)}`, `Drag coefficient ×${T.dragF.toFixed(2)} (${T.spec.CD.toFixed(3)} against ${T.design.CD.toFixed(3)} designed)`, `Gauge reads ${(T.gauge/1e5).toFixed(2)} bar high`, `Leak ${(T.leak/1e5).toFixed(2)} bar per minute`, `True launch pressure ${(T.spec.pg/1e5).toFixed(2)} bar against ${(T.design.pg/1e5).toFixed(2)} set`, `Clinometer zero error ${T.zero > 0 ? '+' : '−'}${Math.abs(T.zero).toFixed(1)}°`); }
    return {cause:T.cause, label:C.label, detail:C.detail, found:C.found, fix:C.fix, fixLabel:FIXES[track][C.fix], fixed:T.fixes.includes(C.fix), lines};
  }

  return {VERSION:'1.6.0', CAUSES, FIXES, COND, prng, hash, hidden, truth, predict, fly, series, inspect, calibrate, reveal};
})();

const Vehicle = {VERSION:'1.6.0', flightSim, orbit, waterRocket, waterRocketSweep, WR_DEFAULTS, perf, mission, constraint, G0, RHO0, R_AIR, GAMMA, H_MIN, H_MAX, atmos, pressureAltitude, densityAltitude, offStandard, airspeed, aircraft, rocket, rocketSize, ripple, PRESETS, OUTPUTS, AC_DEFAULTS, viscosity, reynolds, skinFriction, cfLam, cfTurb, formFactor, liftCurve, polar, glider, LC_DEFAULTS, GL_DEFAULTS};

/* ===================== VehicleUI: the sandbox panel ===================== */
const esc = s => String(s).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fx = (x, d) => !isFinite(x) ? '—' : Number(x).toLocaleString('en-US', {maximumFractionDigits:d, minimumFractionDigits:d});
function sig(x, n=3){ if (!isFinite(x)) return '—'; if (x === 0) return '0'; const d = Math.max(0, n - 1 - Math.floor(Math.log10(Math.abs(x)))); return fx(x, Math.min(d, 6)); }
const mass = x => !isFinite(x) ? '—' : Math.abs(x) >= 1e4 ? fx(x/1000, 1) + ' t' : fx(x, 0) + ' kg';
const pctS = x => !isFinite(x) ? '—' : (Math.abs(x) < 0.05 ? '0.0' : (x > 0 ? '+' : '−') + fx(Math.abs(x), 1)) + '%';
let uid = 0;

const AC_CONTROLS = [
  ['payload','Payload','kg', 200, 80000, 100],
  ['range','Design range','km', 500, 16000, 100],
  ['S','Wing area','m²', 15, 600, 1],
  ['AR','Aspect ratio','', 5, 20, 0.1],
  ['CD0','Zero-lift drag coefficient C_D0','', 0.012, 0.040, 0.0005],
  ['tsfc','Engine fuel consumption (TSFC)','/h', 0.35, 0.90, 0.01],
  ['kOther','Fuselage, engines, systems','× m₀', 0.25, 0.60, 0.005],
  ['fixed','Fixed equipment','kg', 0, 8000, 50]
];
const AC_STATS = [
  ['m0','Takeoff mass', r=>mass(r.m0)],
  ['fracEmpty','Empty fraction', r=>sig(r.fracEmpty,3)],
  ['fracFuel','Fuel fraction', r=>sig(r.fracFuel,3)],
  ['fracPayload','Payload fraction', r=>sig(r.fracPayload,3)],
  ['growth','Growth factor', r=>isFinite(r.growth) ? sig(r.growth,3)+' kg/kg' : '—'],
  ['LD','Cruise L/D', r=>isFinite(r.LD) ? `${sig(r.LD,3)} <span class="u">of ${sig(r.LDmax,3)} max</span>` : '—'],
  ['CL','Cruise C<sub>L</sub>', r=>sig(r.CL,2)],
  ['wingLoading','Wing loading', r=>isFinite(r.wingLoading) ? fx(r.wingLoading,0)+' kg/m²' : '—'],
  ['Vapp','Approach speed', r=>isFinite(r.Vapp) ? `${fx(r.Vapp,0)} m/s <span class="u">${fx(r.Vapp/0.514444,0)} kt</span>` : '—'],
  ['fuelPerTkm','Fuel per tonne-km', r=>isFinite(r.fuelPerTkm) ? sig(r.fuelPerTkm,3)+' kg' : '—']
];
const SEGCOL = ['var(--cat1)','var(--muted)','var(--cat3)','var(--faint)','var(--cat2)','var(--heat,var(--ok))','var(--ok)'];

function bar(items){ // horizontal stacked bar with legend, as HTML
  const tot = items.reduce((a,x)=>a + Math.max(0,x[1]), 0) || 1;
  return `<div class="vs-bar" role="img" aria-label="Mass breakdown">${items.map((x,i)=>`<i style="flex:${Math.max(0,x[1])/tot};background:${SEGCOL[i%SEGCOL.length]}" title="${esc(x[0])}: ${mass(x[1])}"></i>`).join('')}</div>
    <div class="vs-leg">${items.map((x,i)=>`<span><i style="background:${SEGCOL[i%SEGCOL.length]}"></i>${esc(x[0])} <b>${mass(x[1])}</b> <em>${fx(100*x[1]/tot,1)}%</em></span>`).join('')}</div>`;
}
const STYLE = `.vs-bar{display:flex;height:22px;border-radius:5px;overflow:hidden;border:1px solid var(--line);background:var(--sunk)}
.vs-bar i{display:block;min-width:2px}
.vs-leg{display:flex;flex-wrap:wrap;gap:4px 14px;font-family:var(--ui);font-size:12.5px;color:var(--muted);margin-top:6px}
.vs-leg span{display:inline-flex;align-items:center;gap:5px}.vs-leg i{width:10px;height:10px;border-radius:2px;display:inline-block}
.vs-leg b{color:var(--ink);font-family:var(--mono);font-weight:600}.vs-leg em{font-style:normal;font-family:var(--mono)}
.vs-ctl{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px 18px}
.vs-ctl label.l{display:flex;justify-content:space-between;gap:8px}.vs-ctl label.l b{font-family:var(--mono);color:var(--ink);font-weight:600;text-transform:none;letter-spacing:0}
.vs-d{font-family:var(--mono);font-size:12px;margin-top:2px}.vs-d.up{color:var(--cat2)}.vs-d.dn{color:var(--cat1)}.vs-d.z{color:var(--faint)}
.vs-stage{border:1px solid var(--line);border-radius:8px;padding:10px 12px;display:grid;gap:8px}
.vs-stage h4{margin:0;font-family:var(--display);font-size:14px}
.stat .v .u{font-size:12px;color:var(--muted);font-weight:400}
.vs-nt{text-transform:none;letter-spacing:0}
.vs-wst .stat .v .u{display:block;margin-top:3px;line-height:1.35}`;
function ensureStyle(){ if (document.getElementById('vehicle-ui-style')) return; const st = document.createElement('style'); st.id = 'vehicle-ui-style'; st.textContent = STYLE; document.head.appendChild(st); }

function sandbox(el, opts={}){
  ensureStyle();
  const id = 'vs' + (++uid);
  const modes = opts.modes || ['aircraft','rocket'];
  let mode = opts.mode || modes[0];
  let acKey = opts.aircraftPreset || 'narrowbody', rkKey = opts.rocketPreset || 'medium';
  let ac = Object.assign({}, AC_DEFAULTS, PRESETS.aircraft[acKey].spec);
  let rk = JSON.parse(JSON.stringify(PRESETS.rocket[rkKey].spec));
  let baseAc = null, baseRk = null;
  const title = opts.title || 'Vehicle sandbox';
  el.innerHTML = `<div class="tool"><div class="tool-h"><span class="t">${esc(title)}</span><span class="k">${esc(opts.key || 'Vehicle Sandbox Engine '+Vehicle.VERSION)}</span></div><div class="tool-b" id="${id}"></div></div>`;
  const B = el.querySelector('#'+id);
  const segH = (gid, list, cur) => `<div class="seg" role="group" id="${gid}">${list.map(([v,l])=>`<button type="button" data-v="${v}" aria-pressed="${v===cur}">${esc(l)}</button>`).join('')}</div>`;

  function render(){
    const top = modes.length > 1 ? `<div class="row">${segH(id+'m', modes.map(m=>[m, m==='aircraft'?'Aircraft':'Rocket']), mode)}</div>` : '';
    const P = PRESETS[mode];
    const pres = `<div><label class="l">Start from</label><div class="presets" id="${id}p">${Object.entries(P).map(([k,v])=>`<button type="button" data-k="${k}" aria-pressed="${k===(mode==='aircraft'?acKey:rkKey)}">${esc(v.label)}</button>`).join('')}</div></div>`;
    B.innerHTML = top + pres + (mode === 'aircraft' ? acHTML() : rkHTML()) +
      `<div class="row"><button type="button" class="ghost" id="${id}base">Set this design as the baseline</button><button type="button" class="ghost" id="${id}clr" style="border-color:var(--line)">Clear baseline</button><span class="hint" id="${id}bh" style="font-family:var(--ui);font-size:12.5px;color:var(--faint)"></span></div>
      <div id="${id}rip"></div>`;
    if (modes.length > 1) B.querySelectorAll(`#${id}m button`).forEach(b=>b.onclick=()=>{ mode = b.dataset.v; render(); });
    B.querySelectorAll(`#${id}p button`).forEach(b=>b.onclick=()=>{ if (mode==='aircraft'){ acKey = b.dataset.k; ac = Object.assign({}, AC_DEFAULTS, P[acKey].spec); } else { rkKey = b.dataset.k; rk = JSON.parse(JSON.stringify(P[rkKey].spec)); } render(); });
    B.querySelector(`#${id}base`).onclick = ()=>{ if (mode==='aircraft') baseAc = aircraft(ac); else baseRk = rocket(rk); update(); };
    B.querySelector(`#${id}clr`).onclick = ()=>{ if (mode==='aircraft') baseAc = null; else baseRk = null; update(); };
    B.querySelectorAll('input[type=range][data-k]').forEach(inp=>inp.oninput = ()=>{ const k = inp.dataset.k; const v = +inp.value;
      if (mode==='aircraft') ac[k] = v; else { const [si, f] = k.split('.'); if (f) rk.stages[+si][f] = v; else rk[k] = v; } update(); });
    const ns = B.querySelector(`#${id}ns`); if (ns) ns.querySelectorAll('button').forEach(b=>b.onclick=()=>{ const n = +b.dataset.v;
      while (rk.stages.length < n){ const last = rk.stages[rk.stages.length-1]; rk.stages.push({mp:Math.round(last.mp*0.25), eps:Math.min(0.15, last.eps+0.02), isp:Math.min(450, last.isp+20)}); }
      rk.stages.length = n; render(); });
    ripH();
    update();
  }
  function slider(k, label, unit, min, max, step, val){
    const d = step < 0.001 ? 4 : step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
    return `<div><label class="l" for="${id}-${k}"><span>${label}${unit?` <span style="text-transform:none">(${unit})</span>`:''}</span><b id="${id}-${k}-v">${fx(val, d)}</b></label><input type="range" id="${id}-${k}" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${val}"><div class="vs-d z" id="${id}-${k}-d"></div></div>`;
  }
  function acHTML(){
    return `<div class="vs-ctl">${AC_CONTROLS.map(([k,l,u,a,b,st])=>slider(k, l.replace('C_D0','C<sub>D0</sub>'), u, a, b, st, ac[k])).join('')}</div>
      <div class="stats" id="${id}st">${AC_STATS.map(([k,l])=>`<div class="stat"><div class="lb">${l}</div><div class="v" id="${id}s-${k}"></div><div class="vs-d z" id="${id}sd-${k}"></div></div>`).join('')}</div>
      <div id="${id}bar"></div><div id="${id}fl" style="display:grid;gap:6px"></div>`;
  }
  function rkHTML(){
    const n = rk.stages.length;
    return `<div class="row"><label class="l" style="margin:0">Stages</label>${segH(id+'ns', [['1','1'],['2','2'],['3','3']], String(n))}</div>
      <div class="vs-ctl">${slider('payload','Payload','kg', 10, 60000, 10, rk.payload)}</div>
      <div class="vs-ctl">${rk.stages.map((s,i)=>`<div class="vs-stage"><h4>Stage ${i+1}${i===0?' (first to burn)':''}</h4>
        ${slider(i+'.mp','Propellant','kg', 100, 1000000, 100, s.mp)}${slider(i+'.eps','Structural ratio ε','', 0.03, 0.30, 0.005, s.eps)}${slider(i+'.isp','Specific impulse','s', 150, 460, 1, s.isp)}</div>`).join('')}</div>
      <div class="stats" id="${id}st">${[['m0','Liftoff mass'],['dv','Total Δv'],['fracPayload','Payload fraction'],['fracProp','Propellant fraction'],['orbit','vs 9.4 km/s to low orbit']].map(([k,l])=>`<div class="stat"><div class="lb">${l}</div><div class="v" id="${id}s-${k}"></div><div class="vs-d z" id="${id}sd-${k}"></div></div>`).join('')}</div>
      <div class="tbl" style="margin:0"><table><thead><tr><th>Stage</th><th class="num">Mass at ignition</th><th class="num">Mass ratio</th><th class="num">v<sub>e</sub> (m/s)</th><th class="num">Δv (m/s)</th></tr></thead><tbody id="${id}tb"></tbody></table></div>
      <div id="${id}bar"></div><div id="${id}fl" style="display:grid;gap:6px"></div>`;
  }
  function dmark(elm, now, was){
    if (!elm) return; if (!was || !isFinite(now) || !isFinite(was) || was === 0){ elm.className = 'vs-d z'; elm.textContent = ''; return; }
    const p = 100*(now/was - 1), still = Math.abs(p) < 0.05, input = /-d$/.test(elm.id);
    elm.className = 'vs-d ' + (still ? 'z' : p > 0 ? 'up' : 'dn'); elm.textContent = still ? (input ? '' : 'unchanged') : `${pctS(p)} vs baseline`;
  }
  function update(){
    const $ = s => B.querySelector(s);
    const bh = $(`#${id}bh`);
    if (mode === 'aircraft'){
      AC_CONTROLS.forEach(([k,,,,,st])=>{ const d = st < 0.001 ? 4 : st < 0.01 ? 3 : st < 0.1 ? 2 : st < 1 ? 1 : 0; const v = $(`#${id}-${k}-v`); if (v) v.textContent = fx(ac[k], d); dmark($(`#${id}-${k}-d`), ac[k], baseAc && baseAc.spec[k]); });
      const r = aircraft(ac);
      AC_STATS.forEach(([k,,f])=>{ $(`#${id}s-${k}`).innerHTML = f(r); dmark($(`#${id}sd-${k}`), r[k], baseAc && baseAc[k]); });
      $(`#${id}bar`).innerHTML = r.status==='ok' ? bar(r.breakdown) : '';
      $(`#${id}fl`).innerHTML = r.flags.map(f=>`<div class="msg ${f.level==='bad'?'bad':f.level==='warn'?'warn':''}" style="${f.level==='info'?'background:var(--sunk);color:var(--muted)':''}">${esc(f.text)}</div>`).join('') || `<div class="msg ok">The design closes in ${r.iterations} passes of the sizing loop and meets the cruise and approach checks.</div>`;
      bh.textContent = baseAc ? 'Changes are shown against the baseline.' : 'Set a baseline, then move one slider and watch every result move.';
      last = r;
    } else {
      $(`#${id}-payload-v`).textContent = fx(rk.payload, 0); dmark($(`#${id}-payload-d`), rk.payload, baseRk && baseRk.spec.payload);
      rk.stages.forEach((s,i)=>{ [['mp',0],['eps',3],['isp',0]].forEach(([f,d])=>{ const v = $(`#${id}-${i}.${f}-v`.replace('.', '\\.')); if (v) v.textContent = fx(s[f], d);
        const bs = baseRk && baseRk.spec.stages[i]; dmark($(`#${id}-${i}.${f}-d`.replace('.', '\\.')), s[f], bs && bs[f]); }); });
      const r = rocket(rk);
      const S = {m0:mass(r.m0), dv:`${fx(r.dv,0)} m/s`, fracPayload:sig(r.fracPayload,3), fracProp:sig(r.fracProp,3), orbit: r.dv >= 9400 ? `<span style="color:var(--ok)">+${fx(r.dv-9400,0)} m/s margin</span>` : `<span style="color:var(--bad)">${fx(9400-r.dv,0)} m/s short</span>`};
      Object.entries(S).forEach(([k,v])=>{ $(`#${id}s-${k}`).innerHTML = v; dmark($(`#${id}sd-${k}`), r[k], baseRk && baseRk[k]); });
      $(`#${id}tb`).innerHTML = r.stages.map(x=>`<tr><td>${x.stage}</td><td class="num">${mass(x.m0)}</td><td class="num">${fx(x.ratio,2)}</td><td class="num">${fx(x.ve,0)}</td><td class="num">${fx(x.dv,0)}</td></tr>`).join('');
      $(`#${id}bar`).innerHTML = bar(r.breakdown);
      const fl = [];
      if (r.dv < 9400) fl.push({level:'warn', text:`This vehicle reaches ${fx(r.dv/1000,2)} km/s. Low Earth orbit takes about 9.4 km/s once gravity and drag losses are counted, so it is suborbital as configured.`});
      $(`#${id}fl`).innerHTML = fl.map(f=>`<div class="msg warn">${esc(f.text)}</div>`).join('') || `<div class="msg ok">Enough Δv for low Earth orbit, counting typical losses.</div>`;
      bh.textContent = baseRk ? 'Changes are shown against the baseline.' : 'Set a baseline, then move one slider and watch every result move.';
      last = r;
    }
    ripUpd();
    if (opts.onChange) try { opts.onChange(last, mode); } catch(e){}
  }
  let last = null, ripKey = null;
  function ripH(){
    const keys = mode === 'aircraft' ? AC_CONTROLS.map(c=>[c[0], c[1]]) : [['payload','Payload']].concat(rk.stages.flatMap((s,i)=>[[`stages.${i}.mp`,`Stage ${i+1} propellant`],[`stages.${i}.eps`,`Stage ${i+1} structural ratio`],[`stages.${i}.isp`,`Stage ${i+1} Isp`]]));
    if (!keys.some(k=>k[0]===ripKey)) ripKey = keys[0][0];
    B.querySelector(`#${id}rip`).innerHTML = `<details class="worked" style="margin:0"><summary>Sensitivity: nudge one input by 10%</summary><div class="inner"><div class="row" style="margin-top:10px"><label class="l" for="${id}rk" style="margin:0">Input</label><select id="${id}rk">${keys.map(([k,l])=>`<option value="${k}" ${k===ripKey?'selected':''}>${esc(l.replace(' C_D0',''))}</option>`).join('')}</select></div><div class="tbl"><table><thead><tr><th>Result</th><th class="num">Now</th><th class="num">After +10%</th><th class="num">Change</th></tr></thead><tbody id="${id}rt"></tbody></table></div><p class="muted" style="font-size:14px;margin:0">A change smaller than 10% means the result is insensitive to that input; larger than 10% means the vehicle amplifies it.</p></div></details>`;
    B.querySelector(`#${id}rk`).onchange = e=>{ ripKey = e.target.value; ripUpd(); };
  }
  function ripUpd(){
    const tb = B.querySelector(`#${id}rt`); if (!tb) return;
    const R = mode === 'aircraft' ? ripple('aircraft', ac, ripKey, 10) : ripple('rocket', rk, ripKey, 10);
    tb.innerHTML = R.rows.map(r=>`<tr><td>${esc(r.label)}</td><td class="num">${r.unit==='kg'?mass(r.base):sig(r.base,3)}</td><td class="num">${r.unit==='kg'?mass(r.pert):sig(r.pert,3)}</td><td class="num">${pctS(r.pct)}</td></tr>`).join('');
  }
  render();
  return {get state(){ return {mode, aircraft:Object.assign({}, ac), rocket:JSON.parse(JSON.stringify(rk))}; }, get result(){ return last; },
    set(newMode, spec){ mode = newMode; if (mode==='aircraft') ac = Object.assign({}, AC_DEFAULTS, spec); else rk = JSON.parse(JSON.stringify(spec)); render(); }};
}

/* ---------- 1.2.0: glider panel ---------- */
const GL_CONTROLS = [
  ['m','Mass','g', 2, 200, 1, 1000],
  ['b','Wingspan','cm', 10, 150, 1, 100],
  ['c','Mean chord','cm', 3, 30, 0.5, 100],
  ['e','Span efficiency <span class="vs-nt">e</span>','', 0.5, 0.95, 0.01, 1],
  ['tc','Wing thickness <span class="vs-nt">t/c</span>','%', 1, 15, 0.5, 100],
  ['CDx','Extra drag <span class="vs-nt">ΔC<sub>D0</sub></span>: fuselage, tail, roughness','', 0, 0.06, 0.001, 1],
  ['CLmax','Maximum lift coefficient <span class="vs-nt">C<sub>L,max</sub></span>','', 0.5, 1.4, 0.05, 1],
  ['h','Launch height','m', 1, 10, 0.1, 1],
  ['wind','Headwind','m/s', 0, 4, 0.1, 1]
];
function gliderPlot(r, base, narrow){
  const W = narrow ? 400 : 640, H = narrow ? 300 : 300, L = 40, Rr = 12, T = 14, B = 34;
  const lim = 2.3*r.best.V, cut = c => c.filter(p=>p[0] <= lim);
  const pts = cut(r.curve), bp = base ? cut(base.curve) : [];
  const vmax = Math.max(...pts.map(p=>p[0]), ...bp.map(p=>p[0])) * 1.05;
  const smax = Math.max(...pts.map(p=>p[1]), ...bp.map(p=>p[1])) * 1.1;
  const step = (x, n) => { const raw = x/n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw/p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10)*p; };
  const sx = v => L + v/vmax*(W - L - Rr), sy = s => T + s/smax*(H - T - B);
  const path = (ps, st) => `<path d="${ps.map((p,i)=>(i?'L':'M')+sx(p[0]).toFixed(1)+','+sy(p[1]).toFixed(1)).join('')}" style="fill:none;${st}"/>`;
  const xs = step(vmax, 6), ys = step(smax, 4); let g = '';
  for (let x = 0; x <= vmax + 1e-9; x += xs) g += `<line x1="${sx(x)}" x2="${sx(x)}" y1="${T}" y2="${H-B}" style="stroke:var(--line)"/><text x="${sx(x)}" y="${H-B+16}" text-anchor="middle" style="fill:var(--muted);font-size:12px">${+x.toFixed(6)}</text>`;
  for (let y = 0; y <= smax + 1e-9; y += ys) g += `<line x1="${L}" x2="${W-Rr}" y1="${sy(y)}" y2="${sy(y)}" style="stroke:var(--line)"/><text x="${L-6}" y="${sy(y)+4}" text-anchor="end" style="fill:var(--muted);font-size:12px">${+y.toFixed(6)}</text>`;
  const b = r.best, m = r.minSink, f = r.fly;
  /* best-glide tangent from the origin (still air) or from the headwind speed on the axis */
  const slope = b.sink/b.hz;
  const tx = Math.min(vmax, b.hz*1.25);
  const tang = `<line x1="${sx(0)}" y1="${sy(0)}" x2="${sx(tx)}" y2="${sy(slope*tx)}" style="stroke:var(--cat2);stroke-width:1.6;stroke-dasharray:6 4"/>`;
  const dot = (p, c, open) => `<circle cx="${sx(p.hz)}" cy="${sy(p.sink)}" r="5.5" style="${open?'fill:var(--surface);stroke:'+c+';stroke-width:2':'fill:'+c+';stroke:var(--surface);stroke-width:1.5'}"/>`;
  const lab = (p, t, dy, anchor='start', dx=8) => `<text x="${sx(p.hz)+dx}" y="${sy(p.sink)+dy}" text-anchor="${anchor}" style="fill:var(--ink);font-size:12px;paint-order:stroke;stroke:var(--surface);stroke-width:4px">${t}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Speed polar: sink rate against airspeed">
    <rect x="${L}" y="${T}" width="${W-L-Rr}" height="${H-T-B}" style="fill:var(--surface);stroke:var(--line)"/>${g}
    <text x="${W-Rr-4}" y="${H-B-6}" text-anchor="end" style="fill:var(--muted);font-size:12px;font-style:italic">airspeed (m/s)</text>
    <text x="${L+6}" y="${H-B-6}" style="fill:var(--muted);font-size:12px;font-style:italic">sink rate (m/s), down ↓</text>
    ${bp.length ? path(bp.map(p=>[Math.sqrt(Math.max(0,p[0]*p[0]-p[1]*p[1])), p[1]]), 'stroke:var(--faint);stroke-width:2;stroke-dasharray:3 4') : ''}
    ${path(pts.map(p=>[Math.sqrt(Math.max(0,p[0]*p[0]-p[1]*p[1])), p[1]]), 'stroke:var(--cat1);stroke-width:2.6;stroke-linejoin:round')}
    ${tang}${dot(m,'var(--cat3)')}${dot(b,'var(--cat2)')}${r.mode!=='best'?dot(f,'var(--ink)',true):''}
    ${lab(b,'best glide, L/D '+b.LD.toFixed(1), -10)}${lab(m, m.atStall?'minimum sink, at the stall':'minimum sink', 24, m.atStall?'start':'end', m.atStall?-6:-4)}${r.mode!=='best'?lab(f,r.mode==='stall'?'stalled':'trimmed', 20, 'end', -8):''}
  </svg>`;
}
function gliderPanel(el, opts={}){
  ensureStyle();
  const id = 'vg' + (++uid), keys = opts.presets || ['balsa','foam','dart'];
  let pk = opts.preset || keys[0], spec = Object.assign({}, GL_DEFAULTS, PRESETS.glider[pk].spec), trim = null, base = null, last = null;
  el.innerHTML = `<div class="tool"><div class="tool-h"><span class="t">${esc(opts.title || 'Glider polar')}</span><span class="k">${esc(opts.key || 'Vehicle Sandbox Engine ' + Vehicle.VERSION)}</span></div><div class="tool-b">
    <div class="presets">${keys.map(k=>`<button type="button" data-gp="${k}">${esc(PRESETS.glider[k].label)}</button>`).join('')}</div>
    <div class="vs-ctl" id="${id}c"></div>
    <div class="row"><div class="seg" role="group" id="${id}m"><button type="button" data-v="best" aria-pressed="true">Fly at best L/D</button><button type="button" data-v="trim" aria-pressed="false">Fly at a trimmed C<sub>L</sub></button></div>
      <span id="${id}tw" hidden style="flex:1 1 200px"><label class="l" for="${id}t" style="display:flex;justify-content:space-between">Trimmed C<sub>L</sub> <b id="${id}tv" style="font-family:var(--mono);color:var(--ink)"></b></label><input type="range" id="${id}t" min="0.1" max="1.4" step="0.01" value="0.4"></span></div>
    <div id="${id}p"></div>
    <div class="stats" id="${id}s"></div>
    <div id="${id}f"></div>
    <div class="row"><button type="button" class="ghost" id="${id}b">Set this design as the baseline</button><span class="hint" id="${id}bh"></span></div>
  </div></div>`;
  const $ = s => el.querySelector(s);
  function controls(){
    $(`#${id}c`).innerHTML = GL_CONTROLS.map(([k,l,u,mn,mx,st,sc])=>`<div><label class="l" for="${id}-${k}"><span>${l}</span> <b id="${id}-${k}v"></b></label><input type="range" id="${id}-${k}" min="${mn}" max="${mx}" step="${st}" value="${+(spec[k]*sc).toFixed(6)}"><div class="vs-d z" id="${id}-${k}d"></div></div>`).join('');
    GL_CONTROLS.forEach(([k,l,u,mn,mx,st,sc])=>{ $(`#${id}-${k}`).oninput = e=>{ spec[k] = +e.target.value/sc; render(); }; });
  }
  function render(){
    if (trim !== null) spec.CLtrim = trim; else spec.CLtrim = null;
    const r = glider(spec); last = r;
    GL_CONTROLS.forEach(([k,l,u,mn,mx,st,sc])=>{ const v = spec[k]*sc; $(`#${id}-${k}v`).textContent = (st < 0.01 ? v.toFixed(3) : st < 1 ? (+v.toFixed(2)).toString() : Math.round(v).toString()) + (u ? ' ' + u : '');
      const d = $(`#${id}-${k}d`); if (base){ const b0 = base.spec[k]*sc; d.textContent = Math.abs(v - b0) < 1e-9 ? '' : 'baseline ' + (+b0.toFixed(3)); d.className = 'vs-d z'; } else d.textContent = ''; });
    $(`#${id}tv`).textContent = (trim !== null ? trim : 0).toFixed(2);
    $(`#${id}p`).innerHTML = gliderPlot(r, base, el.clientWidth > 0 && el.clientWidth < 560);
    const f = r.fly, ch = (v, b) => base && isFinite(b) && b !== 0 ? `<div class="vs-d ${v > b*(1+1e-9) ? 'up' : v < b*(1-1e-9) ? 'dn' : 'z'}">${pctS(100*(v/b - 1))}</div>` : '';
    const B = base;
    const st = [
      ['Wing area and aspect ratio', `${fx(r.S*1e4,0)} cm² <span class="u">AR ${sig(r.AR,3)}</span>`, ch(r.AR, B&&B.AR)],
      ['Wing loading', `${sig(r.wingLoading*10,3)} g/dm² <span class="u">${sig(r.wingLoading,3)} kg/m²</span>`, ch(r.wingLoading, B&&B.wingLoading)],
      [r.mode==='best' ? 'Best glide ratio L/D' : 'Glide ratio L/D (as trimmed)', `${sig(f.LD,3)} <span class="u">of ${sig(r.best.LD,3)} best</span>`, ch(f.LD, B&&B.fly.LD)],
      ['Lift coefficient flown', `${sig(f.CL,2)} <span class="u">best ${sig(r.best.CL,2)}, stall ${sig(r.spec.CLmax,2)}</span>`, ''],
      ['Airspeed', `${sig(f.V,3)} m/s <span class="u">${sig(f.V*3.6,3)} km/h</span>`, ch(f.V, B&&B.fly.V)],
      ['Sink rate', `${sig(f.sink,2)} m/s <span class="u">min ${sig(r.minSink.sink,2)} at ${sig(r.minSink.V,2)} m/s</span>`, ch(f.sink, B&&B.fly.sink)],
      ['Reynolds number', `${fx(f.Re,0)}`, ch(f.Re, B&&B.fly.Re)],
      ['Drag coefficient', `C<sub>D0</sub> ${sig(f.CD0,3)} <span class="u">induced ${sig(f.CD - f.CD0,2)}</span>`, ch(f.CD, B&&B.fly.CD)],
      [`Glide from ${sig(r.spec.h,2)} m`, `${sig(r.distance,3)} m <span class="u">${sig(r.time,2)} s${r.spec.wind>0?`; still air ${sig(r.stillDistance,3)} m`:''}</span>`, ch(r.distance, B&&B.distance)]
    ];
    $(`#${id}s`).innerHTML = st.map(([l,v,d])=>`<div class="stat"><div class="lb">${l}</div><div class="v">${v}</div>${d}</div>`).join('');
    $(`#${id}f`).innerHTML = r.flags.map(fl=>`<div class="msg ${fl.level==='bad'?'bad':fl.level==='warn'?'warn':''}" ${fl.level==='info'?'style="background:var(--sunk);color:var(--muted)"':''}>${esc(fl.text)}</div>`).join('');
    $(`#${id}bh`).textContent = base ? 'Dashed gray curve and percentages: the baseline.' : 'Set a baseline, then change one thing and compare.';
    if (opts.onChange) try { opts.onChange(r); } catch(e){}
  }
  el.querySelectorAll('[data-gp]').forEach(b=>b.onclick=()=>{ pk = b.dataset.gp; spec = Object.assign({}, GL_DEFAULTS, PRESETS.glider[pk].spec); controls(); render(); });
  el.querySelectorAll(`#${id}m button`).forEach(b=>b.onclick=()=>{ el.querySelectorAll(`#${id}m button`).forEach(x=>x.setAttribute('aria-pressed', x===b));
    if (b.dataset.v === 'trim'){ trim = +$(`#${id}t`).value; $(`#${id}tw`).hidden = false; } else { trim = null; $(`#${id}tw`).hidden = true; } render(); });
  $(`#${id}t`).oninput = e=>{ trim = +e.target.value; render(); };
  $(`#${id}b`).onclick = ()=>{ base = JSON.parse(JSON.stringify(last)); render(); };
  controls(); render();
  return {get result(){ return last; }, get spec(){ return Object.assign({}, spec); }, set(s){ spec = Object.assign({}, GL_DEFAULTS, s); controls(); render(); }};
}

/* ---------- 1.4.0: water-rocket panel ---------- */
const WR_CONTROLS = [   // key, label, unit, min, max, step, scale (spec SI → slider units)
  ['Vw','Water','L', 0, 4, 0.05, 1000],
  ['pg','Pressure (gauge)','bar', 1, 6, 0.1, 1e-5],
  ['dn','Nozzle diameter','mm', 4, 22, 0.5, 1000],
  ['md','Dry mass (bottle, fins, nose)','g', 50, 400, 5, 1000],
  ['Vb','Bottle volume','L', 0.5, 4, 0.1, 1000],
  ['D','Body diameter','cm', 6, 12, 0.1, 100],
  ['CD','Drag coefficient <span class="vs-nt">C<sub>D</sub></span>','', 0.2, 0.8, 0.01, 1]
];
/* a small SVG line plot: series of [x, y] points, optional dots with labels */
function miniPlot(o){
  const W = 360, H = 252, L = 44, Rr = 10, T = 12, B = 46;
  const step = (x, n) => { const raw = x/n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw/p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10)*p; };
  const xmax = o.xmax, ymax = o.ymax, sx = v => L + v/xmax*(W - L - Rr), sy = v => H - B - v/ymax*(H - T - B);
  const xs = o.xstep || step(xmax, 5), ys = o.ystep || step(ymax, 4); let g = '';
  for (let x = 0; x <= xmax + 1e-9; x += xs) g += `<line x1="${sx(x)}" x2="${sx(x)}" y1="${T}" y2="${H-B}" style="stroke:var(--line)"/><text x="${sx(x)}" y="${H-B+15}" text-anchor="middle" style="fill:var(--muted);font-size:11.5px">${+(x*(o.xk||1)).toFixed(6)}</text>`;
  for (let y = 0; y <= ymax + 1e-9; y += ys) g += `<line x1="${L}" x2="${W-Rr}" y1="${sy(y)}" y2="${sy(y)}" style="stroke:var(--line)"/><text x="${L-5}" y="${sy(y)+4}" text-anchor="end" style="fill:var(--muted);font-size:11.5px">${+y.toFixed(6)}</text>`;
  const path = (ps, st) => ps.length ? `<path d="${ps.map((p,i)=>(i?'L':'M')+sx(Math.min(p[0], xmax)).toFixed(1)+','+sy(Math.max(0, Math.min(p[1], ymax))).toFixed(1)).join('')}" style="fill:none;${st}"/>` : '';
  const dots = (o.dots||[]).filter(d=>isFinite(d.x) && isFinite(d.y)).map(d=>`<circle cx="${sx(d.x)}" cy="${sy(d.y)}" r="4.5" style="${d.open?'fill:var(--surface);stroke:'+d.c+';stroke-width:2':'fill:'+d.c+';stroke:var(--surface);stroke-width:1.5'}"/>${d.t?`<text x="${sx(d.x)+(d.dx||7)}" y="${sy(d.y)+(d.dy||-7)}" text-anchor="${d.a||'start'}" style="fill:var(--ink);font-size:11.5px;paint-order:stroke;stroke:var(--surface);stroke-width:4px">${d.t}</text>`:''}`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="${esc(o.aria)}">
    <rect x="${L}" y="${T}" width="${W-L-Rr}" height="${H-T-B}" style="fill:var(--surface);stroke:var(--line)"/>${o.band || ''}${g}
    <text x="${W-Rr}" y="${H-6}" text-anchor="end" style="fill:var(--muted);font-size:11.5px;font-style:italic">${o.xlab}</text>
    <text x="${L+6}" y="${T+14}" style="fill:var(--muted);font-size:11.5px;font-style:italic">${o.ylab}</text>
    ${(o.series||[]).map(s=>path(s.pts, s.st)).join('')}${dots}</svg>`;
}
function waterRocketPanel(el, opts={}){
  ensureStyle();
  const id = 'vw' + (++uid), keys = opts.presets || Object.keys(PRESETS.waterRocket);
  let pk = opts.preset || keys[0], spec = Object.assign({}, WR_DEFAULTS, PRESETS.waterRocket[pk].spec), base = null, baseSweep = null, last = null, sweep = null, timer = null;
  el.innerHTML = `<div class="tool"><div class="tool-h"><span class="t">${esc(opts.title || 'Water rocket')}</span><span class="k">${esc(opts.key || 'Vehicle Sandbox Engine ' + Vehicle.VERSION)}</span></div><div class="tool-b">
    <div class="presets">${keys.map(k=>`<button type="button" data-wp="${k}">${esc(PRESETS.waterRocket[k].label)}</button>`).join('')}</div>
    <div class="vs-ctl" id="${id}c"></div>
    <div class="vs-wplots" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px">
      <figure style="margin:0"><div id="${id}pT"></div><figcaption class="hint" style="margin-top:2px">Thrust during the burn: water, then a short pulse of air.</figcaption></figure>
      <figure style="margin:0"><div id="${id}pH"></div><figcaption class="hint" style="margin-top:2px">Height through the flight${'<span id="'+id+'bl"></span>'}.</figcaption></figure>
      <figure style="margin:0"><div id="${id}pS"></div><figcaption class="hint" style="margin-top:2px" id="${id}sc">Apogee against water fill, everything else held.</figcaption></figure>
    </div>
    <div class="stats vs-wst" id="${id}s"></div>
    <div id="${id}f" style="display:grid;gap:6px"></div>
    <div class="row"><button type="button" class="ghost" id="${id}b">Set this design as the baseline</button><span class="hint" id="${id}bh"></span></div>
  </div></div>`;
  const $ = s => el.querySelector(s);
  const label = (k, v) => k === 'pg' ? `${v.toFixed(1)} bar · ${Math.round(v*14.5038)} psi` : k === 'Vw' ? `${v.toFixed(2)} L · ${Math.round(100*spec.Vw/spec.Vb)}%` : k === 'CD' ? v.toFixed(2) : k === 'D' ? `${v.toFixed(1)} cm` : (+v.toFixed(2)).toString() + ' ' + WR_CONTROLS.find(c=>c[0]===k)[2];
  function controls(){
    $(`#${id}c`).innerHTML = WR_CONTROLS.map(([k,l,u,mn,mx,st,sc])=>`<div><label class="l" for="${id}-${k}"><span>${l}</span> <b id="${id}-${k}v"></b></label><input type="range" id="${id}-${k}" min="${mn}" max="${k==='Vw' ? +(spec.Vb*1000).toFixed(2) : mx}" step="${st}" value="${+(spec[k]*sc).toFixed(6)}"><div class="vs-d z" id="${id}-${k}d"></div></div>`).join('');
    WR_CONTROLS.forEach(([k,l,u,mn,mx,st,sc])=>{ $(`#${id}-${k}`).oninput = e=>{ spec[k] = +e.target.value/sc;
      if (k === 'Vb'){ const w = $(`#${id}-Vw`); w.max = +(spec.Vb*1000).toFixed(2); if (spec.Vw > spec.Vb){ spec.Vw = spec.Vb; w.value = +(spec.Vb*1000).toFixed(2); } }
      render(); }; });
  }
  function sweepLater(){ clearTimeout(timer); $(`#${id}sc`).textContent = 'Apogee against water fill: updating…'; timer = setTimeout(()=>{ sweep = waterRocketSweep(spec); drawSweep(); }, 220); }
  function drawSweep(){
    if (!sweep) return;
    const r = last, cur = r && r.status === 'ok' ? r.apogee : 0, ymax = Math.max(...sweep.pts.map(p=>p[1]), baseSweep ? Math.max(...baseSweep.pts.map(p=>p[1])) : 0, cur, 1)*1.12;
    $(`#${id}pS`).innerHTML = miniPlot({xmax:1, xk:100, xstep:0.2, ymax, xlab:'water fill (% of bottle)', ylab:'apogee (m)', aria:'Apogee against water fill',
      series:[baseSweep ? {pts:baseSweep.pts, st:'stroke:var(--faint);stroke-width:2;stroke-dasharray:3 4'} : null, {pts:sweep.pts, st:'stroke:var(--cat1);stroke-width:2.4'}].filter(Boolean),
      dots:[{x:sweep.bestFill, y:sweep.bestApogee, c:'var(--cat2)', t:`best ${Math.round(sweep.bestFill*100)}%`, a: sweep.bestFill > 0.6 ? 'end' : 'start', dx: sweep.bestFill > 0.6 ? -7 : 7}, {x:spec.Vw/spec.Vb, y:cur, c:'var(--ink)', open:true}]});
    $(`#${id}sc`).textContent = `Apogee against water fill, everything else held. Best: ${Math.round(sweep.bestFill*100)}% (${(sweep.bestFill*spec.Vb*1000).toFixed(2)} L), ${sig(sweep.bestApogee,3)} m.`;
  }
  function render(){
    const r = waterRocket(spec); last = r;
    WR_CONTROLS.forEach(([k,l,u,mn,mx,st,sc])=>{ const v = spec[k]*sc; $(`#${id}-${k}v`).textContent = label(k, v);
      const d = $(`#${id}-${k}d`); if (base){ const b0 = base.spec[k]*sc; d.textContent = Math.abs(v - b0) < 1e-9 ? '' : 'baseline ' + (+b0.toFixed(3)); } else d.textContent = ''; });
    const ok = r.status === 'ok', B = base && base.status === 'ok' ? base : null;
    /* thrust curve over the burn */
    const tb = ok ? r.burnout.t : 0.1, tbB = B ? B.burnout.t : 0, xT = Math.max(tb, tbB, 1e-3)*1.12;
    const thr = c => c.filter(p=>p[0] <= xT*1.0001).map(p=>[p[0], p[3]]);
    const yT = Math.max(r.T0 || 1, B ? B.T0 : 0, r.maxT || 0, B ? B.maxT : 0)*1.12;
    $(`#${id}pT`).innerHTML = miniPlot({xmax:xT, xk:1000, ymax:yT, xlab:'time (ms)', ylab:'thrust (N)', aria:'Thrust against time',
      series:[B ? {pts:thr(B.curve), st:'stroke:var(--faint);stroke-width:2;stroke-dasharray:3 4'} : null, {pts:thr(r.curve), st:'stroke:var(--cat2);stroke-width:2.4'}].filter(Boolean),
      dots: ok && r.water ? [{x:r.water.t, y:0, c:'var(--cat1)', t:'water out', dy:-8, a: r.water.t > 0.6*xT ? 'end' : 'start', dx: r.water.t > 0.6*xT ? -7 : 7}] : []});
    /* height through the flight */
    const xH = Math.max(ok ? r.tFlight : 1, B ? B.tFlight : 0, 0.5)*1.04, yH = Math.max(ok ? r.apogee : 1, B ? B.apogee : 0, 1)*1.15;
    $(`#${id}pH`).innerHTML = miniPlot({xmax:xH, ymax:yH, xlab:'time (s)', ylab:'height (m)', aria:'Height against time',
      series:[B ? {pts:B.curve.map(p=>[p[0], p[1]]), st:'stroke:var(--faint);stroke-width:2;stroke-dasharray:3 4'} : null, {pts:ok ? r.curve.map(p=>[p[0], p[1]]) : [], st:'stroke:var(--cat1);stroke-width:2.4'}].filter(Boolean),
      dots: ok ? [{x:r.burnout.t, y:r.burnout.h, c:'var(--cat2)', t:'burnout', dy:4, dx:9}, {x:r.tApogee, y:r.apogee, c:'var(--cat3)', t:`apogee ${sig(r.apogee,3)} m`, dy:-8, a: r.tApogee > 0.55*xH ? 'end' : 'start', dx: r.tApogee > 0.55*xH ? -7 : 7}] : []});
    $(`#${id}bl`).textContent = B ? '; dashed gray: the baseline' : '';
    /* stats */
    const ch = (v, b) => B && isFinite(b) && b !== 0 && isFinite(v) ? (Math.abs(100*(v/b - 1)) < 0.05 ? '<div class="vs-d z">unchanged</div>' : `<div class="vs-d ${v > b ? 'up' : 'dn'}">${pctS(100*(v/b - 1))}</div>`) : '';
    const st = ok ? [
      ['Starting thrust', `${sig(r.T0,3)} N <span class="u">${sig(r.TW0,3)} × weight</span>`, ch(r.T0, B&&B.T0)],
      ['Burn time', `${sig(r.burnout.t*1000,3)} ms <span class="u">water ${r.water ? sig(r.water.t*1000,3) : 0}, air ${r.air ? sig(r.air.dt*1000,2) : 0}</span>`, ch(r.burnout.t, B&&B.burnout.t)],
      ['Burnout speed', `${sig(r.burnout.v,3)} m/s <span class="u">at ${sig(r.burnout.h,2)} m</span>`, ch(r.burnout.v, B&&B.burnout.v)],
      ['Peak acceleration', `${sig(r.maxAcc/G0,3)} g`, ch(r.maxAcc, B&&B.maxAcc)],
      ['Apogee', `${sig(r.apogee,3)} m <span class="u">${sig(r.coastFree,3)} m without drag</span>`, ch(r.apogee, B&&B.apogee)],
      ['Time to apogee, total flight', `${sig(r.tApogee,3)} s <span class="u">${sig(r.tFlight,3)} s up and down, no parachute</span>`, ch(r.tFlight, B&&B.tFlight)],
      ['Total impulse', `${sig(r.J,3)} N·s <span class="u">water ${sig(r.Jwater,3)}, air ${sig(r.Jair,2)}</span>`, ch(r.J, B&&B.J)],
      ['Effective exhaust speed', `${sig(r.ue,3)} m/s <span class="u">I<sub>sp</sub> ${sig(r.Isp,2)} s</span>`, ch(r.ue, B&&B.ue)],
      ['Δv budget to burnout', `${sig(r.budget.ideal,3)} <span class="u">− ${sig(r.budget.grav,2)} gravity − ${sig(r.budget.drag,2)} drag = ${sig(r.budget.v,3)} m/s</span>`, '']
    ] : [['Starting thrust', `${sig(r.T0,3)} N <span class="u">weight ${sig(r.W0,3)} N</span>`, '']];
    $(`#${id}s`).innerHTML = st.map(([l,v,d])=>`<div class="stat"><div class="lb">${l}</div><div class="v">${v}</div>${d}</div>`).join('');
    $(`#${id}f`).innerHTML = r.flags.map(fl=>`<div class="msg ${fl.level==='bad'?'bad':fl.level==='warn'?'warn':''}" ${fl.level==='info'?'style="background:var(--sunk);color:var(--muted)"':''}>${esc(fl.text)}</div>`).join('');
    $(`#${id}bh`).textContent = base ? 'Dashed gray curves and percentages: the baseline.' : 'Set a baseline, then change one thing and compare.';
    drawSweep(); sweepLater();
    if (opts.onChange) try { opts.onChange(r); } catch(e){}
  }
  el.querySelectorAll('[data-wp]').forEach(b=>b.onclick=()=>{ pk = b.dataset.wp; spec = Object.assign({}, WR_DEFAULTS, PRESETS.waterRocket[pk].spec); controls(); render(); });
  $(`#${id}b`).onclick = ()=>{ base = JSON.parse(JSON.stringify(last)); baseSweep = sweep; render(); };
  controls(); render();
  return {get result(){ return last; }, get spec(){ return Object.assign({}, spec); }, get sweep(){ return sweep; }, set(s){ spec = Object.assign({}, WR_DEFAULTS, s); controls(); render(); }};
}

/* ---------- 1.5.0: circular-orbit calculator and Δv budget builder ---------- */
const ORB_STYLE = `.vo-wrap{display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:16px;align-items:start}
@media (max-width:640px){.vo-wrap{grid-template-columns:1fr}.vo-fig{max-width:320px;margin:0 auto;width:100%}}
.vo-num{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-family:var(--ui);font-size:13px;color:var(--muted)}
.vo-num input{width:120px}
.vb-legs{display:grid;gap:8px}
.vb-leg{border:1px solid var(--line);border-radius:8px;padding:8px 10px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;align-items:center}
.vb-leg .nm{font-family:var(--ui);font-size:14px;font-weight:700;display:flex;gap:8px;align-items:baseline}
.vb-leg .nm i{width:10px;height:10px;border-radius:2px;display:inline-block;flex:none}
.vb-leg .dv{font-family:var(--mono);font-size:15px;font-weight:600;text-align:right;white-space:nowrap}
.vb-leg .ps{grid-column:1/-1;display:flex;gap:8px 14px;flex-wrap:wrap;align-items:center;font-family:var(--ui);font-size:12.5px;color:var(--muted)}
.vb-leg .ps input{width:84px;padding:4px 6px;font-size:13px}
.vb-leg .ps select{padding:4px 6px;font-size:12.5px}
.vb-leg .ps button{padding:3px 9px;font-size:12px;font-weight:400}
.vb-add{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.vb-add select{font-size:13px}`;
function ensureOrbStyle(){ ensureStyle(); if (document.getElementById('vehicle-orb-style')) return; const st = document.createElement('style'); st.id = 'vehicle-orb-style'; st.textContent = ORB_STYLE; document.head.appendChild(st); }
const HLO = 150e3, HHI = 400000e3;
const hFromX = x => HLO*Math.pow(HHI/HLO, x/1000), xFromH = h => 1000*Math.log(Math.max(HLO, Math.min(HHI, h))/HLO)/Math.log(HHI/HLO);
const dur = s => !isFinite(s) ? '—' : s < 120 ? fx(s, 1) + ' s' : s < 7200 ? fx(s/60, 1) + ' min' : s < 3*86400 ? fx(s/3600, 2) + ' h' : s < 3*365.25*86400 ? fx(s/86400, 1) + ' days' : fx(s/(365.25*86400), 1) + ' years';
const km = m => Math.abs(m) >= 1e5 ? fx(m/1000, 0) + ' km' : fx(m/1000, 1) + ' km';
function orbitPicture(c){
  /* to scale: the orbit radius maps to 150 px when it is far out; Earth fills the frame for low orbits */
  const W = 340, cx = 170, cy = 170, O = orbit, r = c.r, scale = Math.min(150/r, 130/O.RE);
  const re = O.RE*scale, ro = r*scale, ang = Math.asin(Math.min(1, O.RE/r));
  const geoR = O.radiusForPeriod(O.DAY_SID)*scale;
  const arc = (a0, a1, st) => { const p = a => [cx + ro*Math.cos(a), cy - ro*Math.sin(a)]; const [x0,y0] = p(a0), [x1,y1] = p(a1); const large = (a1 - a0) > Math.PI ? 1 : 0;
    return `<path d="M${x0.toFixed(2)},${y0.toFixed(2)} A${ro.toFixed(2)},${ro.toFixed(2)} 0 ${large} 0 ${x1.toFixed(2)},${y1.toFixed(2)}" style="fill:none;${st}"/>`; };
  /* shadow to the right (Sun to the left) */
  const shadow = `<rect x="${cx}" y="${cy - re}" width="${W - cx}" height="${2*re}" style="fill:var(--ink);fill-opacity:.07"/>`;
  const sat = [cx + ro*Math.cos(2.2), cy - ro*Math.sin(2.2)], tv = [-Math.sin(2.2), -Math.cos(2.2)];
  const vlen = 34;
  return `<svg viewBox="0 0 ${W} ${W}" style="width:100%;height:auto;display:block" role="img" aria-label="Earth and a circular orbit at ${Math.round(c.h/1000)} km, drawn to scale, with the Earth's shadow">
    <defs><marker id="voar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 z" style="fill:var(--cat2)"/></marker></defs>
    <rect x="0" y="0" width="${W}" height="${W}" rx="8" style="fill:var(--sunk)"/>
    ${shadow}
    ${geoR < 165 && Math.abs(geoR - ro) > 3 ? `<circle cx="${cx}" cy="${cy}" r="${geoR.toFixed(2)}" style="fill:none;stroke:var(--faint);stroke-width:1;stroke-dasharray:3 4"/><text x="${cx}" y="${(cy - geoR - 5).toFixed(1)}" text-anchor="middle" style="fill:var(--muted);font-size:11px;font-family:var(--ui)">GEO</text>` : ''}
    <circle cx="${cx}" cy="${cy}" r="${re.toFixed(2)}" style="fill:var(--accent-soft);stroke:var(--cat1);stroke-width:1.4"/>
    ${arc(ang, 2*Math.PI - ang, 'stroke:var(--cat2);stroke-width:2.4')}
    ${arc(-ang, ang, 'stroke:var(--faint);stroke-width:2.4;stroke-dasharray:4 3')}
    <circle cx="${sat[0].toFixed(2)}" cy="${sat[1].toFixed(2)}" r="4.5" style="fill:var(--cat2);stroke:var(--surface);stroke-width:1.5"/>
    <line x1="${sat[0].toFixed(2)}" y1="${sat[1].toFixed(2)}" x2="${(sat[0] + vlen*tv[0]).toFixed(2)}" y2="${(sat[1] + vlen*tv[1]).toFixed(2)}" style="stroke:var(--cat2);stroke-width:2" marker-end="url(#voar)"/>
    <text x="10" y="20" style="fill:var(--muted);font-size:11.5px;font-family:var(--ui)">← sunlight</text>
    <text x="${W - 8}" y="${(cy - re - 6).toFixed(1)}" text-anchor="end" style="fill:var(--muted);font-size:11.5px;font-family:var(--ui)">shadow</text>
    <text x="10" y="${W - 10}" style="fill:var(--muted);font-size:11.5px;font-family:var(--ui)">to scale · Earth ${fx(O.RE/1000*2, 0)} km across</text>
  </svg>`;
}
function orbitPanel(el, opts={}){
  ensureOrbStyle();
  const O = orbit, id = 'vo' + (++uid), keys = opts.presets || Object.keys(PRESETS.orbit);
  let h = opts.h || PRESETS.orbit[keys[0]].h, B = PRESETS.orbit[keys[0]].B || 100, sol = 1, base = null, last = null;
  el.innerHTML = `<div class="tool"><div class="tool-h"><span class="t">${esc(opts.title || 'Circular-orbit calculator')}</span><span class="k">${esc(opts.key || 'Vehicle Sandbox Engine ' + Vehicle.VERSION)}</span></div><div class="tool-b">
    <div class="presets">${keys.map(k=>`<button type="button" data-op="${k}">${esc(PRESETS.orbit[k].label)}</button>`).join('')}</div>
    <div class="vo-wrap"><div class="vo-fig" id="${id}fig"></div><div style="display:grid;gap:12px;min-width:0">
      <div><label class="l" for="${id}h"><span>Altitude above the mean surface (log scale)</span> <b id="${id}hv" style="font-family:var(--mono);color:var(--ink);text-transform:none"></b></label><input type="range" id="${id}h" min="0" max="1000" step="1"></div>
      <div class="vo-num"><label for="${id}hn">or type an altitude</label><input type="number" id="${id}hn" min="150" max="400000" step="1"> km</div>
      <div id="${id}drag"><label class="l" for="${id}B"><span>Ballistic coefficient m/(C<sub>D</sub>A), for drag</span> <b id="${id}Bv" style="font-family:var(--mono);color:var(--ink);text-transform:none"></b></label><input type="range" id="${id}B" min="0" max="1000" step="1">
        <div class="row" style="margin-top:8px"><div class="seg" id="${id}sol" role="group" aria-label="Solar activity">${[[0.5,'Quiet Sun ×0.5'],[1,'Average'],[3,'Active Sun ×3']].map(([v,l])=>`<button type="button" data-s="${v}" aria-pressed="${v===1}">${l}</button>`).join('')}</div></div></div>
    </div></div>
    <div class="stats vs-wst" id="${id}s"></div>
    <div id="${id}f" style="display:grid;gap:6px"></div>
    <div class="row"><button type="button" class="ghost" id="${id}b">Set this orbit as the baseline</button><span class="hint" id="${id}bh"></span></div>
  </div></div>`;
  const $ = s => el.querySelector(s);
  const bFromX = x => 10*Math.pow(100, x/1000), xFromB = b => 1000*Math.log(b/10)/Math.log(100);
  function sync(){ $(`#${id}h`).value = Math.round(xFromH(h)); $(`#${id}hn`).value = Math.round(h/1000); $(`#${id}B`).value = Math.round(xFromB(Math.max(10, Math.min(1000, B)))); }
  function render(){
    const c = O.circ(h); last = c;
    $(`#${id}hv`).textContent = km(h); $(`#${id}Bv`).textContent = fx(B, 0) + ' kg/m²';
    $(`#${id}fig`).innerHTML = orbitPicture(c);
    const low = h < 1000e3; $(`#${id}drag`).style.display = low ? '' : 'none';
    const d = low ? O.decay(h, B, sol) : null, life = low ? O.lifetime(h, B, sol) : Infinity;
    const H = h > 200e3 + 1 ? O.hohmann(O.RE + 200e3, c.r) : null;
    const ch = (v, b) => base && isFinite(b) && b !== 0 && isFinite(v) ? (Math.abs(100*(v/b - 1)) < 0.05 ? '<div class="vs-d z">unchanged</div>' : `<div class="vs-d ${v > b ? 'up' : 'dn'}">${pctS(100*(v/b - 1))}</div>`) : '';
    const st = [
      ['Orbital speed', `${fx(c.v/1000, 3)} km/s <span class="u">${fx(c.v*3.6, 0)} km/h; ground track ${fx(c.groundSpeed/1000, 2)} km/s</span>`, ch(c.v, base && base.v)],
      ['Period', `${dur(c.T)} <span class="u">${c.perDay >= 1 ? fx(c.perDay, 2) + ' orbits a day' : 'one orbit every ' + fx(1/c.perDay, 1) + ' days'}</span>`, ch(c.T, base && base.T)],
      ['Gravity there', `${fx(c.g, 3)} m/s² <span class="u">${fx(100*c.gRatio, 1)}% of the surface value: falling, not weightless</span>`, ch(c.g, base && base.g)],
      ['Energy per kilogram', `${fx((c.ke + c.pe)/1e6, 1)} MJ <span class="u">speed ${fx(c.ke/1e6, 1)} + height ${fx(c.pe/1e6, 1)}: ${fx(100*c.keShare, 0)}% is speed</span>`, ch(c.ke + c.pe, base && base.ke + base.pe)],
      ['Escape', `${fx(c.vEsc/1000, 2)} km/s <span class="u">Δv ${fx(c.dvEsc, 0)} m/s from this orbit</span>`, ch(c.dvEsc, base && base.dvEsc)],
      ['From a 200 km parking orbit', H ? `${fx(H.dv, 0)} m/s <span class="u">Hohmann ${fx(H.dv1, 0)} + ${fx(H.dv2, 0)}, ${dur(H.tof)} coasting</span>` : `— <span class="u">at or below 200 km</span>`, H && base && base.H ? ch(H.dv, base.H.dv) : ''],
      ['Longest eclipse', `${dur(c.ecl.te)} <span class="u">${fx(100*c.ecl.frac, 1)}% of the orbit, Sun in the orbit plane</span>`, ch(c.ecl.te, base && base.ecl.te)],
      ['Signal delay, straight down', `${fx(c.delay*1000, c.delay < 0.01 ? 2 : 0)} ms <span class="u">one way; ${fx(2*c.delay*1000, c.delay < 0.01 ? 2 : 0)} ms up and back</span>`, ch(c.delay, base && base.delay)]
    ];
    if (low) st.push(['Drag', `${d.dhPerDay >= 10 ? fx(d.dhPerDay, 0) : fx(d.dhPerDay, 2)} m/day <span class="u">altitude lost; ${d.dvPerYear >= 10 ? fx(d.dvPerYear, 0) : fx(d.dvPerYear, 2)} m/s a year to hold it; ρ ${d.rho.toExponential(2)} kg/m³</span>`, ''],
      ['Lifetime without reboost', `${dur(life)} <span class="u">to 150 km, then re-entry within days</span>`, '']);
    $(`#${id}s`).innerHTML = st.map(([l,v,dd])=>`<div class="stat"><div class="lb">${l}</div><div class="v">${v}</div>${dd}</div>`).join('');
    const fl = [], rG = O.radiusForPeriod(O.DAY_SID);
    if (h < 180e3) fl.push(['warn', 'Below about 180 km the air is dense enough that an orbit lasts days or hours. Rockets use such orbits only as a brief parking stop.']);
    if (Math.abs(c.r/rG - 1) < 0.002) fl.push(['ok', `Geostationary radius: one orbit per sidereal day (23 h 56 min), so a satellite over the equator stays over one longitude. Quoted as 35,786 km above the equator's 6,378 km radius; this calculator measures from the 6,371 km mean radius.`]);
    else if (Math.abs(c.T/(O.DAY_SID/2) - 1) < 0.002) fl.push(['ok', 'Half a sidereal day: the period of the GPS constellation, which repeats its ground track every day.']);
    if (h > 300000e3) fl.push(['info', `The real Moon takes 27.3 days. This two-body calculation (Earth's μ alone) gives ${fx(c.T/86400, 2)}: the Moon's own mass is about 1.2% of the Earth's, which shortens the true period.`]);
    if (h > 1000e3 && h < 6000e3) fl.push(['info', 'This altitude is in the inner radiation belt (roughly 1,000 to 6,000 km), where trapped protons damage electronics and solar cells; most satellites avoid it.']);
    if (h >= 13000e3 && h <= 60000e3 && Math.abs(c.r/rG - 1) >= 0.002) fl.push(['info', 'This altitude is in the outer radiation belt (roughly 13,000 to 60,000 km) of trapped electrons; GPS and geostationary satellites are hardened for it.']);
    $(`#${id}f`).innerHTML = fl.map(([lv,t])=>`<div class="msg ${lv==='warn'?'warn':lv==='ok'?'ok':''}" ${lv==='info'?'style="background:var(--sunk);color:var(--muted)"':''}>${esc(t)}</div>`).join('');
    $(`#${id}bh`).textContent = base ? `Baseline ${km(base.h)}; percentages compare with it.` : 'Set a baseline, then move to another orbit and compare.';
    last.H = H;
    if (opts.onChange) try { opts.onChange(c); } catch(e){}
  }
  el.querySelectorAll('[data-op]').forEach(b=>b.onclick=()=>{ const p = PRESETS.orbit[b.dataset.op]; h = p.h; if (p.B) B = p.B; sync(); render(); });
  $(`#${id}h`).oninput = e=>{ h = Math.round(hFromX(+e.target.value)/1000)*1000; $(`#${id}hn`).value = Math.round(h/1000); render(); };
  $(`#${id}hn`).onchange = e=>{ const v = +e.target.value; if (isFinite(v) && v > 0){ h = Math.max(HLO, Math.min(HHI, v*1000)); sync(); render(); } else sync(); };
  $(`#${id}B`).oninput = e=>{ B = Math.round(bFromX(+e.target.value)); render(); };
  el.querySelectorAll(`#${id}sol button`).forEach(b=>b.onclick=()=>{ sol = +b.dataset.s; el.querySelectorAll(`#${id}sol button`).forEach(x=>x.setAttribute('aria-pressed', x===b)); render(); });
  $(`#${id}b`).onclick = ()=>{ base = last; render(); };
  sync(); render();
  return {get result(){ return last; }, set(hh, bb){ h = hh; if (bb) B = bb; sync(); render(); }};
}
/* the Δv budget builder */
const LEG_TYPES = {
  launch:{label:'Launch to a circular orbit', by:'launcher', ps:[['h','altitude','km',1e3]]},
  gtoPeri:{label:'Transfer burn to GEO altitude (perigee)', by:'launcher', ps:[['h','from','km',1e3]]},
  geoApo:{label:'Circularize at GEO and remove inclination', by:'craft', ps:[['h','perigee','km',1e3],['inc','inclination','°',1]]},
  hoh:{label:'Hohmann transfer', by:'craft', ps:[['h','from','km',1e3],['h2','to','km',1e3]]},
  plane:{label:'Plane change', by:'craft', ps:[['h','at','km',1e3],['di','by','°',1]]},
  escape:{label:'Escape from orbit', by:'craft', ps:[['h','from','km',1e3]]},
  keep:{label:'Station-keeping', by:'craft', ps:[['years','for','years',1],['rate','at','m/s a year',1]]},
  reboost:{label:'Reboost against drag', by:'craft', ps:[['h','at','km',1e3],['years','for','years',1],['B','m/(C_D A)','kg/m²',1]]},
  deorbit:{label:'Deorbit burn (perigee to 50 km)', by:'craft', ps:[['h','from','km',1e3]]},
  custom:{label:'Other maneuver', by:'craft', ps:[['dv','Δv','m/s',1]]}
};
function legDv(l, lat){
  const O = orbit, r = h => O.RE + h;
  switch (l.type){
    case 'launch': { const L = O.launch(l.h, lat); return {dv:L.dv, note:`${fx(L.v,0)} orbital + ${fx(L.grav + L.drag + L.steer,0)} losses − ${fx(L.rot,0)} rotation`}; }
    case 'gtoPeri': { const G = O.geo(l.h, 0); return {dv:G.dvPeri, note:`ellipse to ${fx(G.hGeo/1000,0)} km, ${dur(G.tof)} to apogee`}; }
    case 'geoApo': { const G = O.geo(l.h, l.inc); return {dv:G.dvApo, note:`${fx(G.dvApoPlain,0)} to circularize alone; ${fx(G.dvApoSeparate,0)} if done as two burns`}; }
    case 'hoh': { const H = O.hohmann(r(l.h), r(l.h2)); return {dv:H.dv, note:`${fx(H.dv1,0)} + ${fx(H.dv2,0)}, ${dur(H.tof)}`}; }
    case 'plane': { const v = O.vcirc(r(l.h)); return {dv:O.planeChange(v, l.di), note:`2v sin(Δi/2) at ${fx(v,0)} m/s`}; }
    case 'escape': { const E = O.escape(l.h); return {dv:E.dv, note:`(√2 − 1) × ${fx(E.v,0)} m/s`}; }
    case 'keep': return {dv:l.years*l.rate, note:`${l.years} × ${l.rate}`};
    case 'reboost': { const D = O.decay(l.h, l.B); return {dv:D.dvPerYear*l.years, note:`${fx(D.dvPerYear,1)} m/s a year, average Sun`}; }
    case 'deorbit': { const rr = r(l.h), a = (rr + O.RE + 50e3)/2; return {dv:O.vcirc(rr) - O.vis(rr, a), note:'lowers the perigee into the atmosphere'}; }
    default: return {dv:+l.dv || 0, note:''};
  }
}
function dvBudgetPanel(el, opts={}){
  ensureOrbStyle();
  const O = orbit, id = 'vb' + (++uid), keys = opts.presets || Object.keys(PRESETS.dvMission);
  let pk = opts.preset || keys[0], lat, legs, dry = opts.dry || 2500, isp = opts.isp || 320, linkInc = true;
  const load = k => { const P = PRESETS.dvMission[k]; lat = P.lat; legs = P.legs.map(l=>Object.assign({by:LEG_TYPES[l.type].by}, l)); };
  load(pk);
  el.innerHTML = `<div class="tool"><div class="tool-h"><span class="t">${esc(opts.title || 'Δv budget builder')}</span><span class="k">${esc(opts.key || 'Vehicle Sandbox Engine ' + Vehicle.VERSION)}</span></div><div class="tool-b">
    <div class="presets">${keys.map(k=>`<button type="button" data-bp="${k}">${esc(PRESETS.dvMission[k].label)}</button>`).join('')}</div>
    <div class="vs-ctl">
      <div><label class="l" for="${id}lat"><span>Launch latitude, due east</span> <b id="${id}latv"></b></label><input type="range" id="${id}lat" min="0" max="65" step="0.1"></div>
      <div><label class="l" for="${id}dry"><span>Spacecraft dry mass</span> <b id="${id}dryv"></b></label><input type="range" id="${id}dry" min="100" max="8000" step="50"></div>
      <div><label class="l" for="${id}isp"><span>Spacecraft engine I<sub>sp</sub></span> <b id="${id}ispv"></b></label><input type="range" id="${id}isp" min="200" max="3500" step="10"></div>
    </div>
    <div class="vb-legs" id="${id}L"></div>
    <div class="vb-add"><select id="${id}t" aria-label="Maneuver to add">${Object.entries(LEG_TYPES).map(([k,t])=>`<option value="${k}">${esc(t.label)}</option>`).join('')}</select><button type="button" class="ghost" id="${id}add">Add maneuver</button></div>
    <div id="${id}bar"></div>
    <div class="stats vs-wst" id="${id}s"></div>
    <div id="${id}f" style="display:grid;gap:6px"></div>
  </div></div>`;
  const $ = s => el.querySelector(s);
  const COLL = ['var(--cat1)','var(--muted)','var(--faint)'], COLC = ['var(--cat2)','var(--cat3)','var(--heat,var(--ok))','var(--warn)','var(--bad)','var(--faint)'];
  function sliders(){ $(`#${id}lat`).value = lat; $(`#${id}dry`).value = dry; $(`#${id}isp`).value = isp; }
  function drawLegs(){
    $(`#${id}L`).innerHTML = legs.map((l,i)=>{ const T = LEG_TYPES[l.type];
      const ps = T.ps.map(([k,lab,u,sc])=>`<label>${esc(lab)} <input type="number" data-i="${i}" data-k="${k}" data-sc="${sc}" value="${+(l[k]/sc).toFixed(3)}" step="any" ${k==='inc' && linkInc ? 'title="follows the launch latitude"' : ''}> ${u.replace('C_D','C<sub>D</sub>')}</label>`).join('');
      return `<div class="vb-leg" data-leg="${i}"><div class="nm"><span style="display:inline-flex;gap:8px;align-items:center"><i id="${id}c${i}"></i></span><span>${esc(T.label)}</span></div><div class="dv" id="${id}d${i}"></div>
        <div class="ps">${ps}<select data-by="${i}" aria-label="Who performs it"><option value="launcher" ${l.by==='launcher'?'selected':''}>launcher</option><option value="craft" ${l.by==='craft'?'selected':''}>spacecraft</option></select><span id="${id}n${i}"></span><button type="button" class="ghost" data-rm="${i}" aria-label="Remove this maneuver">Remove</button></div></div>`; }).join('');
    el.querySelectorAll(`#${id}L input[data-k]`).forEach(inp=>inp.onchange = ()=>{ const l = legs[+inp.dataset.i], v = +inp.value*(+inp.dataset.sc); if (isFinite(v) && v >= 0){ l[inp.dataset.k] = v; if (inp.dataset.k === 'inc') linkInc = false; } render(); });
    el.querySelectorAll(`#${id}L [data-by]`).forEach(s=>s.onchange = ()=>{ legs[+s.dataset.by].by = s.value; render(); });
    el.querySelectorAll(`#${id}L [data-rm]`).forEach(b=>b.onclick = ()=>{ legs.splice(+b.dataset.rm, 1); drawLegs(); render(); });
  }
  function render(){
    $(`#${id}latv`).textContent = fx(lat, 1) + '° · rotation ' + fx(O.rotation(lat), 0) + ' m/s'; $(`#${id}dryv`).textContent = fx(dry, 0) + ' kg'; $(`#${id}ispv`).textContent = fx(isp, 0) + ' s';
    if (linkInc) legs.forEach(l=>{ if (l.type === 'geoApo') l.inc = lat; });
    el.querySelectorAll(`#${id}L input[data-k="inc"]`).forEach(inp=>{ inp.value = +(legs[+inp.dataset.i].inc).toFixed(3); });
    const rows = legs.map(l=>{ const r = legDv(l, lat); return Object.assign({}, l, {dv:Math.max(0, r.dv), note:r.note, label:LEG_TYPES[l.type].label}); });
    const Bd = O.budget(rows, {dry, isp});
    let il = 0, ic = 0; const col = Bd.rows.map(r=>r.by === 'craft' ? COLC[ic++ % COLC.length] : COLL[il++ % COLL.length]);
    Bd.rows.forEach((r,i)=>{ const d = $(`#${id}d${i}`); if (!d) return; d.textContent = fx(r.dv, 0) + ' m/s'; $(`#${id}c${i}`).style.background = col[i];
      $(`#${id}n${i}`).textContent = r.note + (r.by === 'craft' && isFinite(r.mp) ? ` · ${fx(r.mp, 0)} kg of propellant` : ''); });
    const tot = Bd.total || 1;
    $(`#${id}bar`).innerHTML = `<div class="vs-bar" role="img" aria-label="Delta-v budget by maneuver">${Bd.rows.map((r,i)=>`<i style="flex:${r.dv/tot};background:${col[i]}" title="${esc(r.label)}: ${fx(r.dv,0)} m/s"></i>`).join('')}</div>
      <div class="vs-leg"><span><i style="background:var(--cat1)"></i>launcher <b>${fx(Bd.launcher, 0)} m/s</b></span><span><i style="background:var(--cat2)"></i>spacecraft <b>${fx(Bd.craft, 0)} m/s</b></span></div>`;
    const st = [
      ['Total Δv', `${fx(Bd.total/1000, 2)} km/s <span class="u">launcher ${fx(Bd.launcher, 0)} + spacecraft ${fx(Bd.craft, 0)} m/s</span>`],
      ['Spacecraft propellant', `${fx(Bd.mp, 0)} kg <span class="u">rocket equation at I<sub>sp</sub> ${fx(isp, 0)} s, worked back from the last maneuver</span>`],
      ['Spacecraft at separation', `${fx(Bd.m0, 0)} kg <span class="u">mass ratio ${fx(Bd.R, 3)}; ${fx(100*Bd.mp/Bd.m0, 1)}% propellant</span>`]
    ];
    $(`#${id}s`).innerHTML = st.map(([l,v])=>`<div class="stat"><div class="lb">${l}</div><div class="v">${v}</div></div>`).join('');
    const fl = [];
    if (Bd.R > 8) fl.push(['warn', `A mass ratio of ${fx(Bd.R, 1)} is far beyond what one spacecraft can carry: tanks and engines would weigh more than the dry mass allowed. Move a maneuver to the launcher, or raise the I_sp.`]);
    if (rows.some(r=>r.type === 'plane' && r.h < 2000e3 && r.dv > 500)) fl.push(['info', 'A plane change in low orbit is very expensive because the orbital speed there is high. Do it where the spacecraft moves slowly, at the apogee of a transfer orbit, or combine it with another burn.']);
    if (rows.some(r=>r.type === 'geoApo') && lat > 20) fl.push(['info', `Launching from ${fx(lat, 1)}° leaves the transfer orbit inclined ${fx(lat, 1)}°, which the apogee burn must remove. From near the equator that burn is ${fx(O.geo(200e3, 5.2).dvApo, 0)} m/s instead of ${fx(O.geo(200e3, lat).dvApo, 0)}.`]);
    $(`#${id}f`).innerHTML = fl.map(([lv,t])=>`<div class="msg ${lv==='warn'?'warn':''}" ${lv==='info'?'style="background:var(--sunk);color:var(--muted)"':''}>${esc(t)}</div>`).join('');
    if (opts.onChange) try { opts.onChange(Bd); } catch(e){}
  }
  el.querySelectorAll('[data-bp]').forEach(b=>b.onclick=()=>{ pk = b.dataset.bp; load(pk); linkInc = true; sliders(); drawLegs(); render(); });
  $(`#${id}lat`).oninput = e=>{ lat = +e.target.value; render(); };
  $(`#${id}dry`).oninput = e=>{ dry = +e.target.value; render(); };
  $(`#${id}isp`).oninput = e=>{ isp = +e.target.value; render(); };
  $(`#${id}add`).onclick = ()=>{ const t = $(`#${id}t`).value, T = LEG_TYPES[t]; const l = {type:t, by:T.by};
    const def = {h:400e3, h2:35786e3, inc:lat, di:10, years:5, rate:50, B:127, dv:100}; T.ps.forEach(([k])=>{ l[k] = def[k]; }); if (t === 'launch' || t === 'gtoPeri') l.h = 200e3; if (t === 'geoApo') l.h = 200e3; if (t === 'hoh') { l.h = 200e3; l.h2 = 400e3; }
    legs.push(l); drawLegs(); render(); };
  sliders(); drawLegs(); render();
  return {get legs(){ return legs; }, get lat(){ return lat; }, setLat(v){ lat = v; sliders(); render(); }};
}

root.Vehicle = Vehicle;
root.VehicleUI = {VERSION:'1.6.0', sandbox, glider:gliderPanel, waterRocket:waterRocketPanel, orbit:orbitPanel, dvBudget:dvBudgetPanel, miniPlot, bar, mass, sig, pctS};
})(typeof globalThis !== 'undefined' ? globalThis : this);
