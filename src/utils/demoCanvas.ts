import type { Box2D, DemoGameState, DemoSceneKind } from '../types';
import { DEMO_ASSETS, DEMO_ITEMS, DEMO_SCENE_BUTTONS, DEMO_STAGES } from '../data/demoGames';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function boxToRect(box: Box2D, w: number, h: number) {
  const x = (box.xmin / 1000) * w;
  const y = (box.ymin / 1000) * h;
  return {
    x,
    y,
    rw: ((box.xmax - box.xmin) / 1000) * w,
    rh: ((box.ymax - box.ymin) / 1000) * h,
  };
}

/**
 * Renders a built-in interactive demo screen onto an offscreen canvas so Gemini Vision
 * receives a genuine pixel-accurate screenshot when the user presses "Scan Screen".
 */
export async function renderDemoSceneToCanvas(
  demoKind: DemoSceneKind,
  state: DemoGameState
): Promise<HTMLCanvasElement> {
  const isPortrait = demoKind === 'portrait_sanctuary';
  const W = isPortrait ? 720 : 1280;
  const H = isPortrait ? 1280 : 720;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');

  const assetUrl =
    demoKind === 'rpg_armory'
      ? DEMO_ASSETS.armory
      : demoKind === 'rpg_arena'
        ? DEMO_ASSETS.arena
        : demoKind === 'portrait_sanctuary'
          ? DEMO_ASSETS.sanctuary
          : DEMO_ASSETS.lobby;

  try {
    const img = await loadImage(assetUrl);
    ctx.drawImage(img, 0, 0, W, H);
  } catch {
    ctx.fillStyle = '#181E2A';
    ctx.fillRect(0, 0, W, H);
  }

  // Soft scrim matching the UI overlay
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(9, 12, 18, 0.55)');
  grad.addColorStop(0.5, demoKind === 'rpg_settings' ? 'rgba(9, 12, 18, 0.72)' : 'rgba(9, 12, 18, 0.18)');
  grad.addColorStop(1, 'rgba(9, 12, 18, 0.78)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (demoKind === 'rpg_settings') {
    drawRoundedRect(ctx, W * 0.16, H * 0.088, W * 0.68, H * 0.83, 18);
    ctx.fillStyle = 'rgba(15, 20, 30, 0.94)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 28px "IBM Plex Sans Thai", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('ตั้งค่าเกม', W * 0.196, H * 0.148);
  }

  if (demoKind === 'rpg_armory') {
    drawRoundedRect(ctx, W * 0.584, H * 0.192, W * 0.384, H * 0.73, 14);
    ctx.fillStyle = 'rgba(14, 19, 28, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const buttons = DEMO_SCENE_BUTTONS[demoKind];
  const armoryItems = DEMO_ITEMS.filter((i) => i.type === state.armoryTab);

  for (const btn of buttons) {
    const { x, y, rw, rh } = boxToRect(btn.box, W, H);
    const isPrimary = btn.category === 'action';
    const isBack = btn.category === 'back';
    const isSlot = btn.category === 'slot';
    const isToggle = btn.category === 'toggle';

    drawRoundedRect(ctx, x, y, rw, rh, isSlot ? 12 : 10);
    if (isPrimary) {
      ctx.fillStyle = btn.id === 'arm_upgrade' ? '#243044' : '#D97706';
    } else if (isBack) {
      ctx.fillStyle = 'rgba(30, 36, 48, 0.92)';
    } else if (isSlot) {
      const stageMatch = btn.id === `arena_stage_${state.selectedStage}`;
      ctx.fillStyle = stageMatch ? 'rgba(34, 42, 56, 0.92)' : 'rgba(15, 20, 30, 0.84)';
    } else {
      ctx.fillStyle = 'rgba(17, 23, 34, 0.86)';
    }
    ctx.fill();
    ctx.strokeStyle = isPrimary ? '#FBBF24' : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = isPrimary ? 2.5 : 1.5;
    ctx.stroke();

    let text = btn.label;
    if (btn.id.startsWith('arm_slot_')) {
      const idx = Number(btn.id.slice(-1));
      text = armoryItems[idx]?.name ?? btn.label;
    } else if (btn.id.startsWith('arena_stage_')) {
      const idx = Number(btn.id.slice(-1)) - 1;
      text = DEMO_STAGES[idx]?.name ?? btn.label;
    }

    ctx.fillStyle = isPrimary && btn.id !== 'arm_upgrade' ? '#0B0E14' : '#F8FAFC';
    const fontSize = isPrimary && rw > 280 ? 30 : isPortrait ? 24 : 21;
    ctx.font = `600 ${fontSize}px "IBM Plex Sans Thai", sans-serif`;
    ctx.textAlign = isToggle && !isPortrait ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    const textX = isToggle && !isPortrait ? x + 28 : x + rw / 2;
    ctx.fillText(text, textX, y + rh / 2);

    if (isToggle && !isPortrait) {
      const onMap: Record<string, boolean> = {
        set_sfx: state.settings.sfx,
        set_music: state.settings.music,
        set_fps: state.settings.fps60,
        set_autolock: state.settings.autoLock,
        set_vib: state.settings.vibration,
      };
      const isOn = onMap[btn.id] ?? false;
      drawRoundedRect(ctx, x + rw - 88, y + rh / 2 - 16, 62, 32, 16);
      ctx.fillStyle = isOn ? '#16A34A' : '#334155';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(isOn ? x + rw - 42 : x + rw - 72, y + rh / 2, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    }
  }

  return canvas;
}

export async function renderDemoSceneToBase64(
  demoKind: DemoSceneKind,
  state: DemoGameState
): Promise<{ imageBase64: string; mimeType: 'image/jpeg' }> {
  const canvas = await renderDemoSceneToCanvas(demoKind, state);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  return {
    imageBase64: dataUrl.split(',')[1] ?? '',
    mimeType: 'image/jpeg',
  };
}

/**
 * Resizes an image data URL or URL to at most `maxDim` pixels on its longest edge
 * so API calls stay crisp and well under payload limits.
 */
export async function imageUrlToScanPayload(
  src: string,
  maxDim = 1440
): Promise<{ imageBase64: string; mimeType: 'image/jpeg' }> {
  const img = await loadImage(src);
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1280, img.naturalHeight || 720));
  const w = Math.max(64, Math.round((img.naturalWidth || 1280) * scale));
  const h = Math.max(64, Math.round((img.naturalHeight || 720) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.drawImage(img, 0, 0, w, h);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  return {
    imageBase64: dataUrl.split(',')[1] ?? '',
    mimeType: 'image/jpeg',
  };
}

export function videoFrameToScanPayload(
  video: HTMLVideoElement,
  maxDim = 1440
): { imageBase64: string; mimeType: 'image/jpeg'; width: number; height: number } {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    throw new Error('ภาพจากสตรีมยังไม่พร้อมใช้งาน');
  }
  const scale = Math.min(1, maxDim / Math.max(vw, vh));
  const w = Math.max(64, Math.round(vw * scale));
  const h = Math.max(64, Math.round(vh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable');
  ctx.drawImage(video, 0, 0, w, h);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  return {
    imageBase64: dataUrl.split(',')[1] ?? '',
    mimeType: 'image/jpeg',
    width: vw,
    height: vh,
  };
}

export async function readFileAsResizedDataUrl(
  file: File,
  maxDim = 1600
): Promise<{ dataUrl: string; width: number; height: number }> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ภาพได้'));
    reader.readAsDataURL(file);
  });

  const img = await loadImage(rawUrl);
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  const scale = Math.min(1, maxDim / Math.max(nw, nh));
  const w = Math.max(64, Math.round(nw * scale));
  const h = Math.max(64, Math.round(nh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl: rawUrl, width: nw, height: nh };
  ctx.drawImage(img, 0, 0, w, h);
  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    width: nw,
    height: nh,
  };
}
