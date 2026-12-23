import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const VALID_CATEGORIES = new Set([
  'menu',
  'action',
  'back',
  'tab',
  'toggle',
  'slot',
]);
const VALID_SHORTCUTS = new Set([
  'NONE',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'START',
  'SELECT',
]);

interface RawDetectedButton {
  label?: unknown;
  category?: unknown;
  shortcut?: unknown;
  ymin?: unknown;
  xmin?: unknown;
  ymax?: unknown;
  xmax?: unknown;
}

interface SanitizedButton {
  label: string;
  category: 'menu' | 'action' | 'back' | 'tab' | 'toggle' | 'slot';
  shortcut: 'NONE' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'START' | 'SELECT';
  box: {
    ymin: number;
    xmin: number;
    ymax: number;
    xmax: number;
  };
}

function getGeminiClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function computeIoU(
  a: { ymin: number; xmin: number; ymax: number; xmax: number },
  b: { ymin: number; xmin: number; ymax: number; xmax: number }
): number {
  const interYMin = Math.max(a.ymin, b.ymin);
  const interXMin = Math.max(a.xmin, b.xmin);
  const interYMax = Math.min(a.ymax, b.ymax);
  const interXMax = Math.min(a.xmax, b.xmax);
  const interW = Math.max(0, interXMax - interXMin);
  const interH = Math.max(0, interYMax - interYMin);
  const interArea = interW * interH;
  if (interArea === 0) return 0;
  const areaA = (a.xmax - a.xmin) * (a.ymax - a.ymin);
  const areaB = (b.xmax - b.xmin) * (b.ymax - b.ymin);
  return interArea / (areaA + areaB - interArea);
}

function sanitizeButtons(raw: unknown): SanitizedButton[] {
  if (!Array.isArray(raw)) return [];

  const usedShortcuts = new Set<string>();
  const results: SanitizedButton[] = [];

  for (const item of raw as RawDetectedButton[]) {
    if (!item || typeof item !== 'object') continue;

    const yminRaw = Number(item.ymin);
    const xminRaw = Number(item.xmin);
    const ymaxRaw = Number(item.ymax);
    const xmaxRaw = Number(item.xmax);

    if (
      !Number.isFinite(yminRaw) ||
      !Number.isFinite(xminRaw) ||
      !Number.isFinite(ymaxRaw) ||
      !Number.isFinite(xmaxRaw)
    ) {
      continue;
    }

    const ymin = clamp(Math.min(yminRaw, ymaxRaw), 0, 995);
    const ymax = clamp(Math.max(yminRaw, ymaxRaw), ymin + 5, 1000);
    const xmin = clamp(Math.min(xminRaw, xmaxRaw), 0, 995);
    const xmax = clamp(Math.max(xminRaw, xmaxRaw), xmin + 5, 1000);

    // Filter out tiny noise artifacts or full-screen wrappers
    const w = xmax - xmin;
    const h = ymax - ymin;
    if (w < 14 || h < 14) continue;
    if (w > 940 && h > 940) continue;

    const box = { ymin, xmin, ymax, xmax };
    const isDuplicate = results.some((existing) => computeIoU(existing.box, box) > 0.72);
    if (isDuplicate) continue;

    const rawLabel = typeof item.label === 'string' ? item.label.trim() : '';
    const label = rawLabel.slice(0, 42) || `ปุ่ม ${results.length + 1}`;

    const rawCategory = typeof item.category === 'string' ? item.category.trim().toLowerCase() : 'menu';
    const category = (VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'menu') as SanitizedButton['category'];

    const rawShortcut = typeof item.shortcut === 'string' ? item.shortcut.trim().toUpperCase() : 'NONE';
    let shortcut: SanitizedButton['shortcut'] = 'NONE';
    if (VALID_SHORTCUTS.has(rawShortcut) && rawShortcut !== 'NONE' && !usedShortcuts.has(rawShortcut)) {
      shortcut = rawShortcut as SanitizedButton['shortcut'];
      usedShortcuts.add(shortcut);
    }

    results.push({ label, category, shortcut, box });
    if (results.length >= 42) break;
  }

  return results;
}

const SCAN_SYSTEM_INSTRUCTION = `You are a precision mobile game UI detector for a gamepad accessibility overlay.
Your job is to inspect a mobile game screenshot and locate every genuinely interactive, clickable/tappable UI control so a player can navigate the entire screen with a controller D-pad and press A to confirm.

Detect:
- Menu navigation buttons, primary CTA buttons (Play, Start, Confirm, Equip, Upgrade, Claim, Shop, etc.)
- Back arrows, Close (X) icons, Cancel buttons
- Category tabs, filter pills, sub-menu tabs
- Toggle switches, settings rows with controls, arrow steppers
- Selectable inventory/item/character/stage/card slots or grid tiles
- Small corner utility icon buttons (Settings gear, Mail, Friends, Bag, Map, Pause, Plus/top-up icons)

Do NOT detect:
- Decorative background scenery, characters, sky, or non-clickable artwork
- Static read-only text headers, descriptions, stat numbers, or HP/XP bars without a button
- The entire outer modal panel (detect the individual buttons inside it instead)

Coordinate system:
- Return tight integer bounding boxes normalized to 0..1000 relative to the full image dimensions:
  ymin (top edge, 0 = very top), xmin (left edge, 0 = very left), ymax (bottom edge, 1000 = very bottom), xmax (right edge, 1000 = very right).
- Keep boxes tightly wrapped around each tappable control, accurate to the button's visual edges.

Labeling:
- Use concise Thai labels (or keep exact short English/Thai text visible on the button, max ~24 chars). For icon-only buttons, name their clear function in Thai (e.g. "ตั้งค่า", "ย้อนกลับ", "ปิด", "จดหมาย", "พักเกม").

Controller shortcuts (assign sparingly; NEVER assign "A" because A confirms whichever button is currently focused):
- Use "B" for the single main Back / Close / Cancel button (if present).
- Use "START" for the single main Pause / Settings / Menu icon (if present).
- Use "LB" and "RB" only if there is an obvious top/side tab bar or previous/next tab pair.
- Use "X" and "Y" for at most 1–2 prominent secondary/action buttons (e.g. Upgrade, Claim All, Shop, Skill).
- Set "NONE" for all other buttons. Never repeat the same non-NONE shortcut twice.

Respond concisely in valid JSON matching the schema. Return at most 36 buttons, prioritizing the clearest primary and menu controls.`;

const SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    sceneTitle: {
      type: 'string',
      description: 'Short Thai name describing this game screen (e.g. หน้าหลัก, คลังไอเทม, ตั้งค่า).',
    },
    buttons: {
      type: 'array',
      description: 'Detected clickable/tappable UI elements on the game screen.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'Concise button name in Thai or matching visible text.' },
          category: {
            type: 'string',
            enum: ['menu', 'action', 'back', 'tab', 'toggle', 'slot'],
          },
          shortcut: {
            type: 'string',
            enum: ['NONE', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'START', 'SELECT'],
          },
          ymin: { type: 'integer', description: 'Top edge (0-1000)' },
          xmin: { type: 'integer', description: 'Left edge (0-1000)' },
          ymax: { type: 'integer', description: 'Bottom edge (0-1000)' },
          xmax: { type: 'integer', description: 'Right edge (0-1000)' },
        },
        required: ['label', 'category', 'shortcut', 'ymin', 'xmin', 'ymax', 'xmax'],
      },
    },
  },
  required: ['sceneTitle', 'buttons'],
};

async function callGeminiScan(
  ai: GoogleGenAI,
  mimeType: string,
  base64Data: string,
  thinkingLevel: 'low' | 'medium',
  orientationHint: string
) {
  const promptText = `Analyze this ${orientationHint} mobile game screen image and return every clickable menu button, icon, tab, toggle, back/close button, and selectable slot with tight 0-1000 bounding boxes.`;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        system_instruction: SCAN_SYSTEM_INSTRUCTION,
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: base64Data,
          },
          {
            type: 'text',
            text: promptText,
          },
        ],
        generation_config: {
          thinking_level: thinkingLevel,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SCAN_RESPONSE_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('EMPTY_MODEL_RESPONSE');
      }

      // Strip accidental markdown fences if any
      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      return JSON.parse(cleaned) as { sceneTitle?: unknown; buttons?: unknown };
    } catch (err: unknown) {
      lastError = err;
      const status = typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 0;
      const isRetryable = status === 500 || status === 502 || status === 503 || status === 504;
      if (!isRetryable || attempt === 1) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
  throw lastError;
}

const MAX_EMBEDDED_PROFILE_BYTES = 8_000_000;
const ANDROID_SKIP_NAMES = new Set([
  'build',
  '.gradle',
  '.idea',
  'local.properties',
  '.DS_Store',
]);
const PC_SKIP_NAMES = new Set([
  'build',
  'dist',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.DS_Store',
]);
const DEFAULT_PROFILE_ARCHIVE_PATH = 'android/app/src/main/assets/default_profile.json';
const PC_DEFAULT_PROFILE_ARCHIVE_PATH = 'pc-windows/assets/default_profile.json';

interface ZipEntry {
  name: string;
  data: Buffer;
  mode?: number;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function getDosTimestamp(date: Date): { time: number; date: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  return {
    time: (hours << 11) | (minutes << 5) | seconds,
    date: ((year - 1980) << 9) | (month << 5) | day,
  };
}

function buildZipArchive(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  const dos = getDosTimestamp(new Date());
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = entry.data;
    const checksum = crc32(raw);
    const deflated = zlib.deflateRawSync(raw, { level: 6 });
    const useDeflate = deflated.length < raw.length;
    const payload = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const mode = entry.mode ?? 0o100644;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dos.time, 10);
    localHeader.writeUInt16LE(dos.date, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Unix + 2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dos.time, 12);
    centralHeader.writeUInt16LE(dos.date, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE((mode << 16) >>> 0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function collectConfinedProjectEntries(options: {
  dirName: string;
  skipNames: Set<string>;
  skipSuffixes?: string[];
  workflowFileName: string;
  defaultProfileArchivePath: string;
  embeddedProfileJson?: string;
}): ZipEntry[] {
  const rootDir = path.resolve(__dirname, options.dirName);
  if (!fs.existsSync(rootDir)) return [];

  const rootStat = fs.lstatSync(rootDir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];

  const entries: ZipEntry[] = [];
  const walk = (dir: string) => {
    const items = fs.readdirSync(dir).sort();
    for (const item of items) {
      if (options.skipNames.has(item)) continue;
      if (options.skipSuffixes?.some((sfx) => item.endsWith(sfx))) continue;
      const fullPath = path.resolve(dir, item);
      if (!fullPath.startsWith(rootDir + path.sep)) continue;
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        const rel = path.relative(rootDir, fullPath).split(path.sep).join('/');
        const archivePath = `${options.dirName}/${rel}`;
        if (
          options.embeddedProfileJson !== undefined &&
          archivePath === options.defaultProfileArchivePath
        ) {
          continue;
        }
        entries.push({ name: archivePath, data: fs.readFileSync(fullPath) });
      }
    }
  };

  walk(rootDir);

  if (options.embeddedProfileJson !== undefined) {
    entries.push({
      name: options.defaultProfileArchivePath,
      data: Buffer.from(options.embeddedProfileJson, 'utf8'),
    });
  }

  const workflowsRoot = path.resolve(__dirname, '.github', 'workflows');
  const workflowPath = path.resolve(workflowsRoot, options.workflowFileName);
  if (workflowPath.startsWith(workflowsRoot + path.sep) && fs.existsSync(workflowPath)) {
    const wfStat = fs.lstatSync(workflowPath);
    if (!wfStat.isSymbolicLink() && wfStat.isFile()) {
      entries.push({
        name: `.github/workflows/${options.workflowFileName}`,
        data: fs.readFileSync(workflowPath),
      });
    }
  }

  return entries;
}

function parseEmbeddedProfile(
  req: Request
): { ok: true; json?: string } | { ok: false; status: number; error: string } {
  if (req.method !== 'POST') return { ok: true };
  const body = req.body as { profileJson?: unknown } | null;
  if (!body || typeof body !== 'object' || body.profileJson === undefined || body.profileJson === null) {
    return { ok: true };
  }
  if (typeof body.profileJson !== 'string') {
    return { ok: false, status: 400, error: 'รูปแบบข้อมูลโปรไฟล์ไม่ถูกต้อง' };
  }
  if (Buffer.byteLength(body.profileJson, 'utf8') > MAX_EMBEDDED_PROFILE_BYTES) {
    return { ok: false, status: 413, error: 'ขนาดโปรไฟล์ใหญ่เกิน 2 MB' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.profileJson);
  } catch {
    return { ok: false, status: 400, error: 'ไม่สามารถอ่านข้อมูลโปรไฟล์ JSON ได้' };
  }
  const record = parsed as { schema?: unknown; scenes?: unknown } | null;
  if (
    !record ||
    typeof record !== 'object' ||
    record.schema !== 'padgrid-profile/1' ||
    !Array.isArray(record.scenes) ||
    record.scenes.length > 512
  ) {
    return { ok: false, status: 400, error: 'โปรไฟล์ต้องอยู่ในรูปแบบ padgrid-profile/1' };
  }
  return { ok: true, json: JSON.stringify(record, null, 2) };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  const handleAndroidZipDownload = (req: Request, res: Response) => {
    const parsed = parseEmbeddedProfile(req);
    if (!parsed.ok) {
      res.status(parsed.status).json({ error: parsed.error });
      return;
    }
    try {
      const entries = collectConfinedProjectEntries({
        dirName: 'android',
        skipNames: ANDROID_SKIP_NAMES,
        workflowFileName: 'build-android-apk.yml',
        defaultProfileArchivePath: DEFAULT_PROFILE_ARCHIVE_PATH,
        embeddedProfileJson: parsed.json,
      });
      if (entries.length === 0) {
        res.status(404).json({ error: 'ไม่พบไฟล์โปรเจกต์ Android ในเซิร์ฟเวอร์' });
        return;
      }
      const archive = buildZipArchive(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="padgrid-android-project.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(archive);
    } catch (err: unknown) {
      console.error('[android-project.zip] Failed to build archive:', err instanceof Error ? err.message : String(err));
      res.status(500).json({ error: 'ไม่สามารถสร้างไฟล์ ZIP โปรเจกต์ Android ได้' });
    }
  };

  const handlePcZipDownload = (req: Request, res: Response) => {
    const parsed = parseEmbeddedProfile(req);
    if (!parsed.ok) {
      res.status(parsed.status).json({ error: parsed.error });
      return;
    }
    try {
      const entries = collectConfinedProjectEntries({
        dirName: 'pc-windows',
        skipNames: PC_SKIP_NAMES,
        skipSuffixes: ['.pyc', '.pyo', '.exe'],
        workflowFileName: 'build-windows-exe.yml',
        defaultProfileArchivePath: PC_DEFAULT_PROFILE_ARCHIVE_PATH,
        embeddedProfileJson: parsed.json,
      });
      if (entries.length === 0) {
        res.status(404).json({ error: 'ไม่พบไฟล์โปรเจกต์ Windows PC ในเซิร์ฟเวอร์' });
        return;
      }
      const archive = buildZipArchive(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="padgrid-windows-pc.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(archive);
    } catch (err: unknown) {
      console.error('[pc-project.zip] Failed to build archive:', err instanceof Error ? err.message : String(err));
      res.status(500).json({ error: 'ไม่สามารถสร้างไฟล์ ZIP โปรเจกต์ Windows PC ได้' });
    }
  };

  app.get('/api/android-project.zip', handleAndroidZipDownload);
  app.post('/api/android-project.zip', handleAndroidZipDownload);
  app.get('/api/pc-project.zip', handlePcZipDownload);
  app.post('/api/pc-project.zip', handlePcZipDownload);

  app.post('/api/scan-screen', async (req: Request, res: Response) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'ไม่พบคีย์ Gemini API ในระบบ กรุณาตรวจสอบที่เมนู Settings > Secrets แล้วลองใหม่อีกครั้ง',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const body = req.body as {
      imageBase64?: unknown;
      mimeType?: unknown;
      precision?: unknown;
      orientation?: unknown;
    } | null;

    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'รูปแบบข้อมูลไม่ถูกต้อง', code: 'INVALID_BODY' });
      return;
    }

    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({
        error: 'รองรับเฉพาะไฟล์ภาพ PNG, JPEG หรือ WebP เท่านั้น',
        code: 'INVALID_MIME',
      });
      return;
    }

    let imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    if (imageBase64.startsWith('data:')) {
      const commaIdx = imageBase64.indexOf(',');
      if (commaIdx !== -1) {
        imageBase64 = imageBase64.slice(commaIdx + 1);
      }
    }

    if (!imageBase64 || imageBase64.length < 100) {
      res.status(400).json({ error: 'ไม่พบข้อมูลรูปภาพสำหรับสแกน', code: 'EMPTY_IMAGE' });
      return;
    }

    // ~10MB decoded cap (base64 is ~1.33x)
    if (imageBase64.length > 14_000_000) {
      res.status(413).json({ error: 'ขนาดรูปภาพใหญ่เกินไป กรุณาใช้ภาพขนาดไม่เกิน 10 MB', code: 'IMAGE_TOO_LARGE' });
      return;
    }

    const precision = body.precision === 'fast' ? 'low' : 'medium';
    const orientationHint = body.orientation === 'portrait' ? 'portrait (vertical)' : 'landscape (horizontal)';

    try {
      const ai = getGeminiClient();
      const parsed = await callGeminiScan(ai, mimeType, imageBase64, precision, orientationHint);
      const buttons = sanitizeButtons(parsed?.buttons);
      const sceneTitle =
        typeof parsed?.sceneTitle === 'string' && parsed.sceneTitle.trim().length > 0
          ? parsed.sceneTitle.trim().slice(0, 40)
          : '';

      res.json({ sceneTitle, buttons });
    } catch (err: unknown) {
      const status = typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[scan-screen] Gemini error:', status, msg);

      if (status === 400 || status === 401 || status === 403) {
        if (msg.includes('API_KEY') || msg.includes('PERMISSION_DENIED') || status === 403 || status === 401) {
          res.status(status).json({
            error: 'คีย์ Gemini API ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งาน กรุณาตรวจสอบที่ Settings > Secrets',
            code: 'AUTH_ERROR',
          });
          return;
        }
      }

      if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'โควตาการใช้งาน Gemini API เต็มชั่วคราว กรุณารอสักครู่หรือตรวจสอบคีย์ที่ Settings > Secrets',
          code: 'QUOTA_EXCEEDED',
        });
        return;
      }

      if (msg === 'EMPTY_MODEL_RESPONSE' || err instanceof SyntaxError) {
        res.status(502).json({
          error: 'ไม่สามารถอ่านผลลัพธ์จากภาพนี้ได้ ลองกดสแกนใหม่อีกครั้งหรือสลับเป็นโหมดสแกนละเอียด',
          code: 'PARSE_ERROR',
        });
        return;
      }

      res.status(500).json({
        error: 'เกิดข้อผิดพลาดระหว่างวิเคราะห์หน้าจอ กรุณาลองใหม่อีกครั้ง',
        code: 'SCAN_FAILED',
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PadGrid server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
