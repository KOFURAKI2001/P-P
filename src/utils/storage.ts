import type {
  AppSettings,
  GameProfile,
  MatchRegion,
  MatchRegionMode,
  RegionPatch,
  ScrollTrigger,
  ScrollZone,
} from '../types';
import { createDefaultProfiles } from '../data/demoGames';

const PROFILES_KEY = 'padgrid_profiles_v1';
const SETTINGS_KEY = 'padgrid_settings_v1';
const ACTIVE_PROFILE_KEY = 'padgrid_active_profile_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  glyphStyle: 'xbox',
  deadzone: 0.35,
  repeatMs: 155,
  cursorSpeed: 640,
  wrapAround: true,
  scanPrecision: 'fast',
  soundEnabled: true,
  hapticsEnabled: true,
  showNavGraph: true,
  showAllFrames: true,
  showVirtualPad: true,
  autoMatchScene: true,
  matchThreshold: 0.78,
  autoScanUnknown: false,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadProfiles(): GameProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return createDefaultProfiles();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as GameProfile[];
    }
    return createDefaultProfiles();
  } catch {
    return createDefaultProfiles();
  }
}

export function saveProfiles(profiles: GameProfile[]): boolean {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    return true;
  } catch {
    // Quota exceeded (e.g. very large uploaded data URLs): keep metadata without stripping user's in-memory state
    try {
      const trimmed = profiles.map((p) => ({
        ...p,
        scenes: p.scenes.map((s) =>
          s.imageUrl && s.imageUrl.length > 450_000
            ? { ...s, imageUrl: undefined }
            : s
        ),
      }));
      localStorage.setItem(PROFILES_KEY, JSON.stringify(trimmed));
      return false;
    } catch {
      return false;
    }
  }
}

export function loadActiveProfileId(profiles: GameProfile[]): string {
  try {
    const saved = localStorage.getItem(ACTIVE_PROFILE_KEY);
    if (saved && profiles.some((p) => p.id === saved)) return saved;
  } catch {
    // ignore
  }
  return profiles[0]?.id ?? '';
}

export function saveActiveProfileId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_PROFILE_KEY, id);
  } catch {
    // ignore
  }
}

export function parseImportedProfile(jsonText: string): GameProfile | null {
  try {
    const parsed = JSON.parse(jsonText) as Partial<GameProfile>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.name !== 'string' || !Array.isArray(parsed.scenes)) return null;
    const orientation: 'portrait' | 'landscape' =
      parsed.orientation === 'portrait' ? 'portrait' : 'landscape';
    const targetWidth =
      typeof parsed.targetWidth === 'number' && parsed.targetWidth >= 320
        ? Math.round(parsed.targetWidth)
        : orientation === 'portrait'
          ? 1080
          : 2400;
    const targetHeight =
      typeof parsed.targetHeight === 'number' && parsed.targetHeight >= 320
        ? Math.round(parsed.targetHeight)
        : orientation === 'portrait'
          ? 2400
          : 1080;

    const scenes = parsed.scenes
      .filter((s) => s && typeof s === 'object' && Array.isArray(s.buttons))
      .map((s, idx) => ({
        id: typeof s.id === 'string' && s.id ? s.id : `scene_imp_${idx}_${Date.now()}`,
        name: typeof s.name === 'string' && s.name ? s.name : `หน้าจอ ${idx + 1}`,
        orientation: s.orientation === 'portrait' ? 'portrait' as const : orientation,
        ...(typeof s.folder === 'string' && s.folder.trim()
          ? { folder: s.folder.trim().slice(0, 40) }
          : {}),
        ...(Array.isArray(s.groupSwitchKeys)
          ? (() => {
              const validSet = new Set(['B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'START', 'SELECT']);
              const clean = Array.from(
                new Set(
                  s.groupSwitchKeys.filter(
                    (k): k is 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'START' | 'SELECT' =>
                      typeof k === 'string' && validSet.has(k)
                  )
                )
              );
              return clean.length > 0 ? { groupSwitchKeys: clean } : {};
            })()
          : {}),
        fingerprint: s.fingerprint,
        demoKind: s.demoKind,
        backdropUrl: s.backdropUrl,
        defaultFocusId: s.defaultFocusId,
        buttons: s.buttons
          .filter((b) => b && b.box && typeof b.box.xmin === 'number')
          .map((b, bIdx) => {
            const primarySc =
              typeof b.shortcut === 'string' && b.shortcut !== 'NONE' ? b.shortcut : 'NONE';
            const rawExtras = Array.isArray(b.extraShortcuts) ? b.extraShortcuts : [];
            const validSet = new Set(['B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'START', 'SELECT']);
            const cleanAll: Array<'B' | 'X' | 'Y' | 'LB' | 'RB' | 'LT' | 'RT' | 'START' | 'SELECT'> = [];
            if (validSet.has(primarySc)) {
              cleanAll.push(primarySc as typeof cleanAll[number]);
            }
            for (const k of rawExtras) {
              if (typeof k === 'string' && validSet.has(k) && !cleanAll.includes(k as typeof cleanAll[number])) {
                cleanAll.push(k as typeof cleanAll[number]);
              }
            }
            const shortcut = cleanAll[0] ?? 'NONE';
            const extraShortcuts = cleanAll.slice(1);
            return {
              id: typeof b.id === 'string' && b.id ? b.id : `btn_imp_${bIdx}`,
              label: typeof b.label === 'string' ? b.label.slice(0, 48) : `ปุ่ม ${bIdx + 1}`,
              category: b.category ?? 'menu',
              shortcut,
              ...(extraShortcuts.length > 0 ? { extraShortcuts } : {}),
              gesture: b.gesture ?? 'tap',
              box: {
                ymin: Math.max(0, Math.min(1000, Math.round(b.box.ymin))),
                xmin: Math.max(0, Math.min(1000, Math.round(b.box.xmin))),
                ymax: Math.max(0, Math.min(1000, Math.round(b.box.ymax))),
                xmax: Math.max(0, Math.min(1000, Math.round(b.box.xmax))),
              },
              targetSceneId: b.targetSceneId,
              navOverrides: b.navOverrides,
              ...(b.shortcutOnly === true ? { shortcutOnly: true } : {}),
              ...(b.navGroup === 2 ? { navGroup: 2 as const } : {}),
            };
          }),
        ...(Array.isArray(s.scrollZones) && s.scrollZones.length > 0
          ? {
              scrollZones: s.scrollZones
                .filter((z): z is ScrollZone => Boolean(z && z.box && typeof z.box.xmin === 'number'))
                .slice(0, 24)
                .map((z, zIdx) => {
                  const rawTriggers = Array.isArray(z.triggers) ? z.triggers : [];
                  const validTriggers = rawTriggers.filter(
                    (t): t is ScrollTrigger =>
                      t === 'right_stick' || t === 'triggers' || t === 'bumpers' || t === 'edge'
                  );
                  const ymin = Math.max(0, Math.min(992, Math.round(Math.min(z.box.ymin, z.box.ymax))));
                  const xmin = Math.max(0, Math.min(992, Math.round(Math.min(z.box.xmin, z.box.xmax))));
                  const ymax = Math.max(ymin + 8, Math.min(1000, Math.round(Math.max(z.box.ymin, z.box.ymax))));
                  const xmax = Math.max(xmin + 8, Math.min(1000, Math.round(Math.max(z.box.xmin, z.box.xmax))));
                  return {
                    id: typeof z.id === 'string' && z.id ? z.id.slice(0, 64) : `scroll_imp_${zIdx}`,
                    label: typeof z.label === 'string' && z.label ? z.label.slice(0, 48) : `โซนเลื่อน ${zIdx + 1}`,
                    axis: z.axis === 'horizontal' ? 'horizontal' as const : 'vertical' as const,
                    style: z.style === 'drag' || z.style === 'wheel' ? z.style : 'inherit' as const,
                    distancePct: Math.max(20, Math.min(90, Math.round(Number(z.distancePct) || 55))),
                    durationMs: Math.max(80, Math.min(600, Math.round(Number(z.durationMs) || 180))),
                    wheelSteps: Math.max(1, Math.min(10, Math.round(Number(z.wheelSteps) || 3))),
                    invert: Boolean(z.invert),
                    triggers: (validTriggers.length > 0
                      ? validTriggers
                      : ['right_stick', 'triggers', 'edge']) as ScrollTrigger[],
                    box: { ymin, xmin, ymax, xmax },
                  };
                }),
            }
          : {}),
        ...(s.autoMatchEnabled === false ? { autoMatchEnabled: false } : {}),
        ...(Array.isArray(s.matchRegions) && s.matchRegions.length > 0
          ? {
              matchRegions: s.matchRegions
                .filter((r): r is MatchRegion => Boolean(r && r.box && typeof r.box.xmin === 'number'))
                .slice(0, 16)
                .map((r, rIdx) => {
                  const mode: MatchRegionMode = r.mode === 'ignore' ? 'ignore' : 'include';
                  const ymin = Math.max(0, Math.min(992, Math.round(Math.min(r.box.ymin, r.box.ymax))));
                  const xmin = Math.max(0, Math.min(992, Math.round(Math.min(r.box.xmin, r.box.xmax))));
                  const ymax = Math.max(ymin + 8, Math.min(1000, Math.round(Math.max(r.box.ymin, r.box.ymax))));
                  const xmax = Math.max(xmin + 8, Math.min(1000, Math.round(Math.max(r.box.xmin, r.box.xmax))));
                  const validPatch = (p: unknown): p is RegionPatch => {
                    if (!p || typeof p !== 'object') return false;
                    const rec = p as Record<string, unknown>;
                    const w = Number(rec.w);
                    const h = Number(rec.h);
                    return (
                      Number.isInteger(w) &&
                      Number.isInteger(h) &&
                      w >= 4 &&
                      w <= 32 &&
                      h >= 4 &&
                      h <= 32 &&
                      typeof rec.luma === 'string' &&
                      typeof rec.edge === 'string' &&
                      typeof rec.r === 'string' &&
                      typeof rec.g === 'string' &&
                      typeof rec.b === 'string'
                    );
                  };
                  return {
                    id: typeof r.id === 'string' && r.id ? r.id.slice(0, 64) : `roi_imp_${rIdx}`,
                    label:
                      typeof r.label === 'string' && r.label
                        ? r.label.slice(0, 48)
                        : mode === 'include'
                          ? `จุดตรวจ ${rIdx + 1}`
                          : `ละเว้น ${rIdx + 1}`,
                    mode,
                    box: { ymin, xmin, ymax, xmax },
                    ...(mode === 'include' && validPatch(r.patch) ? { patch: r.patch } : {}),
                  };
                }),
            }
          : {}),
        ...(Array.isArray(s.nextSceneIds) && s.nextSceneIds.length > 0
          ? {
              nextSceneIds: Array.from(
                new Set(
                  s.nextSceneIds
                    .filter((tid): tid is string => typeof tid === 'string' && tid.trim().length > 0)
                    .map((tid) => tid.trim().slice(0, 64))
                )
              ).slice(0, 128),
            }
          : {}),
      }));

    if (scenes.length === 0) return null;

    return {
      id: `profile_${Date.now().toString(36)}`,
      name: parsed.name.slice(0, 60),
      orientation,
      targetWidth,
      targetHeight,
      scenes,
      isBuiltIn: false,
      updatedAt: Date.now(),
    };
  } catch {
    return null;
  }
}
