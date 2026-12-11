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
  canvas.width = 1440;
  canvas.height = 960;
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
    video: ['video/mp4', 'video/webm']
  };
  const MAX_BYTES = 100 * 1024 * 1024;
  const LOOP_SECONDS = 6;
  const MAX_SECONDS = 15;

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
          revenue: text(from.revenue, 20), date: text(from.date, 20) });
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

  const settings = { mode: 'image', image: 'shatter', video: 'shatter', color: '', dim: 35, hero: 'subs', quality: '1', sound: true,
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

  const uploads = { image: null, video: null };
  await FlexArt.ready;

  function loadMedia(kind, blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const fail = () => { URL.revokeObjectURL(url); reject(new Error(`That ${kind} could not be opened.`)); };
      const media = document.createElement(kind === 'image' ? 'img' : 'video');
      media.onerror = fail;
      if (kind === 'image') {
        media.onload = () => resolve(media);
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
    if (uploads[kind]) URL.revokeObjectURL(uploads[kind].src);
    uploads[kind] = media;
  }

  for (const kind of ['image', 'video']) {
    try {
      const blob = await store('readonly', (s) => s.get(kind));
      if (blob) await setUpload(kind, blob);
    } catch { /* no saved upload */ }
  }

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
  const color = () => (Object.hasOwn(COLORS, settings.color) ? settings.color : GREEN);

  function drawCover(target, media, w, h) {
    const mw = media.videoWidth || media.naturalWidth;
    const mh = media.videoHeight || media.naturalHeight;
    const scale = Math.max(w / mw, h / mh);
    target.drawImage(media, (w - mw * scale) / 2, (h - mh * scale) / 2, mw * scale, mh * scale);
  }

  function drawBackground(target, pick, mode, w, h, time) {
    if (pick === 'upload') drawCover(target, uploads[mode], w, h);
    else FlexArt[pick](target, w, h, mode === 'video' ? (time / LOOP_SECONDS) % 1 : 0);
  }

  // ---- Drawing the card --------------------------------------------------

  const visible = () => Object.keys(STATS).filter((key) => now()[key] && settings.show[key]);
  const hero = () => (visible().includes(settings.hero) ? settings.hero : visible()[0]);

  const isLoss = (value) => /^[^\d]*[-−]/.test(value);
  const isZero = (value) => !/[1-9]/.test(value);
  const plus = (value) => (isLoss(value) || isZero(value) || value.startsWith('+') ? value : `+${value}`);

  // YouTube has live 48-hour numbers only for all views together. The rest are the
  // last two full days, so the card says so.
  const twoDays = (key) => period === '48h' && (key !== 'views' || kind !== 'all');

  function title(key) {
    const name = STATS[key].toLowerCase();
    const unit = { all: name, long: `long-form ${name}`, shorts: `Shorts ${name}` }[kind];
    const Unit = unit[0].toUpperCase() + unit.slice(1);
    return {
      daily: `Daily ${unit}`,
      '48h': twoDays(key) ? `${Unit} last 2 days` : `${Unit} last 48h`,
      '28d': `${Unit} last 28 days`,
      month: `${Unit} this month`,
      lifetime: `Lifetime ${unit}`
    }[period];
  }

  function text(value, x, y, size, weight = 500, fill = '#fff', align = 'left', maxWidth = Infinity) {
    let px = size;
    do ctx.font = `${weight} ${px}px ${FONT}`;
    while (ctx.measureText(value).width > maxWidth && (px -= 2) > 20);
    ctx.fillStyle = fill;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x, y);
    return ctx.measureText(value).width;
  }

  function draw(time = 0) {
    const w = 1440;
    const h = 960;
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawBackground(ctx, choice(), settings.mode, w, h, time);

    // Darker on the left, where the numbers sit.
    const dim = settings.dim / 100;
    const shade = ctx.createLinearGradient(0, 0, w, 0);
    shade.addColorStop(0, `rgba(0, 0, 0, ${Math.min(1, dim * 1.5)})`);
    shade.addColorStop(0.75, `rgba(0, 0, 0, ${dim * 0.4})`);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);

    const accent = color();
    const left = 60;
    const boxWidth = 660;

    ctx.fillStyle = '#fff';
    ctx.beginPath();
    for (const [x, y] of [[96, 52], [60, 104], [90, 104], [78, 144], [122, 88], [92, 88]]) ctx.lineTo(x, y);
    ctx.fill();
    text('Creator PnL', w - left, 96, 62, 600, '#fff', 'right');

    const main = hero();
    if (main) {
      const value = now()[main];
      text(title(main), left, 238, 72, 500, '#fff', 'left', boxWidth);
      ctx.fillStyle = isLoss(value) ? LOSS : accent;
      ctx.fillRect(left, 296, boxWidth, 132);
      const unit = main === 'revenue' ? '' : ` ${UNITS[main]}`;
      text(plus(value) + unit, left + 30, 365, 92, 700, '#07080c', 'left', boxWidth - 60);
    }

    const rows = visible().filter((key) => key !== main).map((key) => {
      const note = twoDays(key) ? ' (2 days)' : period === '48h' ? ' (48h)' : '';
      return [STATS[key] + note, plus(now()[key]), isLoss(now()[key]) ? LOSS : accent];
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
    if (settings.show.name && stats.name) text(stats.name, x, 798, 68, 500, '#fff', 'left', 900 - x);
    const when = new Date(stats.readAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    const source = period === 'daily' ? `From YouTube Studio · ${stats.all.daily.date}` : `From YouTube Studio · ${when}`;
    text(source, left, 882, 34, 500, '#e2e4ea');

    preview.clearRect(0, 0, w, h);
    preview.drawImage(canvas, 0, 0, w, h);
  }

  // ---- Playback ----------------------------------------------------------

  const ownVideo = () => settings.mode === 'video' && choice() === 'upload';

  // Browsers refuse sound until you click something, so start silent if needed.
  // The first click or key press then turns the sound on.
  async function playVideo(video) {
    video.muted = !settings.sound;
    try {
      await video.play();
    } catch (error) {
      if (error.name !== 'NotAllowedError') return;
      video.muted = true;
      video.play().catch(() => {});
    }
  }
  for (const type of ['click', 'keydown']) {
    document.addEventListener(type, () => { if (ownVideo() && !recording) playVideo(uploads.video); }, { once: true });
  }

  let recording = false;
  let frame = 0;
  function play() {
    cancelAnimationFrame(frame);
    if (uploads.video) {
      if (ownVideo()) playVideo(uploads.video);
      else uploads.video.pause();
    }
    if (settings.mode === 'image') return draw();
    const tick = (now) => {
      draw(now / 1000);
      frame = requestAnimationFrame(tick);
    };
    tick(performance.now());
  }

  // ---- Controls ----------------------------------------------------------

  const status = (message = '') => { $('status').textContent = message; };
  const press = (node, on) => node.setAttribute('aria-pressed', String(on));

  function button(label, pressed, onClick, parent) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    press(node, pressed);
    node.addEventListener('click', onClick);
    parent.append(node);
    return node;
  }

  function update(change) {
    if (change) {
      change();
      save();
      status();
    }
    const { mode } = settings;
    press($('tab-image'), mode === 'image');
    press($('tab-video'), mode === 'video');
    $('upload-label').textContent = mode === 'image' ? 'Upload image' : 'Upload video';
    $('sound').hidden = !ownVideo();
    $('sound').textContent = settings.sound ? 'Sound on' : 'Sound off';
    press($('sound'), settings.sound);
    $('file').accept = TYPES[mode].join(',');
    $('copy').textContent = mode === 'image' ? 'Copy' : 'Copy frame';

    $('periods').replaceChildren();
    for (const [key, label] of Object.entries(PERIODS)) {
      const node = button(label, key === period, () => { period = key; update(); status(); }, $('periods'));
      node.disabled = !stats[kind][key];
    }
    $('kinds').replaceChildren();
    for (const [key, label] of Object.entries(KINDS)) {
      const node = button(label, key === kind, () => { kind = key; update(); status(); }, $('kinds'));
      node.disabled = !stats[key][period];
      if (node.disabled) node.title = 'YouTube has no number for this yet';
    }
    $('hero').replaceChildren();
    for (const [key, label] of Object.entries(STATS)) {
      const node = button(key === 'subs' ? 'Subs' : label, key === hero(),
        () => update(() => { settings.hero = key; settings.show[key] = true; }), $('hero'));
      node.disabled = !now()[key];
      if (node.disabled) node.title = 'YouTube has no number for this yet';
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
    for (const [hex, name] of Object.entries(COLORS)) {
      const swatch = button('', color() === hex, () => update(() => { settings.color = hex; }), $('colors'));
      swatch.className = 'swatch';
      swatch.style.background = hex;
      swatch.setAttribute('aria-label', name);
    }
    $('dim').value = settings.dim;
    $('quality').value = settings.quality === '0.5' ? '0.5' : '1';
    play();
  }

  $('tab-image').addEventListener('click', () => update(() => { settings.mode = 'image'; }));
  $('tab-video').addEventListener('click', () => update(() => { settings.mode = 'video'; }));
  $('sound').addEventListener('click', () => update(() => { settings.sound = !settings.sound; }));
  $('quality').addEventListener('change', (e) => update(() => { settings.quality = e.target.value; }));
  $('dim').addEventListener('input', (e) => {
    settings.dim = Number(e.target.value);
    save();
    if (settings.mode === 'image') draw();
  });
  $('customize-toggle').addEventListener('click', () => {
    const open = $('customize').hidden;
    $('customize').hidden = !open;
    $('backgrounds').hidden = open;
    $('customize-toggle').setAttribute('aria-expanded', String(open));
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
    update(() => { settings[mode] = 'upload'; });
    try {
      await store('readwrite', (s) => s.put(file, mode));
    } catch {
      status('Added, but it could not be saved for next time.');
    }
  });

  // ---- Export ------------------------------------------------------------

  const toPng = () => new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not make the image.'))), 'image/png'));

  function saveFile(blob, extension) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `creator-pnl-${kind === 'all' ? '' : `${kind}-`}${period}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  // The sound of your own video, sent to both the speakers and the recording.
  // A video can only be connected once, so keep the connection.
  let audio = null;
  const connected = new WeakMap();
  async function soundTrack(video) {
    audio ||= new AudioContext();
    await audio.resume();
    if (!connected.has(video)) {
      const source = audio.createMediaElementSource(video);
      const output = audio.createMediaStreamDestination();
      source.connect(audio.destination);
      source.connect(output);
      connected.set(video, output.stream.getAudioTracks()[0]);
    }
    return connected.get(video).clone();
  }

  async function recordVideo() {
    const own = choice() === 'upload' ? uploads.video : null;
    const withSound = Boolean(own && settings.sound);
    const type = (withSound
      ? ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.640028,opus', 'video/mp4',
        'video/webm;codecs=vp9,opus', 'video/webm']
      : ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'])
      .find((candidate) => MediaRecorder.isTypeSupported(candidate));
    if (!type) throw new Error('This browser cannot save video.');
    const seconds = own && Number.isFinite(own.duration) ? Math.min(own.duration, MAX_SECONDS) : LOOP_SECONDS;

    const stream = canvas.captureStream(30);
    recording = true;
    try {
      if (own) {
        if (withSound) stream.addTrack(await soundTrack(own));
        // Start from the first frame, and stop at the end instead of looping.
        own.pause();
        own.loop = false;
        await new Promise((done) => {
          own.addEventListener('seeked', done, { once: true });
          own.currentTime = 0;
        });
      }
      const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 192_000 });
      const parts = [];
      recorder.ondataavailable = (event) => parts.push(event.data);
      const finished = new Promise((resolve, reject) => {
        recorder.onstop = resolve;
        recorder.onerror = () => reject(new Error('Recording failed. Try again.'));
      });
      recorder.start();
      if (own) {
        own.muted = !withSound;
        await own.play();
      }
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
      if (own) own.loop = true;
      stream.getTracks().forEach((track) => track.stop());
    }
  }

  async function withSize(work) {
    const controls = [...document.querySelectorAll('button, select, input')].filter((node) => !node.disabled);
    controls.forEach((node) => { node.disabled = true; });
    const scale = settings.quality === '0.5' ? 0.5 : 1;
    try {
      canvas.width = 1440 * scale;
      canvas.height = 960 * scale;
      draw(performance.now() / 1000);
      await work();
    } catch (error) {
      status(error.message);
    } finally {
      canvas.width = 1440;
      canvas.height = 960;
      controls.forEach((node) => { node.disabled = false; });
      play();
    }
  }

  $('download').addEventListener('click', () => withSize(async () => {
    if (settings.mode === 'video') await recordVideo();
    else saveFile(await toPng(), 'png');
    status('Saved to your downloads.');
  }));
  $('copy').addEventListener('click', () => withSize(async () => {
    // Finish the image first: passing an unfinished one can stall the clipboard.
    const png = await toPng();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    status('Copied. Paste it anywhere.');
  }));

  // ---- Window ------------------------------------------------------------

  $('refresh').addEventListener('click', () => send({ type: 'refresh', period }));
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

  document.querySelector('.window').hidden = false;
  update();
  $('customize-toggle').focus();
})();
