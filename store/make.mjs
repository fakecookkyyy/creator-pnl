// Makes the Chrome Web Store pictures and docs/card.png: runs the extension on the mock
// Studio page with made-up numbers and photographs the editor. Run: node store/make.mjs
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const data = (path) => `data:image/png;base64,${readFileSync(join(here, '..', path)).toString('base64')}`;

// ---- Photograph the editor ------------------------------------------------

const extension = join(here, '../extension');
const out = join(here, '../tests/output/store');
mkdirSync(out, { recursive: true });
let mock = readFileSync(join(here, '../tests/studio.html'), 'utf8');
for (const [from, to] of [
  ["'28 days':['19.7M','+34K','$12.34'", "'28 days':['1.4B','+2.8M','$280K'"],
  ["[M]:['7.9M','+19K','$12.34'", "[M]:['500M','+1M','$100K'"],
  ["'Lifetime':['24.1M','+35.9K','$1.2K'", "'Lifetime':['9.8B','+12.4M','$1.9M'"],
  [/const SPLIT=.*/, `const SPLIT=${JSON.stringify(Object.fromEntries([
    ['4_weeks', '1,400,000,000', '2,800,000', '$280,000.00'], ['one', '50,000,000', '100,000', '$10,000.00'],
    ['two', '100,000,000', '200,000', '$20,000.00'], ['current_month', '500,000,000', '1,000,000', '$100,000.00'],
    ['lifetime', '9,800,000,000', '12,400,000', '$1,900,000.00']
  ].map(([id, ...values]) => [id, [['Total', ...values], ['Shorts', ...values], ['Videos', '0', '0', '$0.00']]])))};`],
  ["'Engaged views','1,461,268'", "'Engaged views','101,461,268'"],
  ["card('Total subscribers','36,001')", "card('Total subscribers','12,400,000')"]
]) {
  const next = mock.replace(from, () => to);
  if (next === mock) throw new Error(`The mock page changed: ${from}`);
  mock = next;
}
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'pnl-')), {
  channel: 'chromium', headless: true, viewport: { width: 1440, height: 800 }, acceptDownloads: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
});
await context.route(/^https?:/, (route) => {
  const { host } = new URL(route.request().url());
  if (host === 'studio.youtube.com') return route.fulfill({ contentType: 'text/html', body: mock });
  if (host === 'yt3.ggpht.com') {
    return route.fulfill({ contentType: 'image/png', body: readFileSync(join(extension, 'icons/128.png')),
      headers: { 'access-control-allow-origin': '*' } });
  }
  return route.abort();
});
const studio = await context.newPage();
await studio.goto('https://studio.youtube.com/channel/UCtest/analytics/hub_overview');
await studio.waitForTimeout(2300);
const more = await studio.locator('[role=combobox]').boundingBox();
const [x, y] = [more.x + more.width + 27, more.y + more.height / 2];
await studio.mouse.click(x, y);
await studio.mouse.click(x, y + 52);
let editor;
for (let i = 0; i < 90 && !editor; i++) {
  await studio.waitForTimeout(500);
  const frame = studio.frames().find((f) => f.url().startsWith('chrome-extension:'));
  if (frame && await frame.locator('.window').isVisible().catch(() => false)) editor = frame;
}
if (!editor) throw new Error('The card did not open');
const press = (group, label) => editor.locator(`${group} button`, { hasText: label }).click();
const photo = async (name) => {
  await studio.mouse.move(5, 5);
  await studio.waitForTimeout(400);
  // Everything that shows: the window, its frames, the X and the customize panel.
  const clip = await editor.evaluate(() => {
    const boxes = [...document.querySelectorAll('.window, #close, #customize')].filter((n) => n.checkVisibility()).map((n) => n.getBoundingClientRect());
    const [x, y] = [Math.min(...boxes.map((b) => b.left)) - 18, Math.max(0, Math.min(...boxes.map((b) => b.top)) - 18)];
    return { x, y, width: Math.max(...boxes.map((b) => b.right)) + 18 - x, height: Math.min(innerHeight, Math.max(...boxes.map((b) => b.bottom)) + 18) - y };
  });
  await studio.screenshot({ path: join(out, `${name}.png`), clip });
};
await press('#periods', 'Monthly');
await photo('subs');
await press('#hero', 'Views');
await editor.locator('.thumb[aria-label="Background: arrow"]').click();
await photo('views');
await press('#hero', 'Revenue');
await editor.locator('.thumb[aria-label="Background: crown"]').click();
await photo('crown');
await editor.locator('.thumb').first().click();
await editor.locator('#customize-toggle').click();
await photo('customize');
for (const look of ['editor', 'clean', 'glass']) {
  if (!await editor.locator('#customize').isVisible()) await editor.locator('#customize-toggle').click();
  await editor.locator(`#looks button[value=${look}]`).click();
  if (look === 'editor') await editor.locator('.scroll').evaluate((n) => n.scrollTo(0, 0));
  else await editor.locator('#customize-close').click();
  await photo(look);
}
const saved = studio.waitForEvent('download');
await editor.locator('#download').click();
await (await saved).saveAs(join(here, '../docs/card.png'));
await context.close();

// ---- Lay them out ---------------------------------------------------------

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
  ['1-stats', 'subs', 'Flex your YouTube stats', 'Daily, 48h, 28 days, monthly or lifetime, straight from YouTube Studio.'],
  ['2-views', 'views', 'Pick your big number', 'Subs, views or revenue, over built-in art.'],
  ['3-customize', 'customize', 'Make it yours', 'Pick the shape, colors, style and what shows on the card.'],
  ['4-backgrounds', 'crown', 'Five backgrounds, or your own', 'Upload an image, or a video with sound. Download it or copy it.']
];
for (const [name, shot, title, text] of shots) {
  await make(`${name}.png`, 1280, 800, `<div style="display:flex;height:800px;align-items:center;padding:0 40px;gap:44px">
    <div style="flex:1"><h1 style="font-size:52px">${title}</h1><p style="font-size:22px;margin-top:20px">${text}</p><p style="font-size:15px;margin-top:28px;color:#777b87">Example numbers. Open source on GitHub.</p></div>
    <div style="flex:none;width:760px;height:732px;border-radius:16px;background:#050507 url(${data(`tests/output/store/${shot}.png`)}) center / calc(100% - 40px) auto no-repeat;border:1px solid #26262e"></div></div>`);
}
await make('5-looks.png', 1280, 800, `<h1 style="font-size:46px;text-align:center;margin:30px 0 20px">Four looks. Switch any time.</h1>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:0 60px">${['crown', 'editor', 'clean', 'glass'].map((shot) =>
    `<div style="height:320px;border-radius:14px;border:1px solid #26262e;background:#050507 url(${data(`tests/output/store/${shot}.png`)}) center / auto 296px no-repeat"></div>`).join('')}</div>
  <p style="text-align:center;font-size:14px;margin-top:12px;color:#777b87">Example numbers.</p>`);
await make('promo-440x280.png', 440, 280, `<img src="${data('docs/card.png')}" style="position:absolute;width:440px;height:293px;object-fit:cover"><span style="position:absolute;right:14px;bottom:10px;font-size:11px;color:#cfd2da">Example numbers</span>`);
await browser.close();
