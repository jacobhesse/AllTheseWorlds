/* site-shim.js — runs the claude.ai course pages on a plain static website.
   The course pages ask for claude.ai runtime capabilities with `window.claude.use(name)`
   and fall back cleanly when a capability is missing. Off claude.ai there is no such runtime,
   so this shim supplies the one capability a browser can provide by itself:

     downloads  → DOWNLOADS.save({filename, data}) saves a file through a Blob download link.

   Every other capability (notably `sample`, which grades written answers with Claude) rejects
   with code 'unavailable', so the pages use their built-in rubric self-check instead.
   Loaded before the course's own scripts. Does nothing if a real runtime is already present. */
(function () {
  'use strict';
  if (window.claude && typeof window.claude.use === 'function') return;
  function unavailable(name) {
    var e = new Error('The "' + name + '" capability is not available on this site.');
    e.code = 'unavailable';
    return e;
  }
  var downloads = {
    save: function (opts) {
      return new Promise(function (resolve, reject) {
        try {
          var o = opts || {};
          var blob = o.data instanceof Blob ? o.data
            : new Blob([o.data == null ? '' : o.data], { type: o.mimeType || o.type || 'text/plain;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = o.filename || 'download.txt';
          a.rel = 'noopener';
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
          resolve({ ok: true });
        } catch (err) { reject(err); }
      });
    }
  };
  window.claude = {
    site: true,
    use: function (name) {
      if (name === 'downloads') return Promise.resolve(downloads);
      return Promise.reject(unavailable(name));
    }
  };
})();
