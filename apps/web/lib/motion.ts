/**
 * Product "motion" view settings (Admin → Settings → Product Motion) and the
 * CSS keyframes they produce. Everything here is pure, so the keyframes are
 * part of the server-rendered HTML and the motion starts at first paint.
 */

export type Speedup = 'none' | 'gentle' | 'moderate' | 'strong' | 'dramatic';
export const SPEEDUPS: Speedup[] = ['none', 'gentle', 'moderate', 'strong', 'dramatic'];

export interface MotionSettings {
  enabled: boolean;
  /** How far each photo zooms in, as % of its size (10–60). */
  zoomPct: number;
  /** Seconds each photo is the main one (3–8). */
  seconds: number;
  /** How much the zoom speeds up as it gets close to the fabric. */
  speedup: Speedup;
  /** Single photo: seconds it stays still at its closest and widest points (0–5). */
  singleHoldSec: number;
}

export const MOTION_DEFAULTS: MotionSettings = {
  enabled: true,
  zoomPct: 25,
  seconds: 4.5,
  speedup: 'gentle',
  singleHoldSec: 2,
};

export const MOTION_LIMITS = {
  zoomPct: { min: 10, max: 60 },
  seconds: { min: 3, max: 8 },
  singleHoldSec: { min: 0, max: 5 },
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Reads the motion_* public settings, falling back to defaults for anything missing or out of range. */
export function parseMotionSettings(s: Record<string, unknown> | null | undefined): MotionSettings {
  const num = (v: unknown, fallback: number) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : fallback;
  };
  const enabled = s?.motion_enabled;
  // 'subtle' and 'strong' were the two levels before there were five.
  const raw = s?.motion_speedup === 'subtle' ? 'gentle' : s?.motion_speedup;
  const speedup = SPEEDUPS.find(v => v === raw);
  return {
    enabled: enabled === undefined || enabled === null ? MOTION_DEFAULTS.enabled : enabled === true || enabled === 'true',
    zoomPct: clamp(num(s?.motion_zoom_pct, MOTION_DEFAULTS.zoomPct), MOTION_LIMITS.zoomPct.min, MOTION_LIMITS.zoomPct.max),
    seconds: clamp(num(s?.motion_seconds, MOTION_DEFAULTS.seconds), MOTION_LIMITS.seconds.min, MOTION_LIMITS.seconds.max),
    speedup: speedup ?? MOTION_DEFAULTS.speedup,
    singleHoldSec: clamp(num(s?.motion_single_hold, MOTION_DEFAULTS.singleHoldSec),
      MOTION_LIMITS.singleHoldSec.min, MOTION_LIMITS.singleHoldSec.max),
  };
}

// ── Easing ───────────────────────────────────────────────────────────────────

type Bezier = [number, number, number, number];

/**
 * Several photos: each push-in accelerates toward the full zoom depth. With
 * control points at x 0.3 and 0.7, start speed is y1/0.3 and end speed
 * (1 − y2)/0.3. Measured end vs start: none 1×, gentle ~2×, moderate ~3.5×,
 * strong ~6×, dramatic ~12×.
 */
const ACCELERATE: Record<Speedup, Bezier> = {
  none:     [0, 0, 1, 1],
  gentle:   [0.3, 0.21,  0.7, 0.55],
  moderate: [0.3, 0.15,  0.7, 0.40],
  strong:   [0.3, 0.105, 0.7, 0.25],
  dramatic: [0.3, 0.06,  0.7, 0.13],
};

/**
 * A single photo zooms in and back out, so the push-in must come to rest at
 * the closest point: its speed peaks late (close to the fabric), then stops.
 */
const PUSH_IN_TO_REST: Record<Speedup, Bezier> = {
  none:     [0.42, 0, 0.58, 1],
  gentle:   [0.52, 0, 0.72, 1],
  moderate: [0.62, 0, 0.80, 1],
  strong:   [0.70, 0, 0.86, 1],
  dramatic: [0.78, 0, 0.92, 1],
};

/** Progress (0–1) at time fraction x (0–1) of a CSS cubic-bezier. */
function bezierAt([x1, y1, x2, y2]: Bezier, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  let lo = 0, hi = 1, t = x;
  for (let i = 0; i < 30; i++) {       // bisection: monotonic in t for valid CSS curves
    const v = sx(t);
    if (Math.abs(v - x) < 1e-5) break;
    if (v < x) lo = t; else hi = t;
    t = (lo + hi) / 2;
  }
  return ((ay * t + by) * t + cy) * t;
}

const bezierCss = (b: Bezier) => `cubic-bezier(${b.join(',')})`;

// ── Camera moves ─────────────────────────────────────────────────────────────

/** Start scale; the zoom adds zoomPct on top of it. */
const BASE_SCALE = 1.04;

/** Drift directions used in turn, so consecutive photos never move alike. */
const DRIFTS: Array<[number, number]> = [
  [0, 1],        // toward the bottom (the border, on most product shots)
  [1, 0],        // right
  [-0.7, -0.7],  // up-left
  [-0.7, 0.7],   // down-left
];

interface Pose { s: number; x: number; y: number }

/**
 * Push-in i: from BASE_SCALE, centred, to BASE_SCALE + zoom, drifted. The drift
 * (translate %, applied before scale) stays within half of what the scale
 * allows at the end, so no edge is ever revealed along the way.
 */
function moveFor(i: number, zoomPct: number): [Pose, Pose] {
  const s1 = BASE_SCALE + zoomPct / 100;
  const room = 50 * (s1 - 1) / s1;          // max |translate %| at scale s1
  const [dx, dy] = DRIFTS[i % DRIFTS.length];
  return [{ s: BASE_SCALE, x: 0, y: 0 }, { s: s1, x: dx * room * 0.5, y: dy * room * 0.5 }];
}

const lerp = (a: Pose, b: Pose, k: number): Pose =>
  ({ s: a.s + (b.s - a.s) * k, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
const tf = (p: Pose) => `scale(${p.s.toFixed(4)}) translate(${p.x.toFixed(3)}%,${p.y.toFixed(3)}%)`;

// ── Keyframes ────────────────────────────────────────────────────────────────

/** Points per move: the eased curve is sampled, with linear steps between. */
const SAMPLES = 24;

export interface MotionPlan {
  /** CSS for the motion view; class names below refer to it. */
  css: string;
  /** Class for photo i's opacity wrapper ('' for the bottom photo). */
  fadeClass: (i: number) => string;
  /** Class for photo i's transform layer. */
  moveClass: (i: number) => string;
}

/**
 * Keyframes for n photos over one cycle of n slots. Photo i (i ≥ 1) fades in
 * over [i·slot − fade, i·slot] on top of the one before; the last photo fades
 * out over the final `fade` to reveal photo 0, which never changes opacity;
 * the photos between are dropped instantly while the last one covers them.
 * Each photo's push-in runs from the start of its fade-in until it is covered:
 * eased up to the full zoom depth as it starts fading out, then at its final
 * speed. One photo instead zooms in (to rest), holds, zooms back out and
 * holds, on repeat.
 */
export function motionPlan(n: number, m: MotionSettings): MotionPlan {
  const id = `kbm${n}z${Math.round(m.zoomPct)}s${Math.round(m.seconds * 10)}${m.speedup}` +
    (n === 1 ? `h${Math.round(m.singleHoldSec * 10)}` : '');
  const reduced = `@media (prefers-reduced-motion: reduce){[class*="${id}-t"]{animation:none!important}}`;

  if (n === 1) {
    const [from, to] = moveFor(0, m.zoomPct);
    // Zoom in (to rest), hold, zoom back out, hold; on repeat.
    const inMs = m.seconds * 1500, outMs = m.seconds * 1000, hold = m.singleHoldSec * 1000;
    const T = inMs + hold + outMs + hold;
    const p = (ms: number) => `${((ms / T) * 100).toFixed(3)}%`;
    const css =
      `@keyframes ${id}t0{` +
        `0%{transform:${tf(from)};animation-timing-function:${bezierCss(PUSH_IN_TO_REST[m.speedup])}}` +
        `${p(inMs)},${p(inMs + hold)}{transform:${tf(to)};animation-timing-function:cubic-bezier(0.42,0,0.58,1)}` +
        `${p(inMs + hold + outMs)},100%{transform:${tf(from)}}}` +
      `.${id}-t0{animation:${id}t0 ${Math.round(T)}ms infinite}` + reduced;
    return { css, fadeClass: () => '', moveClass: () => `${id}-t0` };
  }

  const slot = m.seconds * 1000;
  const fade = Math.min(1200, slot * 0.3);
  const T = n * slot;
  const run = slot + fade;                   // a push-in lasts its fade-in plus its slot
  const p = (ms: number) => `${((ms / T) * 100).toFixed(3)}%`;
  const ease = ACCELERATE[m.speedup];
  // The eased push-in reaches the full zoom depth as the photo starts to fade
  // out, so the close-up is seen. Through the fade it carries on from its final
  // speed, slowing smoothly to a stop as the photo disappears (no visible jolt,
  // and only a modest push past the depth: endSpeed·fade/2 of it).
  const endSpeed = (1 - bezierAt(ease, 1 - 1e-3)) / 1e-3;
  const progress = (u: number) => {
    if (u <= slot) return bezierAt(ease, u / slot);
    const d = u - slot;
    return 1 + (endSpeed / slot) * (d - (d * d) / (2 * fade));
  };
  // Sample points (ms into the move): along the eased curve, then the fade.
  const us = [
    ...Array.from({ length: SAMPLES + 1 }, (_, k) => (slot * k) / SAMPLES),
    ...Array.from({ length: 6 }, (_, k) => slot + (fade * (k + 1)) / 6),
  ];
  let out = '';

  for (let i = 0; i < n; i++) {
    const [from, to] = moveFor(i, m.zoomPct);
    const pose = (u: number) => lerp(from, to, progress(u));   // u: ms into the move
    const frames: Array<[number, Pose]> = [];

    if (i > 0) {
      const inStart = i * slot - fade;
      const inEnd   = i * slot;
      const opacity = i < n - 1
        ? `0%,${p(inStart)}{opacity:0}${p(inEnd)},${p((n - 1) * slot)}{opacity:1}${p((n - 1) * slot + 1)},100%{opacity:0}`
        : `0%,${p(inStart)}{opacity:0}${p(inEnd)},${p(T - fade)}{opacity:1}100%{opacity:0}`;
      out += `@keyframes ${id}o${i}{${opacity}}`;
      frames.push([0, from]);
      for (const u of us) frames.push([inStart + u, pose(u)]);
      if (inStart + run < T) frames.push([T, pose(run)]);
    } else {
      // Photo 0 is revealed at T − fade (end of the previous cycle) and moves
      // until photo 1 covers it at `slot`, so its move wraps across the cycle.
      for (const u of [...us, fade]) {
        const g = u < fade ? T - fade + u : u - fade;
        frames.push([g, pose(u)]);
      }
      frames.push([0, pose(fade)]);           // the wrap point, at both ends of the cycle
      frames.push([T, pose(fade)]);
    }

    frames.sort((a, b) => a[0] - b[0]);
    out += `@keyframes ${id}t${i}{` +
      frames.map(([ms, ps]) => `${p(ms)}{transform:${tf(ps)}}`).join('') + '}';
  }

  for (let i = 0; i < n; i++) {
    if (i > 0) out += `.${id}-o${i}{animation:${id}o${i} ${T}ms linear infinite;opacity:0}`;
    out += `.${id}-t${i}{animation:${id}t${i} ${T}ms linear infinite}`;
  }
  return {
    css: out + reduced,
    fadeClass: i => (i > 0 ? `${id}-o${i}` : ''),
    moveClass: i => `${id}-t${i}`,
  };
}
