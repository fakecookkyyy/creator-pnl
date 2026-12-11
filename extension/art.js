// Built-in backgrounds, drawn in code so the extension ships no outside artwork.
// Each one gets a time `t` from 0 to 1 and loops cleanly, so it works as a video too.
'use strict';

const FlexArt = (() => {
  const TAU = Math.PI * 2;

  function base(ctx, w, h, inner, outer) {
    const glow = ctx.createRadialGradient(w * 0.78, h * 0.5, 0, w * 0.78, h * 0.5, w * 0.6);
    glow.addColorStop(0, inner);
    glow.addColorStop(1, outer);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }

  // A thick play symbol broken into slabs that drift apart.
  function play(ctx, w, h, t) {
    base(ctx, w, h, '#3a0610', '#08060a');
    const size = h * 0.36;
    const spread = 1 + 0.35 * (0.5 - Math.cos(t * TAU) / 2);
    ctx.save();
    ctx.translate(w * 0.74, h * 0.5);
    ctx.rotate(-0.18);
    for (let slab = 0; slab < 4; slab++) {
      const top = -size + slab * size / 2;
      const gap = (slab - 1.5) * size * 0.11 * spread;
      const shift = (slab % 2 ? 1 : -1) * size * 0.07 * spread;
      const reach = (y) => -size * 0.75 + (size - Math.abs(y)) * 1.75;
      const left = -size * 0.75;
      const bottom = top + size / 2;
      const face = [[left, top], [reach(top), top], [reach(bottom), bottom], [left, bottom]];
      const depth = size * 0.3;
      const trace = (points, dx, dy) => {
        ctx.beginPath();
        points.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x + dx + shift, y + dy + gap));
        ctx.closePath();
      };
      for (let layer = 14; layer > 0; layer--) {
        trace(face, -depth * layer / 14, depth * 0.45 * layer / 14);
        ctx.fillStyle = `rgb(${70 + (14 - layer) * 4}, 4, 20)`;
        ctx.fill();
      }
      trace(face, 0, 0);
      const shine = ctx.createLinearGradient(-size, -size, size, size);
      shine.addColorStop(0, '#ff5a6e');
      shine.addColorStop(0.5, '#f0052f');
      shine.addColorStop(1, '#85001c');
      ctx.fillStyle = shine;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 190, 198, .75)';
      ctx.lineWidth = h / 480;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Tall blades climbing off the top edge.
  function climb(ctx, w, h, t) {
    base(ctx, w, h, '#03382c', '#04090a');
    const lean = h * 0.32;
    for (let i = 0; i < 6; i++) {
      const x = w * (0.46 + i * 0.1);
      const rise = h * (0.24 + i * 0.15) + Math.sin((t + i / 6) * TAU) * h * 0.04;
      const width = w * 0.062;
      const slope = lean * rise / h;
      const fill = ctx.createLinearGradient(0, h, 0, h - rise);
      fill.addColorStop(0, 'rgba(4, 60, 46, .15)');
      fill.addColorStop(1, '#19e3b1');
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.lineTo(x + slope, h - rise);
      ctx.lineTo(x + slope + width, h - rise - width * 0.7);
      ctx.lineTo(x + width, h);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x + width, h);
      ctx.lineTo(x + slope + width, h - rise - width * 0.7);
      ctx.lineTo(x + slope + width * 1.3, h - rise - width * 0.35);
      ctx.lineTo(x + width * 1.3, h);
      ctx.fillStyle = 'rgba(2, 84, 64, .9)';
      ctx.fill();
    }
  }

  // A stack of gold coins that bobs.
  function coins(ctx, w, h, t) {
    base(ctx, w, h, '#3b2703', '#0a0805');
    const rx = h * 0.25;
    const ry = rx * 0.36;
    for (let i = 0; i < 6; i++) {
      const x = w * 0.77 + Math.sin(i * 2.3) * h * 0.05;
      const y = h * 0.84 - i * h * 0.13 - Math.sin((t + i * 0.12) * TAU) * h * 0.012 * i;
      const thick = h * 0.062;
      const side = ctx.createLinearGradient(x - rx, 0, x + rx, 0);
      side.addColorStop(0, '#6d4300');
      side.addColorStop(0.35, '#ffd35c');
      side.addColorStop(1, '#5c3600');
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI);
      ctx.lineTo(x - rx, y - thick);
      ctx.ellipse(x, y - thick, rx, ry, 0, Math.PI, 0, true);
      ctx.closePath();
      ctx.fillStyle = side;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x, y - thick, rx, ry, 0, 0, TAU);
      ctx.fillStyle = '#f5b92e';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x, y - thick, rx * 0.76, ry * 0.76, 0, 0, TAU);
      ctx.fillStyle = '#cf8f10';
      ctx.fill();
      ctx.strokeStyle = '#ffe9a8';
      ctx.lineWidth = h / 400;
      ctx.stroke();
    }
  }

  // Frozen so the drawing code cannot be swapped from the console.
  return Object.freeze({ play, climb, coins });
})();
