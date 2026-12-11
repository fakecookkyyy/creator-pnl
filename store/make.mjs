// Makes the Chrome Web Store pictures from the test screenshots. Run "npm test" first.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const data = (path) => `data:image/png;base64,${readFileSync(join(here, '..', path)).toString('base64')}`;
const browser = await chromium.launch();
const base = `*{box-sizing:border-box;margin:0}body{background:#0b0b0f;color:#fff;font-family:system-ui,sans-serif;overflow:hidden}
  h1{font-weight:700;letter-spacing:-.02em;line-height:1.08}p{color:#b9bcc6;line-height:1.4}b{color:#19e3b1;font-weight:700}`;

async function make(name, width, height, html) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>${base}</style>${html}`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  await page.screenshot({ path: join(here, name) });
  await page.close();
}

const shots = [
  ['1-daily', 'daily', 'Flex your YouTube stats', 'Daily, 48h, 28 days, monthly or lifetime, straight from YouTube Studio.'],
  ['2-views', '48h', 'Pick your big number', 'Subs, views or revenue, over built-in art.'],
  ['3-customize', 'customize', 'Make it yours', 'Choose what shows, the color and how dark the background is.'],
  ['4-backgrounds', 'bg-crown', 'Five backgrounds, or your own', 'Upload an image or video. Download a PNG or MP4, or copy it.']
];
for (const [name, shot, title, text] of shots) {
  await make(`${name}.png`, 1280, 800, `<div style="display:flex;height:800px;align-items:center;padding:0 40px;gap:44px">
    <div style="flex:1"><h1 style="font-size:52px">${title}</h1><p style="font-size:22px;margin-top:20px">${text}</p><p style="font-size:15px;margin-top:28px;color:#777b87">Example numbers. Open source on GitHub.</p></div>
    <div style="flex:none;width:760px;height:732px;border-radius:16px;background:#050507 url(${data(`tests/output/${shot}.png`)}) ${shot.startsWith('bg-') ? '20px 20px' : '-340px -36px'} no-repeat;border:1px solid #26262e"></div></div>`);
}
await make('promo-440x280.png', 440, 280, `<img src="${data('docs/card.png')}" style="position:absolute;width:440px;height:293px;object-fit:cover">`);
await browser.close();
