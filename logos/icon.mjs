// Draws the Creator PnL logo and writes the extension icons.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const TOP = 'M76 14 28 70h26l34-18h-19z';
const LOW = 'M100 54 52 114l9-38z';

// The 16px icon is a plain bolt on red, so it stays readable.
function logo(small) {
  const zoom = small ? 1.2 : 1.06;
  const glass = (d, id) => `<path d="${d}" fill="url(#edge)"/>` + (small ? '' :
    `<g clip-path="url(#${id})"><path d="${d}" fill="url(#glass)" transform="translate(0 3)"/><path d="${d}" fill="url(#shine)" transform="translate(0 3)"/></g>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs>
  <clipPath id="tile"><rect width="128" height="128" rx="28"/></clipPath>
  <clipPath id="t"><path d="${TOP}"/></clipPath><clipPath id="l"><path d="${LOW}"/></clipPath>
  <linearGradient id="edge" gradientUnits="userSpaceOnUse" x1="0" y1="14" x2="0" y2="114"><stop offset="0" stop-color="${small ? '#fff' : '#ff4a66'}"/><stop offset="1" stop-color="${small ? '#ffffff' : '#ff8a9b'}"/></linearGradient>
  <linearGradient id="glass" gradientUnits="userSpaceOnUse" x1="40" y1="14" x2="80" y2="114"><stop offset="0" stop-color="#ffd3da"/><stop offset=".5" stop-color="#fff1f3"/><stop offset="1" stop-color="#ffc4ce"/></linearGradient>
  <radialGradient id="shine" gradientUnits="userSpaceOnUse" cx="84" cy="50" r="34"><stop offset="0" stop-color="#ff6f86" stop-opacity=".6"/><stop offset="1" stop-color="#ff6f86" stop-opacity="0"/></radialGradient>
  <linearGradient id="beam" gradientUnits="userSpaceOnUse" x1="0" y1="20" x2="34" y2="49"><stop offset="0" stop-color="#ff2346"/><stop offset="1" stop-color="#ff2346" stop-opacity="0"/></linearGradient>
  <linearGradient id="beam2" gradientUnits="userSpaceOnUse" x1="128" y1="108" x2="94" y2="79"><stop offset="0" stop-color="#ff2346"/><stop offset="1" stop-color="#ff2346" stop-opacity="0"/></linearGradient>
  <radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="112" cy="52" r="46"><stop offset="0" stop-color="#ff2346" stop-opacity=".6"/><stop offset="1" stop-color="#ff2346" stop-opacity="0"/></radialGradient>
  </defs><g clip-path="url(#tile)"><rect width="128" height="128" fill="#060103"/>
  <rect width="128" height="128" fill="url(#glow)"/>
  ${small ? '<rect width="128" height="128" fill="#e8112f"/>' : `<path d="M0 22 19 0h26L0 53z" fill="url(#beam)"/><path d="M0 64 55 0h12L0 78z" fill="#ff2346" opacity=".22"/>
  <path d="M128 106 109 128H83l45-53z" fill="url(#beam2)"/><path d="M128 64 73 128H61l67-78z" fill="#ff2346" opacity=".22"/>`}
  <g transform="translate(64 64) scale(${zoom}) translate(-64 -64)">${small ? '<path d="M76 10 26 70h28l-9 48 57-66H74z" fill="#fff"/>' : glass(TOP, 't') + glass(LOW, 'l')}</g></g></svg>`;
}
const browser = await chromium.launch();
async function shot(html, width, height, path) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100%;height:100%}</style>${html}`);
  await page.screenshot({ path, omitBackground: true });
  await page.close();
}
writeFileSync(join(here, 'logo.svg'), logo(false));
await shot(logo(false), 512, 512, join(here, 'logo.png'));
await shot(logo(false), 512, 512, join(here, '../extension/icons/logo.png'));
for (const size of [16, 48, 128]) await shot(logo(size === 16), size, size, join(here, `../extension/icons/${size}.png`));
const at = (px) => `<div style="width:${px}px;height:${px}px">${logo(px === 16)}</div>`;
await shot(`<div style="display:flex;height:440px"><div style="background:#17181d;flex:1;display:grid;place-items:center">${at(360)}</div>${['#292a30', '#f1f3f4'].map((c) => `<div style="background:${c};width:170px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:26px">${at(128)}${at(48)}${at(16)}</div>`).join('')}</div>`, 780, 440, join(here, '../tests/output/logo-sheet.png'));
await browser.close();
