// Loads the real extension in Chromium against a mock Studio page.
import { chromium } from 'playwright';
import { mkdtempSync, readFileSync, statSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const extension = join(here, '../extension');
const out = process.env.SHOTS || join(here, 'output');
mkdirSync(out, { recursive: true });
const mock = readFileSync(join(here, 'studio.html'));
const png = readFileSync(join(extension, 'icons/128.png'));
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'flex-')), {
  channel: 'chromium', headless: true, viewport: { width: 1440, height: 800 }, acceptDownloads: true,
  executablePath: process.env.CHROMIUM || undefined,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
});
process.on('uncaughtException', async (error) => {
  console.error(error);
  await context.close();
  process.exit(1);
});
const outside = [];
await context.route(/^https?:/, (route) => {
  const { host } = new URL(route.request().url());
  if (host === 'studio.youtube.com') return route.fulfill({ contentType: 'text/html', body: mock });
  if (host === 'yt3.ggpht.com') return route.fulfill({ contentType: 'image/png', body: png, headers: { 'access-control-allow-origin': '*' } });
  outside.push(host);
  return route.abort();
});

const URL_ = 'https://studio.youtube.com/channel/UCtest/analytics/hub_overview';
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
// Chromium logs this one when an uploaded video's color range settles. The saved MP4 is fine.
const harmless = /the codec description is not supposed to change/;
page.on('console', (m) => m.type() === 'error' && !harmless.test(m.text()) && problems.push(m.text()));

// Record what gets written on the card. This has to run before the editor loads,
// because the editor locks the drawing functions.
await context.addInitScript(() => {
  window.seen = [];
  const real = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (t, ...rest) { window.seen.push(t); return real.call(this, t, ...rest); };
});

const fake = () => document.querySelectorAll('yt-card-view-model span').forEach((s) => {
  if (/^[+\d]/.test(s.textContent)) s.textContent = '999,999,999';
});

// The button lives in a closed shadow root, so use the mouse like a person would.
async function pressFlex(index) {
  await page.goto(URL_);
  await page.waitForTimeout(2300);
  const more = await page.locator('[role=combobox]').boundingBox();
  const x = more.x + more.width + 27;
  const y = more.y + more.height / 2;
  await page.mouse.click(x, y);
  await page.waitForTimeout(150);
  if (index === 0) await page.screenshot({ path: join(out, 'menu.png') });
  // Someone edits the page before pressing Flex: the fresh load must wipe it.
  await page.evaluate(fake);
  await page.mouse.click(x, y + 16 + 8 + 8 + 20 + index * 40);
}

async function card() {
  for (let i = 0; i < 120; i++) {
    const f = page.frames().find((fr) => fr.url().startsWith('chrome-extension:'));
    if (f && await f.locator('.window').isVisible().catch(() => false)) return f;
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: join(out, 'failed.png') });
  throw new Error('The card did not open');
}

const press = (frame, group, label) => frame.locator(`${group} button`, { hasText: label }).click();
async function words(frame) {
  await frame.evaluate(() => { window.seen.length = 0; });
  await frame.locator('#tab-image').click();
  return frame.evaluate(() => window.seen.join(' | '));
}

// 1. The menu opens the right period, and every time button shows its own numbers.
await pressFlex(0);
let frame = await card();
assert.ok((await words(frame)).includes('Daily subscribers | +2,323 subs'), 'menu should open Daily');
await page.screenshot({ path: join(out, 'daily.png') });
const expected = {
  Daily: ['Daily subscribers', '+2,323 subs', '+773,313', '+$1.50'],
  '48h': ['Subscribers last 2 days', '+4,754 subs', 'Views (48h)', '+1,461,268', '+$3.75'],
  '28 days': ['Subscribers last 28 days', '+34K subs', '+19.7M', '+$12.34'],
  Monthly: ['Subscribers this month', '+19K subs', '+7.9M', '+$12.34'],
  Lifetime: ['Lifetime subscribers', '+36,001 subs', '+24.1M', '+$1.2K']
};
for (const [label, wants] of Object.entries(expected)) {
  await press(frame, '#periods', label);
  const seen = await words(frame);
  for (const want of wants) assert.ok(seen.includes(want), `${label}: missing ${want} in ${seen}`);
  // The all-time total belongs on the Lifetime card only.
  assert.equal(seen.includes('36,001'), label === 'Lifetime', `${label}: wrong subscriber total in ${seen}`);
  assert.ok(!seen.includes('999,999'), `${label}: edited numbers got through`);
  console.log('ok', label, '->', seen);
}

// Shorts and long-form each have their own numbers for every period.
const split = {
  Shorts: { Daily: ['Daily Shorts subscribers', '+2,300 subs', '+773,000', '+$1.20'], '48h': ['Shorts subscribers last 2 days', 'Views (2 days)', '+1,742,000'],
    '28 days': ['Shorts subscribers last 28 days', '+19,014,569'], Monthly: ['Shorts subscribers this month', '+7,900,000'], Lifetime: ['Lifetime Shorts subscribers', '+30,000 subs', '+20,000,000'] },
  'Long-form': { Daily: ['Daily long-form subscribers', '+23 subs', '+313'], '48h': ['Long-form subscribers last 2 days', '+1,678'],
    '28 days': ['+700,705', '+$2.34'], Monthly: ['+898 subs', '+31,175'], Lifetime: ['Lifetime long-form subscribers', '+4,100,000', '+$1,000.00'] }
};
for (const [kind, periods] of Object.entries(split)) {
  await press(frame, '#kinds', kind);
  for (const [label, wants] of Object.entries(periods)) {
    await press(frame, '#periods', label);
    const seen = await words(frame);
    for (const want of wants) assert.ok(seen.includes(want), `${kind} ${label}: missing ${want} in ${seen}`);
  }
  console.log('ok', kind, 'for every period');
}
await page.screenshot({ path: join(out, 'long-form.png') });
await press(frame, '#kinds', 'All');

// 2. Any stat can be the big number.
await press(frame, '#periods', '48h');
await press(frame, '#hero', 'Views');
assert.ok((await words(frame)).includes('Views last 48h | +1,461,268 views'));
await page.screenshot({ path: join(out, '48h.png') });
await press(frame, '#periods', 'Monthly');
await press(frame, '#hero', 'Revenue');
assert.ok((await words(frame)).includes('Revenue this month | +$12.34'));
await page.screenshot({ path: join(out, 'revenue.png') });
console.log('ok big number switches');

// Every built-in background opens.
for (const name of ['shatter', 'arrow', 'coins', 'diamond', 'crown']) {
  await frame.locator(`.thumb[aria-label="Background: ${name}"]`).click();
  await page.screenshot({ path: join(out, `bg-${name}.png`), clip: { x: 360, y: 56, width: 720, height: 690 } });
}
await frame.locator('.thumb').first().click();
console.log('ok five backgrounds');

// 3. Hide and show.
await frame.locator('#customize-toggle').click();
await page.screenshot({ path: join(out, 'customize.png') });
await press(frame, '#stats', 'Channel name');
assert.ok(!(await words(frame)).includes('Test Channel'), 'name should be hidden');
await press(frame, '#stats', 'Channel name');
await frame.locator('#customize-toggle').click();

// 4. Tampering from the Inspect console does not reach the saved card.
await frame.evaluate(() => {
  const c = document.getElementById('card');
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  try { FlexArt.play = () => {}; } catch { /* locked */ }
  try { CanvasRenderingContext2D.prototype.fillText = () => {}; } catch { /* locked */ }
  window.seen.length = 0;
});
const image = page.waitForEvent('download');
await frame.locator('#download').click();
const saved = join(out, 'card.png');
await (await image).saveAs(saved);
const corner = await page.evaluate(async (url) => {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  c.getContext('2d').drawImage(img, 0, 0);
  return c.getContext('2d').getImageData(0, 0, 1, 1).data[0];
}, `data:image/png;base64,${readFileSync(saved).toString('base64')}`);
assert.ok(corner < 60, 'a painted-over preview reached the saved file');
assert.ok((await frame.evaluate(() => window.seen.join())).includes('+$12.34'), 'drawing code was swapped');
console.log('ok console tampering does not reach the saved card');

// 5. Copy, video, uploads.
await frame.locator('#copy').click();
await frame.locator('#status', { hasText: 'Copied' }).waitFor({ timeout: 8000 });
console.log('ok copy to clipboard');
await frame.locator('#tab-video').click();
const video = page.waitForEvent('download', { timeout: 30000 });
await frame.locator('#download').click();
const file = await video;
const path = join(out, file.suggestedFilename());
await file.saveAs(path);
assert.ok(statSync(path).size > 50000, 'video is empty');
console.log('ok download image and', file.suggestedFilename());
await frame.locator('#file').setInputFiles({ name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
assert.match(await frame.locator('#status').textContent(), /MP4 or WebM/);
await frame.locator('#file').setInputFiles(path);
await frame.locator('.thumb[aria-label="Your upload"][aria-pressed=true]').waitFor();
const lit = await frame.evaluate(() => {
  const c = document.querySelector('.thumb[aria-label="Your upload"] canvas');
  return Math.max(...c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 === 0));
});
assert.ok(lit > 100, 'video thumbnail is black');
// tone.webm is a 3 second beep: it has to be in the download, unless sound is off.
await frame.locator('#file').setInputFiles(join(here, 'tone.webm'));
await frame.locator('#status', { hasText: /^$/ }).waitFor({ state: 'attached' });
await page.waitForTimeout(800);
await page.screenshot({ path: join(out, 'sound.png') });
const listener = await context.newPage();
for (const [label, loud] of [['Sound on', true], ['Sound off', false], ['Sound on', true]]) {
  if (await frame.locator('#sound').textContent() !== label) await frame.locator('#sound').click();
  assert.equal(await frame.locator('#sound').textContent(), label);
  const saved = page.waitForEvent('download', { timeout: 30000 });
  await frame.locator('#download').click();
  const target = join(out, loud ? 'sound-on.mp4' : 'sound-off.mp4');
  await (await saved).saveAs(target);
  const heard = await listener.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    try {
      const buffer = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.buffer);
      const samples = buffer.getChannelData(0);
      let active = 0;
      for (const v of samples) if (Math.abs(v) > 0.02) active++;
      return { seconds: buffer.duration, share: active / samples.length };
    } catch { return null; }
  }, readFileSync(target).toString('base64'));
  if (loud) assert.ok(heard && heard.seconds > 2.5 && heard.share > 0.7, `no sound in the video: ${JSON.stringify(heard)}`);
  else assert.equal(heard, null, 'sound off still saved sound');
  console.log('ok', label, JSON.stringify(heard));
}
await listener.close();
await frame.locator('#tab-image').click();
await frame.locator('#file').setInputFiles(join(extension, 'icons/128.png'));
await frame.locator('.thumb[aria-label="Your upload"][aria-pressed=true]').waitFor();
console.log('ok uploads, and bad file types refused');

// The key press closes the frame it was sent to, so it may never report back.
page.keyboard.press('Escape').catch(() => {});
await page.waitForTimeout(1000);
assert.equal(page.frames().length, 1, 'Escape should close the card');

// 6. Classic layout, and OG Studio's own copy on top of the new layout.
for (const [channel, path, anchor, subs28] of [
  ['UCclassic', 'tab-overview/period-default', 'yta-key-metric-card', '+33.8K subs'],
  ['UCrebuilt', 'hub_overview', '.og-keycard', '+34K subs']]) {
  await page.goto(`https://studio.youtube.com/channel/${channel}/analytics/${path}`);
  await page.waitForTimeout(2600);
  const box = await page.locator(anchor).boundingBox();
  await page.screenshot({ path: join(out, `${channel}.png`) });
  const x = box.x + box.width - 14 - 27;
  const y = box.y - (channel === 'UCclassic' ? 12 : 24) - 16;
  await page.mouse.click(x, y);
  await page.screenshot({ path: join(out, `${channel}-menu.png`) });
  await page.mouse.click(x, y + 16 + 8 + 8 + 20);
  frame = await card();
  for (const [label, want] of [['Daily', '+2,323'], ['48h', '+1,461,268'], ['28 days', subs28.split(' ')[0]], ['Monthly', '+7.9M'], ['Lifetime', '+36,001']]) {
    await press(frame, '#periods', label);
    const seen = await words(frame);
    assert.ok(seen.includes(want), `${channel} ${label}: missing ${want} in ${seen}`);
  }
  console.log('ok works on', channel);
}

// 7. Editing the numbers while they are being read gets refused.
await pressFlex(2);
await page.waitForURL(/explore/);
await page.evaluate((code) => { setInterval(`(${code})()`, 50); }, fake.toString());
// Longer than a whole normal read, so a card would be open by now.
await page.waitForTimeout(40000);
await page.screenshot({ path: join(out, 'refused.png') });
assert.equal(page.frames().length, 1, 'a card opened with edited numbers');
console.log('ok numbers edited mid-read are refused');

assert.deepEqual(outside, [], 'the extension contacted another site');
assert.deepEqual(problems, []);
console.log('ok no outside requests, no errors');
await context.close();
