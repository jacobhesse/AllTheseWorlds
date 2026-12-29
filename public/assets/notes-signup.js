/* "AI governance notes" signup (Brevo, double opt-in). Same list as /ai-governance-scorecard/.
   The Brevo address is the form's action, so the form still works without this script. */
(function () {
  var f = document.getElementById('notes-form');
  if (!f) return;
  var inp = f.querySelector('input[type=email]'), btn = f.querySelector('button'), st = document.getElementById('notes-status');
  function say(cls, msg) { st.className = 'status ' + cls; st.textContent = msg; }
  f.noValidate = true;
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    var email = inp.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { say('warn', 'Enter a valid email address.'); inp.focus(); return; }
    var fd = new FormData();
    fd.append('EMAIL', email); fd.append('email_address_check', ''); fd.append('locale', 'en');
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 12000);
    btn.disabled = true; say('', 'Signing you up...');
    fetch(f.action + '?isAjax=1', { method: 'POST', body: fd, signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!(j && j.success)) throw 0;
        clearTimeout(timer); btn.disabled = false; inp.value = '';
        say('ok', 'Almost done: check your inbox and click the confirmation link.');
        if (window.atwConsent && window.atwConsent.lead) window.atwConsent.lead('signup', 'ai-governance-notes');
      })
      .catch(function () { clearTimeout(timer); btn.disabled = false; say('warn', 'We could not reach the signup service. Try again in a moment.'); });
  });
})();
