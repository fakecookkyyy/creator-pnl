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
let trouble = '';
await context.route(/^https?:/, (route) => {
  const { host } = new URL(route.request().url());
  // YouTube sometimes leaves a page empty, or reloads it halfway.
  if (trouble && /\/explore/.test(route.request().url())) {
    const body = trouble === 'empty' ? '<!doctype html><html lang="en"><body></body></html>'
      : `${mock}<script>setTimeout(() => location.reload(), 1200)</script>`;
    trouble = '';
    return route.fulfill({ contentType: 'text/html', body });
  }
  if (host === 'studio.youtube.com') return route.fulfill({ contentType: 'text/html', body: mock });
  if (host === 'yt3.ggpht.com') return route.fulfill({ contentType: 'image/png', body: png, headers: { 'access-control-allow-origin': '*' } });
  outside.push(host);
  return route.abort();
});

const URL_ = 'https://studio.youtube.com/channel/UCtest/analytics/hub_overview';
const page = await context.newPage();
const problems = [];
// The page you are on has to stay put while the numbers are read.
const moves = [];
page.on('framenavigated', (f) => f === page.mainFrame() && /explore/.test(f.url()) && moves.push(f.url()));
page.on('pageerror', (e) => problems.push(e.message));
// Chromium logs this one when an uploaded video's color range settles. The saved MP4 is fine.
const harmless = /the codec description is not supposed to change/;
page.on('console', (m) => m.type() === 'error' && !harmless.test(m.text()) && problems.push(m.text()));

// Record what gets written on the card. This has to run before the editor loads,
// because the editor locks the drawing functions.
await context.addInitScript(() => {
  window.seen = [];
  window.players = [];
  const start = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { if (!window.players.includes(this)) window.players.push(this); return start.call(this); };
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
  // Someone edits the page before pressing Flex: the hidden copy must not have it.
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
  await page.waitForTimeout(1700); // The big number has finished counting.
  await frame.evaluate(() => { window.seen.length = 0; });
  await frame.locator('#tab-image').click();
  return frame.evaluate(() => window.seen.join(' | '));
}

// 1. The menu opens the right period, and every time button shows its own numbers.
await pressFlex(0);
const pressed = Date.now();
let frame = await card();
console.log(`ok Flex before the numbers are ready took ${Math.round((Date.now() - pressed) / 100) / 10}s`);
assert.ok((await words(frame)).includes('Daily subscribers | +2,323 subs'), 'menu should open Daily');
await page.screenshot({ path: join(out, 'daily.png') });
const dayName = (back) => new Date(Date.now() - 864e5 * back).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const expected = {
  Daily: ['Daily subscribers', '+2,323 subs', '+773,313', `Revenue (${dayName(2)}) | +$1.50`],
  '48h': ['Subscribers last 48h', '+4,754 subs', 'Views |', '+1,461,268', '+$3.75'],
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
  Shorts: { Daily: ['Daily Shorts subscribers', '+2,300 subs', '+773,000', '+$1.20'], '48h': ['Shorts subscribers last 48h', '+1,742,000', '+$3.00'],
    '28 days': ['Shorts subscribers last 28 days', '+19,014,569'], Monthly: ['Shorts subscribers this month', '+7,900,000'], Lifetime: ['Lifetime Shorts subscribers', '+30,000 subs', '+20,000,000'] },
  'Long-form': { Daily: ['Daily long-form subscribers', '+23 subs', '+313'], '48h': ['Long-form subscribers last 48h', '+1,678', '+$0.75'],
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

// Picking one counts it up from 0 and ends on the real number.
const counted = async (change) => {
  await frame.evaluate(() => { window.seen.length = 0; });
  await change();
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(out, 'counting.png') });
  await page.waitForTimeout(1300);
  const all = await frame.evaluate(() => window.seen.filter((t) => /^\+.* views$/.test(t)));
  return all.map((t) => [t, Number(t.replace(/[^\d.]/g, '')) * (/M/.test(t) ? 1e6 : /K/.test(t) ? 1e3 : 1)]);
};
for (const [label, want] of [['Daily', '+773,313 views'], ['28 days', '+19.7M views']]) {
  await press(frame, '#hero', 'Subs');
  await press(frame, '#periods', label);
  const steps = await counted(() => press(frame, '#hero', 'Views'));
  assert.ok(steps.length > 15, `${label}: only ${steps.length} steps`);
  assert.ok(steps[0][1] < 1000, `${label}: started at ${steps[0][0]}`);
  assert.ok(steps.every(([, n], i) => !i || n >= steps[i - 1][1]), `${label}: went down`);
  assert.equal(steps.at(-1)[0], want);
  console.log('ok counts up', steps.filter((_, i) => i % Math.ceil(steps.length / 8) === 0).map(([t]) => t).join(' > '), '>', want);
}
// The switch turns it off.
await frame.locator('#customize-toggle').click();
await frame.locator('#count').click();
await press(frame, '#hero', 'Subs');
assert.deepEqual([...new Set((await counted(() => press(frame, '#hero', 'Views'))).map(([t]) => t))], ['+19.7M views']);
await frame.locator('#count').click();
await frame.locator('#customize-close').click();
await press(frame, '#periods', 'Monthly');
await press(frame, '#hero', 'Revenue');
await press(frame, '#periods', 'Daily');
{
  // Revenue as the big number: the card's date is the day that revenue is from.
  const seen = await words(frame);
  assert.ok(seen.includes('Daily revenue | +$1.50') && seen.includes(`Studio · ${dayName(2)},`) && seen.includes(`Views (${dayName(1)}) | +773,313`), seen);
  await page.screenshot({ path: join(out, 'daily-revenue.png') });
}
await press(frame, '#periods', 'Monthly');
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
// The preview itself has to play with sound, and the player has to work.
const preview = () => frame.evaluate(async () => {
  const video = window.players.at(-1);
  const [bytes, time] = [video.webkitAudioDecodedByteCount, video.currentTime];
  await new Promise((done) => setTimeout(done, 600));
  return { muted: video.muted, paused: video.paused, moved: video.currentTime !== time, heard: video.webkitAudioDecodedByteCount > bytes };
});
assert.deepEqual(await preview(), { muted: false, paused: false, moved: true, heard: true });
assert.equal(await frame.locator('#length').textContent(), '0:03');
await frame.locator('#pause').click();
assert.equal((await preview()).moved, false, 'pause did not pause');
await frame.locator('#seek').fill('2');
await page.waitForTimeout(300);
assert.equal(await frame.locator('#time').textContent(), '0:02');
await frame.locator('#pause').click();
assert.equal((await preview()).moved, true, 'play did not play');
assert.equal(await frame.locator('#muted').isVisible(), false);
console.log('ok preview plays with sound, pauses and seeks');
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
// Your own music plays over a built-in background and lands in the download.
await frame.locator('.thumb').first().click();
assert.equal(await frame.locator('#player').isVisible(), false);
await frame.locator('#audio-file').setInputFiles({ name: 'song.webm', mimeType: 'audio/webm', buffer: readFileSync(join(here, 'tone.webm')) });
await frame.locator('#player').waitFor();
assert.deepEqual(await preview(), { muted: false, paused: false, moved: true, heard: true });
const musical = page.waitForEvent('download', { timeout: 40000 });
await frame.locator('#download').click();
await (await musical).saveAs(join(out, 'music.mp4'));
const song = await listener.evaluate(async (data) => {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.buffer)).duration;
}, readFileSync(join(out, 'music.mp4')).toString('base64'));
assert.ok(song > 11, `music is too short: ${song}`);
await frame.locator('#status', { hasText: 'Saved' }).waitFor();
await frame.locator('#music', { hasText: 'Remove music' }).click();
assert.equal(await frame.locator('#player').isVisible(), false);
console.log('ok own music, preview and download');
await frame.locator('.thumb[aria-label="Your upload"]').click();

// Editing: shapes, sides, colors, styles, sizes and file types.
await frame.locator('#tab-image').click();
await frame.locator('#customize-toggle').click();
const save = async (quality, format) => {
  await frame.locator('#quality').selectOption(quality);
  await frame.locator('#format').selectOption(format);
  const wait = page.waitForEvent('download');
  await frame.locator('#download').click();
  const file = await wait;
  const target = join(out, `edit.${format}`);
  await file.saveAs(target);
  const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[format];
  return listener.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const at = (px, py) => [...x.getImageData(px * img.width, py * img.height, 1, 1).data.slice(0, 3)];
    return { size: `${img.width}x${img.height}`, leftBox: at(0.06, 0.32), rightBox: at(0.95, 0.32) };
  }, `data:${type};base64,${readFileSync(target).toString('base64')}`);
};
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 8);
assert.equal((await save('0.5', 'webp')).size, '720x480');
await press(frame, '#shapes', '16:9');
await frame.locator('#pick-color').fill('#ff00aa');
let made = await save('1', 'jpg');
assert.equal(made.size, '1704x960');
assert.ok(near(made.leftBox, [255, 0, 170]), `box color is ${made.leftBox}`);
await page.screenshot({ path: join(out, 'edit-wide.png') });
await press(frame, '#sides', 'Right');
made = await save('1.5', 'png');
assert.equal(made.size, '2556x1440');
assert.ok(near(made.rightBox, [255, 0, 170]) && !near(made.leftBox, [255, 0, 170]), 'text side did not change');
await press(frame, '#shapes', '1:1');
await frame.locator('#bold').click();
await frame.locator('#shadow').click();
await frame.locator('#box').click();
made = await save('1', 'png');
assert.equal(made.size, '960x960');
assert.ok(!near(made.rightBox, [255, 0, 170]), 'the box did not turn off');
await page.screenshot({ path: join(out, 'edit-square.png') });
for (const id of ['bold', 'shadow', 'box', 'reset-color']) await frame.locator(`#${id}`).click();
await press(frame, '#shapes', '3:2');
await press(frame, '#sides', 'Left');
await page.screenshot({ path: join(out, 'edit.png') });
await frame.locator('#customize-close').click();
console.log('ok shapes, sides, colors, styles, sizes and file types');
await listener.close();
await frame.locator('#tab-image').click();
await frame.locator('#file').setInputFiles(join(extension, 'icons/128.png'));
await frame.locator('.thumb[aria-label="Your upload"][aria-pressed=true]').waitFor();
console.log('ok uploads, and bad file types refused');

// Dragging moves your own image. The icon is square, so it can only move up and down.
const spot = () => frame.evaluate(() => JSON.parse(localStorage.getItem('settings')));
const stage = await frame.locator('#card').boundingBox();
await page.mouse.move(stage.x + 300, stage.y + 200);
await page.mouse.down();
await page.mouse.move(stage.x + 340, stage.y + 260, { steps: 4 });
await page.mouse.up();
const moved = await spot();
assert.ok(moved.imageY < 0.4 && moved.imageX === 0.5, `dragged to ${moved.imageX}, ${moved.imageY}`);
console.log('ok dragging moves your image');

// The key press closes the frame it was sent to, so it may never report back.
// Every look has every control, fits on the screen, and is remembered.
const CONTROLS = ['close', 'tab-image', 'tab-video', 'refresh', 'upload', 'copy', 'download', 'pause', 'seek', 'sound', 'music'];
await frame.locator('#tab-video').click();
await frame.locator('.thumb[aria-label="Your upload"]').click();
for (const ui of ['editor', 'clean', 'glass', 'trader']) {
  if (!await frame.locator('#customize').isVisible()) await frame.locator('#customize-toggle').click();
  await frame.locator(`#looks button[value=${ui}]`).click();
  assert.equal((await spot()).ui, ui);
  for (const id of [...CONTROLS, 'quality', 'shapes', 'stats']) {
    assert.ok(await frame.locator(`#${id}`).isVisible(), `${ui}: no ${id}`);
  }
  for (const open of ui === 'editor' ? [true] : [true, false]) {
    if (!open) await frame.locator('#customize-close').click();
    const off = await frame.evaluate((ids) => ids.filter((id) => {
      const node = document.getElementById(id);
      if (node.closest('.scroll')) return false;
      const box = node.getBoundingClientRect();
      return box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight;
    }), CONTROLS);
    assert.deepEqual(off, [], `${ui}: off the screen`);
  }
  if (ui === 'clean') {
    await frame.locator('#hero-pick').selectOption('Views');
    await frame.locator('#kinds-pick').selectOption('Shorts');
    assert.equal((await spot()).hero, 'views');
    assert.equal(await frame.locator('#kinds button[aria-pressed=true]').textContent(), 'Shorts');
    await frame.locator('#kinds-pick').selectOption('All videos');
  } else {
    await press(frame, '#hero', 'Revenue');
    assert.equal((await spot()).hero, 'revenue');
  }
  await page.screenshot({ path: join(out, `look-${ui}.png`) });
}
console.log('ok four looks');

// The X closes the card.
await frame.locator('#customize-toggle').click();
await frame.locator('#looks button[value=glass]').click();
frame.locator('#close').click().catch(() => {});
await page.waitForTimeout(1000);
assert.equal(page.frames().length, 1, 'the X should close the card');

// Opening Studio is enough: the numbers are read before Flex is pressed, without
// taking the keyboard or the Back button.
await page.goto('https://studio.youtube.com/channel/UCtest/analytics/hub_overview?first');
await page.goto(URL_);
await page.evaluate(() => {
  const box = document.createElement('textarea');
  box.id = 'typing';
  document.body.append(box);
  box.focus();
  window.lost = 0;
  box.addEventListener('blur', () => { window.lost += 1; });
});
const reads = () => page.frames().length > 1;
let typed = '';
for (let i = 0; i < 200 && !(typed.length > 8 && !reads()); i++) {
  if (reads()) {
    await page.keyboard.type('a');
    typed += 'a';
  }
  await page.waitForTimeout(150);
}
assert.ok(typed.length > 8 && !reads(), 'the background read did not run or did not finish');
console.log(`ok background read took about ${Math.round(typed.length * 0.16)}s`);
assert.equal(await page.locator('#typing').inputValue(), typed, 'typing went somewhere else');
assert.equal(await page.evaluate(() => window.lost), 0, 'the keyboard was taken');
{
  const more = await page.locator('[role=combobox]').boundingBox();
  const [x, y] = [more.x + more.width + 27, more.y + more.height / 2];
  await page.mouse.click(x, y);
  await page.mouse.click(x, y + 52);
  const before = Date.now();
  frame = await card();
  assert.ok(Date.now() - before < 3000, 'the card did not open right away');
  assert.ok((await words(frame)).includes('+2,323'));
  page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(500);
}
console.log('ok card opens right away, and typing is left alone');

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
  assert.equal(await frame.evaluate(() => document.body.dataset.ui), 'glass', 'the look was not remembered');
  for (const [label, want] of [['Daily', '+2,323'], ['48h', '+1,461,268'], ['28 days', subs28.split(' ')[0]], ['Monthly', '+7.9M'], ['Lifetime', '+36,001']]) {
    await press(frame, '#periods', label);
    const seen = await words(frame);
    assert.ok(seen.includes(want), `${channel} ${label}: missing ${want} in ${seen}`);
  }
  await press(frame, '#periods', 'Daily');
  assert.ok((await words(frame)).includes(channel === 'UCclassic' ? '+$9.50' : '+$1.50'), `${channel}: wrong daily revenue`);
  console.log('ok works on', channel);
}

// A page that stays empty, or reloads halfway, is opened again.
for (const kind of ['empty', 'reload']) {
  trouble = kind;
  await pressFlex(4);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: join(out, `waiting-${kind}.png`) });
  frame = await card();
  assert.equal(trouble, '');
  assert.ok((await words(frame)).includes('24.1M'));
  console.log('ok recovers from a page that is', kind);
}

// Reading again keeps the card open until the new one is there.
await frame.locator('#refresh').click();
await frame.locator('#status', { hasText: /Reading your stats… \d+%/ }).waitFor();
await page.screenshot({ path: join(out, 'refresh.png') });
const cards = () => page.frames().filter((f) => f.url().startsWith('chrome-extension:'));
for (let i = 0; i < 120 && cards()[0] === frame; i++) await page.waitForTimeout(500);
await page.waitForTimeout(1500);
assert.equal(cards().length, 1);
assert.notEqual(cards()[0], frame, 'refresh did not bring new numbers');
console.log('ok refresh');

// 7. Editing the numbers while they are being read gets refused.
await pressFlex(2);
let copy;
while (!copy) {
  copy = page.frames().find((f) => f !== page.mainFrame() && /tab-overview\/period-default$/.test(f.url()));
  await page.waitForTimeout(50);
}
await copy.waitForLoadState();
await copy.evaluate((code) => { setInterval(`(${code})()`, 50); }, fake.toString());
// Longer than a whole normal read, so a card would be open by now.
await page.waitForTimeout(40000);
await page.screenshot({ path: join(out, 'refused.png') });
assert.equal(page.frames().length, 1, 'a card opened with edited numbers');
console.log('ok numbers edited mid-read are refused');

assert.deepEqual(moves, [], 'the page itself opened Advanced mode');
assert.deepEqual(outside, [], 'the extension contacted another site');
assert.deepEqual(problems, []);
console.log('ok no outside requests, no errors');
await context.close();
