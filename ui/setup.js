// The owner-setup page a stdio process opened carries the setup code and the sign-in request in its fragment, which
// the browser never sends to the server (ADR-039). Move both into the launch form, take them out of the address bar,
// and post the form: the server answers with the page for that code.
(function () {
  'use strict';
  var FORM_ID = 'setup-launch';
  var FIELDS = ['code', 'connect'];

  var params = new URLSearchParams(window.location.hash.slice(1));
  var form = document.getElementById(FORM_ID);
  if (!form || !params.get(FIELDS[0])) return;

  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  FIELDS.forEach(function (name) {
    form.elements.namedItem(name).value = params.get(name) || '';
  });
  form.submit();
})();
