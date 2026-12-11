// Adds the Flex button to the Overview page and opens the card editor.
'use strict';

(() => {
  const PENDING = 'creator-pnl-pending';
  const PERIODS = [['daily', 'Daily'], ['48h', 'Last 48h'], ['28d', 'Last 28 days'],
    ['month', 'This month'], ['lifetime', 'Lifetime']];
  let buttonHost = null;
  let overlay = null;
  let stats = null;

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

    const toggle = (open) => {
      menu.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (!open) return;
      const box = button.getBoundingClientRect();
      menu.style.left = `${box.left}px`;
      menu.style.top = `${box.bottom + 8}px`;
    };
    for (const [period, label] of PERIODS) {
      const item = el('button', '', label);
      item.setAttribute('role', 'menuitem');
      item.addEventListener('click', () => start(period));
      menu.append(item);
    }
    button.addEventListener('click', () => toggle(menu.hidden));
    host.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { toggle(false); button.focus(); }
    });
    host.closeMenu = () => toggle(false);
    root.append(button, menu);
    return host;
  }

  document.addEventListener('click', (event) => {
    if (buttonHost && event.target !== buttonHost) buttonHost.closeMenu();
  }, true);
  document.addEventListener('scroll', () => buttonHost?.closeMenu(), true);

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

  // ---- Refresh, read, open -----------------------------------------------

  // Every card starts with a fresh page load, so edits made to the page
  // beforehand are gone before any number is read.
  function start(period) {
    sessionStorage.setItem(PENDING, JSON.stringify({ period, at: Date.now() }));
    location.assign(FlexReader.reportUrl());
  }

  function takePending() {
    const raw = sessionStorage.getItem(PENDING);
    sessionStorage.removeItem(PENDING);
    try {
      const { period, at } = JSON.parse(raw);
      const known = PERIODS.some(([id]) => id === period);
      return known && Date.now() - at < 60000 ? period : null;
    } catch {
      return null;
    }
  }

  function closeOverlay() {
    overlay?.host.remove();
    overlay = null;
    stats = null;
  }

  function openOverlay() {
    closeOverlay();
    overlay = shadowHost(`
      :host { position: fixed; inset: 0; z-index: 2200; }
      .back { position: absolute; inset: 0; display: grid; place-items: center;
        background: rgba(8,8,10,.86); backdrop-filter: blur(6px);
        color: #fff; font: 500 14px/22px Roboto, Arial, sans-serif; }
      .box { max-width: 360px; padding: 20px 24px; text-align: center; border-radius: 8px;
        background: #101114; border: 1px solid #2a2c33; }
      button { margin-top: 14px; padding: 6px 16px; border: 0; border-radius: 6px; cursor: pointer;
        font: 500 14px/20px Roboto, Arial, sans-serif; background: #f1f1f1; color: #0f0f0f; }
      iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0;
        background: transparent; color-scheme: dark; }
    `);
    const back = el('div', 'back');
    const box = el('div', 'box', 'Getting your numbers from YouTube…');
    box.setAttribute('role', 'status');
    back.append(box);
    overlay.root.append(back);
    overlay.host.addEventListener('contextmenu', (event) => event.preventDefault());
    document.body.append(overlay.host);
    return { back, box };
  }

  async function run(period) {
    const { back, box } = openOverlay();
    try {
      const read = await FlexReader.readAll((text) => { box.textContent = text; });
      if (!overlay) return;
      stats = Object.freeze({ ...read, period });
      const frame = el('iframe');
      frame.title = 'Creator PnL editor';
      frame.allow = 'clipboard-write; autoplay';
      frame.src = chrome.runtime.getURL('card.html');
      back.replaceChildren(frame);
    } catch (error) {
      const close = el('button', '', 'Close');
      close.addEventListener('click', closeOverlay);
      box.textContent = error.message;
      box.append(el('br'), close);
    }
  }

  // Only this extension's own pages can send these messages. Web pages cannot.
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'get-stats') reply(stats);
    if (message?.type === 'close') closeOverlay();
    if (message?.type === 'refresh' && PERIODS.some(([id]) => id === message.period)) start(message.period);
  });

  const pending = takePending();
  if (pending && FlexReader.isReport()) run(pending);
  placeButton();
  setInterval(placeButton, 1000);
})();
