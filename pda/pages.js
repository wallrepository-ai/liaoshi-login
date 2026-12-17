// Fills the name and the mailbox on the menu pages from pda-config.js.
(function () {
  var c = window.PDA_CONFIG || {};
  document.querySelectorAll('[data-pda]').forEach(function (e) {
    var k = e.getAttribute('data-pda');
    if (k === 'mail') { e.textContent = c.mailbox; if (e.tagName === 'A') e.href = 'mailto:' + c.mailbox + (e.getAttribute('data-subject') ? '?subject=' + encodeURIComponent(e.getAttribute('data-subject')) : ''); }
    else if (k === 'full') e.textContent = c.code + ' ' + c.name;
    else e.textContent = c[k] || '';
  });
})();
