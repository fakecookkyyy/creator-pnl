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
  let pending = null; // The period you picked, until its card is open.
  let failures = 0;
  // Two pages to open, five periods in the report and three on Overview.
  const STEPS = 10;
  // How long a hidden page gets to show its first numbers, for each try.
  const PATIENCE = [15000, 20000, 30000];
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
      .menu { position: fixed; z-index: 2100; width: 196px; padding: 8px 0; border-radius: 12px;
        background: #282828; box-shadow: 0 4px 32px rgba(0,0,0,.4); }
      .menu[hidden] { display: none; }
      .menu button { display: flex; align-items: center; width: 100%; padding: 10px 16px; text-align: left;
        background: none; color: #f1f1f1; }
      .menu button:hover, .menu button:focus-visible { background: #3f3f3f; }
      .wait { display: flex; align-items: center; gap: 7px; margin-left: auto;
        font-size: 12px; font-variant-numeric: tabular-nums; }
      .bolt { position: relative; width: 13px; height: 18px; background: #5c5d66;
        clip-path: polygon(66.7% 0, 0 56%, 36.1% 56%, 83.3% 38%, 56.9% 38%, 66.7% 0, 100% 40%, 33.3% 100%, 45.8% 62%, 100% 40%); }
      .fill { position: absolute; inset: auto 0 0; height: 0; background: #fff; transition: height .25s ease-out; }
      .error { margin: 4px 0 0; padding: 10px 16px 6px; border-top: 1px solid #3f3f3f; color: #ffb4b4;
        font: 400 12px/17px Roboto, Arial, sans-serif; }
    `);
    const button = el('button', 'flex', 'Flex');
    if (floating) host.className = 'floating';
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    const menu = el('div', 'menu');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;

    // The logo fills up next to the period you picked, only when something has really been read.
    const wait = el('div', 'wait');
    const bolt = el('div', 'bolt');
    const fill = el('div', 'fill');
    const percent = el('span');
    bolt.setAttribute('role', 'progressbar');
    bolt.setAttribute('aria-label', 'Reading your stats');
    bolt.append(fill);
    wait.append(bolt, percent);
    const failed = el('p', 'error');
    failed.setAttribute('role', 'alert');

    let at = { left: 0, top: 0 };
    const place = () => {
      at = button.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(at.left, innerWidth - 204))}px`;
      menu.style.top = `${at.bottom + 8}px`;
    };
    const toggle = (open) => {
      menu.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (open) place();
      else failed.remove();
    };
    const items = {};
    for (const [period, label] of PERIODS) {
      const item = el('button', '', label);
      item.setAttribute('role', 'menuitem');
      item.addEventListener('click', () => start(period));
      menu.append(item);
      items[period] = item;
    }
    // Pressing Flex again, or Escape, stops waiting for the card.
    const cancel = () => { pending = null; host.showWait(); toggle(false); };
    button.addEventListener('click', () => (menu.hidden ? toggle(true) : cancel()));
    host.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { cancel(); button.focus(); }
    });
    host.showWait = () => {
      if (!pending) return wait.remove();
      if (menu.hidden) toggle(true);
      failed.remove();
      if (wait.parentNode !== items[pending.period]) items[pending.period].append(wait);
      const done = progress();
      percent.textContent = `${done}%`;
      fill.style.height = `${done}%`;
      bolt.setAttribute('aria-valuenow', done);
    };
    host.showError = (message) => {
      wait.remove();
      toggle(true);
      failed.textContent = message;
      menu.append(failed);
    };
    host.closeMenu = () => { if (!pending) toggle(false); };
    host.closeIfMoved = () => {
      const box = button.getBoundingClientRect();
      if (Math.abs(box.left - at.left) <= 4 && Math.abs(box.top - at.top) <= 4) return;
      if (pending) place();
      else toggle(false);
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
    if (!FlexReader.isOverview()) pending = null; // You went somewhere else.
    if (spot && buttonHost?.isConnected && buttonHost.spot === spot.node) return;
    buttonHost?.remove();
    buttonHost = null;
    if (!spot) return;
    buttonHost = makeButton(spot.floating);
    buttonHost.spot = spot.node;
    if (spot.floating) spot.node.before(buttonHost);
    else spot.node.after(buttonHost);
    if (pending) buttonHost.showWait();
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
    try {
      document.body.append(host);
      const [reports, overview] = await Promise.all([
        visit(root, FlexReader.reportUrl(), 'readReportPage', step),
        visit(root, FlexReader.overviewUrl(), 'readOverviewPage', step)
      ]);
      return FlexReader.combine(reports, overview);
    } finally {
      host.remove();
    }
  }

  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

  // Opens one hidden page and reads it. YouTube sometimes leaves a page empty or reloads
  // it halfway, so a page that does not work out is thrown away and opened again.
  async function visit(root, url, work, step) {
    let best = 0;
    for (let tries = 0; ; tries++) {
      // A second try starts over, so count only what is further than before.
      let done = 0;
      const count = () => { if (++done > best) { best = done; step(); } };
      const frame = el('iframe');
      frame.name = 'creator-pnl';
      frame.src = url;
      root.append(frame);
      try {
        return await visitOnce(frame, work, count, PATIENCE[tries]);
      } catch (error) {
        if (error.final || tries === PATIENCE.length - 1) throw error;
      } finally {
        frame.remove();
      }
    }
  }

  async function visitOnce(frame, work, count, patience) {
    // Start as soon as the page is there. Its last pictures and scripts can take much longer.
    let page;
    for (const end = Date.now() + patience; ;) {
      page = frame.contentDocument;
      // Nothing to read if YouTube sent us to a sign-in page instead.
      if (!page) throw new Error('YouTube did not open your analytics. Reload the page and try again.');
      if (page.URL !== 'about:blank' && page.body) break;
      if (Date.now() > end && !document.hidden) throw new Error('YouTube did not open your analytics. Try again.');
      await sleep(50);
    }
    count();
    let over = false;
    const reloaded = (async () => {
      while (!over) {
        if (frame.contentDocument !== page) throw new Error('YouTube reloaded your analytics while they were read. Try again.');
        await sleep(200);
      }
    })();
    try {
      return await Promise.race([createReader(frame.contentWindow, count)[work](patience), reloaded]);
    } finally {
      over = true;
    }
  }

  // Starts a read, or joins the one already running.
  function read() {
    const id = FlexReader.channelId();
    if (reading?.id === id) return reading.work;
    const mine = { id, done: 0 };
    const work = readHidden(() => {
      mine.done += 1;
      if (reading === mine) buttonHost?.showWait();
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

  const progress = () => (reading ? Math.min(100, Math.round(100 * reading.done / STEPS)) : 100);

  // The menu stays open with the small logo until the card is there.
  async function start(period) {
    const mine = pending = { period };
    try {
      const work = age() < TOO_OLD ? last.read : read();
      buttonHost?.showWait();
      const found = await work;
      if (pending === mine) openCard(found, period);
    } catch (error) {
      if (pending !== mine) return;
      pending = null;
      buttonHost?.showError(error.message);
    }
  }

  // The card stays open while its numbers are read again.
  async function refresh(period) {
    const mine = overlay;
    const found = await read();
    if (mine && overlay === mine) openCard(found, period);
  }

  function closeOverlay() {
    overlay?.old?.remove();
    overlay?.host.remove();
    overlay = null;
    stats = null;
  }

  function openCard(read, period) {
    const old = overlay?.host;
    overlay = shadowHost(`
      :host { position: fixed; inset: 0; z-index: 2200; }
      :host(.loading) { opacity: 0; pointer-events: none; }
      iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0;
        background: rgba(8,8,10,.86); backdrop-filter: blur(6px); color-scheme: dark; }
    `);
    overlay.old = old;
    // Nothing shows until the card itself is ready.
    overlay.host.className = 'loading';
    overlay.host.addEventListener('contextmenu', (event) => event.preventDefault());
    stats = Object.freeze({ ...read, period });
    const frame = el('iframe');
    frame.title = 'Creator PnL editor';
    frame.allow = 'clipboard-write; autoplay';
    frame.src = chrome.runtime.getURL('card.html');
    overlay.root.append(frame);
    document.body.append(overlay.host);
  }

  function showCard() {
    if (!overlay) return;
    overlay.old?.remove();
    overlay.old = null;
    overlay.host.className = '';
    pending = null;
    buttonHost?.showWait();
    buttonHost?.closeMenu();
  }

  // Only this extension's own pages can send these messages. Web pages cannot.
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'get-stats') reply(stats);
    if (message?.type === 'close') closeOverlay();
    if (message?.type === 'ready') showCard();
    if (message?.type === 'progress') reply(progress());
    if (message?.type === 'refresh' && PERIODS.some(([id]) => id === message.period)) {
      refresh(message.period).catch((error) => reply({ error: error.message }));
      return true; // The answer comes later.
    }
  });

  placeButton();
  setInterval(() => { placeButton(); prepare(); }, 1000);
})();
