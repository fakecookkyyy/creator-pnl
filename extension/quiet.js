// Runs only in the hidden copies of Studio. YouTube's popups and date boxes ask for
// the keyboard, which would interrupt what you are typing, so they do not get it.
// They cannot change your Studio settings either.
'use strict';

if (window !== window.top && window.name === 'creator-pnl') {
  for (const type of [HTMLElement, SVGElement]) type.prototype.focus = () => {};
  window.focus = () => {};

  // PREF is where Studio keeps settings such as dark mode. Only your own page may change it.
  const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
  Object.defineProperty(Document.prototype, 'cookie', {
    ...cookie,
    set(value) { if (!/^\s*PREF=/.test(value)) cookie.set.call(this, value); }
  });
}
