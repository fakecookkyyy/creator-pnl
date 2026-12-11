// Adds the Flex button to the Overview page and opens the card editor.
'use strict';

(() => {
  // Pressing Flex again within this time reopens the numbers already read.
  const FRESH = 10 * 60 * 1000;
  const PERIODS = [['daily', 'Daily'], ['48h', 'Last 48h'], ['28d', 'Last 28 days'],
    ['month', 'This month'], ['lifetime', 'Lifetime']];
  let buttonHost = null;
  let overlay = null;
  let stats = null;
  let last = null;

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
      item.addEventListener('click', () => { toggle(false); start(period); });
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

  // ---- Read, open --------------------------------------------------------

  const channelId = () => location.pathname.split('/')[2];

  function start(period) {
    if (last && last.id === channelId() && Date.now() - last.read.readAt < FRESH) openCard(openOverlay().back, last.read, period);
    else run(period);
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
      iframe.hidden { opacity: 0; pointer-events: none; }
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

  // The numbers come from a second, hidden copy of Studio, so the page you are on
  // stays where it is. The copy is freshly loaded, so edits made to your page
  // beforehand never reach it.
  async function hiddenStudio(back) {
    const frame = el('iframe', 'hidden');
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.src = FlexReader.reportUrl();
    const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }));
    back.prepend(frame);
    await loaded;
    // Nothing to read if YouTube sent us to a sign-in page instead.
    if (!frame.contentDocument) throw new Error('YouTube did not open your analytics. Reload the page and try again.');
    return createReader(frame.contentWindow);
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
    const { back, box } = openOverlay();
    const mine = overlay;
    const id = channelId();
    const text = el('div', '', box.textContent);
    const cancel = el('button', '', 'Cancel');
    cancel.addEventListener('click', closeOverlay);
    box.replaceChildren(text, cancel);
    try {
      const reader = await hiddenStudio(back);
      const read = await reader.readAll((message) => { text.textContent = message; });
      if (overlay !== mine) return;
      last = { id, read };
      openCard(back, read, period);
    } catch (error) {
      text.textContent = error.message;
      cancel.textContent = 'Close';
      back.querySelector('iframe')?.remove();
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
  setInterval(placeButton, 1000);
})();
