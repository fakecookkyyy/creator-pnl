// Runs only in the hidden copies of Studio. YouTube's popups and date boxes ask for
// the keyboard, which would interrupt what you are typing, so they do not get it.
'use strict';

if (window !== window.top && window.name === 'creator-pnl') {
  for (const type of [HTMLElement, SVGElement]) type.prototype.focus = () => {};
  window.focus = () => {};
}
