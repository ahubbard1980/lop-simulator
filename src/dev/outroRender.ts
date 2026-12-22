import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { createLeylineRenderer, INTRO_S } from './leylineBands';

// Dev tool (outro-render.html): renders the Leyline bands frame by frame and
// encodes them to H.264 MP4 — the intro (the bands sweeping in) and a
// seamless loop — plus a poster still, then saves them into public/outro/
// through the dev server (vite.config.ts → outroSave).

const W = 1920;
const H = 1080;
const FPS = 60;
/** Drawn internally at this multiple, then scaled down — smooth edges and fine lines. */
const SS = 2;
/** Every player downloads this once: at 5 the files are half what they were at 9 and look the same; at 3 the fine lines break up. */
const BITRATE = 5_000_000;
const KEY_EVERY = FPS * 2;
const POSTER_FRAME = 420;

interface Progress {
  phase: string;
  frame: number;
  total: number;
  msPerFrame: number;
  done: boolean;
  error?: string;
  files?: { name: string; bytes: number }[];
  /** Largest per-channel difference between loop frame 0 and the frame one loop later (0 = seamless). */
  seam?: number;
}
const progress: Progress = { phase: 'idle', frame: 0, total: 0, msPerFrame: 0, done: false };
(window as unknown as { __outroProgress: Progress }).__outroProgress = progress;

const status = document.getElementById('status')!;
const show = () => {
  status.textContent = `${progress.phase} — ${progress.frame}/${progress.total} (${progress.msPerFrame.toFixed(0)} ms/frame)${progress.error ? ` — ERROR: ${progress.error}` : ''}`;
};

/** Yields to the event loop without timers (which a hidden tab throttles). */
const yieldNow = () =>
  new Promise<void>((r) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => r();
    ch.port2.postMessage(0);
  });

function makeEncoder() {
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: W, height: H, frameRate: FPS },
    fastStart: 'in-memory',
  });
  let failed: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      failed = e;
    },
  });
  encoder.configure({
    codec: 'avc1.64002A',
    width: W,
    height: H,
    bitrate: BITRATE,
    bitrateMode: 'variable',
    framerate: FPS,
    latencyMode: 'quality',
    avc: { format: 'avc' },
  });
  let n = 0;
  return {
    async add(canvas: HTMLCanvasElement) {
      if (failed) throw failed;
      while (encoder.encodeQueueSize > 6) await new Promise((r) => encoder.addEventListener('dequeue', r, { once: true }));
      const frame = new VideoFrame(canvas, { timestamp: Math.round((n * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      encoder.encode(frame, { keyFrame: n % KEY_EVERY === 0 });
      frame.close();
      n += 1;
    },
    async finish(): Promise<ArrayBuffer> {
      await encoder.flush();
      if (failed) throw failed;
      encoder.close();
      muxer.finalize();
      return muxer.target.buffer;
    },
  };
}

async function save(name: string, body: BlobPart) {
  const res = await fetch(`/__outro/save?name=${name}`, { method: 'POST', body: new Blob([body]) });
  if (!res.ok) throw new Error(`save ${name}: ${res.status}`);
  const r = (await res.json()) as { name: string; bytes: number };
  progress.files = [...(progress.files ?? []), r];
}

async function run() {
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const g = out.getContext('2d')!;
  const view = document.getElementById('view') as HTMLCanvasElement;
  const vg = view.getContext('2d')!;

  const r = createLeylineRenderer(W, H, FPS, SS);
  const introFrames = Math.round(INTRO_S * FPS);
  const first = -introFrames - r.warmupFrames;
  const last = r.frames - 1;
  progress.total = last - first + 1;
  const intro = makeEncoder();
  const loop = makeEncoder();
  let poster: Blob | null = null;
  let t0 = performance.now();
  let start: Uint8ClampedArray | null = null;
  let introMp4: ArrayBuffer | null = null;

  for (let f = first; f <= last; f += 1) {
    progress.phase = f < -introFrames ? 'warm-up' : f < 0 ? 'intro' : 'loop';
    progress.frame = f - first;
    // Finish the intro as soon as it's done — the browser closes an encoder left idle.
    if (f === 0) introMp4 = await intro.finish();
    r.render(f, g);
    if (f >= -introFrames) await (f < 0 ? intro : loop).add(out);
    if (f === 0) start = g.getImageData(0, 0, W, H).data;
    if (f === POSTER_FRAME) poster = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/jpeg', 0.86));
    if (progress.frame % 10 === 0) {
      const now = performance.now();
      progress.msPerFrame = (now - t0) / 10;
      t0 = now;
      vg.drawImage(out, 0, 0, view.width, view.height);
      show();
      await yieldNow();
    }
  }

  // One frame past the loop should be frame 0 again.
  r.render(last + 1, g);
  const end = g.getImageData(0, 0, W, H).data;
  let seam = 0;
  for (let i = 0; i < end.length; i += 1) seam = Math.max(seam, Math.abs(end[i] - start![i]));
  progress.seam = seam;

  progress.phase = 'encoding';
  show();
  await save('leylines-intro.mp4', introMp4!);
  await save('leylines-loop.mp4', await loop.finish());
  if (poster) await save('leylines-poster.jpg', poster);
  progress.phase = 'done';
  progress.done = true;
  show();
}

/** Renders a single frame to the preview, for checking the look without encoding. */
function preview(frames: number[]) {
  const r = createLeylineRenderer(W, H, FPS, SS);
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const g = out.getContext('2d')!;
  const want = new Set(frames);
  const stop = Math.max(...frames);
  const shots: string[] = [];
  for (let f = -Math.round(INTRO_S * FPS) - r.warmupFrames; f <= stop; f += 1) {
    r.render(f, g);
    if (want.has(f)) shots.push(out.toDataURL('image/jpeg', 0.8));
  }
  const view = document.getElementById('view') as HTMLCanvasElement;
  view.getContext('2d')!.drawImage(out, 0, 0, view.width, view.height);
  return shots;
}

Object.assign(window, {
  __outroStart: () => {
    run().catch((e: unknown) => {
      progress.error = e instanceof Error ? e.message : String(e);
      show();
    });
  },
  __outroPreview: preview,
});
show();
