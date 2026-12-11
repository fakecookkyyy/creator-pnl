// The card editor. It gets the numbers from the content script and draws them.
// There is no field for typing or changing a number.
'use strict';

(async () => {
  const $ = (id) => document.getElementById(id);

  // Someone with the browser's Inspect tool can reach what is on the page, so the
  // real card is drawn on a canvas that is never added to it. The one you see is
  // a copy: painting over it changes nothing in what you copy or download.
  Object.freeze(CanvasRenderingContext2D.prototype);
  Object.freeze(HTMLCanvasElement.prototype);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const preview = $('card').getContext('2d');
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const GREEN = '#19e3b1';
  const LOSS = '#ff4d5e';
  const COLORS = { [GREEN]: 'Green', '#ff2d4f': 'Red', '#ffc93c': 'Gold', '#5aa2ff': 'Blue', '#ffffff': 'White' };
  const STATS = { subs: 'Subscribers', views: 'Views', revenue: 'Revenue' };
  const UNITS = { subs: 'subs', views: 'views', revenue: 'revenue' };
  const PERIODS = { daily: 'Daily', '48h': '48h', '28d': '28 days', month: 'Monthly', lifetime: 'Lifetime' };
  const KINDS = { all: 'All', long: 'Long-form', shorts: 'Shorts' };
  const TYPES = {
    image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
    video: ['video/mp4', 'video/webm'],
    audio: ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm']
  };
  const MAX_BYTES = 100 * 1024 * 1024;
  const LOOP_SECONDS = 6;
  const MUSIC_SECONDS = 12;
  // Card widths. The height is always 960, then scaled by the chosen size.
  const SHAPES = { '3:2': 1440, '16:9': 1704, '1:1': 960 };
  const SIZES = { 0.5: 'Low', 1: 'Medium', 1.5: 'High' };
  const FORMATS = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
  const MAX_SECONDS = 60;

  const tab = await chrome.tabs.getCurrent();
  const send = (message) => chrome.tabs.sendMessage(tab.id, message);
  const stats = cleanStats(await send({ type: 'get-stats' }));
  if (!stats) return;

  // Treat what came off the page as plain, short text.
  function cleanStats(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
    const clean = (source) => {
      const periods = {};
      for (const key of Object.keys(PERIODS)) {
        const from = source?.[key];
        if (!from) continue;
        periods[key] = Object.freeze({ subs: text(from.subs, 20), views: text(from.views, 20),
          revenue: text(from.revenue, 20), date: text(from.date, 20),
          revenueDate: text(from.revenueDate, 20) });
      }
      return Object.freeze(periods);
    };
    const periods = clean(raw.periods);
    return Object.freeze({
      all: periods,
      long: clean(raw.split?.long),
      shorts: clean(raw.split?.shorts),
      name: text(raw.channel?.name, 100),
      avatar: text(raw.channel?.avatar, 500),
      readAt: Number(raw.readAt) || Date.now(),
      start: periods[raw.period] ? raw.period : Object.keys(periods)[0]
    });
  }
  let period = stats.start;
  let kind = 'all';
  const now = () => stats[kind][period];

  // ---- Saved choices (never the numbers) ---------------------------------

  const settings = { ui: 'trader', mode: 'image', image: 'shatter', video: 'shatter', color: '', dim: 35, hero: 'subs', quality: '1', sound: true,
    format: 'png', shape: '3:2', side: 'left', text: '', loss: '', boxText: '', bold: false, shadow: false, box: true, count: true,
    imageX: 0.5, imageY: 0.5, videoX: 0.5, videoY: 0.5,
    show: { subs: true, views: true, revenue: true, name: true, avatar: true } };
  try {
    const saved = JSON.parse(localStorage.getItem('settings')) || {};
    for (const key of Object.keys(settings)) {
      if (key === 'show') Object.assign(settings.show, saved.show);
      else if (typeof saved[key] === typeof settings[key]) settings[key] = saved[key];
    }
  } catch { /* storage blocked or empty: use the defaults */ }
  const save = () => {
    try { localStorage.setItem('settings', JSON.stringify(settings)); } catch { /* not essential */ }
  };

  function store(mode, action) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('creator-pnl', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('uploads');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('uploads', mode);
        const request = action(tx.objectStore('uploads'));
        tx.oncomplete = () => { open.result.close(); resolve(request.result); };
        tx.onerror = () => { open.result.close(); reject(tx.error); };
      };
    });
  }

  // ---- Backgrounds -------------------------------------------------------

  const uploads = { image: null, video: null, audio: null };
  await FlexArt.ready;

  function loadMedia(kind, blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const fail = () => { URL.revokeObjectURL(url); reject(new Error(`That ${kind} could not be opened.`)); };
      const media = document.createElement(kind === 'image' ? 'img' : kind);
      media.onerror = fail;
      if (kind === 'image') {
        media.onload = () => resolve(media);
      } else if (kind === 'audio') {
        media.loop = true;
        media.onloadedmetadata = () => resolve(media);
      } else {
        media.muted = true;
        media.loop = true;
        media.playsInline = true;
        media.onseeked = () => { media.onseeked = null; resolve(media); };
        // Seeking makes the browser decode a frame, so the thumbnail is never black.
        media.onloadeddata = () => { media.currentTime = 0.1; };
      }
      media.src = url;
    });
  }

  async function setUpload(kind, blob) {
    const media = await loadMedia(kind, blob);
    if (uploads[kind]) {
      if (kind !== 'image') uploads[kind].pause();
      URL.revokeObjectURL(uploads[kind].src);
    }
    uploads[kind] = media;
  }

  for (const kind of ['image', 'video', 'audio']) {
    try {
      const blob = await store('readonly', (s) => s.get(kind));
      if (blob) await setUpload(kind, blob);
    } catch { /* no saved upload */ }
  }

  // The split bolt from the logo, 72 wide and 100 tall.
  const BOLT = new Path2D('M48 0 0 56h26l34-18h-19zM72 40 24 100l9-38z');
  const avatar = await new Promise((resolve) => {
    if (!/^https:\/\/yt3\.(ggpht|googleusercontent)\.com\//.test(stats.avatar)) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = stats.avatar;
  });

  const choice = () => {
    const picked = settings[settings.mode];
    if (picked === 'upload' && uploads[settings.mode]) return 'upload';
    return Object.hasOwn(FlexArt, picked) ? picked : 'shatter';
  };
  const DEFAULTS = { color: GREEN, loss: LOSS, text: '#ffffff', boxText: '#07080c' };
  const color = (key = 'color') => (/^#[0-9a-f]{6}$/i.test(settings[key]) ? settings[key] : DEFAULTS[key]);
  const width = () => SHAPES[settings.shape] || SHAPES['3:2'];

  // Fills the card. `x` and `y` (0 to 1) pick which part shows when it does not fit.
  function drawCover(target, media, w, h, x, y) {
    const mw = media.videoWidth || media.naturalWidth;
    const mh = media.videoHeight || media.naturalHeight;
    const scale = Math.max(w / mw, h / mh);
    target.drawImage(media, (w - mw * scale) * x, (h - mh * scale) * y, mw * scale, mh * scale);
  }

  function drawBackground(target, pick, mode, w, h, time) {
    if (pick === 'upload') return drawCover(target, uploads[mode], w, h, settings[`${mode}X`], settings[`${mode}Y`]);
    // Built-in art is 3:2 with its subject on the right, so it flips when the text is there.
    const artWidth = Math.max(w, h * 1.5);
    target.save();
    if (settings.side === 'right') {
      target.translate(w, 0);
      target.scale(-1, 1);
    }
    target.beginPath();
    target.rect(0, 0, w, h);
    target.clip();
    target.translate(w - artWidth, (h - artWidth / 1.5) / 2);
    FlexArt[pick](target, artWidth, artWidth / 1.5, mode === 'video' ? (time / LOOP_SECONDS) % 1 : 0);
    target.restore();
  }

  // ---- Drawing the card --------------------------------------------------

  const visible = () => Object.keys(STATS).filter((key) => now()[key] && settings.show[key]);
  const hero = () => (visible().includes(settings.hero) ? settings.hero : visible()[0]);

  const isLoss = (value) => /^[^\d]*[-−]/.test(value);
  const isZero = (value) => !/[1-9]/.test(value);
  const plus = (value) => (isLoss(value) || isZero(value) || value.startsWith('+') ? value : `+${value}`);

  // The day a number on the Daily card is from. Revenue can be a day older than the rest.
  const dayOf = (key) => (key === 'revenue' && now().revenueDate) || now().date || stats.all.daily.date;

  function title(key) {
    const name = STATS[key].toLowerCase();
    const unit = { all: name, long: `long-form ${name}`, shorts: `Shorts ${name}` }[kind];
    const Unit = unit[0].toUpperCase() + unit.slice(1);
    return {
      daily: `Daily ${unit}`,
      '48h': `${Unit} last 48h`,
      '28d': `${Unit} last 28 days`,
      month: `${Unit} this month`,
      lifetime: `Lifetime ${unit}`
    }[period];
  }

  // ---- Counting up -------------------------------------------------------

  // The big number runs from 0 to the real one when you pick it, and at the start of a
  // saved video. A saved or copied image always has the real number.
  const COUNT_SECONDS = 1.5;
  let counted = COUNT_SECONDS;
  let counting = '';
  const isCounting = () => settings.count && counted < COUNT_SECONDS;

  // Part of a number, written the way YouTube wrote it: "$455.66" -> "$12.08", "4.7M" -> "83K".
  function countTo(value, seconds) {
    const match = /^([^\d]*)(\d[\d,]*)(\.\d+)?([KMB]?)$/.exec(value);
    if (!match || seconds >= COUNT_SECONDS) return value;
    const [, before, whole, decimals = '', size] = match;
    const t = seconds / COUNT_SECONDS;
    const part = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    const number = Number(whole.replace(/,/g, '') + decimals) * { '': 1, K: 1e3, M: 1e6, B: 1e9 }[size] * part;
    if (!size) {
      const digits = Math.max(0, decimals.length - 1);
      return before + number.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    }
    const [unit, by] = [['B', 1e9], ['M', 1e6], ['K', 1e3], ['', 1]].find(([, from]) => number >= from) || ['', 1];
    const short = number / by;
    return before + (unit && short < 100 ? short.toFixed(1) : Math.floor(short)) + unit;
  }

  // `fit` is the text whose width decides the size, so a running number does not change size.
  function text(value, x, y, size, weight = 500, fill = color('text'), align = 'left', maxWidth = Infinity, fit = value) {
    if (settings.bold) weight = Math.min(800, weight + 200);
    let px = size;
    do ctx.font = `${weight} ${px}px ${FONT}`;
    while (ctx.measureText(fit).width > maxWidth && (px -= 2) > 20);
    ctx.fillStyle = fill;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.save();
    if (settings.shadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, .75)';
      ctx.shadowBlur = 14 * (canvas.height / 960);
      ctx.shadowOffsetY = 4 * (canvas.height / 960);
    }
    ctx.fillText(value, x, y);
    ctx.restore();
    return ctx.measureText(value).width;
  }

  function draw(time = 0) {
    const w = width();
    const h = 960;
    const right = settings.side === 'right';
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawBackground(ctx, choice(), settings.mode, w, h, time);

    // Darker on the side where the numbers sit.
    const dim = settings.dim / 100;
    const shade = ctx.createLinearGradient(right ? w : 0, 0, right ? 0 : w, 0);
    shade.addColorStop(0, `rgba(0, 0, 0, ${Math.min(1, dim * 1.5)})`);
    shade.addColorStop(0.75, `rgba(0, 0, 0, ${dim * 0.4})`);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);

    const accent = color();
    const lost = color('loss');
    const margin = 60;
    const boxWidth = 660;
    const left = right ? w - margin - boxWidth : margin;

    // The logo sits above the numbers and the name on the other side.
    ctx.save();
    ctx.translate(right ? w - margin - 72 : margin, 46);
    ctx.fillStyle = color('text');
    ctx.fill(BOLT);
    ctx.restore();
    text('Creator PnL', right ? margin : w - margin, 96, 62, 600, color('text'), right ? 'left' : 'right');

    const main = hero();
    if (main) {
      const value = now()[main];
      text(title(main), left, 238, 72, 500, color('text'), 'left', boxWidth);
      const tone = isLoss(value) ? lost : accent;
      if (settings.box) {
        ctx.fillStyle = tone;
        ctx.fillRect(left, 296, boxWidth, 132);
      }
      const unit = main === 'revenue' ? '' : ` ${UNITS[main]}`;
      const full = plus(value) + unit;
      const shown = settings.count ? countTo(plus(value), counted) + unit : full;
      text(shown, settings.box ? left + 30 : left, 365, settings.box ? 92 : 108, 700,
        settings.box ? color('boxText') : tone, 'left', settings.box ? boxWidth - 60 : boxWidth, full);
    }

    const rows = visible().filter((key) => key !== main).map((key) => {
      // Say it when this number is from another day than the big one.
      const note = period === 'daily' && dayOf(key) !== dayOf(main) ? ` (${dayOf(key).split(',')[0]})` : '';
      return [STATS[key] + note, plus(now()[key]), isLoss(now()[key]) ? lost : accent];
    });
    rows.forEach(([name, value, fill], i) => {
      const y = 520 + i * 70;
      text(name, left + 30, y, 46);
      text(value, left + boxWidth - 30, y, 46, 600, fill, 'right');
    });

    let x = left;
    if (settings.show.avatar && avatar) {
      ctx.drawImage(avatar, left, 756, 80, 80);
      x += 108;
    }
    if (settings.show.name && stats.name) text(stats.name, x, 798, 68, 500, color('text'), 'left',
      Math.min(900, w - margin - left) - (x - left));
    const when = new Date(stats.readAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    const source = period === 'daily' ? `From YouTube Studio · ${dayOf(main)}` : `From YouTube Studio · ${when}`;
    text(source, left, 882, 34, 500, color('text'), 'left', w - margin - left);

    if ($('card').width !== w) $('card').width = w;
    preview.clearRect(0, 0, w, h);
    preview.drawImage(canvas, 0, 0, w, h);
  }

  // ---- Playback ----------------------------------------------------------

  const ownVideo = () => settings.mode === 'video' && choice() === 'upload';
  // Your own music plays instead of the video's own sound.
  const music = () => (settings.mode === 'video' ? uploads.audio : null);
  // What the player controls, or nothing for a silent built-in background.
  const track = () => (ownVideo() ? uploads.video : music());
  let paused = false;
  let blocked = false;
  let tabMuted = false;

  // Browsers can refuse sound until you click something, so start silent if needed.
  // The next click or key press then turns the sound on.
  async function playMedia(media) {
    if (paused) return media.pause();
    media.muted = !settings.sound || (media === uploads.video && Boolean(music()));
    try {
      await media.play();
      blocked = false;
    } catch (error) {
      if (error.name !== 'NotAllowedError') return;
      blocked = true;
      media.muted = true;
      media.play().catch(() => {});
    }
    showSound();
  }

  function playAll() {
    for (const media of [uploads.video, uploads.audio]) {
      if (!media) continue;
      if (media === music() || (media === uploads.video && ownVideo())) playMedia(media);
      else media.pause();
    }
  }
  for (const type of ['click', 'keydown']) {
    document.addEventListener(type, () => { if (blocked && !recording) playAll(); });
  }

  // Brave and Chrome can mute a whole site. Nothing here can undo that, so say it.
  async function checkTab() {
    if (!track()) return;
    const muted = Boolean((await chrome.tabs.getCurrent())?.mutedInfo?.muted);
    if (muted === tabMuted) return;
    tabMuted = muted;
    showSound();
  }
  setInterval(checkTab, 1000);

  function showSound() {
    const silent = settings.sound && (tabMuted || blocked);
    label('sound', !settings.sound ? 'Sound off' : tabMuted ? 'Tab muted' : blocked ? 'Click for sound' : 'Sound on',
      settings.sound && !silent ? 'sound' : 'silent');
    press($('sound'), settings.sound && !silent);
    $('muted').hidden = !(track() && settings.sound && tabMuted);
  }

  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  function showTime() {
    const { currentTime, duration } = track();
    if (!Number.isFinite(duration)) return;
    $('seek').max = duration;
    $('seek').value = currentTime;
    fill($('seek'));
    $('time').textContent = clock(currentTime);
    $('length').textContent = clock(duration);
  }

  let recording = false;
  let holding = false; // Keeps the number at 0 until the recording really starts.
  let frame = 0;
  let animation = 0;
  function play() {
    cancelAnimationFrame(frame);
    playAll();
    const still = () => settings.mode === 'image' && !isCounting();
    if (still()) return draw();
    let last = performance.now();
    const tick = (now) => {
      const passed = Math.max(0, now - last) / 1000;
      if (!paused || recording) animation += passed;
      if (!holding) counted += passed;
      last = now;
      draw(animation);
      if (still()) return;
      if (track()) showTime();
      frame = requestAnimationFrame(tick);
    };
    tick(last);
  }

  // ---- Controls ----------------------------------------------------------

  // Messages show on top of the preview for a few seconds.
  let clear = 0;
  function status(message = '') {
    clearTimeout(clear);
    $('status').textContent = message;
    if (message) clear = setTimeout(() => { $('status').textContent = ''; }, 6000);
  }
  const press = (node, on) => node.setAttribute('aria-pressed', String(on));
  // Colors a slider up to its handle.
  const fill = (node) => node.style.setProperty('--at', `${(node.value - node.min) / (node.max - node.min) * 100}%`);

  // Changes a button's words, and its icon if given.
  function label(id, words, icon) {
    $(id).lastElementChild.textContent = words;
    if (icon) $(id).querySelector('use').setAttribute('href', `#i-${icon}`);
    if (id !== 'sound') $(id).title = words;
  }

  function button(label, pressed, onClick, parent) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    press(node, pressed);
    node.addEventListener('click', onClick);
    parent.append(node);
    return node;
  }

  const showKind = (key) => { kind = key; update(); status(); };
  const showHero = (key) => update(() => { settings.hero = key; settings.show[key] = true; });
  $('kinds-pick').addEventListener('change', (e) => showKind(Object.keys(KINDS)[e.target.selectedIndex]));
  $('hero-pick').addEventListener('change', (e) => showHero(Object.keys(STATS)[e.target.selectedIndex]));

  function update(change) {
    if (change) {
      change();
      save();
      status();
    }
    const picked = [hero(), period, kind, settings.count].join();
    if (picked !== counting) counted = 0;
    counting = picked;
    const { mode } = settings;
    press($('tab-image'), mode === 'image');
    press($('tab-video'), mode === 'video');
    label('upload', mode === 'image' ? 'Upload image' : 'Upload video');
    $('upload').title += ', up to 100 MB';
    $('player').hidden = !track();
    $('music').hidden = mode !== 'video';
    label('music', uploads.audio ? 'Remove music' : 'Add music');
    label('pause', paused ? 'Play' : 'Pause', paused ? 'play' : 'pause');
    showSound();
    checkTab();
    $('file').accept = TYPES[mode].join(',');
    label('copy', mode === 'image' ? 'Copy' : 'Copy frame');

    $('periods').replaceChildren();
    for (const [key, label] of Object.entries(PERIODS)) {
      const node = button(label, key === period, () => { period = key; update(); status(); }, $('periods'));
      node.disabled = !stats[kind][key];
    }
    $('kinds').replaceChildren();
    for (const [key, label] of Object.entries(KINDS)) {
      const node = button(label, key === kind, () => showKind(key), $('kinds'));
      node.disabled = !stats[key][period];
      if (node.disabled) node.title = 'YouTube has no number for this yet';
    }
    $('hero').replaceChildren();
    for (const [key, label] of Object.entries(STATS)) {
      const node = button(key === 'subs' ? 'Subs' : label, key === hero(),
        () => showHero(key), $('hero'));
      node.disabled = !now()[key];
      if (node.disabled) node.title = 'YouTube has no number for this yet';
    }

    for (const id of ['hero', 'kinds']) {
      $(`${id}-pick`).replaceChildren(...[...$(id).children].map((node) => {
        const option = new Option(node.textContent === 'All' ? 'All videos' : node.textContent);
        option.disabled = node.disabled;
        option.selected = node.getAttribute('aria-pressed') === 'true';
        return option;
      }));
    }

    $('thumbs').replaceChildren();
    for (const pick of [...Object.keys(FlexArt), ...(uploads[mode] ? ['upload'] : [])]) {
      const thumb = button('', choice() === pick, () => update(() => { settings[mode] = pick; }), $('thumbs'));
      thumb.className = 'thumb';
      thumb.setAttribute('aria-label', pick === 'upload' ? 'Your upload' : `Background: ${pick}`);
      const small = document.createElement('canvas');
      small.width = 236;
      small.height = 160;
      drawBackground(small.getContext('2d'), pick, mode, 236, 160, 1);
      // Keep the art in view when the button is cut to a square.
      small.style.objectPosition = pick === 'upload' ? 'center' : settings.side === 'right' ? '10%' : '90%';
      thumb.append(small);
    }

    $('stats').replaceChildren();
    const toggles = { ...STATS, name: 'Channel name', avatar: 'Profile pic' };
    for (const [key, label] of Object.entries(toggles)) {
      const missing = Object.hasOwn(STATS, key) && !now()[key];
      const node = button(label, settings.show[key] && !missing,
        () => update(() => { settings.show[key] = !settings.show[key]; }), $('stats'));
      node.disabled = missing;
      if (missing) node.title = 'YouTube has no number for this yet';
    }

    $('colors').replaceChildren();
    for (const key of Object.keys(DEFAULTS)) $(`pick-${key}`).value = color(key);
    for (const key of ['bold', 'shadow', 'box', 'count']) press($(key), settings[key]);
    for (const [id, key] of [['shapes', 'shape'], ['sides', 'side'], ['looks', 'ui']]) {
      for (const node of $(id).children) press(node, node.value === settings[key]);
    }
    for (const [hex, name] of Object.entries(COLORS)) {
      const swatch = button('', color() === hex, () => update(() => { settings.color = hex; }), $('colors'));
      swatch.className = 'swatch';
      swatch.style.background = hex;
      swatch.setAttribute('aria-label', name);
    }
    $('dim').value = settings.dim;
    fill($('dim'));
    $('quality').value = SIZES[settings.quality] ? settings.quality : '1';
    $('format').value = FORMATS[settings.format] ? settings.format : 'png';
    $('format').hidden = mode === 'video';
    $('card').classList.toggle('movable', choice() === 'upload');
    play();
  }

  $('tab-image').addEventListener('click', () => update(() => { settings.mode = 'image'; }));
  $('tab-video').addEventListener('click', () => update(() => { settings.mode = 'video'; }));
  // If the browser is what keeps it silent, this click fixes that instead of turning sound off.
  $('sound').addEventListener('click', () => { if (!blocked) update(() => { settings.sound = !settings.sound; }); });
  $('pause').addEventListener('click', () => update(() => { paused = !paused; }));
  $('seek').addEventListener('input', () => {
    const at = Number($('seek').value);
    fill($('seek'));
    track().currentTime = at;
    if (ownVideo() && music()) music().currentTime = at % music().duration;
  });
  $('quality').addEventListener('change', (e) => update(() => { settings.quality = e.target.value; }));
  $('dim').addEventListener('input', (e) => {
    settings.dim = Number(e.target.value);
    fill($('dim'));
    save();
    if (settings.mode === 'image') draw();
  });

  // ---- Looks -------------------------------------------------------------

  // Each look is a tree: '#id' places a control, 'icon #id' places it without its words,
  // '.name' is a spacer, plain words are a heading, and an array is a box with a class.
  const LOOKS = {
    trader: ['#stage',
      ['bar', '#periods', '.gap', '#hero'],
      ['bar', '#modes', '#music', '.gap', '#kinds', 'icon #refresh'],
      '#player', '#muted', '#backgrounds',
      ['bar last', '#customize-toggle', '.gap', '#options', '#copy', '#download'],
      '#close'],
    editor: [['top', '#brand', '.gap', '#refresh', '#close'],
      ['main',
        ['left', '#stage', '#player', '#muted'],
        ['side', ['inner',
          ['scroll', 'Time range', '#periods', 'Big number', '#hero', 'Content', '#kinds',
            ['pick', 'Background', '#modes'], '#backgrounds', '#music', '#customize'],
          ['foot', '#options', 'icon #copy', '#download']]]]],
    clean: [['top', '#periods', '.gap', '#modes', '#close'],
      '#stage', '#player', '#muted',
      ['dock', '#hero-pick', '#kinds-pick', '.line', '#backgrounds', '.line', 'icon #music', 'icon #customize-toggle',
        'icon #refresh', '.gap', 'icon #copy', '#download']],
    glass: [['nav', '#brand', 'Time', '#periods', 'Videos', '#kinds', '.gap', '#customize-toggle', '#refresh', '#copy', '#download'],
      ['main', ['top', '#hero', '.gap', '#modes', 'icon #music', '#close'],
        '#stage', '#player', '#muted', '#backgrounds']]
  };
  const look = () => (Object.hasOwn(LOOKS, settings.ui) ? settings.ui : 'trader');
  const parts = Object.fromEntries([...$('parts').children].map((node) => [node.id, node]));
  const options = parts.options;
  let customizing = false;

  function place(item) {
    const named = /^(icon )?#(.+)$/.exec(item);
    if (named) {
      parts[named[2]].classList.toggle('icon', Boolean(named[1]));
      return parts[named[2]];
    }
    const node = document.createElement(typeof item === 'string' && item[0] !== '.' ? 'h3' : 'div');
    if (Array.isArray(item)) {
      node.className = item[0];
      node.append(...item.slice(1).map(place));
    } else if (item[0] === '.') node.className = item.slice(1);
    else {
      node.className = 'label';
      node.textContent = item;
    }
    return node;
  }

  function arrange() {
    const main = document.querySelector('.window');
    const tree = LOOKS[look()];
    document.body.dataset.ui = look();
    $('parts').append(...Object.values(parts));
    main.replaceChildren(...tree.map(place));
    if (look() !== 'editor') main.after(parts.customize);
    // These looks keep the size and file type in the customize panel.
    if (look() === 'clean' || look() === 'glass') $('options-slot').append(options);
    customize(customizing);
  }

  // The editor look always shows these settings.
  function customize(open) {
    customizing = open;
    $('customize').hidden = !open && look() !== 'editor';
    $('customize-toggle').setAttribute('aria-expanded', String(open));
  }
  $('customize-toggle').addEventListener('click', () => customize(!customizing));
  $('customize-close').addEventListener('click', () => { customize(false); $('customize-toggle').focus(); });
  for (const node of $('looks').children) {
    node.addEventListener('click', () => {
      update(() => { settings.ui = node.value; });
      customizing = true;
      arrange();
      node.scrollIntoView({ block: 'nearest' });
      node.focus();
    });
  }
  $('format').addEventListener('change', (e) => update(() => { settings.format = e.target.value; }));
  for (const key of Object.keys(DEFAULTS)) {
    $(`pick-${key}`).addEventListener('input', (e) => {
      settings[key] = e.target.value;
      save();
      if (settings.mode === 'image') draw();
    });
    $(`reset-${key}`).addEventListener('click', () => update(() => { settings[key] = ''; }));
  }
  for (const key of ['bold', 'shadow', 'box', 'count']) {
    $(key).addEventListener('click', () => update(() => { settings[key] = !settings[key]; }));
  }
  for (const [id, key] of [['shapes', 'shape'], ['sides', 'side']]) {
    for (const node of $(id).children) {
      node.addEventListener('click', () => {
        settings[key] = node.value;
        resize();
        update(() => {});
      });
    }
  }

  // Drag the card to choose which part of your image or video shows.
  let drag = null;
  $('card').addEventListener('pointerdown', (event) => {
    if (choice() !== 'upload' || recording) return;
    const media = uploads[settings.mode];
    const ratio = (media.videoWidth || media.naturalWidth) / (media.videoHeight || media.naturalHeight);
    const box = $('card').getBoundingClientRect();
    const spare = [Math.max(box.width, box.height * ratio) - box.width, Math.max(box.height, box.width / ratio) - box.height];
    const { mode } = settings;
    drag = { mode, spare, x: event.clientX, y: event.clientY, from: [settings[`${mode}X`], settings[`${mode}Y`]] };
    $('card').setPointerCapture(event.pointerId);
  });
  $('card').addEventListener('pointermove', (event) => {
    if (!drag) return;
    const moved = [event.clientX - drag.x, event.clientY - drag.y];
    ['X', 'Y'].forEach((axis, i) => {
      if (drag.spare[i] < 1) return;
      settings[drag.mode + axis] = Math.min(1, Math.max(0, drag.from[i] - moved[i] / drag.spare[i]));
    });
    if (settings.mode === 'image') draw();
  });
  for (const type of ['pointerup', 'pointercancel']) {
    $('card').addEventListener(type, () => { if (drag) { drag = null; save(); } });
  }

  // Your own music, kept on this device like the other uploads.
  $('music').addEventListener('click', async () => {
    if (!uploads.audio) return $('audio-file').click();
    uploads.audio.pause();
    URL.revokeObjectURL(uploads.audio.src);
    uploads.audio = null;
    update(() => {});
    await store('readwrite', (s) => s.delete('audio')).catch(() => {});
  });
  $('audio-file').accept = TYPES.audio.join(',');
  $('audio-file').addEventListener('change', async () => {
    const file = $('audio-file').files[0];
    $('audio-file').value = '';
    if (!file) return;
    if (!TYPES.audio.includes(file.type)) return status('Use an MP3, M4A, WAV or OGG file.');
    if (file.size > MAX_BYTES) return status('That file is over 100 MB.');
    try {
      await setUpload('audio', file);
    } catch {
      return status('That music could not be opened.');
    }
    update(() => { paused = false; settings.sound = true; });
    await store('readwrite', (s) => s.put(file, 'audio')).catch(() => status('Added, but it could not be saved for next time.'));
  });

  $('upload').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', async () => {
    const file = $('file').files[0];
    $('file').value = '';
    if (!file) return;
    const { mode } = settings;
    if (!TYPES[mode].includes(file.type)) {
      return status(mode === 'image' ? 'Use a PNG, JPG, WebP or GIF.' : 'Use an MP4 or WebM video.');
    }
    if (file.size > MAX_BYTES) return status('That file is over 100 MB.');
    try {
      await setUpload(mode, file);
    } catch (error) {
      return status(error.message);
    }
    update(() => { settings[mode] = 'upload'; settings[`${mode}X`] = settings[`${mode}Y`] = 0.5; paused = false; });
    try {
      await store('readwrite', (s) => s.put(file, mode));
    } catch {
      status('Added, but it could not be saved for next time.');
    }
  });

  // ---- Export ------------------------------------------------------------

  const toImage = (type) => new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not make the image.'))), type, 0.92));

  function resize(scale = 1) {
    canvas.width = width() * scale;
    canvas.height = 960 * scale;
  }

  function saveFile(blob, extension) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `creator-pnl-${kind === 'all' ? '' : `${kind}-`}${period}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  // The sound of your video or music, sent to both the speakers and the recording.
  // Each one can only be connected once, so keep the connection.
  let audio = null;
  const connected = new WeakMap();
  async function soundTrack(media) {
    audio ||= new AudioContext();
    await audio.resume();
    if (!connected.has(media)) {
      const source = audio.createMediaElementSource(media);
      const output = audio.createMediaStreamDestination();
      source.connect(audio.destination);
      source.connect(output);
      connected.set(media, output.stream.getAudioTracks()[0]);
    }
    return connected.get(media).clone();
  }

  async function recordVideo() {
    const own = choice() === 'upload' ? uploads.video : null;
    const heard = music() || own;
    const withSound = Boolean(heard && settings.sound);
    const type = (withSound
      ? ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1.640033,opus', 'video/mp4',
        'video/webm;codecs=vp9,opus', 'video/webm']
      : ['video/mp4;codecs=avc1.640033', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'])
      .find((candidate) => MediaRecorder.isTypeSupported(candidate));
    if (!type) throw new Error('This browser cannot save video.');
    const seconds = own && Number.isFinite(own.duration) ? Math.min(own.duration, MAX_SECONDS)
      : withSound ? MUSIC_SECONDS : LOOP_SECONDS;

    const stream = canvas.captureStream(30);
    recording = true;
    try {
      if (withSound) stream.addTrack(await soundTrack(heard));
      // Start from the first frame, and stop at the end instead of looping.
      if (own) own.loop = false;
      const playing = [...new Set([own, withSound && heard])].filter(Boolean);
      for (const media of playing) {
        media.pause();
        await new Promise((done) => {
          media.addEventListener('seeked', done, { once: true });
          media.currentTime = 0;
        });
      }
      const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192_000 });
      const parts = [];
      recorder.ondataavailable = (event) => parts.push(event.data);
      const finished = new Promise((resolve, reject) => {
        recorder.onstop = resolve;
        recorder.onerror = () => reject(new Error('Recording failed. Try again.'));
      });
      counted = 0;
      holding = true;
      draw(animation);
      recorder.start();
      for (const media of playing) {
        media.muted = !(withSound && media === heard);
        await media.play();
      }
      holding = false;
      for (let left = Math.ceil(seconds); left > 0; left--) {
        status(`Recording… ${left}s`);
        await new Promise((done) => setTimeout(done, seconds * 1000 / Math.ceil(seconds)));
      }
      recorder.stop();
      await finished;
      const mime = type.split(';')[0];
      saveFile(new Blob(parts, { type: mime }), mime.split('/')[1]);
    } finally {
      recording = false;
      holding = false;
      if (own) own.loop = true;
      stream.getTracks().forEach((track) => track.stop());
    }
  }

  async function withSize(work) {
    const controls = [...document.querySelectorAll('button, select, input')].filter((node) => !node.disabled && node.id !== 'close');
    controls.forEach((node) => { node.disabled = true; });
    const scale = SIZES[settings.quality] ? Number(settings.quality) : 1;
    try {
      resize(scale);
      counted = COUNT_SECONDS;
      draw(animation);
      await work();
    } catch (error) {
      status(error.message);
    } finally {
      resize();
      controls.forEach((node) => { node.disabled = false; });
      play();
    }
  }

  $('download').addEventListener('click', () => withSize(async () => {
    if (settings.mode === 'video') await recordVideo();
    else {
      const format = FORMATS[settings.format] ? settings.format : 'png';
      saveFile(await toImage(FORMATS[format]), format);
    }
    status('Saved to your downloads.');
  }));
  $('copy').addEventListener('click', () => withSize(async () => {
    // Finish the image first: passing an unfinished one can stall the clipboard.
    const png = await toImage('image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    status('Copied. Paste it anywhere.');
  }));

  // ---- Window ------------------------------------------------------------

  $('close').addEventListener('click', () => send({ type: 'close' }));
  $('refresh').addEventListener('click', async () => {
    $('refresh').disabled = true;
    const show = async () => {
      const done = await send({ type: 'progress' });
      if (!$('refresh').disabled) return;
      clearTimeout(clear);
      $('status').textContent = `Reading your stats… ${done}%`;
    };
    const timer = setInterval(show, 300);
    // When it works, a new card with the new numbers takes the place of this one.
    const answer = await send({ type: 'refresh', period }).catch(() => null);
    clearInterval(timer);
    $('refresh').disabled = false;
    status(answer?.error || '');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') send({ type: 'close' });
    const inspect = event.key === 'F12' ||
      (((event.metaKey && event.altKey) || (event.ctrlKey && event.shiftKey)) && /^Key[IJCU]$/.test(event.code));
    if (inspect) event.preventDefault();
  });
  document.addEventListener('contextmenu', (event) => event.preventDefault());
  document.addEventListener('mousedown', (event) => {
    if (event.target === document.body || event.target === document.documentElement) send({ type: 'close' });
  });

  resize();
  arrange();
  document.querySelector('.window').hidden = false;
  update();
  $('close').focus();
  // Count once you can see it.
  await send({ type: 'ready' });
  counted = 0;
  play();
})();
