import type {
  GameScene,
  Orientation,
  SceneFingerprint,
  SceneMatchCandidate,
  VirtualButton,
} from '../types';

const GRID_LONG = 20;
const GRID_SHORT = 12;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

const decodeCache = new WeakMap<
  SceneFingerprint,
  { luma: Uint8Array; edge: Uint8Array; r: Uint8Array; g: Uint8Array; b: Uint8Array }
>();

function decodeFingerprint(fp: SceneFingerprint) {
  const cached = decodeCache.get(fp);
  if (cached) return cached;
  const decoded = {
    luma: base64ToBytes(fp.luma),
    edge: base64ToBytes(fp.edge),
    r: base64ToBytes(fp.r),
    g: base64ToBytes(fp.g),
    b: base64ToBytes(fp.b),
  };
  decodeCache.set(fp, decoded);
  return decoded;
}

let scratchCanvas: HTMLCanvasElement | null = null;
function getScratchCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas');
  }
  if (scratchCanvas.width !== w) scratchCanvas.width = w;
  if (scratchCanvas.height !== h) scratchCanvas.height = h;
  return scratchCanvas;
}

function extractFromSource(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  orientationOverride?: Orientation
): SceneFingerprint | null {
  if (!srcWidth || !srcHeight) return null;
  const orientation: Orientation =
    orientationOverride ?? (srcHeight > srcWidth ? 'portrait' : 'landscape');
  const w = orientation === 'portrait' ? GRID_SHORT : GRID_LONG;
  const h = orientation === 'portrait' ? GRID_LONG : GRID_SHORT;

  const canvas = getScratchCanvas(w, h);
  const ctx = canvas?.getContext('2d', { willReadFrequently: true });
  if (!canvas || !ctx) return null;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const n = w * h;
  const luma = new Uint8Array(n);
  const edge = new Uint8Array(n);
  const r = new Uint8Array(n);
  const g = new Uint8Array(n);
  const b = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const off = i * 4;
    const rv = data[off];
    const gv = data[off + 1];
    const bv = data[off + 2];
    r[i] = rv;
    g[i] = gv;
    b[i] = bv;
    luma[i] = Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv);
  }

  // Edge magnitude highlights fixed UI frames, headers, and modal borders
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const left = x > 0 ? luma[idx - 1] : luma[idx];
      const right = x < w - 1 ? luma[idx + 1] : luma[idx];
      const up = y > 0 ? luma[idx - w] : luma[idx];
      const down = y < h - 1 ? luma[idx + w] : luma[idx];
      const mag = Math.min(255, Math.round((Math.abs(right - left) + Math.abs(down - up)) * 0.75));
      edge[idx] = mag;
    }
  }

  return {
    w,
    h,
    orientation,
    luma: bytesToBase64(luma),
    edge: bytesToBase64(edge),
    r: bytesToBase64(r),
    g: bytesToBase64(g),
    b: bytesToBase64(b),
  };
}

export function extractFingerprintFromCanvas(
  canvas: HTMLCanvasElement,
  orientation?: Orientation
): SceneFingerprint | null {
  return extractFromSource(canvas, canvas.width, canvas.height, orientation);
}

export function extractFingerprintFromVideo(
  video: HTMLVideoElement
): SceneFingerprint | null {
  if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return null;
  return extractFromSource(video, video.videoWidth, video.videoHeight);
}

export function extractFingerprintFromImageUrl(
  src: string,
  orientation?: Orientation
): Promise<SceneFingerprint | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        resolve(extractFromSource(img, img.naturalWidth, img.naturalHeight, orientation));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Fast normalized frame-to-frame difference (0 = identical, 1 = opposite)
 * used to verify a live frame has settled after a transition animation.
 */
export function computeFrameDelta(a: SceneFingerprint, b: SceneFingerprint): number {
  if (a.w !== b.w || a.h !== b.h) return 1;
  const da = decodeFingerprint(a);
  const db = decodeFingerprint(b);
  const n = da.luma.length;
  if (n === 0) return 1;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum +=
      Math.abs(da.luma[i] - db.luma[i]) * 0.55 +
      Math.abs(da.edge[i] - db.edge[i]) * 0.45;
  }
  return sum / (n * 255);
}

function buildAnchorWeights(w: number, h: number, buttons?: VirtualButton[]): Float32Array {
  const weights = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const ny = ((y + 0.5) / h) * 1000;
    const isEdgeY = ny < 170 || ny > 830;
    for (let x = 0; x < w; x++) {
      const nx = ((x + 0.5) / w) * 1000;
      const isEdgeX = nx < 180 || nx > 820;
      // Perimeter HUD regions stay more static than animated 3D center scenes
      let weight = isEdgeY || isEdgeX ? 1.55 : 0.75;
      if (buttons && buttons.length > 0) {
        for (let bi = 0; bi < buttons.length; bi++) {
          const box = buttons[bi].box;
          if (nx >= box.xmin && nx <= box.xmax && ny >= box.ymin && ny <= box.ymax) {
            weight = 2.8;
            break;
          }
        }
      }
      weights[y * w + x] = weight;
    }
  }
  return weights;
}

/**
 * Compares two scene fingerprints using UI-anchor-weighted luminance correlation,
 * edge-structure cosine similarity, and color similarity (0..1).
 */
export function compareFingerprints(
  probe: SceneFingerprint,
  target: SceneFingerprint,
  targetButtons?: VirtualButton[]
): number {
  if (probe.w !== target.w || probe.h !== target.h) {
    return 0;
  }

  const dp = decodeFingerprint(probe);
  const dt = decodeFingerprint(target);
  const n = dp.luma.length;
  if (n === 0) return 0;

  const weights = buildAnchorWeights(target.w, target.h, targetButtons);

  let wSum = 0;
  let meanP = 0;
  let meanT = 0;
  let edgeDot = 0;
  let edgeNormP = 0;
  let edgeNormT = 0;
  let colorErr = 0;
  let lumaErr = 0;

  for (let i = 0; i < n; i++) {
    const wt = weights[i];
    wSum += wt;
    meanP += wt * dp.luma[i];
    meanT += wt * dt.luma[i];

    const ep = dp.edge[i];
    const et = dt.edge[i];
    edgeDot += wt * ep * et;
    edgeNormP += wt * ep * ep;
    edgeNormT += wt * et * et;

    colorErr +=
      wt *
      ((Math.abs(dp.r[i] - dt.r[i]) +
        Math.abs(dp.g[i] - dt.g[i]) +
        Math.abs(dp.b[i] - dt.b[i])) /
        (3 * 255));
    lumaErr += wt * (Math.abs(dp.luma[i] - dt.luma[i]) / 255);
  }

  meanP /= wSum;
  meanT /= wSum;

  let cov = 0;
  let varP = 0;
  let varT = 0;
  for (let i = 0; i < n; i++) {
    const wt = weights[i];
    const a = dp.luma[i] - meanP;
    const b = dt.luma[i] - meanT;
    cov += wt * a * b;
    varP += wt * a * a;
    varT += wt * b * b;
  }

  const lumaDirect = Math.max(0, 1 - lumaErr / wSum);
  const zncc =
    varP > 25 && varT > 25
      ? Math.max(0, Math.min(1, (cov / Math.sqrt(varP * varT) + 1) / 2))
      : lumaDirect;

  const edgeSim =
    edgeNormP > 20 && edgeNormT > 20
      ? Math.max(0, Math.min(1, edgeDot / Math.sqrt(edgeNormP * edgeNormT)))
      : lumaDirect;

  const colorSim = Math.max(0, 1 - colorErr / wSum);

  // Blend structure-invariant correlation + absolute brightness/color cues
  const combined = 0.34 * zncc + 0.30 * edgeSim + 0.20 * colorSim + 0.16 * lumaDirect;
  return Math.max(0, Math.min(1, combined));
}

export function findBestSceneMatch(
  probe: SceneFingerprint,
  scenes: GameScene[],
  fingerprintMap: Map<string, SceneFingerprint>,
  threshold: number
): { best: SceneMatchCandidate | null; all: SceneMatchCandidate[] } {
  const all: SceneMatchCandidate[] = [];

  for (const scene of scenes) {
    const fp = scene.fingerprint ?? fingerprintMap.get(scene.id);
    if (!fp) continue;
    const score = compareFingerprints(probe, fp, scene.buttons);
    all.push({
      sceneId: scene.id,
      sceneName: scene.name,
      score,
      matched: score >= threshold,
    });
  }

  all.sort((a, b) => b.score - a.score);
  return { best: all[0] ?? null, all };
}
