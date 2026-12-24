/* How much the on-screen keyboard leaves, for everything typed in at the bottom of the screen: the search panel and the
   restore card (core/styles.css), the lineup page's search field (core/lineup.css). iOS lays the keyboard over the page and
   sometimes also pushes the whole page up. On <html>:
   --kb      how far to lift from the page's bottom edge: 0 when iOS has already pushed the page up
   --seen    the height that can be seen
   .kb-low   hardly any height left (a phone on its side): only what is needed to type is shown */
(() => {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  function measure() {
    const seen = vv.height * vv.scale; // zoomed in with two fingers is not a keyboard
    root.style.setProperty('--kb', `${Math.max(0, Math.round(innerHeight - seen - vv.offsetTop))}px`);
    root.style.setProperty('--seen', `${Math.round(seen)}px`);
    root.classList.toggle('kb-low', innerHeight - seen > 60 && seen < 260);
  }
  vv.addEventListener('resize', measure);
  vv.addEventListener('scroll', measure);
})();
