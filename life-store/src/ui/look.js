/* The scene behind the glass. Runs before the page is drawn, so it never flashes the wrong one. */
(() => {
  const root = document.documentElement, dark = matchMedia('(prefers-color-scheme: dark)');
  const read = () => { try { return localStorage.scene || 'auto'; } catch { return 'auto'; } };
  /** Auto follows the clock: day, dusk, then night. A device set to dark gets dusk in the daytime. */
  function draw() {
    const chosen = read(), h = new Date().getHours();
    root.dataset.scene = chosen !== 'auto' ? chosen : h >= 21 || h < 6 ? 'night' : h >= 17 || dark.matches ? 'dusk' : 'day';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', { dusk: '#170d1c', night: '#050916', day: '#5fa3cc' }[root.dataset.scene]);
  }
  window.look = { chosen: read, choose(v) { try { localStorage.scene = v; } catch { /* private window */ } draw(); } };
  draw(); dark.addEventListener('change', draw); setInterval(draw, 60_000);

  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 90 }, () => `<circle cx="${(rnd() * 1600).toFixed()}" cy="${(rnd() * 330).toFixed()}" r="${(0.6 + rnd() * 1.2).toFixed(1)}" opacity="${(0.3 + rnd() * 0.6).toFixed(2)}"/>`).join('');
  const stop = (at, colour, opacity = 1) => `<stop offset="${at}" style="stop-color:var(--${colour});stop-opacity:${opacity}"/>`;
  document.addEventListener('DOMContentLoaded', () => document.body.insertAdjacentHTML('afterbegin', `<svg id="scene" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
    <defs><linearGradient id="sky" x2="0" y2="1">${stop(0, 's0')}${stop(0.38, 's1')}${stop(0.68, 's2')}${stop(0.9, 's3')}${stop(1, 's4')}</linearGradient>
      <linearGradient id="sea" x2="0" y2="1">${stop(0, 'w0')}${stop(0.32, 'w1')}${stop(1, 'w2')}</linearGradient>
      <linearGradient id="isle">${stop(0, 'near')}${stop(1, 'far')}</linearGradient><radialGradient id="sun">${stop(0, 'glow')}${stop(0.12, 'glow', 0.75)}${stop(1, 'glow', 0)}</radialGradient></defs>
    <rect width="1600" height="470" fill="url(#sky)"/><g style="opacity:var(--stars)" fill="#fff">${stars}</g><ellipse cx="1130" cy="440" rx="560" ry="270" fill="url(#sun)" opacity=".8"/>
    <g style="fill:var(--s3)" opacity=".34"><path d="M120 214c190-26 330 4 520-14 90-8 150-2 210 8-170 22-520 26-730 6z"/><path d="M880 150c150-22 330-8 560-20 60-3 110 4 150 12-190 26-540 30-710 8z"/><path d="M610 300c180-18 380 2 620-12 90-4 170 4 220 12-230 20-640 22-840 0z"/></g>
    <circle cx="1130" cy="418" r="34" style="fill:var(--glow)"/>
    <path d="M0 470v-52c90-20 150-14 230-2 120 18 210 26 330 54z" style="fill:var(--far)" opacity=".75"/>
    <path d="M520 470c130-10 236-42 322-86 34-18 50-26 66-27 10-8 22-8 30 0 14-6 28-5 38 3 20 0 38 12 66 27 90 46 196 74 330 83z" fill="url(#isle)"/>
    <rect y="469" width="1600" height="531" fill="url(#sea)"/>
    <g style="fill:var(--glow)" opacity=".55"><path d="M1040 476h180l-20 5h-140z"/><path d="M1070 494h130l-14 5h-100z" opacity=".8"/><path d="M1030 516h190l-24 6h-140z" opacity=".55"/><path d="M1080 544h110l-14 6h-80z" opacity=".5"/><path d="M1020 580h210l-30 7h-150z" opacity=".32"/><path d="M1070 628h130l-20 7h-90z" opacity=".25"/></g>
    <g style="fill:var(--near)"><path d="M1356 500h40l-6 9h-28z"/><path d="M1376 498v-74c18 24 26 48 27 72z"/><path d="M1373 496v-62c-12 20-19 40-20 60z" opacity=".8"/></g>
    <path d="M0 470c0-60 40-104 110-112 60-8 96 22 140 52 46 30 78 62 150 76-110 18-250 26-400 24z" style="fill:var(--near)"/></svg>`));
})();
