/* MathUI 1.0 — typesetting and answer-entry helpers for the Aerospace Engineering B.S. course modules.
   Needs KaTeX (window.katex) for typeset math and MathX for answer previews; degrades to plain text without KaTeX.
   Math in page text is written between $…$ (inline) or $$…$$ (display). Use \lt and \gt inside math. */
(function(root){
'use strict';
const esc = s => String(s).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const MACROS = {'\\R':'\\mathbb{R}', '\\dd':'\\,\\mathrm{d}', '\\eps':'\\varepsilon'};
function tex(src, display){
  if (root.katex){
    try { return root.katex.renderToString(src, {displayMode:!!display, throwOnError:false, output:'htmlAndMathml', macros:Object.assign({}, MACROS), strict:'ignore'}); }
    catch(e){ /* fall through */ }
  }
  return `<code class="tex-fallback">${esc(src)}</code>`;
}
const SKIP = new Set(['SCRIPT','STYLE','TEXTAREA','CODE','PRE','INPUT','SELECT','OPTION','svg','SVG']);
const RX = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
function render(el){
  if (!el) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {acceptNode(n){
    for (let p = n.parentNode; p && p !== el.parentNode; p = p.parentNode){ if (SKIP.has(p.nodeName) || (p.classList && (p.classList.contains('katex') || p.classList.contains('nomath')))) return NodeFilter.FILTER_REJECT; }
    return n.nodeValue.includes('$') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; }});
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach(n=>{
    const s = n.nodeValue; RX.lastIndex = 0; if (!RX.test(s)) return; RX.lastIndex = 0;
    let out = '', last = 0, m;
    while ((m = RX.exec(s))){ out += esc(s.slice(last, m.index)); out += m[1] !== undefined ? `<span class="mdisp">${tex(m[1], true)}</span>` : tex(m[2], false); last = RX.lastIndex; }
    out += esc(s.slice(last));
    const span = document.createElement('span'); span.innerHTML = out;
    n.parentNode.replaceChild(span, n);
    // unwrap the helper span
    while (span.firstChild) span.parentNode.insertBefore(span.firstChild, span); span.remove();
  });
}
/* live preview under an answer box: shows how the typed text was read, or why it cannot be read */
function attachPreview(input, box, vars){
  let t = null;
  const upd = () => {
    const v = input.value.trim();
    if (!v || !root.MathX){ box.innerHTML = ''; return; }
    const r = root.MathX.preview(v, vars || []);
    box.innerHTML = r.error ? `<span class="pv-err">${esc(r.error)}</span>` : `<span class="pv-lbl">Read as</span> ${tex(r.tex, false)}`;
  };
  input.addEventListener('input', ()=>{ clearTimeout(t); t = setTimeout(upd, 140); });
  upd();
  return upd;
}
root.MathUI = {VERSION:'1.0.0', tex, render, attachPreview, esc};
})(typeof globalThis !== 'undefined' ? globalThis : this);
