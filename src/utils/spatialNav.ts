import type {
  Box2D,
  ButtonCategory,
  Direction,
  GameScene,
  GlyphStyle,
  NavGroup,
  ScrollAxis,
  ScrollTrigger,
  ScrollZone,
  ShortcutKey,
  VirtualButton,
} from '../types';

export function getButtonNavGroup(btn: Pick<VirtualButton, 'navGroup'>): NavGroup {
  return btn.navGroup === 2 ? 2 : 1;
}

export function sceneHasTwoGroups(buttons: ReadonlyArray<VirtualButton>): boolean {
  let has1 = false;
  let has2 = false;
  for (const b of buttons) {
    if (b.shortcutOnly) continue;
    if (getButtonNavGroup(b) === 2) has2 = true;
    else has1 = true;
    if (has1 && has2) return true;
  }
  return false;
}

export function getBoxCenter(box: Box2D): { x: number; y: number } {
  return {
    x: (box.xmin + box.xmax) / 2,
    y: (box.ymin + box.ymax) / 2,
  };
}

export function clampBox(box: Box2D): Box2D {
  const xmin = Math.max(0, Math.min(980, Math.round(Math.min(box.xmin, box.xmax))));
  const xmax = Math.max(xmin + 16, Math.min(1000, Math.round(Math.max(box.xmin, box.xmax))));
  const ymin = Math.max(0, Math.min(980, Math.round(Math.min(box.ymin, box.ymax))));
  const ymax = Math.max(ymin + 16, Math.min(1000, Math.round(Math.max(box.ymin, box.ymax))));
  return { ymin, xmin, ymax, xmax };
}

export function toPixelCoords(
  normX: number,
  normY: number,
  targetWidth: number,
  targetHeight: number
): { px: number; py: number } {
  return {
    px: Math.round((Math.max(0, Math.min(1000, normX)) / 1000) * targetWidth),
    py: Math.round((Math.max(0, Math.min(1000, normY)) / 1000) * targetHeight),
  };
}

function spanOverlap(aMin: number, aMax: number, bMin: number, bMax: number): number {
  return Math.max(0, Math.min(aMax, bMax) - Math.max(aMin, bMin));
}

function spanGap(aMin: number, aMax: number, bMin: number, bMax: number): number {
  if (aMax < bMin) return bMin - aMax;
  if (bMax < aMin) return aMin - bMax;
  return 0;
}

/**
 * Spatial navigation resolver inspired by console / Android TV focus engines.
 * Respects explicit `navOverrides` first, then selects the most intuitive
 * candidate along the pressed cardinal direction.
 */
export function findNextButton(
  buttons: VirtualButton[],
  currentId: string | null,
  direction: Direction,
  wrapAround: boolean,
  activeGroup?: NavGroup
): VirtualButton | null {
  const navigable = buttons.filter(
    (b) => !b.shortcutOnly && (activeGroup === undefined || getButtonNavGroup(b) === activeGroup)
  );
  if (navigable.length === 0) return null;
  const current = navigable.find((b) => b.id === currentId);
  if (!current) return pickDefaultButton(buttons, undefined, activeGroup);
  if (navigable.length === 1) return current;

  const overrideId = current.navOverrides?.[direction];
  if (overrideId) {
    const overrideTarget = navigable.find((b) => b.id === overrideId);
    if (overrideTarget) return overrideTarget;
  }

  const curCenter = getBoxCenter(current.box);
  const isHorizontal = direction === 'left' || direction === 'right';
  const sign = direction === 'right' || direction === 'down' ? 1 : -1;

  let best: VirtualButton | null = null;
  let bestScore = Infinity;

  for (const cand of navigable) {
    if (cand.id === current.id) continue;
    const candCenter = getBoxCenter(cand.box);

    const deltaPrimary = isHorizontal
      ? (candCenter.x - curCenter.x) * sign
      : (candCenter.y - curCenter.y) * sign;

    // Must lie ahead on the primary axis
    if (deltaPrimary <= 4) continue;

    const edgeGap = isHorizontal
      ? sign > 0
        ? Math.max(0, cand.box.xmin - current.box.xmax)
        : Math.max(0, current.box.xmin - cand.box.xmax)
      : sign > 0
        ? Math.max(0, cand.box.ymin - current.box.ymax)
        : Math.max(0, current.box.ymin - cand.box.ymax);

    const crossOverlap = isHorizontal
      ? spanOverlap(current.box.ymin, current.box.ymax, cand.box.ymin, cand.box.ymax)
      : spanOverlap(current.box.xmin, current.box.xmax, cand.box.xmin, cand.box.xmax);

    const crossGap = isHorizontal
      ? spanGap(current.box.ymin, current.box.ymax, cand.box.ymin, cand.box.ymax)
      : spanGap(current.box.xmin, current.box.xmax, cand.box.xmin, cand.box.xmax);

    const deltaCross = isHorizontal
      ? Math.abs(candCenter.y - curCenter.y)
      : Math.abs(candCenter.x - curCenter.x);

    // Strongly favor aligned candidates sharing a row/column span
    const primaryMetric = edgeGap * 0.65 + deltaPrimary * 0.35;
    const crossMetric = crossOverlap > 4 ? deltaCross * 0.35 : crossGap * 2.6 + deltaCross * 0.45;
    const conePenalty = crossOverlap <= 0 && deltaCross > deltaPrimary * 1.45 ? 360 : 0;

    const score = primaryMetric + crossMetric + conePenalty;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  if (best) return best;

  if (wrapAround) {
    let wrapBest: VirtualButton | null = null;
    let wrapScore = Infinity;
    for (const cand of navigable) {
      if (cand.id === current.id) continue;
      const candCenter = getBoxCenter(cand.box);
      const posPrimary = isHorizontal ? candCenter.x * sign : candCenter.y * sign;
      const deltaCross = isHorizontal
        ? Math.abs(candCenter.y - curCenter.y)
        : Math.abs(candCenter.x - curCenter.x);
      // Lowest posPrimary is farthest opposite edge
      const score = posPrimary + deltaCross * 1.8;
      if (score < wrapScore) {
        wrapScore = score;
        wrapBest = cand;
      }
    }
    return wrapBest;
  }

  return null;
}

export function computeNeighborMap(
  buttons: VirtualButton[],
  currentId: string | null,
  wrapAround: boolean,
  activeGroup?: NavGroup
): Record<Direction, VirtualButton | null> {
  return {
    up: findNextButton(buttons, currentId, 'up', wrapAround, activeGroup),
    down: findNextButton(buttons, currentId, 'down', wrapAround, activeGroup),
    left: findNextButton(buttons, currentId, 'left', wrapAround, activeGroup),
    right: findNextButton(buttons, currentId, 'right', wrapAround, activeGroup),
  };
}

export function pickDefaultButton(
  buttons: VirtualButton[],
  preferredId?: string,
  activeGroup?: NavGroup
): VirtualButton | null {
  const navigable = buttons.filter(
    (b) => !b.shortcutOnly && (activeGroup === undefined || getButtonNavGroup(b) === activeGroup)
  );
  if (navigable.length === 0) return null;
  if (preferredId) {
    const found = navigable.find((b) => b.id === preferredId);
    if (found) return found;
  }
  // Prefer a prominent action button, otherwise top-left-most navigable button
  const primary = navigable.find((b) => b.category === 'action');
  if (primary) return primary;
  return [...navigable].sort((a, b) => a.box.ymin + a.box.xmin - (b.box.ymin + b.box.xmin))[0];
}

export function findButtonAtPoint(
  buttons: VirtualButton[],
  x: number,
  y: number
): VirtualButton | null {
  // Prefer smallest area box if nested
  const matches = buttons.filter(
    (b) => x >= b.box.xmin && x <= b.box.xmax && y >= b.box.ymin && y <= b.box.ymax
  );
  if (matches.length === 0) return null;
  return matches.sort((a, b) => {
    const areaA = (a.box.xmax - a.box.xmin) * (a.box.ymax - a.box.ymin);
    const areaB = (b.box.xmax - b.box.xmin) * (b.box.ymax - b.box.ymin);
    return areaA - areaB;
  })[0];
}

export type HitTargetKind = 'button' | 'roi' | 'scroll';

export interface HitCandidate {
  kind: HitTargetKind;
  id: string;
  label: string;
  box: Box2D;
  area: number;
  roiMode?: 'include' | 'ignore';
}

const HIT_KIND_PRIORITY: Record<HitTargetKind, number> = {
  button: 0,
  roi: 1,
  scroll: 2,
};

export function collectHitCandidates(
  scene: GameScene,
  x: number,
  y: number,
  opts: {
    showButtons?: boolean;
    showScrollZones?: boolean;
    showMatchRegions?: boolean;
  } = {}
): HitCandidate[] {
  const { showButtons = true, showScrollZones = true, showMatchRegions = true } = opts;
  const found: HitCandidate[] = [];
  if (showButtons) {
    for (const b of scene.buttons) {
      if (x >= b.box.xmin && x <= b.box.xmax && y >= b.box.ymin && y <= b.box.ymax) {
        found.push({
          kind: 'button',
          id: b.id,
          label: b.label,
          box: b.box,
          area: Math.max(1, (b.box.xmax - b.box.xmin) * (b.box.ymax - b.box.ymin)),
        });
      }
    }
  }
  if (showMatchRegions && scene.matchRegions) {
    for (const r of scene.matchRegions) {
      if (x >= r.box.xmin && x <= r.box.xmax && y >= r.box.ymin && y <= r.box.ymax) {
        const prefix = r.mode === 'include' ? '◎' : '⊘';
        found.push({
          kind: 'roi',
          id: r.id,
          label: `${prefix} ${r.label}`,
          box: r.box,
          area: Math.max(1, (r.box.xmax - r.box.xmin) * (r.box.ymax - r.box.ymin)),
          roiMode: r.mode,
        });
      }
    }
  }
  if (showScrollZones && scene.scrollZones) {
    for (const z of scene.scrollZones) {
      if (x >= z.box.xmin && x <= z.box.xmax && y >= z.box.ymin && y <= z.box.ymax) {
        const arrow = z.axis === 'horizontal' ? '↔' : '↕';
        found.push({
          kind: 'scroll',
          id: z.id,
          label: `${arrow} ${z.label}`,
          box: z.box,
          area: Math.max(1, (z.box.xmax - z.box.xmin) * (z.box.ymax - z.box.ymin)),
        });
      }
    }
  }
  found.sort((a, b) => a.area - b.area || HIT_KIND_PRIORITY[a.kind] - HIT_KIND_PRIORITY[b.kind]);
  return found;
}

export function pickHitCandidate(
  candidates: HitCandidate[],
  currentKey: { kind: HitTargetKind; id: string } | null,
  cycle: boolean
): { candidate: HitCandidate | null; index: number; total: number } {
  if (candidates.length === 0) {
    return { candidate: null, index: 0, total: 0 };
  }
  if (cycle && currentKey) {
    const idx = candidates.findIndex((c) => c.kind === currentKey.kind && c.id === currentKey.id);
    if (idx >= 0) {
      const next = (idx + 1) % candidates.length;
      return { candidate: candidates[next], index: next + 1, total: candidates.length };
    }
  }
  return { candidate: candidates[0], index: 1, total: candidates.length };
}

export function formatGlyph(
  key: 'A' | 'B' | 'X' | 'Y' | ShortcutKey,
  style: GlyphStyle
): string {
  if (key === 'NONE') return 'ไม่มี';
  if (style === 'playstation') {
    const map: Record<string, string> = {
      A: '✕',
      B: '○',
      X: '□',
      Y: '△',
      LB: 'L1',
      RB: 'R1',
      LT: 'L2',
      RT: 'R2',
      START: 'OPT',
      SELECT: 'SHR',
    };
    return map[key] ?? key;
  }
  if (style === 'nintendo') {
    const map: Record<string, string> = {
      A: 'B',
      B: 'A',
      X: 'Y',
      Y: 'X',
      LB: 'L',
      RB: 'R',
      LT: 'ZL',
      RT: 'ZR',
      START: '+',
      SELECT: '−',
    };
    return map[key] ?? key;
  }
  if (key === 'START') return '≡';
  if (key === 'SELECT') return '⧉';
  return key;
}

export function getFaceButtonStyle(key: 'A' | ShortcutKey): string {
  switch (key) {
    case 'A':
      return 'bg-[#16A34A] text-white border-[#22C55E]/70';
    case 'B':
      return 'bg-[#DC2626] text-white border-[#EF4444]/70';
    case 'X':
      return 'bg-[#0284C7] text-white border-[#38BDF8]/70';
    case 'Y':
      return 'bg-[#D97706] text-[#0B0E14] border-[#F5A524]/80';
    default:
      return 'bg-[#1F2633] text-[#F1F4F9] border-white/25';
  }
}

export const CATEGORY_LABELS: Record<ButtonCategory, string> = {
  menu: 'เมนูหลัก',
  action: 'ปุ่มแอ็กชัน',
  back: 'ย้อนกลับ / ปิด',
  tab: 'แท็บหมวด',
  toggle: 'สวิตช์ตั้งค่า',
  slot: 'ช่องไอเทม / ด่าน',
};

export const SHORTCUT_OPTIONS: ShortcutKey[] = [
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
];

const VALID_EXTRA_SHORTCUTS = new Set<Exclude<ShortcutKey, 'NONE'>>(
  SHORTCUT_OPTIONS.filter((k): k is Exclude<ShortcutKey, 'NONE'> => k !== 'NONE')
);

/** Returns all unique non-NONE shortcut keys bound to a virtual button in order (primary first). */
export function getButtonShortcuts(btn: Pick<VirtualButton, 'shortcut' | 'extraShortcuts'>): Exclude<ShortcutKey, 'NONE'>[] {
  const out: Exclude<ShortcutKey, 'NONE'>[] = [];
  if (btn.shortcut && btn.shortcut !== 'NONE' && VALID_EXTRA_SHORTCUTS.has(btn.shortcut)) {
    out.push(btn.shortcut);
  }
  if (Array.isArray(btn.extraShortcuts)) {
    for (const k of btn.extraShortcuts) {
      if (VALID_EXTRA_SHORTCUTS.has(k) && !out.includes(k)) {
        out.push(k);
      }
    }
  }
  return out;
}

export function buttonHasShortcut(
  btn: Pick<VirtualButton, 'shortcut' | 'extraShortcuts'>,
  code: ShortcutKey
): boolean {
  if (code === 'NONE') return false;
  return getButtonShortcuts(btn).includes(code);
}

/** Returns a button copy with normalized primary `shortcut` and optional `extraShortcuts`. */
export function applyButtonShortcuts(
  btn: VirtualButton,
  keys: ReadonlyArray<ShortcutKey>
): VirtualButton {
  const clean: Exclude<ShortcutKey, 'NONE'>[] = [];
  for (const k of keys) {
    if (k !== 'NONE' && VALID_EXTRA_SHORTCUTS.has(k) && !clean.includes(k)) {
      clean.push(k);
    }
  }
  const shortcut: ShortcutKey = clean[0] ?? 'NONE';
  const extras = clean.slice(1);
  if (extras.length > 0) {
    return { ...btn, shortcut, extraShortcuts: extras };
  }
  const { extraShortcuts: _removed, ...rest } = btn;
  return { ...rest, shortcut };
}

export const SCROLL_TRIGGER_LABELS: Record<ScrollTrigger, string> = {
  right_stick: 'อนาล็อกขวา',
  triggers: 'LT / RT',
  bumpers: 'LB / RB',
  edge: 'สุดขอบรายการ',
};

export const ALL_SCROLL_TRIGGERS: ScrollTrigger[] = [
  'right_stick',
  'triggers',
  'bumpers',
  'edge',
];

export function pickScrollZone(
  scrollZones: ScrollZone[] | undefined,
  focusedBtn: VirtualButton | null,
  trigger: ScrollTrigger,
  axisHint?: ScrollAxis
): ScrollZone | null {
  if (!scrollZones || scrollZones.length === 0) return null;
  let candidates = scrollZones.filter((z) => z.triggers.includes(trigger));
  if (candidates.length === 0) return null;
  if (axisHint) {
    const matchingAxis = candidates.filter((z) => z.axis === axisHint);
    if (matchingAxis.length > 0) candidates = matchingAxis;
  }
  if (focusedBtn) {
    const fc = getBoxCenter(focusedBtn.box);
    const containing = candidates.filter(
      (z) => fc.x >= z.box.xmin && fc.x <= z.box.xmax && fc.y >= z.box.ymin && fc.y <= z.box.ymax
    );
    if (containing.length > 0) {
      return [...containing].sort((a, b) => {
        const areaA = (a.box.xmax - a.box.xmin) * (a.box.ymax - a.box.ymin);
        const areaB = (b.box.xmax - b.box.xmin) * (b.box.ymax - b.box.ymin);
        return areaA - areaB;
      })[0];
    }
  }
  return candidates[0];
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
