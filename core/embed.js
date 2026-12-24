/* In-card listening (event.json features.embeds): Spotify, Apple Music, YouTube, Spotify podcasts and StreetVoice,
   from the IDs in artists.json "embeds" — a whole artist or album (spotify, appleMusic) or one recommended song
   (spotifyTrack, appleMusicSong, youtube). Third-party players load only when someone opens an artist card, never on
   page load, and not at all offline. Website only — the single-file artifact shows the bio without players. */
(() => {
  const PLATFORMS = [
    ['spotify', 'Spotify'],
    ['spotifyTrack', 'Spotify'],
    ['spotifyAlbum', 'Spotify'], // one album: the last step of a guide (core/guide.js)
    ['spotifyPodcast', 'Podcast'],
    ['appleMusic', 'Apple Music'],
    ['appleMusicSong', 'Apple Music'],
    ['streetvoice', 'StreetVoice'],
    ['youtube', 'YouTube'],
  ];
  const enc = encodeURIComponent;
  function src(platform, id, dark) {
    switch (platform) {
      case 'spotify': return `https://open.spotify.com/embed/artist/${enc(id)}?utm_source=generator&theme=${dark ? 0 : 1}`;
      case 'spotifyTrack': return `https://open.spotify.com/embed/track/${enc(id)}?utm_source=generator&theme=${dark ? 0 : 1}`;
      case 'spotifyAlbum': return `https://open.spotify.com/embed/album/${enc(id)}?utm_source=generator&theme=${dark ? 0 : 1}`;
      case 'spotifyPodcast': return `https://open.spotify.com/embed/show/${enc(id)}?utm_source=generator&theme=${dark ? 0 : 1}`;
      case 'appleMusic': return `https://embed.music.apple.com/tw/album/${enc(id)}?app=music&theme=${dark ? 'dark' : 'light'}`;
      case 'appleMusicSong': { // "<album id>?i=<song id>", the way Apple Music links to one song on its album
        const [album, song] = String(id).split('?i=');
        return `https://embed.music.apple.com/tw/album/${enc(album)}?i=${enc(song)}&app=music&theme=${dark ? 'dark' : 'light'}`;
      }
      case 'streetvoice': return `https://streetvoice.com/music/embed/?id=${enc(id)}`;
      case 'youtube': return `https://www.youtube-nocookie.com/embed/${enc(id)}`;
      default: return '';
    }
  }

  // Fills box with a platform switcher (when there is more than one) and the first player. Returns false when the
  // entry has nothing playable, so the caller can fall back to plain links.
  // dry: the same boxes with nothing loaded in them, to measure.
  function render(box, embeds, { dark = true, label = (s) => s, dry = false } = {}) {
    const avail = PLATFORMS.filter(([k]) => embeds && embeds[k]);
    box.style.minHeight = '';
    if (!avail.length || navigator.onLine === false) { box.hidden = true; box.innerHTML = ''; return false; }
    box.hidden = false;
    box.innerHTML = (avail.length > 1
      ? `<div class="emb-seg" role="tablist" aria-label="${label('試聽')}">${avail.map(([k, name], i) => `<button type="button" role="tab" data-emb="${k}" aria-selected="${i === 0}">${name}</button>`).join('')}</div>`
      : '') + '<div class="emb-frame"></div>';
    const frame = box.querySelector('.emb-frame');
    const show = (k) => {
      const name = label(k);
      frame.className = `emb-frame emb-${k}`;
      frame.innerHTML = `<iframe ${dry ? '' : `src="${src(k, embeds[k], dark)}" `}title="${name}" loading="lazy" allow="autoplay *; encrypted-media *; clipboard-write; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
      box.querySelectorAll('[data-emb]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.emb === k)));
    };
    box.onclick = (e) => { const b = e.target.closest('[data-emb]'); if (b) show(b.dataset.emb); };
    show(avail[0][0]);
    steady(box, avail.map(([k]) => k));
    return true;
  }

  // The players differ in height: the box keeps the tallest one's, so switching moves nothing below or around it.
  function steady(box, keys = [...box.querySelectorAll('[data-emb]')].map((b) => b.dataset.emb)) {
    const frame = box.querySelector('.emb-frame');
    if (!frame) return;
    const now = frame.className;
    box.style.minHeight = '';
    if (keys.length < 2) return; // nothing to switch to, and the one player may change height when the phone is turned
    const tall = Math.max(0, ...keys.map((k) => { frame.className = `emb-frame emb-${k}`; return box.offsetHeight; }));
    frame.className = now;
    box.style.minHeight = tall ? `${tall}px` : '';
  }

  const label = (k) => (PLATFORMS.find(([x]) => x === k) || [k, k])[1];
  window.FP_EMBED = { render, steady, src, label, platforms: PLATFORMS.map(([k]) => k) };
})();
