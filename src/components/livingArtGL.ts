import type { Flash, Heat, Sway } from './LivingArt';

// The moving painting behind LivingArt: the painted things that move —
// hair, magic, clouds, coils, flame, breath — and the light that rolls
// through lava, magic or holy fire, or flashes in a storm, all done by one small WebGL shader over the
// card's own art. The GPU does every pixel each frame for next to nothing;
// the same work as SVG filters ran on the CPU and made the game stutter.
//
// Each effect has a mask (where it acts, how strongly), drawn once per
// spec at low resolution and packed into one texture, a channel each.
// The canvas is only opaque where a pixel actually moves or lights up;
// everywhere else it's clear and the card's own <img> shows, untouched.

export interface PaintingMotion {
  sway?: Sway[];
  heat?: Heat;
  flash?: Flash;
}

/** Which way the wind runs through a sway: from where it's held out to its middle (or leftward). */
function outward({ still, areas }: Sway): [number, number] {
  if (!still) return [-1, 0.15];
  const all = areas.flat();
  const [ax, ay, bx = ax, by = ay] = still;
  const x = all.reduce((sum, p) => sum + p[0], 0) / all.length - (ax + bx) / 2;
  const y = (all.reduce((sum, p) => sum + p[1], 0) / all.length - (ay + by) / 2) * (UH / UW);
  return Math.hypot(x, y) < 1 ? [-1, 0.15] : [x, y];
}

/** The card face in the units the specs were tuned in: 1000 wide, 1000·321/230 tall. */
const UW = 1000;
const UH = Math.round((UW * 321) / 230);
/** The masks' resolution: they're soft, so a quarter is plenty. */
const MW = 250;
const MH = Math.round((MW * UH) / UW);
/** At most this many sways (and with a heat or a flash, one channel each, four in all). */
const MAX_SWAYS = 3;

// ---- Masks -----------------------------------------------------------------

/** A gaussian blur of `sigma` px, in place (separable, edges clamped). */
function blur(a: Float32Array, w: number, h: number, sigma: number) {
  if (sigma < 0.3) return;
  const r = Math.ceil(sigma * 3);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((x, y) => x + y, 0);
  for (let i = 0; i < kernel.length; i++) kernel[i] /= total;
  const tmp = new Float32Array(a.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += a[y * w + Math.min(w - 1, Math.max(0, x + k))] * kernel[k + r];
      tmp[y * w + x] = acc;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x] * kernel[k + r];
      a[y * w + x] = acc;
    }
}

/** Where an effect acts, 0–1 per mask pixel: its areas, fading in from `still`, `keep` spots cut out, edges softened (unless `raw`). */
function drawMask(areas: [number, number][][], soften: number, still?: Sway['still'], reach = 20, keep: [number, number, number][] = [], raw = false) {
  const canvas = document.createElement('canvas');
  canvas.width = MW;
  canvas.height = MH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  for (const poly of areas) {
    ctx.beginPath();
    poly.forEach(([x, y], i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, (x / 100) * MW, (y / 100) * MH));
    ctx.closePath();
    ctx.fill();
  }
  const px = ctx.getImageData(0, 0, MW, MH).data;
  const out = new Float32Array(MW * MH);
  const tall = UH / UW;
  for (let y = 0; y < MH; y++) {
    for (let x = 0; x < MW; x++) {
      let v = px[(y * MW + x) * 4] / 255;
      if (!v) continue;
      // Distances in % of the card's width.
      const cx = (x / MW) * 100;
      const cy = (y / MH) * 100;
      if (still) {
        // From a point, or from the nearest spot on a line (a flagpole).
        const [ax, ay, bx = ax, by = ay] = still;
        const lx = bx - ax;
        const ly = (by - ay) * tall;
        const on = lx || ly ? Math.min(1, Math.max(0, ((cx - ax) * lx + (cy - ay) * tall * ly) / (lx * lx + ly * ly))) : 0;
        const d = Math.hypot(cx - ax - on * lx, (cy - ay) * tall - on * ly) / reach;
        v *= Math.min(1, Math.max(0, (d - 0.12) / 0.88));
      }
      for (const [kx, ky, kr] of keep) if (Math.hypot(cx - kx, (cy - ky) * tall) < kr) v = 0;
      out[y * MW + x] = v;
    }
  }
  if (!raw) blur(out, MW, MH, (soften / 100) * MW);
  return out;
}

/** The widest value within `r` px, in place (a square, done in two passes). */
function widen(a: Float32Array, w: number, h: number, r: number) {
  if (r < 1) return;
  const tmp = new Float32Array(a.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.max(m, a[y * w + k]);
      tmp[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.max(m, tmp[k * w + x]);
      a[y * w + x] = m;
    }
}

interface Packed {
  texture: Uint8Array;
  sways: Sway[];
  /** Which channel (0–3) holds the heat's and the flash's masks, or -1. */
  heat: number;
  flash: number;
}

const packedCache = new WeakMap<PaintingMotion, Packed>();

/** All of a spec's masks in one RGBA image, a channel each: its sways, then its heat, then its flash. */
function pack(motion: PaintingMotion): Packed {
  const cached = packedCache.get(motion);
  if (cached) return cached;
  const sways = (motion.sway ?? []).slice(0, MAX_SWAYS);
  const channels = sways.map((s) => drawMask(s.areas, s.soften, s.still, s.reach, s.keep));
  const heat = motion.heat ? channels.push(drawMask(motion.heat.areas, motion.heat.soften)) - 1 : -1;
  const flash = motion.flash ? channels.push(drawMask(motion.flash.areas, motion.flash.soften)) - 1 : -1;
  if (channels.length > 4) throw new Error('LivingArt: at most four moving effects per card');
  const texture = new Uint8Array(MW * MH * 4);
  channels.forEach((ch, c) => {
    for (let i = 0; i < ch.length; i++) texture[i * 4 + c] = Math.round(Math.min(1, ch[i]) * 255);
  });
  const packed = { texture, sways, heat, flash };
  packedCache.set(motion, packed);
  return packed;
}

// ---- Shader ----------------------------------------------------------------

const VERTEX = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uArt;
uniform sampler2D uMask;
uniform float uTime;
uniform int uSways;
uniform vec4 uSel[${MAX_SWAYS}];
uniform float uAmount[${MAX_SWAYS}];
uniform vec2 uGrain[${MAX_SWAYS}];
uniform vec2 uPush[${MAX_SWAYS}];
uniform float uRise[${MAX_SWAYS}];
uniform float uPeriod[${MAX_SWAYS}];
uniform vec2 uFlow[${MAX_SWAYS}];
uniform vec4 uHeatSel;
uniform float uHeatK;
uniform float uHeatPeriod;
uniform float uHeatGrain;
uniform vec4 uHeatKey;
uniform vec3 uHeatTint;
uniform vec3 uHeatAdd;
uniform vec2 uHeatFlow;
uniform float uHeatFlows;
uniform vec4 uFlashSel;
uniform float uFlashK;
uniform float uFlashLevel;

const vec2 UNITS = vec2(${UW}.0, ${UH}.0);
const float TAU = 6.2831853;

// Value noise, repeating every 289 cells, so a field can drift for ever
// (wrapped) without its numbers growing past float precision.
float hash(vec2 p) {
  p = mod(p, 289.0);
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// Two octaves, narrowed to the spread of the SVG fractal noise the specs
// were tuned with (sd ~0.126 against this one's ~0.165).
float fbm(vec2 p) {
  float n = (vnoise(p) + 0.5 * vnoise(p * 2.0 + 17.3)) / 1.5;
  return 0.5 + (n - 0.5) * 0.76;
}
// 0 → 1 → 0 over a period, easing at both ends.
float swing(float t, float period) {
  return 0.5 - 0.5 * cos(TAU * t / period);
}

void main() {
  vec2 at = vUv * UNITS;
  vec4 mask = texture2D(uMask, vUv);
  vec2 push = vec2(0.0);
  vec2 flowV = vec2(0.0);
  float flowT = 1.0;
  for (int k = 0; k < ${MAX_SWAYS}; k++) {
    if (k >= uSways) break;
    // The faint far tail of a mask's soft edge doesn't move at all, so
    // nothing creeps toward the frame beyond it.
    float w = clamp((dot(mask, uSel[k]) - 0.05) / 0.95, 0.0, 1.0);
    if (w <= 0.0) continue;
    if (uRise[k] > 1.5) {
      // A stream: the painting's own pixels carried along its direction, for ever.
      flowV += w * uFlow[k] * uAmount[k] * 10.0;
      flowT = uPeriod[k];
      continue;
    }
    // Flowing steadily one way (wrapped at the noise's repeat).
    vec2 drift = mod(-uFlow[k] * (uRise[k] > 0.5 ? 300.0 : 210.0) * uTime / uPeriod[k] * uGrain[k], 289.0) / uGrain[k];
    vec2 q = (at + drift) * uGrain[k] + float(k) * 37.1;
    // Flame and smoke tumble every way at once. Hair and cloth don't: one
    // wave of wind runs out through them, its two directions a step apart,
    // so folds roll along instead of the painting stretching like jelly.
    vec2 n = vec2(fbm(q), fbm(q + (uRise[k] > 0.5 ? vec2(41.7, 93.1) : vec2(0.45, 0.3))));
    push += w * uPush[k] * (n - 0.5) / 0.2 * uAmount[k] * 10.0;
  }
  vec2 from = vUv + push / UNITS;
  vec4 art;
  if (dot(flowV, flowV) > 0.0001) {
    // A flow map: two copies of the art, each sliding downstream over a
    // cycle and cross-faded, so the stream never visibly jumps back. Each
    // spot runs on its own phase, so the stream doesn't pulse as one.
    float phase = uTime / flowT + 2.0 * fbm(at * 0.004 + 5.0);
    float pa = fract(phase);
    float pb = fract(phase + 0.5);
    vec4 a = texture2D(uArt, clamp(from - flowV * (pa - 0.5) / UNITS, 0.0, 1.0));
    vec4 b = texture2D(uArt, clamp(from - flowV * (pb - 0.5) / UNITS, 0.0, 1.0));
    art = mix(b, a, 1.0 - abs(2.0 * pa - 1.0));
  } else {
    art = texture2D(uArt, clamp(from, 0.0, 1.0));
  }
  vec3 col = art.rgb;
  // Opaque once a pixel is pushed a little (units: 1/1000 of the card's width).
  float alpha = clamp((length(push) + length(flowV)) * 0.8, 0.0, 1.0);

  float hw = dot(mask, uHeatSel);
  if (hw > 0.002) {
    vec2 hg = vec2(0.0045, 0.0055) * uHeatGrain;
    vec2 drift = uHeatFlows > 0.5
      // Running one way, like current along a bolt.
      ? mod(-uHeatFlow * 300.0 * uTime / uHeatPeriod * hg, 289.0) / hg
      // Rolling back and forth, like heat through lava.
      : vec2(220.0 * swing(uTime, uHeatPeriod), 120.0 * swing(uTime, uHeatPeriod * 0.71));
    float crest = clamp(4.0 * fbm((at + drift) * hg + 11.0) - 1.9, 0.0, 1.0);
    // Only the painting's own coloured light catches it: fire's reds and
    // golds, frost's blues, or magic's magentas.
    float hot = clamp(dot(col, uHeatKey.rgb) + uHeatKey.a, 0.0, 1.0);
    vec3 lit = col * uHeatK * uHeatTint + uHeatAdd;
    float glow = hot * crest * hw;
    col = mix(col, clamp(lit, 0.0, 1.0), glow);
    alpha = max(alpha, clamp(glow * 8.0, 0.0, 1.0));
  }

  float fw = dot(mask, uFlashSel);
  if (fw > 0.002 && uFlashLevel > 0.0) {
    vec3 lit = col * vec3(uFlashK, uFlashK, uFlashK * 1.08) + vec3(0.05, 0.07, 0.12);
    col = mix(col, clamp(lit, 0.0, 1.0), fw * uFlashLevel);
    alpha = max(alpha, clamp(fw * uFlashLevel * 8.0, 0.0, 1.0));
  }

  alpha *= art.a;
  gl_FragColor = vec4(col * alpha, alpha);
}`;

/** A lightning strike over one period: a flicker, a dim beat, the main flash, then a fading glow. */
const STRIKE_AT = [0, 0.62, 0.625, 0.64, 0.655, 0.67, 0.74, 1];
const STRIKE_LEVEL = [0, 0, 0.55, 0.15, 1, 0.75, 0, 0];
function strike(t: number, period: number) {
  const p = (t / period) % 1;
  for (let i = 1; i < STRIKE_AT.length; i++) {
    if (p <= STRIKE_AT[i]) {
      const f = (p - STRIKE_AT[i - 1]) / (STRIKE_AT[i] - STRIKE_AT[i - 1]);
      return STRIKE_LEVEL[i - 1] + (STRIKE_LEVEL[i] - STRIKE_LEVEL[i - 1]) * f;
    }
  }
  return 0;
}

const oneHot = (c: number) => [0, 1, 2, 3].map((i) => (i === c ? 1 : 0));

/** Which colours a heat lights (weights on r, g, b, plus a bias), how it tints them, and what it adds. */
const LIGHTS: Record<NonNullable<Heat['light']>, { key: number[]; tint: number[]; add: number[] }> = {
  fire: { key: [1.5, -0.2, -1.5, -0.1], tint: [1, 1.12, 0.9], add: [0.04, 0.03, 0] },
  frost: { key: [-1.2, 0.3, 1.4, -0.25], tint: [0.92, 1.06, 1.12], add: [0, 0.03, 0.06] },
  magenta: { key: [1, -1.3, 0.6, -0.15], tint: [1.08, 0.95, 1.08], add: [0.05, 0, 0.04] },
  // Only the brightest pinks and near-whites: painted lightning, not the sky round it.
  lightning: { key: [1.2, 0, 0.8, -1.3], tint: [1.05, 1, 1.08], add: [0.07, 0.03, 0.07] },
  // Only bright cyan and blue-white: painted electricity, not the blues round it.
  electric: { key: [-0.6, 1.8, 1.8, -2.4], tint: [0.98, 1.04, 1.08], add: [0.04, 0.07, 0.09] },
};

const fittedCache = new WeakMap<PaintingMotion, Map<string, Uint8Array>>();

/**
 * The packed masks, fitted to the painting itself, ready to upload.
 *
 * A sway with `only` moves just what's painted in those colours inside its
 * areas — the hair, not the horns in front of it; the flag, not the castle
 * behind — and as much round it as it swings into.
 *
 * A flash with a `light` gets its mask from the painting: the painted lights of
 * `light`'s colours inside its areas, spread out `spread` (% of the card's
 * width) — so a strike lights the sky most beside the bolts and fades off
 * naturally, with no edge of its own — then held inside the areas.
 */
function fitted(packed: Packed, motion: PaintingMotion, art: HTMLImageElement, src: string): Uint8Array {
  const cached = fittedCache.get(motion)?.get(src);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = MW;
  canvas.height = MH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(art, 0, 0, MW, MH);
  const px = ctx.getImageData(0, 0, MW, MH).data;
  /** How much each pixel is of a colour, 0–1. */
  const match = ([kr, kg, kb, ka]: number[]) =>
    Float32Array.from({ length: MW * MH }, (_, i) =>
      Math.max(0, Math.min(1, (px[i * 4] * kr + px[i * 4 + 1] * kg + px[i * 4 + 2] * kb) / 255 + ka)),
    );
  const texture = packed.texture.slice();
  packed.sways.forEach((s, c) => {
    if (!s.only) return;
    const area = drawMask(s.areas, 0, s.still, s.reach, s.keep, true);
    const part = match(s.only);
    for (let i = 0; i < part.length; i++) if (!area[i]) part[i] = 0;
    widen(part, MW, MH, Math.round(((s.amount * 0.8) / 100) * MW));
    for (let i = 0; i < part.length; i++) part[i] *= area[i];
    blur(part, MW, MH, (s.soften / 100) * MW);
    for (let i = 0; i < part.length; i++) texture[i * 4 + c] = Math.round(Math.min(1, part[i]) * 255);
  });
  const { flash } = motion;
  if (flash?.light) {
    const c = packed.flash;
    const area = Float32Array.from({ length: MW * MH }, (_, i) => packed.texture[i * 4 + c] / 255);
    const glow = match(LIGHTS[flash.light].key).map((v, i) => v * area[i]);
    blur(glow, MW, MH, ((flash.spread ?? 10) / 100) * MW);
    let max = 0;
    for (const v of glow) max = Math.max(max, v);
    for (let i = 0; i < glow.length; i++) {
      const v = max ? Math.min(1, (glow[i] / max) * 1.6) : 0;
      texture[i * 4 + c] = Math.round(v * area[i] * 255);
    }
  }
  if (!fittedCache.has(motion)) fittedCache.set(motion, new Map());
  fittedCache.get(motion)!.set(src, texture);
  return texture;
}

/**
 * Sets the painting moving in `host`: a canvas of its own (created here and
 * removed on stop, so a context is never reused once released), the art at
 * `src`, its effects per `motion`. Returns a stop function. Without WebGL
 * (or if the art won't load) it shows nothing, and the still painting shows.
 */
export function startPaintingMotion(host: HTMLElement, src: string, motion: PaintingMotion): () => void {
  const canvas = document.createElement('canvas');
  canvas.className = 'living-art-sway';
  host.appendChild(canvas);
  const opts: WebGLContextAttributes = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false };
  const gl2 = canvas.getContext('webgl2', opts);
  const gl = (gl2 ?? canvas.getContext('webgl', opts)) as WebGLRenderingContext | null;
  if (!gl) {
    canvas.remove();
    return () => {};
  }

  let stopped = false;
  let frame = 0;
  const packed = pack(motion);

  const shader = (type: number, code: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error('LivingArt shader:', gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.error('LivingArt program:', gl.getProgramInfoLog(prog));
    canvas.remove();
    return () => {};
  }
  gl.useProgram(prog);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = (name: string) => gl.getUniformLocation(prog, name);
  // The sways, the heat, the flash: fixed for the spec.
  const { sways } = packed;
  gl.uniform1i(u('uSways'), sways.length);
  sways.forEach((s, k) => {
    gl.uniform4fv(u(`uSel[${k}]`), oneHot(k));
    gl.uniform1f(u(`uAmount[${k}]`), s.amount);
    gl.uniform2f(u(`uGrain[${k}]`), s.grain[0], s.grain[1]);
    gl.uniform2f(u(`uPush[${k}]`), s.push[0], s.push[1]);
    gl.uniform1f(u(`uRise[${k}]`), s.motion === 'flow' ? 2 : s.motion === 'rise' ? 1 : 0);
    gl.uniform1f(u(`uPeriod[${k}]`), s.period ?? (s.motion === 'rise' ? 5.5 : 9.5));
    const flow = s.toward ?? (s.motion === 'flow' ? [1, 0] : s.motion === 'rise' ? [0, -1] : outward(s));
    const len = Math.hypot(flow[0], flow[1]) || 1;
    gl.uniform2f(u(`uFlow[${k}]`), flow[0] / len, flow[1] / len);
  });
  gl.uniform4fv(u('uHeatSel'), oneHot(packed.heat));
  gl.uniform1f(u('uHeatK'), motion.heat?.strength ?? 1);
  gl.uniform1f(u('uHeatPeriod'), motion.heat?.period ?? 1);
  gl.uniform1f(u('uHeatGrain'), motion.heat?.grain ?? 1);
  const heatFlow = motion.heat?.toward;
  gl.uniform1f(u('uHeatFlows'), heatFlow ? 1 : 0);
  if (heatFlow) {
    const len = Math.hypot(heatFlow[0], heatFlow[1]) || 1;
    gl.uniform2f(u('uHeatFlow'), heatFlow[0] / len, heatFlow[1] / len);
  }
  const light = LIGHTS[motion.heat?.light ?? 'fire'];
  gl.uniform4fv(u('uHeatKey'), light.key);
  gl.uniform3fv(u('uHeatTint'), light.tint);
  gl.uniform3fv(u('uHeatAdd'), light.add);
  gl.uniform4fv(u('uFlashSel'), oneHot(packed.flash));
  gl.uniform1f(u('uFlashK'), motion.flash?.strength ?? 1);
  const uTime = u('uTime');
  const uFlashLevel = u('uFlashLevel');

  const texture = (unit: number) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return t;
  };
  const maskTexture = texture(1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, MW, MH, 0, gl.RGBA, gl.UNSIGNED_BYTE, packed.texture);
  gl.uniform1i(u('uMask'), 1);
  gl.uniform1i(u('uArt'), 0);

  // Match the canvas's pixels to its size on screen.
  const fit = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.min(1000, Math.round(canvas.clientWidth * dpr)));
    const h = Math.max(1, Math.min(1400, Math.round(canvas.clientHeight * dpr)));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  };
  const resize = new ResizeObserver(fit);
  resize.observe(canvas);

  const start = performance.now();
  let frames = 0;
  const draw = (now: number) => {
    if (stopped) return;
    // Resize events can lag (or pause in a background tab): check now and then too.
    if (++frames % 30 === 0) fit();
    const t = (now - start) / 1000;
    gl.uniform1f(uTime, t);
    const flash = motion.flash;
    gl.uniform1f(uFlashLevel, !flash ? 0 : flash.pulse ? 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / flash.period) : strike(t, flash.period));
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    frame = requestAnimationFrame(draw);
  };

  const art = new Image();
  art.crossOrigin = 'anonymous';
  art.decoding = 'async';
  art.onload = () => {
    if (stopped) return;
    if (motion.flash?.light || packed.sways.some((s) => s.only)) {
      // The masks that follow the painting itself.
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, maskTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, MW, MH, 0, gl.RGBA, gl.UNSIGNED_BYTE, fitted(packed, motion, art, src));
    }
    texture(0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, art);
    if (gl2) {
      // Mipmapped, so the art stays clean scaled down to the board.
      gl2.generateMipmap(gl2.TEXTURE_2D);
      gl2.texParameteri(gl2.TEXTURE_2D, gl2.TEXTURE_MIN_FILTER, gl2.LINEAR_MIPMAP_LINEAR);
    }
    fit();
    frame = requestAnimationFrame(draw);
  };
  art.src = src;

  const lost = (e: Event) => {
    e.preventDefault();
    stopped = true;
    cancelAnimationFrame(frame);
  };
  canvas.addEventListener('webglcontextlost', lost);

  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    canvas.removeEventListener('webglcontextlost', lost);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  };
}
