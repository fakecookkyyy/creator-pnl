// Built-in backgrounds: our own 3D renders (made by art/render.py). Each one is drawn
// for a time `t` from 0 to 1 and loops cleanly, so it works as a video too.
'use strict';

const FlexArt = (() => {
  const TAU = Math.PI * 2;
  const loading = [];
  // When each strike starts, its shape, where it lands across, and how far down it goes.
  const STRIKES = [[0.12, 41, 0.86, 0.5], [0.2, 97, 0.6, 0.75], [0.55, 23, 0.93, 0.8], [0.8, 71, 0.72, 0.4]];

  // A jagged line of light. The same seed always gives the same bolt.
  function bolt(ctx, seed, x, y, length, scale, halo, core) {
    let state = seed;
    const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let i = 0; i < 11; i++) {
      x += (random() - 0.5) * length * 0.2;
      y += length / 11;
      ctx.lineTo(x, y);
    }
    ctx.shadowColor = halo;
    ctx.shadowBlur = 26 * scale;
    ctx.strokeStyle = core;
    ctx.lineWidth = 4 * scale;
    ctx.stroke();
  }

  // A still picture at t = 0. As a video it drifts slowly and lightning strikes.
  function scene(name, halo, core) {
    const render = new Image();
    render.src = `art/${name}.jpg`;
    loading.push(render.decode());
    return (ctx, w, h, t) => {
      const zoom = 1 + 0.025 * (1 - Math.cos(t * TAU));
      ctx.save();
      ctx.translate(w * 0.75, h / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-w * 0.75, -h / 2);
      ctx.drawImage(render, 0, 0, w, h);
      for (const [start, seed, x, reach] of STRIKES) {
        const age = (t - start) / 0.07;
        if (t === 0 || age < 0 || age > 1) continue;
        // Two quick flickers that fade out.
        const power = (1 - age) * (0.55 + 0.45 * Math.cos(age * TAU * 2));
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = power * 0.45;
        ctx.drawImage(render, 0, 0, w, h);
        ctx.globalAlpha = power;
        bolt(ctx, seed, w * x, -h * 0.05, h * reach, h / 960, halo, core);
      }
      ctx.restore();
    };
  }

  const scenes = {
    shatter: scene('shatter', '#ff1030', '#ffd6d8'),
    arrow: scene('arrow', '#10ff90', '#d6ffe9'),
    coins: scene('coins', '#ff9a1a', '#fff0d0'),
    diamond: scene('diamond', '#1aa0ff', '#dcf3ff'),
    crown: scene('crown', '#8a30ff', '#ecdcff')
  };
  Object.defineProperty(scenes, 'ready', { value: Promise.all(loading) });
  // Frozen so the drawing code cannot be swapped from the console.
  return Object.freeze(scenes);
})();
