/* What the keyboard and screen readers can reach: only the layer on top (a sheet, search, an artist card, the map, a
   guide). Everything under it is inert until it closes, so Tab stays in the layer, also after a player in it had the
   focus. Shared by the planner (app.js, map.js, guide.js) and the lineup page (lineup.js).
   Call FP_LAYER() after showing or hiding a layer, and before moving the focus: what is still inert cannot take it. */
window.FP_LAYER = () => {
  const layers = [...document.querySelectorAll('body > [aria-modal="true"]')];
  const z = (n) => Number(getComputedStyle(n).zIndex) || 0;
  const top = layers.filter((n) => !n.hidden && !n.classList.contains('out')) // .out: a card fading away
    .reduce((a, n) => (a && z(a) > z(n) ? a : n), null);
  for (const n of [...document.querySelectorAll('body > .app, body > .lu-dock'), ...layers]) n.inert = !!top && n !== top;
  // One layer closed over another that opened meanwhile: carry on in that one.
  if (top && !top.contains(document.activeElement)) top.focus({ preventScroll: true });
};
