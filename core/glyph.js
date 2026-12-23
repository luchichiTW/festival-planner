/* One-colour line glyphs for an act's links (scripts/validate.mjs LINEUP_LINKS and the streaming platforms), shared by the
   planner's card (core/app.js) and the lineup page's (core/lineup.js). An unknown key gives ''. */
(() => {
  const PATHS = {
    facebook: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 7.6h-1.3c-1.3 0-2.1.8-2.1 2.1v10.8M9.6 12.6h5.4"/>',
    instagram: '<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.6"/>',
    youtube: '<rect x="3" y="5.5" width="18" height="13" rx="3.5"/><path d="M10.5 9.5v5l4.2-2.5z"/>',
    x: '<path d="M4.5 4.5h4.2l10.8 15h-4.2z"/><path d="M18.8 4.5l-5.6 6.3M10.8 13.2l-5.6 6.3"/>',
    official: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.6 3.6 5.4 3.6 8.5s-1.2 5.9-3.6 8.5c-2.4-2.6-3.6-5.4-3.6-8.5S9.6 6.1 12 3.5z"/>',
    spotify: '<circle cx="12" cy="12" r="8.5"/><path d="M7.9 9.7c2.9-.9 5.9-.6 8.4.8M8.3 12.5c2.4-.7 4.9-.4 7 .7M8.8 15.1c1.9-.5 3.8-.3 5.5.6"/>',
    apple: '<path d="M9.5 17V6.8l8-1.8v10.2"/><circle cx="7.4" cy="17" r="2.1"/><circle cx="15.4" cy="15.2" r="2.1"/>',
  };
  window.FP_GLYPH = (k) => (PATHS[k] ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[k]}</svg>` : '');
})();
