// Low-overhead procedural 3D featureless head-and-shoulders renderer for MaestroVoiceModal.
// Renders an analytic SDF bust onto a small canvas (84×48) with zero WebGL or third-party 3D
// dependencies, throttled to ~22 fps and paused when hidden or prefers-reduced-motion.
import { useEffect, useRef } from 'react';

const W = 84;
const H = 48;
const FRAME_MS = 45; // ~22 fps — smooth behind heavy frost with very low CPU/GPU overhead

function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function sdEllipsoid(x, y, z, rx, ry, rz) {
  const kx = x / rx;
  const ky = y / ry;
  const kz = z / rz;
  const k0 = Math.sqrt(kx * kx + ky * ky + kz * kz);
  if (k0 < 1e-5) return -Math.min(rx, ry, rz);
  const k1x = x / (rx * rx);
  const k1y = y / (ry * ry);
  const k1z = z / (rz * rz);
  const k1 = Math.sqrt(k1x * k1x + k1y * k1y + k1z * k1z);
  return (k0 * (k0 - 1)) / Math.max(k1, 1e-5);
}

function sdNeck(x, y, z, y0, y1, cz, r) {
  const cy = y < y0 ? y0 : y > y1 ? y1 : y;
  const dz = z - cz;
  return Math.sqrt(x * x + (y - cy) * (y - cy) + dz * dz) - r;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Natural gaze picker: mostly calm front/three-quarter poses, occasionally turns clearly left/right and back.
function pickNextGaze(nowMs, mode, prevYaw) {
  if (mode === 'thinking') {
    const side = Math.random() < 0.5 ? -1 : 1;
    return {
      yaw: side * (0.48 + Math.random() * 0.34),
      pitch: 0.08 + Math.random() * 0.08,
      roll: -side * (0.03 + Math.random() * 0.03),
      until: nowMs + 2400 + Math.random() * 1800,
    };
  }
  if (mode === 'listening' || mode === 'speaking') {
    return {
      yaw: (Math.random() - 0.5) * 0.36,
      pitch: (Math.random() - 0.5) * 0.08 - 0.02,
      roll: (Math.random() - 0.5) * 0.04,
      until: nowMs + 2600 + Math.random() * 2000,
    };
  }
  // Idle: if turned away, usually drift back toward a calm front/three-quarter angle.
  const wasAside = Math.abs(prevYaw) > 0.38;
  const glance = !wasAside && Math.random() < 0.6;
  if (glance) {
    const dir = Math.random() < 0.5 ? -1 : 1;
    return {
      yaw: dir * (0.55 + Math.random() * 0.48),
      pitch: (Math.random() - 0.45) * 0.16,
      roll: -dir * (0.02 + Math.random() * 0.04),
      until: nowMs + 2200 + Math.random() * 1900,
    };
  }
  return {
    yaw: (Math.random() - 0.42) * 0.38,
    pitch: (Math.random() - 0.5) * 0.09,
    roll: (Math.random() - 0.5) * 0.03,
    until: nowMs + 3400 + Math.random() * 3000,
  };
}

function renderBust(img, state) {
  const data = img.data;
  const { yaw, pitch, roll, bodyX, bodyYaw, breathY, lift } = state;

  const cosY = Math.cos(-yaw);
  const sinY = Math.sin(-yaw);
  const cosP = Math.cos(-pitch);
  const sinP = Math.sin(-pitch);
  const cosR = Math.cos(-roll);
  const sinR = Math.sin(-roll);
  const bCosY = Math.cos(-bodyYaw);
  const bSinY = Math.sin(-bodyYaw);

  const pivotY = -0.22 + breathY * 0.72;
  const pivotX = bodyX;
  const camZ = 2.48;
  const camY = 0.02;
  const aspect = W / H;

  // Strong cool-grey key light (top-right-front) and soft left fill matching public/icon.svg.
  const klx = 0.64;
  const kly = 0.56;
  const klz = 0.52;
  const flx = -0.82;
  const fly = 0.15;
  const flz = 0.55;

  const sceneDist = (px, py, pz) => {
    const tx0 = px - bodyX;
    const ty = py + 0.86 - breathY;
    const tz0 = pz + 0.06;
    const tx = tx0 * bCosY + tz0 * bSinY;
    const tz = -tx0 * bSinY + tz0 * bCosY;

    // Broad sculpted shoulders curving smoothly into the neck.
    const shoulders = sdEllipsoid(tx, ty, tz, 1.02, 0.44, 0.40);
    const neck = sdNeck(tx, py - breathY * 0.35, pz, -0.74, -0.14, -0.04, 0.195);
    const baseBody = smin(shoulders, neck, 0.24);

    // Head pivoted around neck base (yaw -> pitch -> roll).
    const hx0 = px - pivotX;
    const hy0 = py - pivotY;
    const hz0 = pz;
    const hx1 = hx0 * cosY + hz0 * sinY;
    const hz1 = -hx0 * sinY + hz0 * cosY;
    const hy2 = hy0 * cosP - hz1 * sinP;
    const hz2 = hy0 * sinP + hz1 * cosP;
    const hx = hx1 * cosR - hy2 * sinR;
    const hy = hx1 * sinR + hy2 * cosR;
    const hz = hz2;

    // Sculpted featureless human cranium, jaw, chin and subtle nose-plane contour.
    const cranium = sdEllipsoid(hx, hy - 0.38, hz + 0.09, 0.355, 0.44, 0.435);
    const jaw = sdEllipsoid(hx, hy - 0.12, hz - 0.105, 0.245, 0.265, 0.30);
    const chin = sdEllipsoid(hx, hy + 0.03, hz - 0.27, 0.125, 0.115, 0.175);
    const nosePlane = sdEllipsoid(hx, hy - 0.25, hz - 0.34, 0.065, 0.155, 0.12);
    const head = smin(smin(cranium, jaw, 0.15), smin(chin, nosePlane, 0.10), 0.11);

    return smin(baseBody, head, 0.15);
  };

  let idx = 0;
  for (let pyIdx = 0; pyIdx < H; pyIdx += 1) {
    const ny = 1 - (2 * (pyIdx + 0.5)) / H;
    for (let pxIdx = 0; pxIdx < W; pxIdx += 1) {
      const nx = ((2 * (pxIdx + 0.5)) / W - 1) * aspect;

      // Skip outer dark margins where the bust never reaches.
      if (Math.abs(nx) > 1.15 && ny > -0.15) {
        const dist2 = nx * nx * 0.32 + ny * ny * 0.5;
        const haze = Math.max(0, 1 - dist2 * 0.42) * 38;
        data[idx] = 16 + haze;
        data[idx + 1] = 16 + haze;
        data[idx + 2] = 18 + haze;
        data[idx + 3] = 255;
        idx += 4;
        continue;
      }

      const rdx0 = nx * 0.42;
      const rdy0 = ny * 0.42;
      const rdz0 = -1;
      const rLen = Math.sqrt(rdx0 * rdx0 + rdy0 * rdy0 + rdz0 * rdz0);
      const rdx = rdx0 / rLen;
      const rdy = rdy0 / rLen;
      const rdz = rdz0 / rLen;

      let t = 1.15;
      let hit = false;
      let hx = 0;
      let hy = 0;
      let hz = 0;
      for (let s = 0; s < 13; s += 1) {
        hx = rdx * t;
        hy = camY + rdy * t;
        hz = camZ + rdz * t;
        const d = sceneDist(hx, hy, hz);
        if (d < 0.012) {
          hit = true;
          break;
        }
        t += d;
        if (t > 3.7) break;
      }

      if (!hit) {
        // Frosted charcoal-slate studio backdrop with subtle soft radial light matching the mockup.
        const dist2 = nx * nx * 0.32 + ny * ny * 0.5;
        const haze = Math.max(0, 1 - dist2 * 0.42) * 44;
        data[idx] = 16 + haze;
        data[idx + 1] = 16 + haze;
        data[idx + 2] = 18 + haze;
        data[idx + 3] = 255;
        idx += 4;
        continue;
      }

      // Fast 4-sample tetrahedron normal.
      const e = 0.018;
      const d1 = sceneDist(hx + e, hy - e, hz - e);
      const d2 = sceneDist(hx - e, hy - e, hz + e);
      const d3 = sceneDist(hx - e, hy + e, hz - e);
      const d4 = sceneDist(hx + e, hy + e, hz + e);
      const gnx = d1 - d2 - d3 + d4;
      const gny = -d1 - d2 + d3 + d4;
      const gnz = -d1 + d2 - d3 + d4;
      const gLen = Math.sqrt(gnx * gnx + gny * gny + gnz * gnz) || 1;
      const sx = gnx / gLen;
      const sy = gny / gLen;
      const sz = gnz / gLen;

      const key = Math.max(0, sx * klx + sy * kly + sz * klz);
      const fill = Math.max(0, sx * flx + sy * fly + sz * flz);
      const ndotv = Math.max(0, -(sx * rdx + sy * rdy + sz * rdz));
      const rim = Math.pow(1 - ndotv, 2.0) * (0.45 + 0.55 * Math.max(0, sy + 0.2));
      const hemi = 0.5 + 0.5 * sy;

      // Stronger sculpted contrast matching public/icon.svg (#4A4A50 shadow -> #C9C9CE mid -> #FFFFFF highlight).
      let lum =
        0.10 * hemi +
        0.72 * Math.pow(key, 1.15) +
        0.18 * fill +
        0.62 * rim +
        lift * (0.35 + 0.65 * key);

      const bottomFade = clamp((hy + 1.02) / 0.42, 0.42, 1);
      lum = clamp(lum * bottomFade, 0.06, 1);

      const base = lum * 246;
      data[idx] = clamp(Math.round(base), 14, 255);
      data[idx + 1] = clamp(Math.round(base), 14, 255);
      data[idx + 2] = clamp(Math.round(base + lum * 6), 16, 255);
      data[idx + 3] = 255;
      idx += 4;
    }
  }
}

export default function MaestroPresenceCanvas({ mode = 'idle', energy = 0 }) {
  const canvasRef = useRef(null);
  const modeRef = useRef(mode);
  const energyRef = useRef(energy);
  modeRef.current = mode;
  energyRef.current = energy;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return undefined;

    const img = ctx.createImageData(W, H);
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const drawStatic = () => {
      renderBust(img, { yaw: 0.44, pitch: -0.02, roll: -0.02, bodyX: 0, bodyYaw: 0.08, breathY: 0, lift: 0.06 });
      ctx.putImageData(img, 0, 0);
    };

    if (reducedMotion) {
      drawStatic();
      return undefined;
    }

    let rafId = null;
    let lastDraw = 0;
    let prevTime = performance.now();
    let prevMode = modeRef.current;
    let gaze = { yaw: 0.44, pitch: -0.02, roll: -0.02, until: prevTime + 3000 };

    let yaw = 0.44;
    let pitch = -0.02;
    let roll = -0.02;
    let lift = 0.06;

    const tick = (now) => {
      if (document.visibilityState === 'hidden') {
        rafId = null;
        return;
      }
      if (now - lastDraw >= FRAME_MS) {
        const dt = Math.min(0.12, Math.max(0.008, (now - prevTime) / 1000));
        prevTime = now;
        lastDraw = now;

        const m = modeRef.current;
        if (m !== prevMode || now >= gaze.until) {
          prevMode = m;
          gaze = pickNextGaze(now, m, yaw);
        }

        const sec = now * 0.001;
        const breathY = Math.sin(sec * 1.18) * 0.022;
        const bodyX = Math.sin(sec * 0.43) * 0.03 + Math.sin(sec * 0.21) * 0.015;
        const bodyYaw = Math.sin(sec * 0.37) * 0.05;
        const swayYaw = Math.sin(sec * 0.62) * 0.04;
        const swayPitch = Math.sin(sec * 1.18 + 0.4) * 0.016 + (m === 'speaking' ? energyRef.current * 0.05 : 0);

        const ease = 1 - Math.exp(-dt * (m === 'idle' ? 1.55 : 2.35));
        yaw += (gaze.yaw + swayYaw - yaw) * ease;
        pitch += (gaze.pitch + swayPitch - pitch) * ease;
        roll += (gaze.roll - roll) * ease;

        const targetLift =
          m === 'speaking'
            ? 0.12 + energyRef.current * 0.18
            : m === 'listening'
              ? 0.10 + energyRef.current * 0.12
              : m === 'thinking'
                ? 0.08
                : 0.05;
        lift += (targetLift - lift) * (1 - Math.exp(-dt * 4));

        renderBust(img, { yaw, pitch, roll, bodyX, bodyYaw, breathY, lift });
        ctx.putImageData(img, 0, 0);
      }
      rafId = requestAnimationFrame(tick);
    };

    const start = () => {
      if (rafId != null || document.visibilityState === 'hidden') return;
      prevTime = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (rafId != null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else {
        start();
      }
    };

    drawStatic();
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId != null) cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      width={W}
      height={H}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover"
      style={{ filter: 'blur(7px) saturate(0)' }}
    />
  );
}
