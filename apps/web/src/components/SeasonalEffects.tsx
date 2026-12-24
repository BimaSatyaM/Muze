import { useEffect, useRef } from "react";
import { resolveActiveSeason, usePlayerStore, type ActiveSeason } from "../store/player.ts";

interface Particle {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  drawn: boolean;
  vy: number;
  vx: number;
  swayAmp: number;
  swayFreq: number;
  flutterFreq: number;
  phase: number;
  size: number;
  rot: number;
  vRot: number;
  alpha: number;
  spriteIdx: number;
}

const spriteCache = new Map<string, HTMLCanvasElement[]>();

function makeCanvas(size: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  return c;
}

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getWinterSprites(isLight: boolean): HTMLCanvasElement[] {
  const key = isLight ? "winter:light" : "winter:dark";
  const cached = spriteCache.get(key);
  if (cached) return cached;

  // Pre-stamp snow crystals once per theme mode and share across overlays
  const s0 = makeCanvas(40);
  const g0 = s0.getContext("2d")!;
  g0.translate(20, 20);
  g0.lineCap = "round";

  for (let pass = 0; pass < (isLight ? 2 : 1); pass++) {
    const isHalo = isLight && pass === 0;
    g0.strokeStyle = isHalo ? "rgba(11, 92, 133, 0.42)" : "rgba(240, 250, 255, 0.96)";
    g0.lineWidth = isHalo ? 3.1 : 1.45;
    for (let i = 0; i < 6; i++) {
      g0.save();
      g0.rotate((i * Math.PI) / 3);
      g0.beginPath();
      g0.moveTo(0, 0);
      g0.lineTo(0, -15);
      g0.moveTo(0, -6.5);
      g0.lineTo(-3.6, -9.8);
      g0.moveTo(0, -6.5);
      g0.lineTo(3.6, -9.8);
      g0.moveTo(0, -11);
      g0.lineTo(-2.7, -13.5);
      g0.moveTo(0, -11);
      g0.lineTo(2.7, -13.5);
      g0.stroke();
      g0.restore();
    }
  }

  const s1 = makeCanvas(32);
  const g1 = s1.getContext("2d")!;
  g1.translate(16, 16);
  g1.lineCap = "round";
  for (let pass = 0; pass < (isLight ? 2 : 1); pass++) {
    const isHalo = isLight && pass === 0;
    g1.strokeStyle = isHalo ? "rgba(11, 92, 133, 0.38)" : "rgba(232, 247, 255, 0.92)";
    g1.lineWidth = isHalo ? 2.8 : 1.3;
    for (let i = 0; i < 6; i++) {
      g1.save();
      g1.rotate((i * Math.PI) / 3);
      g1.beginPath();
      g1.moveTo(0, 0);
      g1.lineTo(0, -11.5);
      g1.moveTo(0, -7.5);
      g1.lineTo(-2.5, -9.6);
      g1.moveTo(0, -7.5);
      g1.lineTo(2.5, -9.6);
      g1.stroke();
      g1.restore();
    }
  }

  const s2 = makeCanvas(24);
  const g2 = s2.getContext("2d")!;
  const rad = g2.createRadialGradient(12, 12, 0.5, 12, 12, 10);
  if (isLight) {
    rad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
    rad.addColorStop(0.5, "rgba(125, 211, 252, 0.55)");
    rad.addColorStop(1, "rgba(11, 92, 133, 0)");
  } else {
    rad.addColorStop(0, "rgba(240, 250, 255, 0.9)");
    rad.addColorStop(0.45, "rgba(186, 230, 253, 0.42)");
    rad.addColorStop(1, "rgba(186, 230, 253, 0)");
  }
  g2.fillStyle = rad;
  g2.beginPath();
  g2.arc(12, 12, 10, 0, Math.PI * 2);
  g2.fill();

  const built = [s0, s1, s2];
  spriteCache.set(key, built);
  return built;
}

function createMapleSprite(
  topColor: string,
  midColor: string,
  baseColor: string,
  veinColor: string,
  stemColor: string,
): HTMLCanvasElement {
  const c = makeCanvas(48);
  const g = c.getContext("2d")!;
  g.translate(24, 24);
  g.lineJoin = "round";
  g.lineCap = "round";

  g.strokeStyle = stemColor;
  g.lineWidth = 1.45;
  g.beginPath();
  g.moveTo(0, 8.5);
  g.quadraticCurveTo(0.8, 13.5, 2.2, 17.5);
  g.stroke();

  const grad = g.createLinearGradient(-12, -16, 12, 11);
  grad.addColorStop(0, topColor);
  grad.addColorStop(0.52, midColor);
  grad.addColorStop(1, baseColor);

  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(0, 9.2);
  g.lineTo(4.2, 10.6);
  g.lineTo(10.8, 8.2);
  g.lineTo(7.4, 4.4);
  g.lineTo(15.2, 1.2);
  g.lineTo(11.8, -2.2);
  g.lineTo(14.8, -6.2);
  g.lineTo(8.2, -5.8);
  g.lineTo(9.8, -11.4);
  g.lineTo(4.6, -9.6);
  g.lineTo(0, -16.8);
  g.lineTo(-4.6, -9.6);
  g.lineTo(-9.8, -11.4);
  g.lineTo(-8.2, -5.8);
  g.lineTo(-14.8, -6.2);
  g.lineTo(-11.8, -2.2);
  g.lineTo(-15.2, 1.2);
  g.lineTo(-7.4, 4.4);
  g.lineTo(-10.8, 8.2);
  g.lineTo(-4.2, 10.6);
  g.closePath();
  g.fill();

  g.strokeStyle = veinColor;
  g.lineWidth = 0.9;
  g.beginPath();
  g.moveTo(0, 8.8);
  g.lineTo(0, -13.2);
  g.moveTo(0, 5.2);
  g.lineTo(11.4, -3.6);
  g.moveTo(0, 5.2);
  g.lineTo(-11.4, -3.6);
  g.moveTo(0, 7.2);
  g.lineTo(7.8, 7.2);
  g.moveTo(0, 7.2);
  g.lineTo(-7.8, 7.2);
  g.stroke();

  return c;
}

function createCanopyLeafSprite(
  topColor: string,
  baseColor: string,
  veinColor: string,
  stemColor: string,
): HTMLCanvasElement {
  const c = makeCanvas(44);
  const g = c.getContext("2d")!;
  g.translate(22, 22);
  g.lineCap = "round";
  g.lineJoin = "round";

  g.strokeStyle = stemColor;
  g.lineWidth = 1.4;
  g.beginPath();
  g.moveTo(0, 10.5);
  g.quadraticCurveTo(1.2, 14, 2.4, 16.8);
  g.stroke();

  const grad = g.createLinearGradient(-6, -15, 7, 11);
  grad.addColorStop(0, topColor);
  grad.addColorStop(1, baseColor);

  g.fillStyle = grad;
  g.beginPath();
  g.moveTo(0, 11.2);
  g.bezierCurveTo(9.8, 6.2, 9.2, -6.4, 0, -15.6);
  g.bezierCurveTo(-9.2, -6.4, -9.8, 6.2, 0, 11.2);
  g.closePath();
  g.fill();

  g.strokeStyle = veinColor;
  g.lineWidth = 0.85;
  g.beginPath();
  g.moveTo(0, 10.6);
  g.lineTo(0, -13);
  g.moveTo(0, 4);
  g.lineTo(4.6, 0.2);
  g.moveTo(0, 1.5);
  g.lineTo(-4.8, -2.4);
  g.moveTo(0, -3);
  g.lineTo(4.1, -6.4);
  g.moveTo(0, -5);
  g.lineTo(-3.6, -8.2);
  g.stroke();

  return c;
}

function getSummerSprites(isLight: boolean): HTMLCanvasElement[] {
  const key = isLight ? "summer:light" : "summer:dark";
  const cached = spriteCache.get(key);
  if (cached) return cached;

  const alpha = isLight ? 0.94 : 0.9;
  const freshMaple = createMapleSprite(
    `rgba(190, 242, 100, ${alpha})`,
    `rgba(132, 204, 22, ${alpha})`,
    `rgba(77, 124, 15, ${alpha})`,
    "rgba(236, 252, 203, 0.65)",
    "rgba(101, 163, 13, 0.85)",
  );
  const goldenMaple = createMapleSprite(
    `rgba(254, 240, 138, ${alpha})`,
    `rgba(245, 158, 11, ${alpha})`,
    `rgba(180, 83, 9, ${alpha})`,
    "rgba(254, 249, 195, 0.68)",
    "rgba(146, 64, 14, 0.85)",
  );
  const sunlitCoralMaple = createMapleSprite(
    `rgba(253, 186, 116, ${alpha})`,
    `rgba(234, 88, 12, ${alpha})`,
    `rgba(185, 28, 28, ${alpha})`,
    "rgba(254, 215, 170, 0.62)",
    "rgba(154, 52, 18, 0.85)",
  );
  const greenCanopy = createCanopyLeafSprite(
    `rgba(163, 230, 53, ${alpha})`,
    `rgba(63, 98, 18, ${alpha})`,
    "rgba(217, 249, 157, 0.6)",
    "rgba(77, 124, 15, 0.85)",
  );
  const built = [freshMaple, goldenMaple, sunlitCoralMaple, greenCanopy];
  spriteCache.set(key, built);
  return built;
}

function createParticles(season: Exclude<ActiveSeason, null>, width: number, height: number): Particle[] {
  const count = season === "winter" ? 36 : 24;
  const items: Particle[] = [];
  for (let i = 0; i < count; i++) {
    if (season === "winter") {
      const spriteIdx = i < 15 ? 0 : i < 26 ? 1 : 2;
      const size =
        spriteIdx === 0
          ? 13 + Math.random() * 9
          : spriteIdx === 1
            ? 10 + Math.random() * 7
            : 7 + Math.random() * 8;
      const x = Math.random() * width;
      const y = Math.random() * height;
      items.push({
        x,
        y,
        prevX: x,
        prevY: y,
        drawn: false,
        vy: 24 + Math.random() * 32,
        vx: -6 + Math.random() * 12,
        swayAmp: 12 + Math.random() * 20,
        swayFreq: 0.55 + Math.random() * 0.75,
        flutterFreq: 0,
        phase: Math.random() * Math.PI * 2,
        size,
        rot: Math.random() * Math.PI * 2,
        vRot: (-0.45 + Math.random() * 0.9) * (spriteIdx === 2 ? 0 : 1),
        alpha: spriteIdx === 2 ? 0.38 + Math.random() * 0.34 : 0.52 + Math.random() * 0.4,
        spriteIdx,
      });
    } else {
      const spriteIdx = i % 4;
      const x = Math.random() * width;
      const y = Math.random() * height;
      items.push({
        x,
        y,
        prevX: x,
        prevY: y,
        drawn: false,
        vy: 20 + Math.random() * 24,
        vx: 8 + Math.random() * 16,
        swayAmp: 24 + Math.random() * 28,
        swayFreq: 0.7 + Math.random() * 0.65,
        flutterFreq: 1.4 + Math.random() * 1.3,
        phase: Math.random() * Math.PI * 2,
        size: 16 + Math.random() * 11,
        rot: -0.5 + Math.random() * 1.0,
        vRot: -0.35 + Math.random() * 0.7,
        alpha: 0.68 + Math.random() * 0.28,
        spriteIdx,
      });
    }
  }
  return items;
}

// Inline Worker script: runs particle physics + dirty-rect clearing completely off the UI main thread
const SEASONAL_WORKER_CODE = `
let canvas = null;
let ctx = null;
let bitmaps = [];
let season = "winter";
let width = 1;
let height = 1;
let dpr = 1;
let particles = [];
let rafId = 0;
let paused = false;
let lastMs = 0;
let elapsedSec = 0;
const rAF = self.requestAnimationFrame
  ? (cb) => self.requestAnimationFrame(cb)
  : (cb) => self.setTimeout(() => cb(performance.now()), 16);
const cAF = self.cancelAnimationFrame
  ? (id) => self.cancelAnimationFrame(id)
  : (id) => self.clearTimeout(id);

function makeParticles(kind, w, h) {
  const count = kind === "winter" ? 36 : 24;
  const out = [];
  for (let i = 0; i < count; i++) {
    if (kind === "winter") {
      const spriteIdx = i < 15 ? 0 : i < 26 ? 1 : 2;
      const size = spriteIdx === 0 ? 13 + Math.random() * 9 : spriteIdx === 1 ? 10 + Math.random() * 7 : 7 + Math.random() * 8;
      const x = Math.random() * w;
      const y = Math.random() * h;
      out.push({
        x, y, prevX: x, prevY: y, drawn: false,
        vy: 24 + Math.random() * 32,
        vx: -6 + Math.random() * 12,
        swayAmp: 12 + Math.random() * 20,
        swayFreq: 0.55 + Math.random() * 0.75,
        flutterFreq: 0,
        phase: Math.random() * Math.PI * 2,
        size,
        rot: Math.random() * Math.PI * 2,
        vRot: (-0.45 + Math.random() * 0.9) * (spriteIdx === 2 ? 0 : 1),
        alpha: spriteIdx === 2 ? 0.38 + Math.random() * 0.34 : 0.52 + Math.random() * 0.4,
        spriteIdx
      });
    } else {
      const spriteIdx = i % 4;
      const x = Math.random() * w;
      const y = Math.random() * h;
      out.push({
        x, y, prevX: x, prevY: y, drawn: false,
        vy: 20 + Math.random() * 24,
        vx: 8 + Math.random() * 16,
        swayAmp: 24 + Math.random() * 28,
        swayFreq: 0.7 + Math.random() * 0.65,
        flutterFreq: 1.4 + Math.random() * 1.3,
        phase: Math.random() * Math.PI * 2,
        size: 16 + Math.random() * 11,
        rot: -0.5 + Math.random() * 1.0,
        vRot: -0.35 + Math.random() * 0.7,
        alpha: 0.68 + Math.random() * 0.28,
        spriteIdx
      });
    }
  }
  return out;
}

function tick(nowMs) {
  if (paused || !ctx) {
    rafId = 0;
    return;
  }
  const dt = Math.min(0.05, Math.max(0, (nowMs - lastMs) / 1000));
  lastMs = nowMs;
  elapsedSec += dt;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p.drawn) {
      const r = Math.ceil(p.size * 0.74) + 2;
      ctx.clearRect(p.prevX - r, p.prevY - r, r * 2, r * 2);
      p.drawn = false;
    }
  }

  const isSummer = season === "summer";
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    const arg = elapsedSec * p.swayFreq + p.phase;
    const swaySin = Math.sin(arg);
    const swayCos = Math.cos(arg);
    p.y += p.vy * dt;
    p.x += p.vx * dt + swayCos * p.swayAmp * dt;
    p.rot += p.vRot * dt;

    if (p.y > height + 26) {
      p.y = -24;
      p.x = Math.random() * width;
    }
    if (p.x < -30) p.x = width + 24;
    if (p.x > width + 30) p.x = -24;

    const sprite = bitmaps[p.spriteIdx];
    if (!sprite) continue;

    const ang = isSummer ? p.rot + swaySin * 0.42 : p.rot;
    const sx = isSummer ? 0.48 + 0.52 * Math.abs(Math.cos(elapsedSec * p.flutterFreq + p.phase)) : 1;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);

    ctx.globalAlpha = p.alpha;
    ctx.setTransform(
      dpr * cos * sx,
      dpr * sin * sx,
      -dpr * sin,
      dpr * cos,
      dpr * p.x,
      dpr * p.y
    );
    const half = p.size * 0.5;
    ctx.drawImage(sprite, -half, -half, p.size, p.size);
    p.prevX = p.x;
    p.prevY = p.y;
    p.drawn = true;
  }

  rafId = rAF(tick);
}

function startLoop() {
  if (rafId !== 0 || paused || !ctx) return;
  lastMs = performance.now();
  rafId = rAF(tick);
}

function closeBitmaps(list) {
  for (let i = 0; i < list.length; i++) {
    if (list[i] && typeof list[i].close === "function") list[i].close();
  }
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "init") {
    canvas = msg.canvas;
    ctx = canvas.getContext("2d", { alpha: true });
    width = msg.width;
    height = msg.height;
    dpr = msg.dpr;
    season = msg.season;
    bitmaps = msg.bitmaps || [];
    paused = Boolean(msg.paused);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    particles = makeParticles(season, width, height);
    startLoop();
  } else if (msg.type === "sprites") {
    const old = bitmaps;
    bitmaps = msg.bitmaps || [];
    closeBitmaps(old);
    if (msg.season !== season) {
      season = msg.season;
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
      }
      particles = makeParticles(season, width, height);
    }
    startLoop();
  } else if (msg.type === "resize") {
    width = msg.width;
    height = msg.height;
    dpr = msg.dpr;
    if (canvas) {
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
    }
    for (let i = 0; i < particles.length; i++) {
      particles[i].drawn = false;
    }
  } else if (msg.type === "pause") {
    paused = Boolean(msg.paused);
    if (paused && rafId !== 0) {
      cAF(rafId);
      rafId = 0;
    } else if (!paused) {
      startLoop();
    }
  }
};
`;

function drawFrostBranch(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  len: number,
  depth: number,
  alpha: number,
  isLight: boolean,
  rand: () => number,
) {
  if (depth <= 0 || len < 2.2) return;
  const ex = x + Math.cos(angle) * len;
  const ey = y + Math.sin(angle) * len;

  if (isLight) {
    ctx.strokeStyle = `rgba(14, 116, 168, ${alpha * 0.34})`;
    ctx.lineWidth = depth === 3 ? 1.7 : depth === 2 ? 1.25 : 0.9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(ex, ey);
    ctx.stroke();
  }

  ctx.strokeStyle = isLight
    ? `rgba(255, 255, 255, ${Math.min(0.98, alpha * 1.25)})`
    : `rgba(232, 247, 255, ${alpha})`;
  ctx.lineWidth = depth === 3 ? 0.95 : depth === 2 ? 0.68 : 0.45;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(ex, ey);
  ctx.stroke();

  const twigs = depth === 3 ? 3 : 2;
  for (let i = 1; i <= twigs; i++) {
    const t = 0.28 + (i / (twigs + 0.6)) * 0.62;
    const bx = x + (ex - x) * t;
    const by = y + (ey - y) * t;
    const spread = 0.5 + rand() * 0.26;
    const subLen = len * (0.42 + rand() * 0.18) * (1 - t * 0.28);
    drawFrostBranch(ctx, bx, by, angle + spread, subLen, depth - 1, alpha * 0.78, isLight, rand);
    drawFrostBranch(ctx, bx, by, angle - spread, subLen, depth - 1, alpha * 0.78, isLight, rand);
  }
}

function paintDockFrostPatches(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isLight: boolean,
) {
  ctx.clearRect(0, 0, w, h);
  if (w <= 0 || h <= 0) return;

  const rand = mulberry32(20261205);
  ctx.lineCap = "round";

  const addFrostMist = (cx: number, cy: number, rx: number, ry: number, strength: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    if (isLight) {
      g.addColorStop(0, `rgba(255, 255, 255, ${Math.min(0.95, strength * 1.45)})`);
      g.addColorStop(0.45, `rgba(148, 214, 248, ${strength * 0.95})`);
      g.addColorStop(1, "rgba(125, 211, 252, 0)");
    } else {
      g.addColorStop(0, `rgba(226, 244, 255, ${strength})`);
      g.addColorStop(0.48, `rgba(186, 230, 253, ${strength * 0.46})`);
      g.addColorStop(1, "rgba(186, 230, 253, 0)");
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  addFrostMist(w - 4, 4, 68, 28, isLight ? 0.44 : 0.28);
  addFrostMist(w - 4, h - 4, 64, 28, isLight ? 0.4 : 0.25);
  addFrostMist(w, h * 0.5, 22, 36, isLight ? 0.32 : 0.18);
  addFrostMist(4, h - 4, 58, 26, isLight ? 0.38 : 0.24);
  addFrostMist(6, 5, 52, 24, isLight ? 0.34 : 0.2);

  const edgePatches: Array<{ xFrac: number; top: boolean; rx: number; ry: number; s: number }> = [
    { xFrac: 0.14, top: true, rx: 56, ry: 11, s: 0.22 },
    { xFrac: 0.31, top: true, rx: 68, ry: 12, s: 0.24 },
    { xFrac: 0.53, top: true, rx: 74, ry: 11, s: 0.2 },
    { xFrac: 0.76, top: true, rx: 78, ry: 13, s: 0.25 },
    { xFrac: 0.21, top: false, rx: 62, ry: 11, s: 0.21 },
    { xFrac: 0.44, top: false, rx: 54, ry: 10, s: 0.17 },
    { xFrac: 0.67, top: false, rx: 72, ry: 12, s: 0.22 },
    { xFrac: 0.87, top: false, rx: 76, ry: 13, s: 0.25 },
  ];
  for (const p of edgePatches) {
    addFrostMist(w * p.xFrac, p.top ? 0 : h, p.rx, p.ry, isLight ? p.s * 1.45 : p.s);
  }

  const drawStriationCluster = (
    originX: number,
    originY: number,
    spreadX: number,
    spreadY: number,
    count: number,
  ) => {
    for (let i = 0; i < count; i++) {
      const sx = originX + (rand() - 0.5) * spreadX;
      const sy = originY + (rand() - 0.5) * spreadY;
      const len = 10 + rand() * 24;
      const ang = rand() * Math.PI * 2;
      const cx = sx + Math.cos(ang + 0.18) * (len * 0.5);
      const cy = sy + Math.sin(ang + 0.18) * (len * 0.5);
      const ex = sx + Math.cos(ang) * len;
      const ey = sy + Math.sin(ang) * len;
      const alpha = 0.08 + rand() * 0.22;

      if (isLight) {
        ctx.strokeStyle = `rgba(14, 116, 168, ${alpha * 0.45})`;
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(cx, cy, ex, ey);
        ctx.stroke();
      }

      ctx.strokeStyle = isLight
        ? `rgba(255, 255, 255, ${Math.min(0.95, alpha * 2.0)})`
        : `rgba(235, 248, 255, ${alpha})`;
      ctx.lineWidth = 0.45 + rand() * 0.4;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(cx, cy, ex, ey);
      ctx.stroke();
    }
  };

  drawStriationCluster(w - 14, 12, 36, 22, 18);
  drawStriationCluster(w - 14, h - 12, 36, 22, 16);
  drawStriationCluster(14, h - 12, 32, 20, 14);
  drawStriationCluster(14, 12, 30, 18, 10);

  const needles: Array<{ x: number; y: number; ang: number; len: number; alpha: number }> = [
    { x: w - 2, y: 6, ang: Math.PI * 0.88, len: 24, alpha: 0.42 },
    { x: w - 10, y: 1, ang: Math.PI * 0.74, len: 20, alpha: 0.36 },
    { x: w - 32, y: 0, ang: Math.PI * 0.62, len: 16, alpha: 0.28 },
    { x: w - 1, y: 20, ang: Math.PI * 0.96, len: 16, alpha: 0.32 },
    { x: w - 1, y: h - 18, ang: -Math.PI * 0.94, len: 16, alpha: 0.32 },
    { x: w - 5, y: h - 4, ang: -Math.PI * 0.8, len: 24, alpha: 0.38 },
    { x: w - 34, y: h, ang: -Math.PI * 0.64, len: 16, alpha: 0.28 },
    { x: 4, y: h - 5, ang: -Math.PI * 0.2, len: 22, alpha: 0.36 },
    { x: 22, y: h, ang: -Math.PI * 0.38, len: 15, alpha: 0.26 },
    { x: 5, y: 6, ang: Math.PI * 0.18, len: 18, alpha: 0.28 },
    { x: w * 0.15, y: 0, ang: Math.PI * 0.46, len: 12, alpha: 0.24 },
    { x: w * 0.32, y: 0, ang: Math.PI * 0.54, len: 13, alpha: 0.25 },
    { x: w * 0.76, y: 0, ang: Math.PI * 0.58, len: 14, alpha: 0.26 },
    { x: w * 0.22, y: h, ang: -Math.PI * 0.48, len: 12, alpha: 0.22 },
    { x: w * 0.68, y: h, ang: -Math.PI * 0.55, len: 13, alpha: 0.24 },
    { x: w * 0.88, y: h, ang: -Math.PI * 0.62, len: 14, alpha: 0.26 },
  ];
  for (const n of needles) {
    drawFrostBranch(ctx, n.x, n.y, n.ang, n.len, 3, n.alpha, isLight, rand);
  }

  const dustCount = Math.min(440, Math.max(220, Math.floor(w * 0.32)));
  for (let i = 0; i < dustCount; i++) {
    const zone = rand();
    let px = 0;
    let py = 0;
    if (zone < 0.3) {
      px = w - Math.pow(rand(), 2.3) * 58;
      py = rand() < 0.5 ? Math.pow(rand(), 1.5) * 28 : h - Math.pow(rand(), 1.5) * 28;
    } else if (zone < 0.48) {
      px = Math.pow(rand(), 2.3) * 50;
      py = rand() < 0.5 ? Math.pow(rand(), 1.5) * 24 : h - Math.pow(rand(), 1.5) * 24;
    } else if (zone < 0.74) {
      const patch = edgePatches[Math.floor(rand() * 4)]!;
      px = w * patch.xFrac + (rand() - 0.5) * patch.rx * 2.1;
      py = Math.pow(rand(), 2.0) * (patch.ry * 1.3);
    } else {
      const patch = edgePatches[4 + Math.floor(rand() * 4)]!;
      px = w * patch.xFrac + (rand() - 0.5) * patch.rx * 2.1;
      py = h - Math.pow(rand(), 2.0) * (patch.ry * 1.3);
    }

    const r = 0.45 + Math.pow(rand(), 2.2) * 1.25;
    const a = 0.16 + rand() * 0.64;
    if (isLight && i % 3 === 0) {
      ctx.fillStyle = `rgba(56, 152, 208, ${a * 0.55})`;
    } else {
      ctx.fillStyle = isLight
        ? `rgba(255, 255, 255, ${Math.min(0.98, a * 1.25)})`
        : `rgba(242, 250, 255, ${a})`;
    }
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  const clearZone = (cx: number, cy: number, rx: number, ry: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const cg = ctx.createRadialGradient(0, 0, 0.25, 0, 0, 1);
    cg.addColorStop(0, "rgba(0, 0, 0, 1)");
    cg.addColorStop(0.65, "rgba(0, 0, 0, 0.85)");
    cg.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  clearZone(w - 135, h * 0.5, 122, 24);
  clearZone(130, h * 0.5, 118, 28);
  ctx.restore();
}

function paintDockSummerPatches(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isLight: boolean,
) {
  ctx.clearRect(0, 0, w, h);
  if (w <= 0 || h <= 0) return;

  const rand = mulberry32(20260808);
  const leafSprites = getSummerSprites(isLight);
  ctx.lineCap = "round";

  const addCanopyAura = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    if (isLight) {
      g.addColorStop(0, `rgba(250, 204, 21, ${alpha * 1.4})`);
      g.addColorStop(0.55, `rgba(163, 230, 53, ${alpha * 0.55})`);
      g.addColorStop(1, "rgba(163, 230, 53, 0)");
    } else {
      g.addColorStop(0, `rgba(253, 224, 71, ${alpha})`);
      g.addColorStop(0.55, `rgba(190, 242, 100, ${alpha * 0.4})`);
      g.addColorStop(1, "rgba(190, 242, 100, 0)");
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  addCanopyAura(w * 0.322, 4, 66, 18, 0.11);
  addCanopyAura(w * 0.688, 4, 68, 18, 0.11);
  addCanopyAura(w * 0.236, h, 44, 10, 0.08);
  addCanopyAura(w * 0.752, h, 44, 10, 0.08);
  addCanopyAura(14, 8, 64, 28, 0.22);
  addCanopyAura(w - 18, h - 6, 82, 26, 0.24);
  addCanopyAura(w - 4, h * 0.62, 24, 28, 0.16);

  const bokehDots: Array<[number, number, number, number]> = [
    [w * 0.305, 9, 6.5, 0.12],
    [w * 0.34, 6, 5, 0.1],
    [w * 0.676, 8, 6, 0.12],
    [w * 0.708, 6, 5, 0.1],
    [18, 10, 6, 0.13],
    [w - 22, h - 10, 6.5, 0.13],
  ];
  for (const [bx, by, br, ba] of bokehDots) {
    ctx.fillStyle = isLight ? `rgba(245, 158, 11, ${ba * 1.35})` : `rgba(254, 240, 138, ${ba})`;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = isLight ? "rgba(120, 53, 15, 0.5)" : "rgba(217, 119, 6, 0.46)";
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(w * 0.275, -2);
  ctx.quadraticCurveTo(w * 0.325, 10, w * 0.375, 16);
  ctx.moveTo(w * 0.315, 5);
  ctx.quadraticCurveTo(w * 0.305, 14, w * 0.29, 20);
  ctx.moveTo(w * 0.735, -2);
  ctx.quadraticCurveTo(w * 0.69, 9, w * 0.64, 15);
  ctx.moveTo(w * 0.692, 5);
  ctx.quadraticCurveTo(w * 0.702, 13, w * 0.714, 19);
  ctx.moveTo(-2, 14);
  ctx.quadraticCurveTo(18, 6, 48, 4);
  ctx.moveTo(10, -2);
  ctx.quadraticCurveTo(14, 12, 8, 28);
  ctx.moveTo(w + 2, h - 14);
  ctx.quadraticCurveTo(w - 24, h - 6, w - 68, h - 3);
  ctx.moveTo(w - 8, h + 2);
  ctx.quadraticCurveTo(w - 12, h - 14, w - 5, h - 28);
  ctx.stroke();

  const stampLeaf = (x: number, y: number, size: number, rot: number, alpha: number, idx: number) => {
    const sprite = leafSprites[idx % leafSprites.length];
    if (!sprite) return;
    ctx.save();
    ctx.globalAlpha = isLight ? Math.min(0.95, alpha * 1.1) : alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    const half = size * 0.5;
    ctx.drawImage(sprite, -half, -half, size, size);
    ctx.restore();
  };

  const hangingLeaves: Array<[number, number, number, number, number, number]> = [
    [w * 0.292, 5, 17, 2.55, 0.84, 0],
    [w * 0.318, 11, 18.5, 2.85, 0.88, 1],
    [w * 0.346, 8, 15.5, -2.75, 0.8, 2],
    [w * 0.368, 14, 14.5, -2.4, 0.76, 3],
    [w * 0.294, 18, 13.5, 2.95, 0.7, 3],
    [w * 0.718, 5, 17.5, -2.55, 0.84, 1],
    [w * 0.692, 11, 18, -2.9, 0.88, 2],
    [w * 0.665, 8, 15.5, 2.7, 0.8, 0],
    [w * 0.646, 14, 14, 2.45, 0.74, 3],
    [w * 0.712, 17, 13, -2.95, 0.7, 0],
  ];
  for (const [lx, ly, sz, rot, al, sp] of hangingLeaves) {
    stampLeaf(lx, ly, sz, rot, al, sp);
  }

  const asymmetricCornerLeaves: Array<[number, number, number, number, number, number]> = [
    [8, 7, 18.5, 2.25, 0.84, 0],
    [22, 4.5, 16, 1.85, 0.78, 1],
    [38, 3.5, 13.5, 1.65, 0.68, 2],
    [6, 21, 14.5, 2.68, 0.72, 3],
    [w - 8, h - 7, 19, -0.88, 0.84, 2],
    [w - 24, h - 4.5, 16.5, -1.22, 0.78, 1],
    [w - 42, h - 3.5, 14.5, -1.38, 0.7, 0],
    [w - 58, h - 3, 12.5, -1.48, 0.62, 3],
    [w - 6, h - 22, 14, -0.45, 0.7, 3],
  ];
  for (const [lx, ly, sz, rot, al, sp] of asymmetricCornerLeaves) {
    stampLeaf(lx, ly, sz, rot, al, sp);
  }

  const fallenSillLeaves: Array<[number, number, number, number, number, number]> = [
    [w * 0.215, h - 4, 15, 1.25, 0.76, 1],
    [w * 0.236, h - 2.5, 13.5, -1.35, 0.7, 2],
    [w * 0.258, h - 3.5, 13, 1.48, 0.66, 0],
    [w * 0.732, h - 3.5, 15, -1.28, 0.76, 2],
    [w * 0.754, h - 2.5, 14, 1.38, 0.72, 1],
    [w * 0.772, h - 4, 12.5, -1.45, 0.66, 3],
  ];
  for (const [lx, ly, sz, rot, al, sp] of fallenSillLeaves) {
    stampLeaf(lx, ly, sz, rot, al, sp);
  }

  for (let i = 0; i < 52; i++) {
    let px = 0;
    let py = 0;
    if (i < 12) {
      px = Math.pow(rand(), 1.6) * 56;
      py = Math.pow(rand(), 1.6) * 28;
    } else if (i < 28) {
      px = w - Math.pow(rand(), 1.5) * 76;
      py = h - Math.pow(rand(), 1.6) * 26;
    } else if (i < 38) {
      px = w * 0.325 + (rand() - 0.5) * 78;
      py = 2 + Math.pow(rand(), 1.6) * 20;
    } else if (i < 48) {
      px = w * 0.685 + (rand() - 0.5) * 78;
      py = 2 + Math.pow(rand(), 1.6) * 20;
    } else {
      px = (i % 2 === 0 ? w * 0.236 : w * 0.752) + (rand() - 0.5) * 54;
      py = h - 2 - rand() * 8;
    }
    const r = 0.5 + rand() * 1.05;
    const a = 0.18 + rand() * 0.38;
    ctx.fillStyle =
      i % 2 === 0
        ? isLight
          ? `rgba(217, 119, 6, ${a * 0.85})`
          : `rgba(254, 240, 138, ${a})`
        : isLight
          ? `rgba(101, 163, 13, ${a * 0.75})`
          : `rgba(190, 242, 100, ${a * 0.85})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  const clearZone = (cx: number, cy: number, rx: number, ry: number) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const cg = ctx.createRadialGradient(0, 0, 0.25, 0, 0, 1);
    cg.addColorStop(0, "rgba(0, 0, 0, 1)");
    cg.addColorStop(0.65, "rgba(0, 0, 0, 0.85)");
    cg.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  clearZone(w - 132, h * 0.46, 118, 17);
  clearZone(168, h * 0.52, 96, 25);
  clearZone(w * 0.5, h * 0.72, w * 0.19, 18);
  ctx.restore();
}

function paintSummerTopCanopyBoughs(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isLight: boolean,
) {
  ctx.clearRect(0, 0, w, h);
  if (w <= 0 || h <= 0) return;

  const leafSprites = getSummerSprites(isLight);
  ctx.lineCap = "round";

  ctx.strokeStyle = isLight ? "rgba(120, 53, 15, 0.65)" : "rgba(180, 83, 9, 0.72)";
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.moveTo(w * 0.255, h - 1);
  ctx.quadraticCurveTo(w * 0.295, h - 9, w * 0.355, h - 3);
  ctx.moveTo(w * 0.655, h - 3);
  ctx.quadraticCurveTo(w * 0.705, h - 10, w * 0.752, h - 1);
  ctx.stroke();

  const stampLeaf = (x: number, y: number, size: number, rot: number, alpha: number, idx: number) => {
    const sprite = leafSprites[idx % leafSprites.length];
    if (!sprite) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    const half = size * 0.5;
    ctx.drawImage(sprite, -half, -half, size, size);
    ctx.restore();
  };

  const boughCrownLeaves: Array<[number, number, number, number, number, number]> = [
    [w * 0.272, h - 4, 15.5, -1.15, 0.92, 3],
    [w * 0.292, h - 7, 17.5, -0.55, 0.95, 0],
    [w * 0.314, h - 8, 18, 0.35, 0.96, 1],
    [w * 0.336, h - 6, 16, 0.95, 0.92, 2],
    [w * 0.354, h - 3.5, 14, 1.35, 0.88, 0],
    [w * 0.668, h - 4.5, 15, -1.2, 0.9, 0],
    [w * 0.688, h - 7.5, 17.5, -0.45, 0.95, 2],
    [w * 0.712, h - 8, 18, 0.42, 0.96, 1],
    [w * 0.734, h - 5.5, 15.5, 1.1, 0.92, 3],
  ];
  for (const [lx, ly, sz, rot, al, sp] of boughCrownLeaves) {
    stampLeaf(lx, ly, sz, rot, al, sp);
  }
}

function SummerTopCanopyRim({ isLight }: { isLight: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastW = -1;
    let lastH = -1;

    const render = (force = false) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const nextW = Math.max(1, Math.floor(rect.width * dpr));
      const nextH = Math.max(1, Math.floor(rect.height * dpr));
      if (!force && nextW === lastW && nextH === lastH) return;
      lastW = nextW;
      lastH = nextH;
      canvas.width = nextW;
      canvas.height = nextH;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintSummerTopCanopyBoughs(ctx, rect.width, rect.height, isLight);
    };

    const onResize = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        render(false);
      });
    };

    render(true);
    window.addEventListener("resize", onResize);
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, [isLight]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed right-4 bottom-[99px] left-4 z-[51] hidden h-[20px] select-none md:bottom-[103px] md:block"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}

export function DockSeasonalPatches({ season }: { season: Exclude<ActiveSeason, null> }) {
  const theme = usePlayerStore((s) => s.theme);
  const isLight = theme === "light";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastW = -1;
    let lastH = -1;

    const render = (force = false) => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const nextW = Math.max(1, Math.floor(rect.width * dpr));
      const nextH = Math.max(1, Math.floor(rect.height * dpr));
      if (!force && nextW === lastW && nextH === lastH) return;
      lastW = nextW;
      lastH = nextH;
      canvas.width = nextW;
      canvas.height = nextH;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (season === "winter") {
        paintDockFrostPatches(ctx, rect.width, rect.height, isLight);
      } else {
        paintDockSummerPatches(ctx, rect.width, rect.height, isLight);
      }
    };

    const onResize = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        render(false);
      });
    };

    render(true);
    window.addEventListener("resize", onResize);
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, [season, isLight]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 block h-full w-full select-none"
    />
  );
}

export function DockSeasonalRim() {
  const seasonalTheme = usePlayerStore((s) => s.seasonalTheme);
  const theme = usePlayerStore((s) => s.theme);
  const fullscreenLyricsOpen = usePlayerStore((s) => s.fullscreenLyricsOpen);
  const activeSeason = resolveActiveSeason(seasonalTheme);

  if (!activeSeason) return null;

  const isLight = theme === "light";

  if (activeSeason === "winter") {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed right-[20px] left-[20px] z-[51] h-[11px] select-none md:right-[28px] md:bottom-[103px] md:left-[28px] ${
          fullscreenLyricsOpen ? "hidden lg:block" : "bottom-[129px]"
        }`}
      >
        <svg
          viewBox="0 0 1200 12"
          preserveAspectRatio="none"
          className="block h-full w-full overflow-visible"
        >
          <path
            d="M0,12 C14,9.2 32,7.6 56,8.2 C82,8.9 104,6.4 134,6.9 C164,7.4 188,9.6 222,8.7 C254,7.8 282,5.0 318,5.6 C352,6.2 378,8.8 414,8.1 C448,7.4 476,4.2 512,4.8 C546,5.3 574,8.2 612,7.6 C648,7.0 678,4.6 716,5.2 C752,5.8 780,8.9 818,8.3 C856,7.7 886,4.8 924,5.4 C960,5.9 988,8.6 1024,7.8 C1058,7.0 1086,4.6 1120,5.5 C1150,6.3 1176,8.6 1200,12 Z"
            fill={isLight ? "rgba(176, 220, 248, 0.92)" : "rgba(165, 220, 250, 0.54)"}
          />
          <path
            d="M3,12 C18,9.7 36,8.3 58,8.8 C84,9.4 106,7.2 136,7.6 C166,8.0 190,10.0 224,9.2 C256,8.4 284,5.9 320,6.4 C354,6.9 380,9.3 416,8.7 C450,8.0 478,5.1 514,5.6 C548,6.1 576,8.7 614,8.2 C650,7.6 680,5.4 718,6.0 C754,6.5 782,9.4 820,8.8 C858,8.2 888,5.6 926,6.1 C962,6.6 990,9.1 1026,8.4 C1060,7.7 1088,5.5 1122,6.3 C1150,7.0 1175,9.1 1197,12 Z"
            fill={isLight ? "rgba(255, 255, 255, 0.98)" : "rgba(240, 250, 255, 0.94)"}
          />
        </svg>
      </div>
    );
  }

  return <SummerTopCanopyRim isLight={isLight} />;
}

interface WorkerBridge {
  updateConfig: (season: Exclude<ActiveSeason, null>, isLight: boolean) => void;
  dispose: () => void;
}

function mountFallbackEngine(
  canvas: HTMLCanvasElement,
  initialSeason: Exclude<ActiveSeason, null>,
  initialLight: boolean,
): WorkerBridge {
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) {
    return { updateConfig: () => {}, dispose: () => {} };
  }

  let currentSeason = initialSeason;
  let sprites = currentSeason === "winter" ? getWinterSprites(initialLight) : getSummerSprites(initialLight);
  let width = window.innerWidth;
  let height = window.innerHeight;
  let dpr = Math.min(2, window.devicePixelRatio || 1);
  let particles = createParticles(currentSeason, width, height);
  let rafId = 0;
  let resizeRaf = 0;
  let lastMs = performance.now();
  let elapsedSec = 0;

  const applySize = () => {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    for (const p of particles) p.drawn = false;
  };
  applySize();

  const tick = (nowMs: number) => {
    const dt = Math.min(0.05, Math.max(0, (nowMs - lastMs) / 1000));
    lastMs = nowMs;
    elapsedSec += dt;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    for (const p of particles) {
      if (p.drawn) {
        const r = Math.ceil(p.size * 0.74) + 2;
        ctx.clearRect(p.prevX - r, p.prevY - r, r * 2, r * 2);
        p.drawn = false;
      }
    }

    const isSummer = currentSeason === "summer";
    for (const p of particles) {
      const arg = elapsedSec * p.swayFreq + p.phase;
      const swaySin = Math.sin(arg);
      const swayCos = Math.cos(arg);
      p.y += p.vy * dt;
      p.x += p.vx * dt + swayCos * p.swayAmp * dt;
      p.rot += p.vRot * dt;

      if (p.y > height + 26) {
        p.y = -24;
        p.x = Math.random() * width;
      }
      if (p.x < -30) p.x = width + 24;
      if (p.x > width + 30) p.x = -24;

      const sprite = sprites[p.spriteIdx];
      if (!sprite) continue;

      const ang = isSummer ? p.rot + swaySin * 0.42 : p.rot;
      const sx = isSummer
        ? 0.48 + 0.52 * Math.abs(Math.cos(elapsedSec * p.flutterFreq + p.phase))
        : 1;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);

      ctx.globalAlpha = p.alpha;
      ctx.setTransform(
        dpr * cos * sx,
        dpr * sin * sx,
        -dpr * sin,
        dpr * cos,
        dpr * p.x,
        dpr * p.y,
      );
      const half = p.size * 0.5;
      ctx.drawImage(sprite, -half, -half, p.size, p.size);
      p.prevX = p.x;
      p.prevY = p.y;
      p.drawn = true;
    }

    rafId = window.requestAnimationFrame(tick);
  };

  const isWindowActive = () => !document.hidden && document.hasFocus();

  const start = () => {
    if (rafId !== 0 || !isWindowActive()) return;
    lastMs = performance.now();
    rafId = window.requestAnimationFrame(tick);
  };

  const stop = () => {
    if (rafId !== 0) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const syncActive = () => {
    if (isWindowActive()) start();
    else stop();
  };

  const onResize = () => {
    if (resizeRaf !== 0) return;
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = 0;
      applySize();
    });
  };

  start();
  window.addEventListener("resize", onResize);
  window.addEventListener("blur", syncActive);
  window.addEventListener("focus", syncActive);
  document.addEventListener("visibilitychange", syncActive);

  return {
    updateConfig: (nextSeason, nextLight) => {
      sprites = nextSeason === "winter" ? getWinterSprites(nextLight) : getSummerSprites(nextLight);
      if (nextSeason !== currentSeason) {
        currentSeason = nextSeason;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        particles = createParticles(currentSeason, width, height);
      }
    },
    dispose: () => {
      stop();
      if (resizeRaf !== 0) window.cancelAnimationFrame(resizeRaf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", syncActive);
      window.removeEventListener("focus", syncActive);
      document.removeEventListener("visibilitychange", syncActive);
    },
  };
}

export function SeasonalCanvasOverlay() {
  const seasonalTheme = usePlayerStore((s) => s.seasonalTheme);
  const theme = usePlayerStore((s) => s.theme);
  const reduceGlass = usePlayerStore((s) => s.reduceGlass);
  const immersiveFullscreenOpen = usePlayerStore((s) => s.immersiveFullscreenOpen);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const bridgeRef = useRef<WorkerBridge | null>(null);

  const activeSeason = resolveActiveSeason(seasonalTheme);
  const isLight = theme === "light";
  const shouldAnimate = Boolean(activeSeason) && !reduceGlass && !immersiveFullscreenOpen;

  const latestConfigRef = useRef({ activeSeason, isLight });
  latestConfigRef.current = { activeSeason, isLight };

  useEffect(() => {
    if (!shouldAnimate) return;
    const host = hostRef.current;
    const initialSeason = latestConfigRef.current.activeSeason;
    const initialLight = latestConfigRef.current.isLight;
    if (!host || !initialSeason) return;

    const canvas = document.createElement("canvas");
    canvas.className = "block h-full w-full";
    host.appendChild(canvas);

    const canTransfer =
      typeof canvas.transferControlToOffscreen === "function" &&
      typeof Worker !== "undefined" &&
      typeof createImageBitmap === "function";

    if (!canTransfer) {
      const fallback = mountFallbackEngine(canvas, initialSeason, initialLight);
      bridgeRef.current = fallback;
      return () => {
        bridgeRef.current = null;
        fallback.dispose();
        canvas.remove();
      };
    }

    let disposed = false;
    let resizeRaf = 0;
    const offscreen = canvas.transferControlToOffscreen();
    const blobUrl = URL.createObjectURL(
      new Blob([SEASONAL_WORKER_CODE], { type: "text/javascript" }),
    );
    const worker = new Worker(blobUrl);
    URL.revokeObjectURL(blobUrl);

    let initialized = false;
    const sendSprites = (season: Exclude<ActiveSeason, null>, light: boolean, isInit: boolean) => {
      const srcSprites = season === "winter" ? getWinterSprites(light) : getSummerSprites(light);
      void Promise.all(srcSprites.map((s) => createImageBitmap(s))).then((bitmaps) => {
        if (disposed) {
          for (const b of bitmaps) b.close();
          return;
        }
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (isInit) {
          initialized = true;
          worker.postMessage(
            {
              type: "init",
              canvas: offscreen,
              season,
              bitmaps,
              width: window.innerWidth,
              height: window.innerHeight,
              dpr,
              paused: document.hidden || !document.hasFocus(),
            },
            [offscreen, ...bitmaps],
          );
          const cur = latestConfigRef.current;
          if (cur.activeSeason && (cur.activeSeason !== season || cur.isLight !== light)) {
            sendSprites(cur.activeSeason, cur.isLight, false);
          }
        } else {
          worker.postMessage({ type: "sprites", season, bitmaps }, bitmaps);
        }
      });
    };

    sendSprites(initialSeason, initialLight, true);

    const onResize = () => {
      if (resizeRaf !== 0) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = 0;
        if (disposed || !initialized) return;
        worker.postMessage({
          type: "resize",
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: Math.min(2, window.devicePixelRatio || 1),
        });
      });
    };

    const syncWorkerPause = () => {
      if (disposed || !initialized) return;
      worker.postMessage({ type: "pause", paused: document.hidden || !document.hasFocus() });
    };

    window.addEventListener("resize", onResize);
    window.addEventListener("blur", syncWorkerPause);
    window.addEventListener("focus", syncWorkerPause);
    document.addEventListener("visibilitychange", syncWorkerPause);

    bridgeRef.current = {
      updateConfig: (nextSeason, nextLight) => {
        if (!disposed && initialized) {
          sendSprites(nextSeason, nextLight, false);
        }
      },
      dispose: () => {
        disposed = true;
        if (resizeRaf !== 0) window.cancelAnimationFrame(resizeRaf);
        window.removeEventListener("resize", onResize);
        window.removeEventListener("blur", syncWorkerPause);
        window.removeEventListener("focus", syncWorkerPause);
        document.removeEventListener("visibilitychange", syncWorkerPause);
        worker.terminate();
      },
    };

    return () => {
      const b = bridgeRef.current;
      bridgeRef.current = null;
      b?.dispose();
      canvas.remove();
    };
  }, [shouldAnimate]);

  useEffect(() => {
    if (!activeSeason || !bridgeRef.current) return;
    bridgeRef.current.updateConfig(activeSeason, isLight);
  }, [activeSeason, isLight]);

  if (!activeSeason || immersiveFullscreenOpen) return null;

  return (
    <div
      aria-hidden="true"
      style={{ contain: "strict" }}
      className="pointer-events-none fixed inset-0 z-[52] overflow-hidden select-none"
    >
      {activeSeason === "summer" && (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[340px]"
          style={{
            background: isLight
              ? "radial-gradient(ellipse 55% 68% at 22% -6%, rgba(254, 240, 138, 0.34) 0%, rgba(251, 191, 36, 0.12) 45%, transparent 76%)"
              : "radial-gradient(ellipse 55% 68% at 22% -6%, rgba(253, 224, 71, 0.14) 0%, rgba(245, 158, 11, 0.05) 45%, transparent 76%)",
          }}
        />
      )}
      {!reduceGlass && <div ref={hostRef} className="block h-full w-full" />}
    </div>
  );
}

export function SeasonalEffectsLayer() {
  return (
    <>
      <SeasonalCanvasOverlay />
      <DockSeasonalRim />
    </>
  );
}
