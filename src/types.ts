export interface Box2D {
  /** 0..1000 normalized from top edge */
  ymin: number;
  /** 0..1000 normalized from left edge */
  xmin: number;
  /** 0..1000 normalized from top edge */
  ymax: number;
  /** 0..1000 normalized from left edge */
  xmax: number;
}

export type ButtonCategory = 'menu' | 'action' | 'back' | 'tab' | 'toggle' | 'slot';

export type ShortcutKey =
  | 'NONE'
  | 'B'
  | 'X'
  | 'Y'
  | 'LB'
  | 'RB'
  | 'LT'
  | 'RT'
  | 'START'
  | 'SELECT';

export type GestureType = 'tap' | 'hold' | 'double_tap';

export type Direction = 'up' | 'down' | 'left' | 'right';

export type NavOverrides = Partial<Record<Direction, string>>;

export interface VirtualButton {
  id: string;
  label: string;
  category: ButtonCategory;
  shortcut: ShortcutKey;
  gesture: GestureType;
  box: Box2D;
  /** Optional scene ID to jump to when activated */
  targetSceneId?: string;
  /** Optional explicit neighbor overrides for irregular menus */
  navOverrides?: NavOverrides;
}

export type DemoSceneKind =
  | 'rpg_lobby'
  | 'rpg_armory'
  | 'rpg_arena'
  | 'rpg_settings'
  | 'portrait_sanctuary';

export type Orientation = 'landscape' | 'portrait';

export interface SceneFingerprint {
  w: number;
  h: number;
  orientation: Orientation;
  /** Base64-encoded Uint8Array (0..255) per channel */
  luma: string;
  edge: string;
  r: string;
  g: string;
  b: string;
}

export interface SceneMatchCandidate {
  sceneId: string;
  sceneName: string;
  /** 0..1 similarity score */
  score: number;
  matched: boolean;
}

export interface GameScene {
  id: string;
  name: string;
  orientation: Orientation;
  /** For uploaded screenshots (data URL or object URL) or static image */
  imageUrl?: string;
  /** Compact visual signature used for instant local auto-scene matching */
  fingerprint?: SceneFingerprint;
  /** For built-in interactive showcase scenes */
  demoKind?: DemoSceneKind;
  /** Optional fallback background asset for demo scenes */
  backdropUrl?: string;
  buttons: VirtualButton[];
  defaultFocusId?: string;
  lastScannedAt?: number;
}

export interface GameProfile {
  id: string;
  name: string;
  orientation: Orientation;
  targetWidth: number;
  targetHeight: number;
  scenes: GameScene[];
  isBuiltIn?: boolean;
  updatedAt: number;
}

export type GlyphStyle = 'xbox' | 'playstation' | 'nintendo';

export type ScanPrecision = 'fast' | 'accurate';

export interface AppSettings {
  glyphStyle: GlyphStyle;
  deadzone: number;
  repeatMs: number;
  cursorSpeed: number;
  wrapAround: boolean;
  scanPrecision: ScanPrecision;
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  showNavGraph: boolean;
  showAllFrames: boolean;
  showVirtualPad: boolean;
  autoMatchScene: boolean;
  /** 0.60..0.95 minimum similarity to switch scenes automatically */
  matchThreshold: number;
  autoScanUnknown: boolean;
}

export type StageMode = 'play' | 'edit' | 'cursor';

export type AppTab = 'studio' | 'profiles' | 'controller' | 'export';

export type PadInputCode =
  | 'A'
  | 'B'
  | 'X'
  | 'Y'
  | 'LB'
  | 'RB'
  | 'LT'
  | 'RT'
  | 'SELECT'
  | 'START'
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT';

export interface TapRipple {
  id: number;
  /** 0..1000 normalized */
  x: number;
  /** 0..1000 normalized */
  y: number;
  pixelX: number;
  pixelY: number;
  label: string;
  gesture: GestureType;
}

export interface ActionToast {
  id: number;
  text: string;
  detail?: string;
  tone: 'neutral' | 'success' | 'error';
}

export interface DemoWeapon {
  id: string;
  name: string;
  type: 'weapon' | 'armor';
  rarity: string;
  level: number;
  atk: number;
  def: number;
  desc: string;
}

export interface DemoGameState {
  gold: number;
  gems: number;
  mailClaimed: boolean;
  questClaimed: boolean;
  armoryTab: 'weapon' | 'armor';
  selectedItemId: string;
  equippedWeaponId: string;
  equippedArmorId: string;
  itemLevels: Record<string, number>;
  selectedStage: number;
  battleStarted: boolean;
  settings: {
    sfx: boolean;
    music: boolean;
    fps60: boolean;
    autoLock: boolean;
    vibration: boolean;
  };
  sanctuaryFloor: number;
  sanctuarySummons: number;
  sanctuaryAuto: boolean;
  sanctuaryRewardClaimed: boolean;
}

export interface LiveSourceState {
  kind: 'none' | 'screen' | 'camera';
  stream: MediaStream | null;
}

export interface GamepadSnapshot {
  connected: boolean;
  id: string;
  mapping: string;
  buttons: boolean[];
  axes: [number, number, number, number];
}
