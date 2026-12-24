// Reading HTML as text: one place for the scripts and tests that take a page apart. For comparing words only; nothing
// here makes a stranger's HTML safe to put on a page.

export const SCRIPTS = /<(script|style)\b[\s\S]*?<\/\1[^>]*>/gi;
export const COMMENTS = /<!--[\s\S]*?-->/g;

// Takes out every match, again and again until none is left: removing one tag can join two halves into another.
export function strip(html, what = /<[^>]+>/g, by = '') {
  let before;
  do { before = html; html = html.replace(what, by); } while (html !== before);
  return html;
}

const NAMED = { amp: '&', nbsp: ' ', quot: '"', apos: "'", lt: '<', gt: '>', rsquo: "'", lsquo: "'" };
// In one pass, so text that spells out an entity (&amp;lt;) comes back as it was written (&lt;).
export const unescapeHtml = (s) => s.replace(/&(?:#(\d+)|(\w+));/g, (m, code, name) => (code ? String.fromCodePoint(Number(code)) : NAMED[name] ?? m));
