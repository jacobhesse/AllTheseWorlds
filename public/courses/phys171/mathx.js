/* MathX 1.1 — shared expression engine for the Aerospace Engineering B.S. course modules.
   Parse typed math (x^2, sin 2x, e^-x, |x|, sqrt(x), 1/2x, ∞, DNE), evaluate it, print it as TeX,
   and check an answer against a reference by random-point evaluation.
   Pure JavaScript, no DOM, no dependencies. Exposes the global MathX (and module.exports under Node). */
(function(root){
'use strict';

const VERSION = '1.2.0';

/* ---------- vocabulary ---------- */
const FUNCS = {
  sin:Math.sin, cos:Math.cos, tan:Math.tan,
  sec:x=>1/Math.cos(x), csc:x=>1/Math.sin(x), cot:x=>Math.cos(x)/Math.sin(x),
  arcsin:Math.asin, arccos:Math.acos, arctan:Math.atan,
  sinh:Math.sinh, cosh:Math.cosh, tanh:Math.tanh,
  sqrt:x=>x<0?NaN:Math.sqrt(x), cbrt:Math.cbrt,
  ln:x=>x<=0?NaN:Math.log(x), log:x=>x<=0?NaN:Math.log10(x), exp:Math.exp,
  abs:Math.abs, floor:Math.floor, ceil:Math.ceil, sgn:Math.sign
};
const ALIAS = {asin:'arcsin', acos:'arccos', atan:'arctan', arcsine:'arcsin', sign:'sgn', root:'sqrt'};
const INVERSE = {sin:'arcsin', cos:'arccos', tan:'arctan'};
const CONSTS = {pi:'pi', e:'e', inf:'inf', infinity:'inf', oo:'inf'};
const GREEK = ['alpha','beta','gamma','delta','epsilon','varepsilon','zeta','eta','theta','lambda','mu','nu','xi','rho','sigma','tau','phi','omega'];
const UNI = {'π':'pi','∞':'inf','ε':'epsilon','ϵ':'epsilon','δ':'delta','θ':'theta','λ':'lambda','μ':'mu','ρ':'rho','σ':'sigma','τ':'tau','φ':'phi','ω':'omega','α':'alpha','β':'beta','γ':'gamma','Δ':'Delta'};
const TEXFN = {sin:'\\sin',cos:'\\cos',tan:'\\tan',sec:'\\sec',csc:'\\csc',cot:'\\cot',arcsin:'\\arcsin',arccos:'\\arccos',arctan:'\\arctan',sinh:'\\sinh',cosh:'\\cosh',tanh:'\\tanh',ln:'\\ln',log:'\\log',sgn:'\\operatorname{sgn}',cbrt:'\\sqrt[3]'};

class ParseError extends Error { constructor(msg, pos){ super(msg); this.pos = pos; this.name = 'ParseError'; } }

/* ---------- normalization and tokens ---------- */
function normalize(s){
  return String(s)
    .replace(/[−–—]/g,'-').replace(/[×·⋅∙]/g,'*').replace(/÷/g,'/')
    .replace(/²/g,'^2').replace(/³/g,'^3').replace(/\*\*/g,'^')
    .replace(/√/g,' sqrt ')
    .replace(/[πε∞ϵδθλμρστφωαβγΔ]/g, c=>' '+UNI[c]+' ')
    .replace(/\bdoes\s+not\s+exist\b|\bundefined\b|\bnone\b/gi,'dne')
    .trim();
}
function tokenize(src, vars){
  const s = normalize(src); const toks = []; let i = 0;
  const multi = new Set(vars.filter(v=>v.length>1));
  const names = [...Object.keys(FUNCS), ...Object.keys(ALIAS), ...Object.keys(CONSTS), ...GREEK, 'dne', ...multi].sort((a,b)=>b.length-a.length);
  while (i < s.length){
    const c = s[i];
    if (c === ' ' || c === '\t'){ i++; continue; }
    if (/[0-9.]/.test(c)){
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new ParseError('A lone "." is not a number.', i);
      toks.push({k:'num', v:parseFloat(m[0]), raw:m[0], pos:i}); i += m[0].length; continue;
    }
    if (/[A-Za-z]/.test(c)){
      const run = /^[A-Za-z]+/.exec(s.slice(i))[0]; let j = 0;
      while (j < run.length){
        const rest = run.slice(j); const low = rest.toLowerCase();
        let hit = names.find(n=> low.startsWith(n.toLowerCase()) && (multi.has(n) ? rest.startsWith(n) : true));
        if (hit && !multi.has(hit) && hit.length === 1 && vars.includes(hit)) hit = null; // 'e' as a variable if declared
        if (hit){
          const n = hit; const pos = i + j;
          if (multi.has(n)) toks.push({k:'var', v:n, pos});
          else if (n.toLowerCase() === 'dne') toks.push({k:'dne', pos});
          else if (FUNCS[n.toLowerCase()] || ALIAS[n.toLowerCase()]) toks.push({k:'fn', v: ALIAS[n.toLowerCase()] || n.toLowerCase(), pos});
          else if (CONSTS[n.toLowerCase()]) toks.push({k:'const', v:CONSTS[n.toLowerCase()], pos});
          else if (GREEK.includes(n.toLowerCase())){
            const g = n.toLowerCase() === 'varepsilon' ? 'epsilon' : n.toLowerCase();
            if (!vars.includes(g)) throw new ParseError(`"${g}" is not a variable in this problem.`, pos);
            toks.push({k:'var', v:g, pos});
          }
          j += n.length; continue;
        }
        const ch = run[j]; const pos = i + j;
        if (vars.includes(ch)) toks.push({k:'var', v:ch, pos});
        else if (ch === 'e') toks.push({k:'const', v:'e', pos});
        else throw new ParseError(vars.length ? `Unknown symbol "${ch}". This answer can use ${vars.map(v=>'"'+v+'"').join(', ')}.` : `Unknown symbol "${ch}". This answer should be a number (you can use pi, e, sqrt, fractions).`, pos);
        j++;
      }
      i += run.length; continue;
    }
    if ('+-*/^(),|[]{}!'.includes(c)){
      let k = c; if (c==='[' || c==='{') k = '('; if (c===']' || c==='}') k = ')';
      toks.push({k, pos:i}); i++; continue;
    }
    throw new ParseError(`Unexpected character "${c}".`, i);
  }
  toks.push({k:'end', pos:s.length});
  return toks;
}

/* ---------- parser (recursive descent) ---------- */
function parse(src, opts={}){
  const vars = opts.vars || [];
  const toks = tokenize(src, vars); let p = 0; let absDepth = 0;
  const peek = () => toks[p]; const next = () => toks[p++];
  const expect = (k, msg) => { if (peek().k !== k) throw new ParseError(msg, peek().pos); return next(); };
  const startsFactor = t => t.k==='num' || t.k==='var' || t.k==='const' || t.k==='fn' || t.k==='(' || (t.k==='|' && absDepth===0);

  function expr(){
    let a = term();
    while (peek().k==='+' || peek().k==='-'){ const op = next().k; const b = term(); a = {t:'bin', op, a, b}; }
    return a;
  }
  function term(){
    let a = unary();
    for(;;){
      const t = peek();
      if (t.k==='*' || t.k==='/'){ next(); const b = unary(); a = {t:'bin', op:t.k, a, b}; }
      else if (startsFactor(t)){ const b = power(); a = {t:'bin', op:'*', a, b, implicit:true}; }
      else break;
    }
    return a;
  }
  function unary(){
    if (peek().k==='-'){ next(); return {t:'neg', a:unary()}; }
    if (peek().k==='+'){ next(); return unary(); }
    return power();
  }
  function power(){
    let b = atom();
    while (peek().k==='!') { throw new ParseError('Factorials are not supported here.', peek().pos); }
    if (peek().k==='^'){ next(); const e = unary(); return {t:'pow', a:b, b:e}; }
    return b;
  }
  function fnArg(){
    if (peek().k==='('){ next(); const a = expr(); expect(')', 'Missing ")".'); return a; }
    if (!startsFactor(peek()) && peek().k!=='|' && peek().k!=='-') throw new ParseError('A function needs an argument, like sin(x).', peek().pos);
    if (peek().k==='-'){ next(); return {t:'neg', a:fnArg()}; }
    let a = power();
    while (['num','var','const'].includes(peek().k)){ const b = power(); a = {t:'bin', op:'*', a, b, implicit:true}; }
    return a;
  }
  function atom(){
    const t = peek();
    if (t.k==='num'){ next(); return {t:'num', v:t.v, raw:t.raw}; }
    if (t.k==='var'){ next(); return {t:'var', n:t.v}; }
    if (t.k==='const'){ next(); return {t:'const', n:t.v}; }
    if (t.k==='dne'){ next(); return {t:'dne'}; }
    if (t.k==='('){ next(); if (peek().k===')') throw new ParseError('Empty parentheses.', peek().pos); const a = expr(); expect(')', 'Missing ")".'); return a; }
    if (t.k==='|'){ next(); absDepth++; const a = expr(); absDepth--; expect('|', 'Missing closing "|".'); return {t:'fn', n:'abs', a}; }
    if (t.k==='fn'){
      next(); let n = t.v; let fp = null;
      if (peek().k==='^'){
        next();
        let neg = false; if (peek().k==='-'){ next(); neg = true; }
        let e;
        if (peek().k==='num'){ e = next().v; }
        else if (peek().k==='('){ next(); const inner = expr(); expect(')', 'Missing ")".'); e = evaluate(inner, {}); }
        else throw new ParseError('After sin^ write a number, as in sin^2(x).', peek().pos);
        if (neg) e = -e;
        if (e === -1 && INVERSE[n]) n = INVERSE[n];
        else fp = e;
      }
      const a = fnArg();
      const node = {t:'fn', n, a};
      return fp !== null ? {t:'pow', a:node, b:{t:'num', v:fp, raw:String(fp)}} : node;
    }
    if (t.k==='end') throw new ParseError('The expression ends too early.', t.pos);
    if (t.k===')') throw new ParseError('Unmatched ")".', t.pos);
    throw new ParseError(`Unexpected "${t.k}".`, t.pos);
  }
  if (peek().k==='end') throw new ParseError('Empty answer.', 0);
  const ast = expr();
  if (peek().k!=='end') throw new ParseError(peek().k===')' ? 'Unmatched ")".' : peek().k==='|' ? 'Unmatched "|".' : 'Could not read the rest of the expression.', peek().pos);
  return ast;
}

/* ---------- evaluation ---------- */
function rpow(a, b){
  if (a < 0 && !Number.isInteger(b)){
    for (let q = 3; q <= 15; q += 2){ const pq = b*q; if (Math.abs(pq - Math.round(pq)) < 1e-9){ const r = Math.pow(-a, b); return (Math.abs(Math.round(pq)) % 2 === 1) ? -r : r; } }
    return NaN;
  }
  return Math.pow(a, b);
}
function evaluate(n, scope){
  switch (n.t){
    case 'num': return n.v;
    case 'const': return n.n==='pi' ? Math.PI : n.n==='e' ? Math.E : Infinity;
    case 'var': { const v = scope[n.n]; return v === undefined ? NaN : v; }
    case 'neg': return -evaluate(n.a, scope);
    case 'dne': return NaN;
    case 'pow': return rpow(evaluate(n.a, scope), evaluate(n.b, scope));
    case 'fn': return FUNCS[n.n](evaluate(n.a, scope));
    case 'bin': {
      const a = evaluate(n.a, scope), b = evaluate(n.b, scope);
      return n.op==='+' ? a+b : n.op==='-' ? a-b : n.op==='*' ? a*b : a/b;
    }
  }
  return NaN;
}
function compile(src, vars=['x']){
  const ast = typeof src === 'string' ? parse(src, {vars}) : src;
  return (...args) => { const sc = {}; vars.forEach((v,k)=>sc[v]=args[k]); return evaluate(ast, sc); };
}
function hasVars(n){ return n.t==='var' || (n.a && hasVars(n.a)) || (n.b && hasVars(n.b)); }
function has(n, t){ return n.t===t || (n.a && has(n.a, t)) || (n.b && has(n.b, t)); }

/* ---------- TeX printing ---------- */
const PREC = {add:1, mul:2, neg:3, pow:4, atom:5};
function prec(n){
  if (n.t==='bin') return (n.op==='+'||n.op==='-') ? PREC.add : PREC.mul;
  if (n.t==='neg') return PREC.neg;
  if (n.t==='pow') return PREC.pow;
  if (n.t==='num' && n.v < 0) return PREC.neg;
  return PREC.atom;
}
const paren = s => `\\left(${s}\\right)`;
function fmtNumTeX(n){
  let s = n.raw !== undefined ? n.raw : (Number.isInteger(n.v) ? String(n.v) : String(+n.v.toPrecision(10)));
  const m = /^([\d.]+)[eE]([+-]?\d+)$/.exec(s);
  if (m) return `${m[1]}\\times 10^{${+m[2]}}`;
  if (s.startsWith('.')) s = '0' + s;
  return s;
}
function startsWithDigit(n){ if (n.t==='num') return true; if (n.t==='bin' || n.t==='pow') return startsWithDigit(n.a); return false; }
function toTeX(n){
  switch (n.t){
    case 'num': return fmtNumTeX(n);
    case 'const': return n.n==='pi' ? '\\pi' : n.n==='e' ? 'e' : '\\infty';
    case 'dne': return '\\text{DNE}';
    case 'var': return GREEK.includes(n.n) ? '\\' + (n.n==='epsilon' ? 'varepsilon' : n.n) : (n.n.length > 1 ? `\\mathit{${n.n}}` : n.n);
    case 'neg': { const c = toTeX(n.a); return '-' + (prec(n.a) <= PREC.neg && n.a.t!=='pow' ? paren(c) : c); }
    case 'pow': {
      const base = n.a; let bt = toTeX(base);
      if (base.t==='const' && base.n==='e') return `e^{${toTeX(n.b)}}`;
      if (base.t==='fn' && base.n!=='abs' && base.n!=='sqrt' && base.n!=='cbrt' && n.b.t==='num' && n.b.v>0 && Number.isInteger(n.b.v)){
        return `${TEXFN[base.n]||'\\operatorname{'+base.n+'}'}^{${n.b.v}}${paren(toTeX(base.a))}`;
      }
      if (prec(base) < PREC.atom || base.t==='fn' && base.n!=='abs') bt = paren(bt);
      return `${bt}^{${toTeX(n.b)}}`;
    }
    case 'fn': {
      const a = toTeX(n.a);
      if (n.n==='sqrt') return `\\sqrt{${a}}`;
      if (n.n==='cbrt') return `\\sqrt[3]{${a}}`;
      if (n.n==='abs') return `\\left|${a}\\right|`;
      if (n.n==='exp') return `e^{${a}}`;
      if (n.n==='floor') return `\\left\\lfloor ${a}\\right\\rfloor`;
      if (n.n==='ceil') return `\\left\\lceil ${a}\\right\\rceil`;
      return `${TEXFN[n.n]||'\\operatorname{'+n.n+'}'}${paren(a)}`;
    }
    case 'bin': {
      const {op, a, b} = n;
      if (op==='/') return `\\frac{${toTeX(a)}}{${toTeX(b)}}`;
      let la = toTeX(a), lb = toTeX(b);
      if (op==='+'){ if (b.t==='neg') return `${la} - ${prec(b.a)<=PREC.add?paren(toTeX(b.a)):toTeX(b.a)}`; return `${la} + ${lb}`; }
      if (op==='-') return `${la} - ${prec(b) <= PREC.add || b.t==='neg' ? paren(lb) : lb}`;
      if (prec(a) < PREC.mul) la = paren(la);
      if (prec(b) <= PREC.mul || b.t==='neg') lb = paren(lb);
      const needDot = startsWithDigit(b) && !lb.startsWith('\\left(') || (a.t==='bin' && a.op==='/' && b.t==='bin' && b.op==='/');
      return la + (needDot ? ' \\cdot ' : ' ') + lb;
    }
  }
  return '?';
}

/* ---------- comparison ---------- */
function close(a, b, tol){ if (a===b) return true; return Math.abs(a-b) <= tol*Math.max(1, Math.abs(a), Math.abs(b)); }
function randIn(lo, hi, rng){ return lo + (hi-lo)*rng(); }
/* seeded RNG so a given check is repeatable */
function mulberry(seed){ return function(){ seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function equiv(A, B, opts={}){
  const vars = opts.vars || []; const tol = opts.tol || 1e-7; const dom = opts.domain || {};
  const a = typeof A==='string' ? parse(A, {vars}) : A, b = typeof B==='string' ? parse(B, {vars}) : B;
  if (!vars.length || (!hasVars(a) && !hasVars(b))){
    const va = evaluate(a, {}), vb = evaluate(b, {});
    if (!isFinite(va) || !isFinite(vb)) return {equal: va===vb, va, vb};
    return {equal: close(va, vb, tol), va, vb};
  }
  const rng = mulberry(opts.seed || 20260925); let good = 0, tries = 0;
  while (good < (opts.samples||16) && tries < 400){
    tries++; const sc = {};
    vars.forEach(v=>{ const d = dom[v] || [-3, 3]; sc[v] = randIn(d[0], d[1], rng); });
    const va = evaluate(a, sc), vb = evaluate(b, sc);
    if (!isFinite(va) || !isFinite(vb) || Math.abs(va) > 1e12 || Math.abs(vb) > 1e12) continue;
    good++;
    if (!close(va, vb, opts.tol || 1e-6)) return {equal:false, at:sc, va, vb};
  }
  if (good < 3) return {equal:null, reason:'Could not evaluate both expressions at enough points.'};
  return {equal:true};
}

/* ---------- answer checking ----------
   spec: {type:'num'|'expr'|'limit', ans, vars?, domain?, tol?, wrong?:[{ans, msg}], exact?}
   'num' and 'limit' answers are constants; students may type exact forms (1/3, pi/4, sqrt(2)/2).
   'limit' answers may also be inf, -inf or DNE. Returns {status, msg?, tex?}. */
function specialOf(ast){
  if (ast.t==='dne') return 'dne';
  if (ast.t==='const' && ast.n==='inf') return 'inf';
  if (ast.t==='neg' && ast.a.t==='const' && ast.a.n==='inf') return '-inf';
  return null;
}
function describeSpecial(s){ return s==='inf' ? '∞' : s==='-inf' ? '−∞' : 'DNE'; }
function check(input, spec){
  const type = spec.type || 'expr'; const vars = type==='expr' ? (spec.vars || ['x']) : [];
  const raw = type==='expr' ? String(input||'').trim() : cleanNumber(input);
  if (!raw) return {status:'blank'};
  let ast;
  try { ast = parse(raw, {vars}); } catch(e){ return {status:'error', msg: e.message}; }
  const tex = toTeX(ast);
  if (has(ast,'dne') && ast.t!=='dne') return {status:'error', msg:'DNE must be the whole answer.', tex};
  const refAst = typeof spec.ans === 'number' ? {t:'num', v:spec.ans} : parse(String(spec.ans), {vars});
  const tol = spec.tol !== undefined ? spec.tol : (type==='expr' ? 1e-6 : 2e-3);
  // 1.1: with no explicit tol, constants are compared to a true relative 0.2% (four significant figures) at every
  // magnitude; an explicit tol keeps the 1.0 rule |a − b| ≤ tol·max(1, |a|, |b|), absolute below 1.
  const near = (spec.tol === undefined && type !== 'expr')
    ? (a, b) => a === b || Math.abs(a - b) <= tol*Math.max(Math.abs(a), Math.abs(b))
    : (a, b) => close(a, b, tol);
  const sa = specialOf(ast), sr = specialOf(refAst);
  if (type !== 'expr'){
    if (sa || sr){
      if (sa === sr) return {status:'ok', tex};
      for (const w of spec.wrong||[]){ const sw = specialOf(parse(String(w.ans), {vars:[]})); if (sw && sw === sa) return {status:'wrong', msg:w.msg, tex}; }
      if (sa==='dne' && sr) return {status:'wrong', msg:`The function does grow without bound in one direction. Write ${describeSpecial(sr)}; a limit of ±∞ is a specific kind of nonexistence that deserves its name.`, tex};
      if (sa && sr && sa!=='dne' && sr!=='dne') return {status:'wrong', msg:'Right behavior, wrong sign. Check whether the function values are positive or negative near the point.', tex};
      if (sa==='inf' || sa==='-inf'){
        if (sr==='dne') return {status:'wrong', msg:'The function does not go to a single infinity here. Check both one-sided limits.', tex};
        return {status:'wrong', msg:'The function approaches a finite value here, not infinity.', tex};
      }
      if (sa==='dne') return {status:'wrong', msg:'This limit does exist. Try simplifying before you substitute.', tex};
      return {status:'wrong', msg: sr==='dne' ? 'This limit does not exist. Compare the one-sided limits.' : 'The function values grow without bound here, so the answer is not a finite number.', tex};
    }
    if (hasVars(ast)) return {status:'error', msg:'The answer should be a number, with no variables.', tex};
    const va = evaluate(ast, {}), vr = evaluate(refAst, {});
    if (!isFinite(va)) return {status:'error', msg:'That value is undefined (division by zero or a square root of a negative).', tex};
    if (near(va, vr) || (Math.abs(vr) < 1e-12 && Math.abs(va) < tol*1e-3)){
      if (spec.exact && /\d\.\d/.test(raw) && !Number.isInteger(vr)) return {status:'wrong', msg:'Right value, but give the exact form (a fraction, root or multiple of π), not a decimal.', tex, near:true};
      return {status:'ok', tex, value:va};
    }
    for (const w of spec.wrong||[]){ try { const wv = evaluate(parse(String(w.ans), {vars:[]}), {}); if (near(va, wv)) return {status:'wrong', msg:w.msg, tex}; } catch(e){} }
    if (near(-va, vr) && Math.abs(vr) > 1e-12) return {status:'wrong', msg:'Right magnitude, wrong sign.', tex};
    return {status:'wrong', tex, value:va};
  }
  // symbolic expression
  const r = equiv(ast, refAst, {vars, domain:spec.domain, tol});
  if (r.equal === true) return {status:'ok', tex};
  if (r.equal === null) return {status:'error', msg:'This expression is undefined almost everywhere in the problem\'s domain. Check the typing.', tex};
  for (const w of spec.wrong||[]){ try { if (equiv(ast, parse(String(w.ans), {vars}), {vars, domain:spec.domain, tol}).equal) return {status:'wrong', msg:w.msg, tex}; } catch(e){} }
  if (equiv(ast, {t:'neg', a:refAst}, {vars, domain:spec.domain, tol}).equal) return {status:'wrong', msg:'Off by a sign.', tex};
  try { const ratio = equiv({t:'bin', op:'/', a:ast, b:refAst}, {t:'num', v:1}, {vars, domain:spec.domain});
        if (ratio.equal === false){ const k = evaluate({t:'bin',op:'/',a:ast,b:refAst}, (()=>{const sc={}; vars.forEach(v=>{const d=(spec.domain||{})[v]||[-3,3]; sc[v]=(d[0]+d[1])/2+0.37;}); return sc;})());
          const c2 = equiv(ast, {t:'bin', op:'*', a:{t:'num', v:k}, b:refAst}, {vars, domain:spec.domain, tol:1e-6});
          if (c2.equal && isFinite(k) && Math.abs(k) > 1e-9) return {status:'wrong', msg:'Off by a constant factor. Check coefficients and any chain-rule or constant multiples.', tex}; } } catch(e){}
  return {status:'wrong', tex};
}
function preview(input, vars=[]){
  const raw = (vars && vars.length) ? String(input||'').trim() : cleanNumber(input); if (!raw) return {tex:''};
  try { return {tex: toTeX(parse(raw, {vars}))}; } catch(e){ return {error: e.message, pos: e.pos}; }
}

/* ---------- input cleanup and TeX tidying (1.1) ---------- */
/* A typed constant written with thousands separators ("1,351", "-12,000.5") becomes one number. Anything else,
   including the ambiguous "1,35", is returned trimmed and unchanged. Used by check() for num/limit answers and by
   preview() when no variables are allowed; call it yourself before parse() when reading a plain number. */
const THOUSANDS = /^[-−]?\d{1,3}(,\d{3})+(\.\d+)?$/;
function cleanNumber(input){ const s = String(input==null ? '' : input).trim(); return THOUSANDS.test(s) ? s.replace(/,/g, '') : s; }
/* Presentation clean-up for machine-generated TeX (one math string, with or without its $ delimiters):
   thousands separators as {,}; "+ -" and "- -n"; a coefficient 1 before a single-letter variable, xy, \sin, \cos, \tan
   or e^; zero terms such as "0t +"; x^{1} after a letter or ")"; \frac{1}{1} as 1 (dropped before a factor), except right
   after a closing brace such as \lim_{x\to0}, where it shows a step; a repeated "= 1 = 1" once; decimals with 8+ places to 7 significant figures;
   doubled spaces. Integral limits like _0^{1} are left alone. */
function tidyTeX(m){
  return String(m)
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1{,}')
    .replace(/\+\s*-\s*/g, '- ').replace(/-\s*-\s*(?=\d)/g, '+ ')
    .replace(/(^|[\s(=+\-{$])1(?=[a-z](?![a-z])|xy|\\sin|\\cos|\\tan|e\^)/g, '$1')
    .replace(/(^|[=(\s$])0[a-z](?:\^\{?\d\}?)?\s*\+\s*/g, '$1')
    .replace(/\s[+\-]\s*0[a-z](?:\^\{?\d\}?)?(?=\s*[+\-]\s)/g, '')
    .replace(/\s[+\-]\s*0[a-z](?:\^\{?\d\}?)?(?=\s*[=$)}]|\s*$)/g, '')
    .replace(/([a-zA-Z)])\^\{1\}(?![\d])/g, '$1')
    .replace(/(^|[^}\d])\\[dt]?frac\{?1\}?\{1\}(?=([\s\S]{0,8}))/g, (m0, pre, nxt) => pre + (/^([a-zA-Z(]|\\(?!cdot|times|q?quad|text|right|end)[a-zA-Z])/.test(nxt) ? '' : '1'))
    .replace(/(=|\\to)\s*(-?\d+(?:\.\d+)?)\s*=\s*\2(?=\s*(?:$|\$|[,;]|\\q?quad|\.(?!\d)|as\b|and\b))/g, '$1 $2')
    .replace(/\d+\.\d{8,}/g, d => String(+(+d).toPrecision(7)))
    .replace(/ {2,}/g, ' ');
}
/* tidyTeX applied to every $…$ and $$…$$ in a text; the prose between them is untouched. */
function tidyText(s){ return typeof s !== 'string' ? s : s.replace(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g, tidyTeX); }

/* ---------- number helpers ---------- */
/* best rational approximation with denominator ≤ maxDen, as {n, d} or null */
function rational(x, maxDen=64){
  if (!isFinite(x)) return null;
  for (let d = 1; d <= maxDen; d++){ const n = Math.round(x*d); if (Math.abs(n/d - x) < 1e-10) return {n, d}; }
  return null;
}
function texNumber(x, maxDen=64){
  if (x === Infinity) return '\\infty'; if (x === -Infinity) return '-\\infty';
  const r = rational(x, maxDen);
  if (r){ if (r.d === 1) return String(r.n); return (r.n<0?'-':'') + `\\frac{${Math.abs(r.n)}}{${r.d}}`; }
  return String(+x.toPrecision(6));
}
function plainNumber(x, maxDen=64){
  if (x === Infinity) return '∞'; if (x === -Infinity) return '−∞';
  const r = rational(x, maxDen);
  if (r){ if (r.d === 1) return String(r.n).replace('-','−'); return (r.n<0?'−':'') + `${Math.abs(r.n)}/${r.d}`; }
  return String(+x.toPrecision(6)).replace('-','−');
}


/* ---------- 1.2.0: seeded, versioned item instances ----------
   A generator draws every random number through items.rnd(). items.instance(course, item, seed, build) runs build(item) with rnd()
   seeded from hash(course, item.id, item.v || 1, seed), so (course item id, version, seed) reproduces exactly what a learner saw.
   prng (mulberry32) and hash (FNV-1a) are the same algorithms as the Mechanics Engine's Mech.data and the Vehicle Sandbox Engine's
   flightSim, so a seed means the same thing in all three engines. Outside instance()/withSeed(), rnd() is Math.random. */
function prng(seed){ let a = (seed >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0)/4294967296; }; }
function hash(...xs){ let h = 2166136261 >>> 0; xs.forEach(x => { const s = String(x); for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } h ^= 0x9e; h = Math.imul(h, 16777619) >>> 0; }); return h; }
let CURRENT = Math.random;
const rnd = () => CURRENT();
function newSeed(){ try { return root.crypto.getRandomValues(new Uint32Array(1))[0]; } catch(e){ return Math.floor(Math.random()*4294967296); } }
function withSeed(seed, f){ const prev = CURRENT; CURRENT = prng(seed); try { return f(); } finally { CURRENT = prev; } }
const R = {
  int:(a, b) => a + Math.floor(rnd()*(b - a + 1)),
  pick:arr => arr[Math.floor(rnd()*arr.length)],
  step:(a, b, s) => +(a + s*Math.floor(rnd()*(Math.round((b - a)/s) + 1))).toFixed(10),
  coin:() => rnd() < 0.5,
  gauss:() => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v); }
};
function shuffle(a){ return a.map(x => [rnd(), x]).sort((p, q) => p[0] - q[0]).map(x => x[1]); }
/* build(item) returns the instance (question, answers, options); options it shuffles with items.shuffle are part of the seeded draw */
function instance(course, item, seed, build){
  if (seed === undefined || seed === null) seed = newSeed();
  const v = item.v || 1;
  const q = withSeed(hash(course, item.id, v, seed), () => build(item));
  return Object.assign(q, {item:course + '.' + item.id, v, seed: seed >>> 0});
}
/* one attempt record in the deployment plan's shape (the attempts table): pass the instance and the grading outcome */
function attempt(q, o = {}){
  const r = {t:o.t !== undefined ? o.t : Date.now(), item:q.item, v:q.v, seed:q.seed, obj:q.obj, context:o.context || 'practice', response:o.response === undefined ? null : o.response,
    correct:!!o.correct, frac:Math.round((o.frac !== undefined ? o.frac : (o.correct ? 1 : 0))*1000)/1000};
  if (o.grader) r.grader = o.grader;
  return r;
}
const items = {VERSION:'1.0.0', prng, hash, rnd, newSeed, withSeed, R, shuffle, instance, attempt};

const MathX = {VERSION, parse, evaluate, compile, toTeX, equiv, check, preview, rational, texNumber, plainNumber, ParseError, FUNCS, mulberry, hasVars, cleanNumber, tidyTeX, tidyText, items};
if (typeof module !== 'undefined' && module.exports) module.exports = MathX;
root.MathX = MathX;
})(typeof globalThis !== 'undefined' ? globalThis : this);
