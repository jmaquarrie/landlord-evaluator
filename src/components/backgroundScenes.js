// The pictures behind the page, one function for each choice in PATTERNS (src/lib/appearance.js).
// Each is given `env` and returns { size(), draw(seconds) }. `size` runs at the start and whenever the window or
// the colours change; `draw` runs on each frame, on a cleared canvas. Anything that doesn't move is
// drawn once on a layer. env: pen, width, height, sharp, small (a preview), still, dark, fill, ink, brand.
import { AURORA } from '../lib/appearance.js';
import { channels } from '../lib/themeColours.js';

const rgba = (colour, alpha) => `rgba(${colour},${alpha})`;
const between = (low, high, random = Math.random) => low + random() * (high - low);
const smooth = (t) => t * t * (3 - 2 * t);
const clamp = (n) => Math.max(0, Math.min(1, n));

/** The same run of numbers every time, so a street map or a row of houses doesn't change between visits. */
function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A see-through sheet the size of the window. Overlaps drawn on it at full strength stay even when it is laid down faintly. */
function sheet(env, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, env.width * env.sharp);
  canvas.height = Math.max(1, env.height * env.sharp);
  const pen = canvas.getContext('2d');
  pen.scale(env.sharp, env.sharp);
  paint(pen);
  return canvas;
}
function lay(env, canvas, alpha = 1) {
  env.pen.globalAlpha = alpha;
  env.pen.drawImage(canvas, 0, 0, env.width, env.height);
  env.pen.globalAlpha = 1;
}

/* Data: a few small bits sliding along a grid with fading trails (F-361). */
const GRID = 32;
function data(env) {
  let bits = [];
  // A bit moves along one grid line, and now and then turns a corner onto another.
  const newBit = (anywhere) => {
    const across = Math.random() < 0.5;
    const back = Math.random() < 0.5 ? -1 : 1;
    const length = across ? env.width : env.height;
    return {
      across, back,
      line: Math.round((Math.random() * (across ? env.height : env.width)) / GRID) * GRID,
      at: anywhere ? Math.random() * length : back > 0 ? -GRID : length + GRID,
      speed: between(28, 88), size: Math.random() < 0.3 ? 4 : 3, tail: between(70, 200), strength: between(0.45, 0.85),
    };
  };
  return {
    size() {
      const wanted = env.small ? 7 : Math.min(24, Math.round((env.width * env.height) / 65000));
      bits = Array.from({ length: wanted }, (_, i) => bits[i] || newBit(true));
    },
    draw(seconds) {
      const { pen, width, height, brand } = env;
      bits.forEach((bit, i) => {
        bit.at += bit.speed * bit.back * seconds;
        const length = bit.across ? width : height;
        if (bit.at < -220 || bit.at > length + 220) { bits[i] = newBit(false); return; }
        if (Math.random() < 0.002) {
          const corner = Math.round(bit.at / GRID) * GRID;
          Object.assign(bit, { across: !bit.across, at: bit.line, line: corner });
        }
        const end = bit.at - bit.tail * bit.back;
        const [x, y, x2, y2] = bit.across ? [bit.at, bit.line, end, bit.line] : [bit.line, bit.at, bit.line, end];
        const fade = pen.createLinearGradient(x, y, x2, y2);
        fade.addColorStop(0, rgba(brand, bit.strength * 0.75));
        fade.addColorStop(1, rgba(brand, 0));
        pen.strokeStyle = fade;
        pen.lineWidth = 1.5;
        pen.beginPath();
        pen.moveTo(x, y);
        pen.lineTo(x2, y2);
        pen.stroke();
        pen.fillStyle = rgba(brand, bit.strength);
        pen.fillRect(x - bit.size / 2, y - bit.size / 2, bit.size, bit.size);
      });
    },
  };
}

/* Skyline: two rows of rooftops along the bottom. More windows are lit in the evening than at midday. */
const litShare = (hour) => (hour < 6 ? 0.1 : hour < 9 ? 0.35 : hour < 16 ? 0.12 : hour < 23 ? 0.6 : 0.25);

function row(random, width, ground, unit) {
  const shapes = [];
  const windows = [];
  const panes = (x, y, across, down, stepX, stepY, w, h) => {
    for (let i = 0; i < across; i++) for (let j = 0; j < down; j++) windows.push({ x: x + i * stepX, y: y + j * stepY, w, h, level: 0, goal: 0 });
  };
  const chimney = (x, top) => shapes.push([[x, ground], [x, top], [x + unit * 0.34, top], [x + unit * 0.34, ground]]);
  let x = -unit * random();
  while (x < width) {
    const kind = random();
    if (kind < 0.5) { // a terrace: the same house a few times over
      const [w, wall, roof] = [unit * between(1.7, 2, random), unit * between(1.9, 2.3, random), unit * between(0.8, 1.05, random)];
      for (let n = Math.round(between(3, 6, random)); n > 0; n--, x += w) {
        const top = ground - wall;
        shapes.push([[x, ground], [x, top], [x + w / 2, top - roof], [x + w, top], [x + w, ground]]);
        chimney(x + w * 0.72, top - roof * 1.02);
        panes(x + w * 0.2, top + unit * 0.3, 2, 2, w * 0.38, unit * 0.95, w * 0.2, unit * 0.45);
      }
    } else if (kind < 0.82) { // a pair of semis under one hipped roof
      const [w, wall, roof] = [unit * between(3.6, 4.4, random), unit * between(1.7, 2, random), unit * between(0.9, 1.1, random)];
      const top = ground - wall;
      shapes.push([[x, ground], [x, top], [x - unit * 0.12, top], [x + w * 0.24, top - roof], [x + w * 0.76, top - roof], [x + w + unit * 0.12, top], [x + w, top], [x + w, ground]]);
      chimney(x + w / 2 - unit * 0.17, top - roof - unit * 0.4);
      panes(x + w * 0.09, top + unit * 0.25, 4, 2, w * 0.225, unit * 0.85, w * 0.12, unit * 0.42);
      x += w;
    } else { // a block of flats
      const [across, floors] = [Math.round(between(3, 5, random)), Math.round(between(4, 6, random))];
      const [w, h] = [unit * (across * 0.75 + 0.3), unit * (floors * 0.72 + 0.35)];
      shapes.push([[x, ground], [x, ground - h], [x + w, ground - h], [x + w, ground]]);
      shapes.push([[x + w * 0.3, ground - h], [x + w * 0.3, ground - h - unit * 0.3], [x + w * 0.55, ground - h - unit * 0.3], [x + w * 0.55, ground - h]]);
      panes(x + unit * 0.3, ground - h + unit * 0.3, across, floors, unit * 0.75, unit * 0.72, unit * 0.4, unit * 0.36);
      x += w;
    }
    x += unit * between(0.15, 0.9, random);
  }
  return { shapes, windows };
}

function skyline(env) {
  let [front, back, windows, wait] = [null, null, [], 0];
  const paint = ({ shapes, windows: gaps }) => (pen) => {
    pen.fillStyle = rgba(env.ink, 1);
    for (const points of shapes) {
      pen.beginPath();
      points.forEach(([x, y]) => pen.lineTo(x, y));
      pen.fill();
    }
    pen.globalCompositeOperation = 'destination-out';
    for (const g of gaps) pen.fillRect(g.x, g.y, g.w, g.h);
  };
  const lit = () => (Math.random() < litShare(new Date().getHours()) ? 1 : 0);
  return {
    size() {
      const unit = env.small ? 9 : Math.max(22, Math.min(38, env.height / 26));
      const ground = env.height - (!env.small && env.width < 1024 ? 60 : 0); // above the phone's bottom menu
      const near = row(seeded(11), env.width, ground, unit);
      back = sheet(env, paint(row(seeded(4), env.width, ground, unit * 1.5)));
      // The near row hides the far one, so the two never add up.
      front = sheet(env, paint(near));
      const hide = back.getContext('2d');
      hide.globalCompositeOperation = 'destination-out';
      for (const points of near.shapes) {
        hide.beginPath();
        points.forEach(([x, y]) => hide.lineTo(x, y));
        hide.fill();
      }
      windows = near.windows;
      for (const w of windows) w.level = w.goal = lit();
    },
    draw(seconds) {
      wait -= seconds;
      if (wait < 0 && windows.length) { // someone turns a light on or off
        windows[Math.floor(Math.random() * windows.length)].goal = lit();
        wait = (env.small ? 0.8 : 0.35) * between(0.5, 1.5);
      }
      lay(env, back, env.fill * 0.5);
      lay(env, front, env.fill);
      for (const w of windows) {
        w.level += Math.sign(w.goal - w.level) * Math.min(Math.abs(w.goal - w.level), seconds / 2.5);
        if (!w.level) continue;
        env.pen.fillStyle = rgba(env.brand, w.level * (env.dark ? 0.5 : 0.4));
        env.pen.fillRect(w.x, w.y, w.w, w.h);
      }
    },
  };
}

/* Blueprint: floor plans that draw themselves, stay a while and fade. Sizes are in metres. */
const wall = (...points) => ({ weight: 2, points });
const thin = (...points) => ({ weight: 1, points });
/** A door: the leaf, then the quarter circle it swings through. */
const door = (x, y, r, from) => thin([x, y], ...Array.from({ length: 13 }, (_, i) => {
  const a = from + (Math.PI / 2) * (i / 12);
  return [x + Math.cos(a) * r, y + Math.sin(a) * r];
}));
const stairs = (x, y, w, h, steps) => Array.from({ length: steps }, (_, i) => thin([x, y + (h * i) / (steps - 1)], [x + w, y + (h * i) / (steps - 1)]));
const [E, S, W, N] = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const PLANS = [
  { // a terraced house, ground floor
    w: 5, h: 10, lines: [
      wall([0.2, 0], [0, 0], [0, 10], [3, 10], [3, 7], [5, 7], [5, 0], [1.1, 0]), door(0.2, 0, 0.9, E),
      wall([1.3, 0], [1.3, 1.6]), wall([1.3, 2.5], [1.3, 3.6], [5, 3.6]), door(1.3, 2.5, 0.9, N), wall([0, 7], [1, 7]), wall([1.9, 7], [3, 7]), door(1, 7, 0.9, E),
      ...stairs(0.1, 3.6, 1.1, 2.4, 9), wall([1.3, 3.6], [1.3, 6]), thin([2, 0.12], [4.3, 0.12]), thin([3.5, 6.88], [4.6, 6.88]),
      thin([0.6, 10], [0.6, 9.4], [2.4, 9.4], [2.4, 10]), thin([5.7, 0], [5.7, 7]), thin([5.55, 0], [5.85, 0]), thin([5.55, 7], [5.85, 7]),
    ],
  },
  { // a two-bedroom flat
    w: 9, h: 7, lines: [
      wall([4.9, 7], [9, 7], [9, 0], [0, 0], [0, 7], [4, 7]), door(4.9, 7, 0.9, W),
      wall([0, 3.2], [2.4, 3.2]), wall([3.3, 3.2], [3.6, 3.2], [3.6, 0]), door(2.4, 3.2, 0.9, N), wall([0, 4.6], [3.6, 4.6]), wall([3.6, 5.6], [3.6, 7]), wall([3.6, 4.6], [3.6, 4.7]),
      door(3.6, 4.7, 0.9, S), wall([5.4, 7], [5.4, 4.4]), wall([5.4, 3.5], [5.4, 3.2], [9, 3.2]), door(5.4, 3.5, 0.9, E),
      thin([6, 0.12], [8, 0.12]), thin([0.8, 0.12], [2.6, 0.12]), thin([0.3, 5], [2, 5], [2, 5.8], [0.3, 5.8], [0.3, 5]), thin([8.4, 0], [8.4, 3.2]),
      thin([0, 7.7], [9, 7.7]), thin([0, 7.55], [0, 7.85]), thin([9, 7.55], [9, 7.85]),
    ],
  },
  { // a semi with a bay window, first floor
    w: 7, h: 8, lines: [
      wall([1, 0], [0, 0], [0, 8], [7, 8], [7, 0], [3.8, 0]), wall([1, 0], [1.5, -0.7], [3.3, -0.7], [3.8, 0]),
      wall([4.4, 0], [4.4, 2.6]), wall([4.4, 3.5], [4.4, 4], [0, 4]), door(4.4, 3.5, 0.9, N), wall([4.4, 4.9], [4.4, 8]), door(4.4, 4.9, 0.9, N), wall([5.4, 5.4], [7, 5.4]), wall([4.4, 5.4], [4.5, 5.4]), door(4.5, 5.4, 0.9, E),
      ...stairs(5.7, 1.2, 1.2, 2.6, 10), thin([1.2, 7.88], [3.2, 7.88]), thin([6.2, 5.8], [6.8, 5.8], [6.8, 7.5], [6.2, 7.5], [6.2, 5.8]),
      thin([-0.7, 0], [-0.7, 8]), thin([-0.85, 0], [-0.55, 0]), thin([-0.85, 8], [-0.55, 8]),
    ],
  },
].map((plan) => {
  const lines = plan.lines.map((line) => ({ ...line, length: line.points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - line.points[i][0], y - line.points[i][1]), 0) }));
  return { ...plan, lines, length: lines.reduce((sum, l) => sum + l.length, 0) };
});
const [DRAWING, SHOWN, FADING] = [16, 7, 5]; // seconds

function blueprint(env) {
  let [plans, places, turn] = [[], [], 0];
  const start = (age = 0) => {
    const free = places.filter((p) => !plans.some((q) => q.place === p));
    return { plan: PLANS[turn++ % PLANS.length], place: free[Math.floor(Math.random() * free.length)], age };
  };
  const trace = ({ plan, place, age }) => {
    const { pen } = env;
    const metre = env.small ? 6.5 : 27;
    const x0 = place.x - (plan.w * metre) / 2;
    const y0 = place.y - (plan.h * metre) / 2;
    const strength = (env.dark ? 0.36 : 0.3) * clamp((DRAWING + SHOWN + FADING - age) / FADING);
    let left = plan.length * smooth(clamp(age / DRAWING));
    let tip = null;
    pen.strokeStyle = rgba(env.brand, strength);
    for (const line of plan.lines) {
      if (left <= 0) break;
      pen.lineWidth = env.small ? line.weight * 0.6 : line.weight;
      pen.beginPath();
      line.points.forEach(([x, y], i) => {
        if (!i) { pen.moveTo(x0 + x * metre, y0 + y * metre); return; }
        if (left <= 0) return;
        const [px, py] = line.points[i - 1];
        const step = Math.hypot(x - px, y - py);
        const part = Math.min(1, left / step);
        tip = [x0 + (px + (x - px) * part) * metre, y0 + (py + (y - py) * part) * metre];
        pen.lineTo(...tip);
        left -= step;
      });
      pen.stroke();
    }
    if (tip && age < DRAWING && !env.small) { // the pencil
      pen.fillStyle = rgba(env.brand, 0.6);
      pen.fillRect(tip[0] - 2, tip[1] - 2, 4, 4);
    }
  };
  return {
    size() {
      const [across, down] = [Math.max(1, Math.floor(env.width / 340)), Math.max(1, Math.floor(env.height / 350))];
      places = Array.from({ length: across * down }, (_, i) => ({ x: ((i % across) + 0.5) * (env.width / across), y: (Math.floor(i / across) + 0.5) * (env.height / down) }));
      if (env.small) places = [0.58, 0.85].map((x) => ({ x: env.width * x, y: env.height / 2 })); // clear of the card
      const wanted = env.small ? 2 : Math.min(6, Math.ceil(places.length * 0.6));
      plans = [];
      for (let i = 0; i < wanted; i++) plans.push(start(env.still ? DRAWING : 3 + (i * (DRAWING + SHOWN)) / wanted));
    },
    draw(seconds) {
      plans.forEach((p, i) => {
        p.age += seconds;
        if (p.age > DRAWING + SHOWN + FADING) plans[i] = start();
        trace(plans[i]);
      });
    },
  };
}

/* Aurora: soft plum and lime glows. Painted very small and stretched, which is also what makes them soft. */
const GLOWS = [
  ['plum', 0.12, 0.2, 0.55, 0.021], ['lime', 0.85, 0.12, 0.45, 0.027], ['plum', 0.72, 0.75, 0.6, 0.017],
  ['lime', 0.25, 0.95, 0.5, 0.023], ['plum', 0.48, 0.42, 0.4, 0.031],
];
function aurora(env) {
  let small = null;
  let time = 40;
  return {
    size() {
      small = document.createElement('canvas');
      small.width = 160;
      small.height = Math.max(1, Math.round((160 * env.height) / Math.max(1, env.width)));
    },
    draw(seconds) {
      time += seconds * (env.small ? 3 : 1);
      const pen = small.getContext('2d');
      const [w, h] = [small.width, small.height];
      pen.clearRect(0, 0, w, h);
      GLOWS.forEach(([name, x, y, size, speed], i) => {
        const cx = (x + 0.16 * Math.sin(time * speed * 2 + i * 1.7)) * w;
        const cy = (y + 0.18 * Math.cos(time * speed * 1.6 + i * 2.3)) * h;
        const r = size * Math.max(w, h) * (0.9 + 0.12 * Math.sin(time * speed * 3 + i));
        const glow = pen.createRadialGradient(cx, cy, 0, cx, cy, r);
        const colour = channels(AURORA[env.dark ? 'dark' : 'light'][name]).split(' ').join(',');
        for (let s = 0; s <= 6; s++) glow.addColorStop(s / 6, rgba(colour, smooth(1 - s / 6)));
        pen.fillStyle = glow;
        pen.fillRect(0, 0, w, h);
      });
      env.pen.imageSmoothingQuality = 'high';
      lay(env, small, env.fill);
    },
  };
}

/* Contours: the height lines of a made-up hillside that slowly changes shape. */
const RANDOM = (() => { const random = seeded(21); return Float32Array.from({ length: 4096 }, random); })();
const point = (x, y, z) => RANDOM[(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & 4095];
function hill(x, y, z) {
  const [x0, y0, z0] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, t] = [smooth(x - x0), smooth(y - y0), smooth(z - z0)];
  const flat = (d) => {
    const top = point(x0, y0, d) * (1 - u) + point(x0 + 1, y0, d) * u;
    const low = point(x0, y0 + 1, d) * (1 - u) + point(x0 + 1, y0 + 1, d) * u;
    return top * (1 - v) + low * v;
  };
  return flat(z0) * (1 - t) + flat(z0 + 1) * t;
}
const LEVELS = 22;
function contours(env) {
  let time = 0;
  const line = (path, a, b, c, d, x, y, cell, level) => {
    // Where the line crosses each side of this square, in order round it. Two crossings make a line, four make two:
    // the middle of the square says which corners they cut off.
    const cuts = [];
    if (a > level !== b > level) cuts.push([x + (cell * (level - a)) / (b - a), y]);
    if (b > level !== c > level) cuts.push([x + cell, y + (cell * (level - b)) / (c - b)]);
    if (d > level !== c > level) cuts.push([x + (cell * (level - d)) / (c - d), y + cell]);
    if (a > level !== d > level) cuts.push([x, y + (cell * (level - a)) / (d - a)]);
    if (cuts.length === 4 && a > level !== (a + b + c + d) / 4 > level) cuts.push(cuts.shift());
    for (let i = 0; i + 1 < cuts.length; i += 2) { path.moveTo(...cuts[i]); path.lineTo(...cuts[i + 1]); }
  };
  return {
    size() {},
    draw(seconds) {
      time += seconds;
      const { pen, width, height } = env;
      const cell = env.small ? 5 : 14;
      const span = env.small ? 75 : 330;
      const [across, down] = [Math.ceil(width / cell) + 1, Math.ceil(height / cell) + 1];
      const heights = new Float32Array(across * down);
      for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
        const [x, y] = [(i * cell) / span + 9, (j * cell) / span + 5];
        heights[j * across + i] = LEVELS * (0.78 * hill(x, y, time * 0.022) + 0.22 * hill(x * 2.3 + 40, y * 2.3, time * 0.03));
      }
      const [minor, major] = [new Path2D(), new Path2D()];
      for (let j = 0; j + 1 < down; j++) for (let i = 0; i + 1 < across; i++) {
        const at = j * across + i;
        const [a, b, c, d] = [heights[at], heights[at + 1], heights[at + across + 1], heights[at + across]];
        const top = Math.max(a, b, c, d);
        for (let level = Math.ceil(Math.min(a, b, c, d)); level <= top; level++) line(level % 5 ? minor : major, a, b, c, d, i * cell, j * cell, cell, level);
      }
      pen.lineWidth = 1;
      pen.strokeStyle = rgba(env.brand, env.dark ? 0.2 : 0.17);
      pen.stroke(minor);
      pen.lineWidth = env.small ? 1 : 1.5;
      pen.strokeStyle = rgba(env.brand, env.dark ? 0.34 : 0.3);
      pen.stroke(major);
    },
  };
}

/* Hexagons: a honeycomb where the odd cell glows. */
function hexagons(env) {
  let [comb, cells, glows] = [null, [], []];
  const outline = (pen, [x, y], r) => {
    for (let i = 0; i < 6; i++) pen[i ? 'lineTo' : 'moveTo'](x + r * Math.sin((i * Math.PI) / 3), y + r * Math.cos((i * Math.PI) / 3));
    pen.closePath();
  };
  const radius = () => (env.small ? 11 : 34);
  const glow = (age = 0) => ({ cell: cells[Math.floor(Math.random() * cells.length)], age, life: between(6, 11) });
  return {
    size() {
      const r = radius();
      const [w, h] = [r * Math.sqrt(3), r * 1.5];
      cells = [];
      for (let j = 0; j * h < env.height + r; j++) for (let i = 0; i * w < env.width + w; i++) cells.push([(i + (j % 2) / 2) * w, j * h]);
      comb = sheet(env, (pen) => {
        pen.strokeStyle = rgba(env.ink, env.dark ? 0.085 : 0.075);
        pen.beginPath();
        for (const cell of cells) outline(pen, cell, r - (env.small ? 0.8 : 2));
        pen.stroke();
      });
      const wanted = env.small ? 5 : Math.min(26, Math.round((env.width * env.height) / 70000));
      glows = Array.from({ length: wanted }, () => glow(env.still ? 4 : between(0, 6)));
    },
    draw(seconds) {
      const { pen } = env;
      lay(env, comb);
      glows.forEach((g, i) => {
        g.age += seconds;
        // Two glows on one cell would add up, so the later one waits its turn elsewhere.
        if (g.age > g.life || glows.findIndex((o) => o.cell === g.cell) < i) glows[i] = glow();
        const { cell, age, life } = glows[i];
        const strength = smooth(clamp(Math.sin((Math.PI * age) / life)));
        pen.beginPath();
        outline(pen, cell, radius() - (env.small ? 0.8 : 2));
        pen.fillStyle = rgba(env.brand, strength * env.fill);
        pen.fill();
        pen.lineWidth = env.small ? 0.8 : 1.25;
        pen.strokeStyle = rgba(env.brand, strength * 0.4);
        pen.stroke();
      });
    },
  };
}

/* Street map: a town plan of pale roads, with a few parks. It doesn't move. */
function streets(env) {
  let picture = null;
  const paint = (canvas) => {
    const random = seeded(8);
    const scale = env.small ? 0.34 : 1;
    const reach = Math.hypot(env.width, env.height) / 2 / scale + 160;
    const [u, v] = [92, 64]; // a block
    const [across, down] = [Math.ceil(reach / u), Math.ceil(reach / v)];
    // One gentle bend for the whole town, so streets curve together and still meet.
    const bend = (x, y) => [x + 46 * Math.sin(y / 210) + 18 * Math.sin(x / 130 + y / 340), y + 40 * Math.sin(x / 270) + 14 * Math.sin(y / 120 - x / 300)];
    const roads = { wide: [], narrow: [] };
    const parks = [];
    const road = (x1, y1, x2, y2) => Array.from({ length: 7 }, (_, i) => bend(x1 + ((x2 - x1) * i) / 6, y1 + ((y2 - y1) * i) / 6));
    for (let i = -across; i <= across; i++) for (let j = -down; j <= down; j++) {
      const [x, y] = [i * u, j * v];
      const [mainUp, mainAcross] = [i % 5 === 0, j % 6 === 0];
      if (mainUp || random() < 0.5) roads[mainUp ? 'wide' : 'narrow'].push(road(x, y, x, y + v));
      if (mainAcross || random() < 0.72) roads[mainAcross ? 'wide' : 'narrow'].push(road(x, y, x + u, y));
      if (random() < 0.045) parks.push([...road(x + 9, y + 9, x + u - 9, y + 9), ...road(x + u - 9, y + v - 9, x + 9, y + v - 9)]);
    }
    const lines = (list) => { const path = new Path2D(); for (const points of list) points.forEach(([x, y], i) => path[i ? 'lineTo' : 'moveTo'](x, y)); return path; };
    const [wide, narrow] = [lines(roads.wide), lines(roads.narrow)];
    const place = (pen) => {
      pen.translate(env.width / 2, env.height / 2);
      pen.scale(scale, scale);
      pen.rotate(-0.24);
      pen.lineCap = pen.lineJoin = 'round';
    };
    const both = (pen, extra) => {
      pen.lineWidth = 6 + extra;
      pen.stroke(narrow);
      pen.lineWidth = 13 + extra;
      pen.stroke(wide);
    };
    // Kerbs: the roads drawn a little too wide, with the roads themselves then cut out.
    const kerbs = sheet(env, (pen) => {
      place(pen);
      pen.strokeStyle = rgba(env.ink, 1);
      both(pen, env.small ? 5 : 2.4);
      pen.globalCompositeOperation = 'destination-out';
      both(pen, 0);
    });
    const tarmac = sheet(env, (pen) => { place(pen); pen.strokeStyle = env.dark ? rgba(env.ink, 1) : 'white'; both(pen, 0); });
    const green = sheet(env, (pen) => { place(pen); pen.fillStyle = rgba(env.brand, 1); pen.fill(lines(parks)); });
    const onto = { ...env, pen: canvas };
    lay(onto, green, env.fill);
    lay(onto, tarmac, env.dark ? 0.045 : 0.85);
    lay(onto, kerbs, 0.12);
  };
  return { size() { picture = sheet(env, paint); }, draw() { lay(env, picture); } };
}

/* Paper grain: fine specks and a few short fibres over a slightly warm tint. It doesn't move. */
function paper(env) {
  const SIDE = 600;
  let tile = null;
  return {
    size() {
      const random = seeded(3);
      tile = document.createElement('canvas');
      tile.width = tile.height = SIDE;
      const pen = tile.getContext('2d');
      const specks = pen.createImageData(SIDE, SIDE);
      for (let i = 0; i < specks.data.length; i += 4) {
        const n = random() + random() - 1; // mostly faint, now and then stronger
        specks.data.fill(n > 0 ? 255 : 60, i, i + 3);
        specks.data[i + 3] = Math.abs(n) * (env.dark ? 16 : n > 0 ? 120 : 26);
      }
      pen.putImageData(specks, 0, 0);
      pen.lineWidth = 1;
      for (let i = 0; i < 90; i++) {
        const [x, y, a] = [between(12, SIDE - 12, random), between(12, SIDE - 12, random), random() * Math.PI * 2];
        pen.strokeStyle = rgba(env.ink, between(0.02, 0.05, random));
        pen.beginPath();
        pen.moveTo(x, y);
        pen.quadraticCurveTo(x + 6 * Math.cos(a), y + 6 * Math.sin(a), x + 10 * Math.cos(a + 0.6), y + 10 * Math.sin(a + 0.6));
        pen.stroke();
      }
    },
    draw() {
      const { pen, width, height, sharp } = env;
      pen.fillStyle = rgba(env.warm, env.fill);
      pen.fillRect(0, 0, width, height);
      pen.save();
      pen.scale(1 / sharp, 1 / sharp); // one speck for each dot on the screen
      pen.fillStyle = pen.createPattern(tile, 'repeat');
      pen.fillRect(0, 0, width * sharp, height * sharp);
      pen.restore();
    },
  };
}

export const SCENES = { data, skyline, blueprint, aurora, contours, hexagons, streets, paper };
