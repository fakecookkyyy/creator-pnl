// Adds the Flex button to the Overview page and opens the card editor.
'use strict';

(() => {
  const MINUTE = 60 * 1000;
  const READ_AGAIN = 10 * MINUTE; // How old the numbers get before they are read again.
  const TOO_OLD = 30 * MINUTE;    // Older numbers than this are never put on a card.
  const PERIODS = [['daily', 'Daily'], ['48h', 'Last 48h'], ['28d', 'Last 28 days'],
    ['month', 'This month'], ['lifetime', 'Lifetime']];
  let buttonHost = null;
  let overlay = null;
  let stats = null;
  let last = null;
  let reading = null;
  let failures = 0;
  // Two pages to open, five periods in the report and three on Overview.
  const STEPS = 10;
  let showProgress = () => {};
  let nextTry = Date.now() + 1000; // Let your own page load first.

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  // Closed shadow roots keep our styles and YouTube's styles apart.
  function shadowHost(css) {
    const host = el('div');
    const root = host.attachShadow({ mode: 'closed' });
    const style = el('style');
    style.textContent = css;
    root.append(style);
    return { host, root };
  }

  // ---- Flex button -------------------------------------------------------

  function makeButton(floating) {
    const { host, root } = shadowHost(`
      :host { display: inline-block; position: relative; flex: none; }
      :host(.floating) { display: block; width: 100%; height: 0; z-index: 5; }
      :host(.floating) .flex { position: absolute; right: 26px; bottom: 0; }
      button { font: 500 14px/20px Roboto, Arial, sans-serif; border: 0; cursor: pointer; }
      button:focus-visible { outline: 2px solid #3ea6ff; outline-offset: 2px; }
      .flex { height: 32px; padding: 0 14px; border-radius: 8px; background: #f03; color: #fff; }
      .flex:hover { background: #d9002b; }
      .menu { position: fixed; z-index: 2100; min-width: 150px; padding: 8px 0; border-radius: 12px;
        background: #282828; box-shadow: 0 4px 32px rgba(0,0,0,.4); }
      .menu[hidden] { display: none; }
      .menu button { display: block; width: 100%; padding: 10px 16px; text-align: left;
        background: none; color: #f1f1f1; }
      .menu button:hover, .menu button:focus-visible { background: #3f3f3f; }
    `);
    const button = el('button', 'flex', 'Flex');
    if (floating) host.className = 'floating';
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    const menu = el('div', 'menu');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;

    let at = { left: 0, top: 0 };
    const toggle = (open) => {
      menu.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (!open) return;
      const box = button.getBoundingClientRect();
      at = box;
      menu.style.left = `${box.left}px`;
      menu.style.top = `${box.bottom + 8}px`;
    };
    for (const [period, label] of PERIODS) {
      const item = el('button', '', label);
      item.setAttribute('role', 'menuitem');
      item.addEventListener('click', () => { toggle(false); start(period); });
      menu.append(item);
    }
    button.addEventListener('click', () => toggle(menu.hidden));
    host.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { toggle(false); button.focus(); }
    });
    host.closeMenu = () => toggle(false);
    host.closeIfMoved = () => {
      const box = button.getBoundingClientRect();
      if (Math.abs(box.left - at.left) > 4 || Math.abs(box.top - at.top) > 4) toggle(false);
    };
    root.append(button, menu);
    return host;
  }

  document.addEventListener('click', (event) => {
    if (buttonHost && event.target !== buttonHost) buttonHost.closeMenu();
  }, true);
  // Other parts of Studio scroll by themselves, so only close when the button itself moves.
  document.addEventListener('scroll', () => buttonHost?.closeIfMoved(), true);

  // Where the button goes: next to the date chips on the new layout, or above the
  // metrics card on the classic layout and on OG Studio's copy of it.
  function findSpot() {
    if (!FlexReader.isOverview()) return null;
    if (document.documentElement.classList.contains('og-active')) {
      const copy = document.querySelector('#og-root :not(.og-tabbody) > .og-keycard');
      return copy && { node: copy, floating: true };
    }
    if (FlexReader.isClassic()) {
      const card = document.querySelector('yta-key-metric-card');
      return card && { node: card, floating: true };
    }
    const chip = FlexReader.menuChip();
    return chip && { node: chip.closest('.ytChipBarViewModelChipWrapper') || chip, floating: false };
  }

  // Studio is a single-page app that redraws itself, so keep the button in place.
  function placeButton() {
    const spot = findSpot();
    if (spot && buttonHost?.isConnected && buttonHost.spot === spot.node) return;
    buttonHost?.remove();
    buttonHost = null;
    if (!spot) return;
    buttonHost = makeButton(spot.floating);
    buttonHost.spot = spot.node;
    if (spot.floating) spot.node.before(buttonHost);
    else spot.node.after(buttonHost);
  }

  // ---- Read, open --------------------------------------------------------

  // The numbers come from two hidden, freshly loaded copies of Studio. The page you
  // are on stays where it is, and edits made to it never reach them.
  async function readHidden(step) {
    const { host, root } = shadowHost(`
      :host { position: fixed; inset: 0; z-index: -1; opacity: 0; pointer-events: none; }
      iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
    `);
    // Neither the mouse nor Tab can reach the copies. quiet.js keeps them from taking the keyboard.
    host.inert = true;
    const open = async (url) => {
      const frame = el('iframe');
      frame.name = 'creator-pnl';
      frame.src = url;
      root.append(frame);
      // Start as soon as the page is there. Its last pictures and scripts can take much longer.
      for (;;) {
        const page = frame.contentDocument;
        // Nothing to read if YouTube sent us to a sign-in page instead.
        if (!page) throw new Error('YouTube did not open your analytics. Reload the page and try again.');
        if (page.URL !== 'about:blank' && page.body) break;
        await new Promise((done) => setTimeout(done, 50));
      }
      step();
      return createReader(frame.contentWindow, step);
    };
    try {
      document.body.append(host);
      const [reports, overview] = await Promise.all([
        open(FlexReader.reportUrl()).then((reader) => reader.readReportPage()),
        open(FlexReader.overviewUrl()).then((reader) => reader.readOverviewPage())
      ]);
      return FlexReader.combine(reports, overview);
    } finally {
      host.remove();
    }
  }

  // Starts a read, or joins the one already running.
  function read() {
    const id = FlexReader.channelId();
    if (reading?.id === id) return reading.work;
    const mine = { id, done: 0 };
    const work = readHidden(() => {
      mine.done += 1;
      if (reading === mine) showProgress(mine.done);
    }).then((found) => {
      failures = 0;
      last = { id, read: found };
      return found;
    }, (error) => {
      failures += 1;
      nextTry = Date.now() + 2 * MINUTE;
      throw error;
    }).finally(() => { if (reading === mine) reading = null; });
    mine.work = work;
    reading = mine;
    return work;
  }

  const age = () => (last && last.id === FlexReader.channelId() ? Date.now() - last.read.readAt : Infinity);

  // Keeps the numbers ready, so the card opens right away.
  function prepare() {
    if (document.hidden || reading || overlay || failures >= 3 || Date.now() < nextTry) return;
    if (FlexReader.channelId() && age() > READ_AGAIN) read().catch(() => {});
  }

  function start(period) {
    if (age() < TOO_OLD) openCard(openOverlay().back, last.read, period);
    else run(period);
  }

  function closeOverlay() {
    overlay?.host.remove();
    overlay = null;
    stats = null;
    showProgress = () => {};
  }

  function openOverlay() {
    closeOverlay();
    overlay = shadowHost(`
      :host { position: fixed; inset: 0; z-index: 2200; }
      .back { position: absolute; inset: 0; display: grid; place-items: center;
        background: rgba(8,8,10,.86); backdrop-filter: blur(6px);
        color: #fff; font: 500 14px/22px Roboto, Arial, sans-serif; }
      .box { max-width: 300px; text-align: center; }
      .bolt { position: relative; width: 92px; height: 128px; margin: 0 auto 16px; background: #2a2b32;
        clip-path: polygon(66.7% 0, 0 56%, 36.1% 56%, 83.3% 38%, 56.9% 38%, 66.7% 0, 100% 40%, 33.3% 100%, 45.8% 62%, 100% 40%); }
      .fill { position: absolute; inset: auto 0 0; height: 0; background: #fff; transition: height .25s ease-out; }
      .text { font-size: 20px; font-variant-numeric: tabular-nums; }
      .failed .bolt { display: none; }
      .failed .text { font-size: 14px; }
      button { margin-top: 8px; padding: 4px 12px; border: 0; border-radius: 6px; cursor: pointer;
        font: 500 13px/20px Roboto, Arial, sans-serif; background: none; color: #9699a3; }
      button:hover { color: #fff; }
      button:focus-visible { outline: 2px solid #8ab4ff; }
      iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0;
        background: transparent; color-scheme: dark; }
    `);
    const back = el('div', 'back');
    overlay.root.append(back);
    overlay.host.addEventListener('contextmenu', (event) => event.preventDefault());
    document.body.append(overlay.host);
    return { back };
  }

  function openCard(back, read, period) {
    stats = Object.freeze({ ...read, period });
    const frame = el('iframe');
    frame.title = 'Creator PnL editor';
    frame.allow = 'clipboard-write; autoplay';
    frame.src = chrome.runtime.getURL('card.html');
    back.replaceChildren(frame);
  }

  async function run(period) {
    const { back } = openOverlay();
    const mine = overlay;
    const box = el('div', 'box');
    const bolt = el('div', 'bolt');
    const fill = el('div', 'fill');
    const text = el('div', 'text');
    const cancel = el('button', '', 'Cancel');
    bolt.setAttribute('role', 'progressbar');
    bolt.setAttribute('aria-label', 'Reading your stats');
    cancel.addEventListener('click', closeOverlay);
    bolt.append(fill);
    box.append(bolt, text, cancel);
    back.append(box);
    // The logo fills up only when one more thing has really been read.
    showProgress = (done) => {
      const percent = Math.min(100, Math.round(100 * done / STEPS));
      text.textContent = `${percent}%`;
      fill.style.height = `${percent}%`;
      bolt.setAttribute('aria-valuenow', percent);
    };
    try {
      const work = read();
      showProgress(reading.done);
      const found = await work;
      if (overlay === mine) openCard(back, found, period);
    } catch (error) {
      box.classList.add('failed');
      text.setAttribute('role', 'alert');
      text.textContent = error.message;
      cancel.textContent = 'Close';
    }
  }

  // Only this extension's own pages can send these messages. Web pages cannot.
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'get-stats') reply(stats);
    if (message?.type === 'close') closeOverlay();
    if (message?.type === 'refresh' && PERIODS.some(([id]) => id === message.period)) run(message.period);
  });

  placeButton();
  setInterval(() => { placeButton(); prepare(); }, 1000);
})();
