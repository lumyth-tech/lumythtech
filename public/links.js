/* Links to a part of the same page carry data-to="<id>" and scroll there, so the address never shows a #.
   Older links that still end in #something keep working: the page goes there, then the address is cleaned. */
(function () {
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function go(id, smooth) {
    var behavior = smooth && !still ? 'smooth' : 'auto', el = document.getElementById(id);
    if (id === 'top') return scrollTo({ top: 0, behavior: behavior });
    if (!el) return;
    el.scrollIntoView({ block: id === 'access' ? 'end' : 'start', behavior: behavior });
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.style.outline = 'none'; el.focus({ preventScroll: true });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-to]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); go(a.getAttribute('data-to'), true);
  });
  function arrive() {
    var id = location.hash.slice(1) || (location.pathname === '/signup' ? 'access' : '');
    if (location.href.indexOf('#') > -1) history.replaceState(null, '', location.pathname + location.search);
    if (id) go(id, false);
  }
  // The page is still growing while it loads, so this waits for the end of it.
  if (document.readyState === 'complete') arrive(); else addEventListener('load', function () { setTimeout(arrive, 0); });
  addEventListener('hashchange', arrive);
  // Copy buttons (the $LUMYTH contract)
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-copy]'); if (!b) return;
    var v = b.getAttribute('data-copy'), done = function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(v).then(done, function () { prompt('Copy the contract', v); });
    else prompt('Copy the contract', v);
  });
})();
