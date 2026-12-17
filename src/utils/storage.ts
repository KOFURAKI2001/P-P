import type { AppSettings, GameProfile } from '../types';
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
        fingerprint: s.fingerprint,
        demoKind: s.demoKind,
        backdropUrl: s.backdropUrl,
        defaultFocusId: s.defaultFocusId,
        buttons: s.buttons
          .filter((b) => b && b.box && typeof b.box.xmin === 'number')
          .map((b, bIdx) => ({
            id: typeof b.id === 'string' && b.id ? b.id : `btn_imp_${bIdx}`,
            label: typeof b.label === 'string' ? b.label.slice(0, 48) : `ปุ่ม ${bIdx + 1}`,
            category: b.category ?? 'menu',
            shortcut: b.shortcut ?? 'NONE',
            gesture: b.gesture ?? 'tap',
            box: {
              ymin: Math.max(0, Math.min(1000, Math.round(b.box.ymin))),
              xmin: Math.max(0, Math.min(1000, Math.round(b.box.xmin))),
              ymax: Math.max(0, Math.min(1000, Math.round(b.box.ymax))),
              xmax: Math.max(0, Math.min(1000, Math.round(b.box.xmax))),
            },
            targetSceneId: b.targetSceneId,
            navOverrides: b.navOverrides,
          })),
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
