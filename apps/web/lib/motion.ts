/**
 * Product "motion" view settings (Admin → Settings → Product Motion) and the
 * CSS keyframes they produce. Everything here is pure, so the keyframes are
 * part of the server-rendered HTML and the motion starts at first paint.
 */

export type Speedup = 'none' | 'gentle' | 'moderate' | 'strong' | 'dramatic';
export const SPEEDUPS: Speedup[] = ['none', 'gentle', 'moderate', 'strong', 'dramatic'];

export interface MotionSettings {
  enabled: boolean;
  /** How far each photo zooms in, as % of its size (10–150). */
  zoomPct: number;
  /** Seconds each photo is the main one (2–12). */
  seconds: number;
  /** How much the zoom speeds up as it gets close to the fabric. */
  speedup: Speedup;
  /** Single photo: seconds it stays still at its closest and widest points (0–5). */
  singleHoldSec: number;
  /** Several photos: seconds each stays still at its widest (as it fades in) and closest (before the next) (0–5). */
  multiHoldSec: number;
  /** Play the cycle once, then stay on the last frame: products with several photos. */
  onceMulti: boolean;
  /** The same for products with a single photo. */
  onceSingle: boolean;
}

export const MOTION_DEFAULTS: MotionSettings = {
  enabled: true,
  zoomPct: 25,
  seconds: 4.5,
  speedup: 'gentle',
  singleHoldSec: 2,
  multiHoldSec: 0,
  onceMulti: false,
  onceSingle: false,
};

/** Admin labels, also used by the side-by-side compare preview. */
export const SPEEDUP_LABELS: Record<Speedup, string> = {
  none: 'Steady', gentle: 'Gentle', moderate: 'Moderate', strong: 'Strong', dramatic: 'Dramatic',
};

export const MOTION_LIMITS = {
  zoomPct: { min: 10, max: 150 },
  seconds: { min: 2, max: 12 },
  singleHoldSec: { min: 0, max: 5 },
  multiHoldSec: { min: 0, max: 5 },
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Reads the motion_* public settings, falling back to defaults for anything missing or out of range. */
export function parseMotionSettings(s: Record<string, unknown> | null | undefined): MotionSettings {
  const num = (v: unknown, fallback: number) => {
    const n = typeof v === 'number' ? v : parseFloat(String(v));
    return Number.isFinite(n) ? n : fallback;
  };
  const bool = (v: unknown, fallback: boolean) =>
    v === undefined || v === null || v === '' ? fallback : v === true || v === 'true' || v === '1';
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
    multiHoldSec: clamp(num(s?.motion_multi_hold, MOTION_DEFAULTS.multiHoldSec),
      MOTION_LIMITS.multiHoldSec.min, MOTION_LIMITS.multiHoldSec.max),
    onceMulti: bool(s?.motion_once_multi, MOTION_DEFAULTS.onceMulti),
    onceSingle: bool(s?.motion_once_single, MOTION_DEFAULTS.onceSingle),
  };
}

// ── Pace ─────────────────────────────────────────────────────────────────────

/**
 * How the push-in is spread over its time, as progress L (0–1) at time
 * fraction x: L = 0.1·x + 0.9·x^k. L is measured in perceived zoom (log of
 * scale), so Steady looks like an even approach. Larger k saves more of the
 * zoom for the end: the share of it in the last quarter is about 25%, 36%,
 * 49%, 60% and 71%; Dramatic barely moves for the first half.
 */
const PACE_K: Record<Speedup, number> = { none: 1, gentle: 1.6, moderate: 2.5, strong: 3.5, dramatic: 5 };

const paceAt = (k: number, x: number) => (k === 1 ? x : 0.1 * x + 0.9 * x ** k);
const paceSpeedAt = (k: number, x: number) => (k === 1 ? 1 : 0.1 + 0.9 * k * x ** (k - 1));

/**
 * A single photo zooms in and back out, so its push-in comes to rest at the
 * closest point: the same pace, tapered to a stop by (1 − x⁴), renormalised.
 */
function restingPace(k: number): (x: number) => number {
  const N = 400;
  const cum = [0];
  for (let i = 1; i <= N; i++) {
    const x = (i - 0.5) / N;
    cum.push(cum[i - 1] + paceSpeedAt(k, x) * (1 - x ** 4));
  }
  const total = cum[N];
  return (x: number) => {
    const f = Math.min(N, Math.max(0, x * N)), i = Math.floor(f);
    const v = i >= N ? cum[N] : cum[i] + (cum[i + 1] - cum[i]) * (f - i);
    return v / total;
  };
}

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

/** Pose at perceived progress L: scale grows geometrically, the drift with it. */
const poseAt = (a: Pose, b: Pose, L: number): Pose => {
  const r = b.s / a.s;
  return lerp(a, b, (r ** L - 1) / (r - 1));
};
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
 * holds. Both repeat, or play once and stay on the last frame (the first
 * photo, or the single photo at full view).
 */
export function motionPlan(n: number, m: MotionSettings): MotionPlan {
  const once = n === 1 ? m.onceSingle : m.onceMulti;
  const id = `kbm${n}z${Math.round(m.zoomPct)}s${Math.round(m.seconds * 10)}${m.speedup}` +
    `h${Math.round((n === 1 ? m.singleHoldSec : m.multiHoldSec) * 10)}` + (once ? 'x1' : '');
  // Once: play one cycle, then hold its last frame.
  const repeat = once ? '1 forwards' : 'infinite';
  const reduced = `@media (prefers-reduced-motion: reduce){[class*="${id}-t"]{animation:none!important}}`;

  if (n === 1) {
    const [from, to] = moveFor(0, m.zoomPct);
    // Zoom in (to rest), hold, zoom back out, hold; on repeat.
    const inMs = m.seconds * 1500, outMs = m.seconds * 1000, hold = m.singleHoldSec * 1000;
    const T = inMs + hold + outMs + hold;
    const p = (ms: number) => `${((ms / T) * 100).toFixed(3)}%`;
    const pace = restingPace(PACE_K[m.speedup]);
    const lin = 'animation-timing-function:linear';
    let inFrames = '';
    for (let k = 0; k < SAMPLES; k++) {
      inFrames += `${p((inMs * k) / SAMPLES)}{transform:${tf(poseAt(from, to, pace(k / SAMPLES)))};${lin}}`;
    }
    const css =
      `@keyframes ${id}t0{` + inFrames +
        `${p(inMs)},${p(inMs + hold)}{transform:${tf(to)};animation-timing-function:cubic-bezier(0.42,0,0.58,1)}` +
        `${p(inMs + hold + outMs)},100%{transform:${tf(from)}}}` +
      `.${id}-t0{animation:${id}t0 ${Math.round(T)}ms ${repeat}}` + reduced;
    return { css, fadeClass: () => '', moveClass: () => `${id}-t0` };
  }

  const slot = m.seconds * 1000;             // the push-in itself
  const hold = m.multiHoldSec * 1000;        // still at the widest, then again at the closest
  const fade = Math.min(1200, slot * 0.3);
  const P = slot + 2 * hold;                 // one photo's turn
  const T = n * P;
  const run = P + fade;                      // a photo is shown from its fade-in until covered
  const p = (ms: number) => `${((ms / T) * 100).toFixed(3)}%`;
  const k = PACE_K[m.speedup];
  // u: ms since the photo started fading in. It stays still for `hold`, then
  // the paced push-in reaches the full zoom depth, then it stays still again
  // for `hold` until the next photo starts to cover it, so the close-up is
  // seen. Without a hold it instead carries on through the crossfade from its
  // final speed, slowing to a stop as it disappears: no visible jolt, and at
  // most a quarter of the depth again past it (a steeper stop for fast paces).
  const endSpeed = paceSpeedAt(k, 1) / slot;              // progress per ms
  const q = Math.max(2, (endSpeed * fade) / 0.25);
  const progress = (u: number) => {
    if (u <= hold) return 0;
    if (u <= hold + slot) return paceAt(k, (u - hold) / slot);
    if (hold > 0) return 1;
    const d = Math.min(u - slot, fade);
    return 1 + ((endSpeed * fade) / q) * (1 - (1 - d / fade) ** q);
  };
  const us = [
    ...Array.from({ length: SAMPLES + 1 }, (_, k) => hold + (slot * k) / SAMPLES),
    ...(hold > 0
      ? [P, run]
      : Array.from({ length: 6 }, (_, k) => slot + (fade * (k + 1)) / 6)),
  ];
  let out = '';

  for (let i = 0; i < n; i++) {
    const [from, to] = moveFor(i, m.zoomPct);
    const pose = (u: number) => poseAt(from, to, progress(u));   // u: ms into the move
    const frames: Array<[number, Pose]> = [];

    if (i > 0) {
      const inStart = i * P - fade;
      const inEnd   = i * P;
      const opacity = i < n - 1
        ? `0%,${p(inStart)}{opacity:0}${p(inEnd)},${p((n - 1) * P)}{opacity:1}${p((n - 1) * P + 1)},100%{opacity:0}`
        : `0%,${p(inStart)}{opacity:0}${p(inEnd)},${p(T - fade)}{opacity:1}100%{opacity:0}`;
      out += `@keyframes ${id}o${i}{${opacity}}`;
      frames.push([0, from]);
      frames.push([inStart, from]);
      for (const u of us) frames.push([inStart + u, pose(u)]);
      if (inStart + run < T) frames.push([T, pose(run)]);
    } else {
      // Photo 0 is revealed at T − fade (end of the previous cycle) and moves
      // until photo 1 covers it at P, so its move wraps across the cycle.
      for (const u of [0, ...us, fade]) {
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
    if (i > 0) out += `.${id}-o${i}{animation:${id}o${i} ${T}ms linear ${repeat};opacity:0}`;
    out += `.${id}-t${i}{animation:${id}t${i} ${T}ms linear ${repeat}}`;
  }
  return {
    css: out + reduced,
    fadeClass: i => (i > 0 ? `${id}-o${i}` : ''),
    moveClass: i => `${id}-t${i}`,
  };
}
