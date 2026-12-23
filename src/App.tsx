import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Camera,
  Eye,
  EyeOff,
  Gamepad2,
  GitBranch,
  ImagePlus,
  Layers,
  Loader2,
  Monitor,
  MousePointer2,
  Pencil,
  Play,
  Plus,
  Scan,
  ScanSearch,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ActionToast,
  AppSettings,
  AppTab,
  Box2D,
  Direction,
  GameProfile,
  GameScene,
  LiveSourceState,
  MatchRegion,
  MatchRegionMode,
  NavGroup,
  Orientation,
  PadInputCode,
  RegionPatch,
  SceneFingerprint,
  SceneMatchCandidate,
  ScrollTrail,
  ScrollZone,
  ShortcutKey,
  StageMode,
  TapRipple,
  VirtualButton,
} from './types';
import {
  createDefaultProfiles,
  createInitialDemoState,
  dispatchDemoTap,
} from './data/demoGames';
import {
  DEFAULT_SETTINGS,
  loadActiveProfileId,
  loadProfiles,
  loadSettings,
  parseImportedProfile,
  saveActiveProfileId,
  saveProfiles,
  saveSettings,
} from './utils/storage';
import {
  applyButtonShortcuts,
  buttonHasShortcut,
  computeNeighborMap,
  findButtonAtPoint,
  findNextButton,
  getBoxCenter,
  getButtonNavGroup,
  getButtonShortcuts,
  makeId,
  pickDefaultButton,
  pickScrollZone,
  sceneHasTwoGroups,
  toPixelCoords,
  type HitCandidate,
  type HitTargetKind,
} from './utils/spatialNav';
import {
  playBackSound,
  playConfirmSound,
  playMoveSound,
  playScanDoneSound,
  triggerGamepadHaptic,
} from './utils/sound';
import {
  imageUrlToScanPayload,
  readFileAsResizedDataUrl,
  renderDemoSceneToCanvas,
  videoFrameToScanPayload,
} from './utils/demoCanvas';
import {
  computeFrameDelta,
  extractFingerprintFromCanvas,
  extractFingerprintFromImageUrl,
  extractFingerprintFromVideo,
  extractPatchFromCanvas,
  extractPatchFromImage,
  extractPatchFromVideo,
  findBestSceneMatch,
  loadImageElement,
} from './utils/sceneMatch';
import { useGamepad } from './hooks/useGamepad';
import { PhoneStage } from './components/PhoneStage';
import { VirtualController } from './components/VirtualController';
import { InspectorPanel } from './components/InspectorPanel';
import { ProfilesView } from './components/ProfilesView';
import { ControllerSettingsView } from './components/ControllerSettingsView';
import { ExportBridgeView } from './components/ExportBridgeView';
import { TransitionGraphModal } from './components/TransitionGraphModal';
import { SceneFolderList } from './components/SceneFolderList';
import {
  TRANSITION_FALLBACK_MISS_LIMIT,
  getLinkedCandidateScenes,
  normalizeNextSceneIds,
} from './utils/sceneTransitions';

export default function App() {
  const [profiles, setProfiles] = useState<GameProfile[]>(() => loadProfiles());
  const [activeProfileId, setActiveProfileId] = useState<string>(() =>
    loadActiveProfileId(loadProfiles())
  );
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [activeTab, setActiveTab] = useState<AppTab>('studio');
  const [mode, setMode] = useState<StageMode>('play');
  const [demoState, setDemoState] = useState(() => createInitialDemoState());

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0],
    [profiles, activeProfileId]
  );

  const [activeSceneId, setActiveSceneId] = useState<string>(
    () => activeProfile?.scenes[0]?.id ?? ''
  );

  const activeScene = useMemo(
    () =>
      activeProfile?.scenes.find((s) => s.id === activeSceneId) ??
      activeProfile?.scenes[0],
    [activeProfile, activeSceneId]
  );

  const [focusedId, setFocusedId] = useState<string | null>(() => {
    const first = activeProfile?.scenes[0];
    return first ? pickDefaultButton(first.buttons, first.defaultFocusId)?.id ?? null : null;
  });

  const [activeNavGroup, setActiveNavGroup] = useState<NavGroup>(() => {
    const first = activeProfile?.scenes[0];
    const picked = first ? pickDefaultButton(first.buttons, first.defaultFocusId) : null;
    return picked ? getButtonNavGroup(picked) : 1;
  });
  const lastFocusByGroupRef = useRef<Record<string, Partial<Record<NavGroup, string>>>>({});

  const [cursor, setCursor] = useState<{ x: number; y: number }>({ x: 500, y: 500 });
  const [ripples, setRipples] = useState<TapRipple[]>([]);
  const [confirmPulse, setConfirmPulse] = useState(0);
  const [toast, setToast] = useState<ActionToast | null>(null);
  const [scanError, setScanError] = useState<string>('');
  const [isScanning, setIsScanning] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<'none' | 'scenes' | 'inspector'>('none');
  const [editTool, setEditTool] = useState<'button' | 'scroll' | 'roi_include' | 'roi_ignore'>('button');
  const [showScrollZones, setShowScrollZones] = useState(true);
  const [showMatchRegions, setShowMatchRegions] = useState(true);
  const [selectedScrollZoneId, setSelectedScrollZoneId] = useState<string | null>(null);
  const [selectedMatchRegionId, setSelectedMatchRegionId] = useState<string | null>(null);
  const [activeEditKind, setActiveEditKind] = useState<HitTargetKind | null>('button');
  const [inspectorTabReq, setInspectorTabReq] = useState<{
    tab: 'props' | 'scroll' | 'match';
    nonce: number;
  } | null>(null);
  const [showTransitionModal, setShowTransitionModal] = useState(false);
  const [scrollTrail, setScrollTrail] = useState<ScrollTrail | null>(null);

  const [liveSource, setLiveSource] = useState<LiveSourceState>({ kind: 'none', stream: null });
  const [matchStatus, setMatchStatus] = useState<SceneMatchCandidate | null>(null);
  const [runnerUpMatch, setRunnerUpMatch] = useState<SceneMatchCandidate | null>(null);
  const [unmatchedUpload, setUnmatchedUpload] = useState<{
    dataUrl: string;
    name: string;
    orientation: Orientation;
    fingerprint: SceneFingerprint;
    closest: SceneMatchCandidate | null;
  } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const matchInputRef = useRef<HTMLInputElement | null>(null);
  const fpCacheRef = useRef<Map<string, SceneFingerprint>>(new Map());
  const fpKeyRef = useRef<Map<string, string>>(new Map());
  const imgElCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  const [kbdActive, setKbdActive] = useState<Set<PadInputCode>>(new Set());
  const [padActive, setPadActive] = useState<Set<PadInputCode>>(new Set());

  const combinedActiveKeys = useMemo(() => {
    const merged = new Set<PadInputCode>(kbdActive);
    for (const c of padActive) merged.add(c);
    return merged;
  }, [kbdActive, padActive]);

  const toastTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const scrollTrailTimerRef = useRef<number | null>(null);
  const rippleSeqRef = useRef(1);

  const showToast = useCallback(
    (text: string, detail?: string, tone: ActionToast['tone'] = 'neutral') => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      setToast({ id: Date.now(), text, detail, tone });
      toastTimerRef.current = window.setTimeout(() => setToast(null), 2000);
    },
    []
  );

  const requestInspectorTab = useCallback((tab: 'props' | 'scroll' | 'match') => {
    setInspectorTabReq((prev) => ({ tab, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const handleSelectOverlapHit = useCallback(
    (cand: HitCandidate, index: number, total: number) => {
      setActiveEditKind(cand.kind);
      if (cand.kind === 'button') {
        setFocusedId(cand.id);
        requestInspectorTab('props');
      } else if (cand.kind === 'roi') {
        setSelectedMatchRegionId(cand.id);
        requestInspectorTab('match');
      } else if (cand.kind === 'scroll') {
        setSelectedScrollZoneId(cand.id);
        requestInspectorTab('scroll');
      }
      if (total > 1) {
        showToast(`เลือกกรอบ ${index}/${total} · ${cand.label}`, undefined, 'neutral');
      }
    },
    [requestInspectorTab, showToast]
  );

  // Persist profiles & settings
  useEffect(() => {
    saveProfiles(profiles);
  }, [profiles]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    if (activeProfileId) saveActiveProfileId(activeProfileId);
  }, [activeProfileId]);

  // Keep activeSceneId aligned with activeProfile
  useEffect(() => {
    if (!activeProfile) return;
    const exists = activeProfile.scenes.some((s) => s.id === activeSceneId);
    if (!exists) {
      const next = activeProfile.scenes[0];
      setActiveSceneId(next?.id ?? '');
      setFocusedId(next ? pickDefaultButton(next.buttons, next.defaultFocusId)?.id ?? null : null);
    }
  }, [activeProfile, activeSceneId]);

  // Stop live stream tracks on unmount
  const stopLiveSource = useCallback(() => {
    setLiveSource((prev) => {
      if (prev.stream) {
        for (const track of prev.stream.getTracks()) track.stop();
      }
      return { kind: 'none', stream: null };
    });
    setMatchStatus(null);
  }, []);

  useEffect(() => stopLiveSource, [stopLiveSource]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const mutateActiveProfile = useCallback(
    (updater: (profile: GameProfile) => GameProfile) => {
      setProfiles((prev) =>
        prev.map((p) => (p.id === activeProfile.id ? { ...updater(p), updatedAt: Date.now() } : p))
      );
    },
    [activeProfile.id]
  );

  const mutateActiveScene = useCallback(
    (updater: (scene: GameScene) => GameScene) => {
      if (!activeScene) return;
      mutateActiveProfile((p) => ({
        ...p,
        scenes: p.scenes.map((s) => (s.id === activeScene.id ? updater(s) : s)),
      }));
    },
    [activeScene, mutateActiveProfile]
  );

  const switchToScene = useCallback(
    (sceneId: string) => {
      const target = activeProfile.scenes.find((s) => s.id === sceneId);
      if (!target) return;
      const defaultBtn = pickDefaultButton(target.buttons, target.defaultFocusId);
      setActiveSceneId(target.id);
      setActiveNavGroup(defaultBtn ? getButtonNavGroup(defaultBtn) : 1);
      setFocusedId(defaultBtn?.id ?? null);
      setConfirmClear(false);
      setScanError('');
      setMobilePanel('none');
    },
    [activeProfile.scenes]
  );

  const focusedButton = useMemo(
    () => activeScene?.buttons.find((b) => b.id === focusedId) ?? null,
    [activeScene, focusedId]
  );

  const selectedScrollZone = useMemo(
    () => activeScene?.scrollZones?.find((z) => z.id === selectedScrollZoneId) ?? null,
    [activeScene?.scrollZones, selectedScrollZoneId]
  );

  useEffect(() => {
    const zones = activeScene?.scrollZones ?? [];
    if (zones.length === 0) {
      setSelectedScrollZoneId(null);
      return;
    }
    if (!selectedScrollZoneId || !zones.some((z) => z.id === selectedScrollZoneId)) {
      setSelectedScrollZoneId(zones[0].id);
    }
  }, [activeScene?.id, activeScene?.scrollZones, selectedScrollZoneId]);

  const selectedMatchRegion = useMemo(
    () => activeScene?.matchRegions?.find((r) => r.id === selectedMatchRegionId) ?? null,
    [activeScene?.matchRegions, selectedMatchRegionId]
  );

  useEffect(() => {
    const regions = activeScene?.matchRegions ?? [];
    if (regions.length === 0) {
      setSelectedMatchRegionId(null);
      return;
    }
    if (!selectedMatchRegionId || !regions.some((r) => r.id === selectedMatchRegionId)) {
      setSelectedMatchRegionId(regions[0].id);
    }
  }, [activeScene?.id, activeScene?.matchRegions, selectedMatchRegionId]);

  // Preload active scene image into cache for synchronous 16x10 patch extraction during ROI drag/resize
  useEffect(() => {
    const url = activeScene?.imageUrl;
    if (!url || imgElCacheRef.current.has(url)) return;
    let cancelled = false;
    void loadImageElement(url).then((img) => {
      if (!cancelled && img) {
        imgElCacheRef.current.set(url, img);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeScene?.imageUrl]);

  useEffect(() => {
    return () => {
      if (scrollTrailTimerRef.current !== null) window.clearTimeout(scrollTrailTimerRef.current);
    };
  }, []);

  const triggerScrollZonePreview = useCallback(
    (zone: ScrollZone, positiveInputDir: boolean) => {
      const effectivePos = zone.invert ? !positiveInputDir : positiveInputDir;
      const isHoriz = zone.axis === 'horizontal';
      const distFrac = Math.max(0.2, Math.min(0.9, zone.distancePct / 100));
      const cx = (zone.box.xmin + zone.box.xmax) / 2;
      const cy = (zone.box.ymin + zone.box.ymax) / 2;
      const span = isHoriz
        ? Math.max(60, zone.box.xmax - zone.box.xmin)
        : Math.max(60, zone.box.ymax - zone.box.ymin);
      const half = Math.max(24, (span * distFrac) / 2);
      const sx = isHoriz
        ? effectivePos
          ? Math.max(10, cx - half)
          : Math.min(990, cx + half)
        : cx;
      const ex = isHoriz
        ? effectivePos
          ? Math.min(990, cx + half)
          : Math.max(10, cx - half)
        : cx;
      const sy = isHoriz
        ? cy
        : effectivePos
          ? Math.max(10, cy - half)
          : Math.min(990, cy + half);
      const ey = isHoriz
        ? cy
        : effectivePos
          ? Math.min(990, cy + half)
          : Math.max(10, cy - half);

      if (scrollTrailTimerRef.current !== null) window.clearTimeout(scrollTrailTimerRef.current);
      const id = rippleSeqRef.current++;
      setScrollTrail({ id, sx, sy, ex, ey });
      scrollTrailTimerRef.current = window.setTimeout(() => {
        setScrollTrail((prev) => (prev?.id === id ? null : prev));
      }, 320);

      const dirLabel = isHoriz
        ? positiveInputDir
          ? 'ซ้าย'
          : 'ขวา'
        : positiveInputDir
          ? 'ขึ้น'
          : 'ลง';
      showToast(`เลื่อน${dirLabel}: ${zone.label}`, `${Math.round(zone.distancePct)}% · ${zone.durationMs} ms`);
    },
    [showToast]
  );

  const neighbors = useMemo(
    () =>
      focusedButton?.shortcutOnly
        ? { up: null, down: null, left: null, right: null }
        : computeNeighborMap(
            activeScene?.buttons ?? [],
            focusedId,
            settings.wrapAround,
            activeNavGroup
          ),
    [activeScene?.buttons, activeNavGroup, focusedButton?.shortcutOnly, focusedId, settings.wrapAround]
  );

  // Remember last focused navigable button per (scene, navGroup)
  useEffect(() => {
    if (!activeScene || !focusedButton || focusedButton.shortcutOnly) return;
    const grp = getButtonNavGroup(focusedButton);
    const prev = lastFocusByGroupRef.current[activeScene.id] ?? {};
    prev[grp] = focusedButton.id;
    lastFocusByGroupRef.current[activeScene.id] = prev;
  }, [activeScene, focusedButton]);

  const switchNavGroup = useCallback(
    (targetGroup?: NavGroup, notify = true) => {
      if (!activeScene) return false;
      const nextGroup: NavGroup = targetGroup ?? (activeNavGroup === 1 ? 2 : 1);
      if (nextGroup === activeNavGroup) return false;
      const targetButtons = activeScene.buttons.filter(
        (b) => !b.shortcutOnly && getButtonNavGroup(b) === nextGroup
      );
      if (targetButtons.length === 0) {
        if (notify) {
          showToast(`ยังไม่มีปุ่มในวงที่ ${nextGroup}`, undefined, 'neutral');
        }
        return false;
      }
      if (focusedButton && !focusedButton.shortcutOnly) {
        const curGrp = getButtonNavGroup(focusedButton);
        const rec = lastFocusByGroupRef.current[activeScene.id] ?? {};
        rec[curGrp] = focusedButton.id;
        lastFocusByGroupRef.current[activeScene.id] = rec;
      }
      const remembered = lastFocusByGroupRef.current[activeScene.id]?.[nextGroup];
      const nextBtn = pickDefaultButton(
        activeScene.buttons,
        remembered ?? activeScene.defaultFocusId,
        nextGroup
      );
      setActiveNavGroup(nextGroup);
      setFocusedId(nextBtn?.id ?? null);
      if (mode === 'cursor') setMode('play');
      playMoveSound(settings.soundEnabled);
      if (notify) {
        showToast(
          `สลับเป็นวง ${nextGroup}`,
          nextBtn ? nextBtn.label : undefined,
          'success'
        );
      }
      return true;
    },
    [activeScene, activeNavGroup, focusedButton, mode, settings.soundEnabled, showToast]
  );

  const spawnRipple = useCallback(
    (x: number, y: number, label: string, gesture: VirtualButton['gesture'] = 'tap') => {
      const { px, py } = toPixelCoords(x, y, activeProfile.targetWidth, activeProfile.targetHeight);
      const id = rippleSeqRef.current++;
      setRipples((prev) => [...prev.slice(-11), { id, x, y, pixelX: px, pixelY: py, label, gesture }]);
      window.setTimeout(() => {
        setRipples((prev) => prev.filter((r) => r.id !== id));
      }, 520);
      return { px, py };
    },
    [activeProfile.targetWidth, activeProfile.targetHeight]
  );

  const triggerConfirmPulse = useCallback(() => {
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    setConfirmPulse((c) => c + 1);
    pulseTimerRef.current = window.setTimeout(() => setConfirmPulse(0), 200);
  }, []);

  const executeTapAt = useCallback(
    (
      x: number,
      y: number,
      label: string,
      opts?: {
        gesture?: VirtualButton['gesture'];
        targetSceneId?: string;
        isBack?: boolean;
      }
    ) => {
      if (!activeScene) return;
      const { px, py } = spawnRipple(x, y, label, opts?.gesture ?? 'tap');
      if (opts?.isBack) {
        playBackSound(settings.soundEnabled);
        triggerGamepadHaptic(settings.hapticsEnabled, 35, 0.25, 0.1);
      } else {
        playConfirmSound(settings.soundEnabled);
        triggerGamepadHaptic(settings.hapticsEnabled, 55, 0.45, 0.2);
      }

      // If this is a built-in interactive demo scene (without an overriding uploaded screenshot/live stream),
      // execute the real coordinate-based game action!
      if (activeScene.demoKind && !activeScene.imageUrl && liveSource.kind === 'none') {
        const result = dispatchDemoTap(activeScene.demoKind, x, y, demoState);
        if (result) {
          setDemoState(result.nextState);
          showToast(result.message, `(${px}, ${py})`, 'success');
          if (result.switchSceneId && activeProfile.scenes.some((s) => s.id === result.switchSceneId)) {
            window.setTimeout(() => switchToScene(result.switchSceneId!), 130);
            return;
          }
          return;
        }
      }

      showToast(`แตะ “${label}”`, `(${px}, ${py})`, 'neutral');
      if (opts?.targetSceneId && activeProfile.scenes.some((s) => s.id === opts.targetSceneId)) {
        window.setTimeout(() => switchToScene(opts.targetSceneId!), 130);
      }
    },
    [
      activeScene,
      activeProfile.scenes,
      demoState,
      liveSource.kind,
      settings.soundEnabled,
      settings.hapticsEnabled,
      spawnRipple,
      showToast,
      switchToScene,
    ]
  );

  const activateButton = useCallback(
    (btn: VirtualButton) => {
      if (!btn.shortcutOnly) {
        setFocusedId(btn.id);
        triggerConfirmPulse();
      }
      const c = getBoxCenter(btn.box);
      executeTapAt(c.x, c.y, btn.label, {
        gesture: btn.gesture,
        targetSceneId: btn.targetSceneId,
        isBack: btn.category === 'back' || buttonHasShortcut(btn, 'B'),
      });
    },
    [executeTapAt, triggerConfirmPulse]
  );

  const activateButtons = useCallback(
    (btns: VirtualButton[], triggerCode?: ShortcutKey): boolean => {
      if (!activeScene || btns.length === 0) return false;
      if (btns.length === 1) {
        activateButton(btns[0]);
        return Boolean(
          btns[0].targetSceneId &&
            activeProfile.scenes.some((s) => s.id === btns[0].targetSceneId)
        );
      }

      const focusTarget = btns.find((b) => !b.shortcutOnly && b.id === focusedId);
      if (focusTarget) triggerConfirmPulse();

      let nextDemoState = demoState;
      let demoChanged = false;
      let switchSceneId: string | undefined;
      let anyBack = false;

      for (const btn of btns) {
        const c = getBoxCenter(btn.box);
        spawnRipple(c.x, c.y, btn.label, btn.gesture);
        if (btn.category === 'back' || buttonHasShortcut(btn, 'B')) anyBack = true;

        if (activeScene.demoKind && !activeScene.imageUrl && liveSource.kind === 'none') {
          const result = dispatchDemoTap(activeScene.demoKind, c.x, c.y, nextDemoState);
          if (result) {
            nextDemoState = result.nextState;
            demoChanged = true;
            if (!switchSceneId && result.switchSceneId && activeProfile.scenes.some((s) => s.id === result.switchSceneId)) {
              switchSceneId = result.switchSceneId;
            }
          }
        }
        if (!switchSceneId && btn.targetSceneId && activeProfile.scenes.some((s) => s.id === btn.targetSceneId)) {
          switchSceneId = btn.targetSceneId;
        }
      }

      if (demoChanged) setDemoState(nextDemoState);
      if (anyBack) {
        playBackSound(settings.soundEnabled);
        triggerGamepadHaptic(settings.hapticsEnabled, 35, 0.25, 0.1);
      } else {
        playConfirmSound(settings.soundEnabled);
        triggerGamepadHaptic(settings.hapticsEnabled, 60, 0.5, 0.22);
      }

      const labels = btns.map((b) => b.label).join(' · ');
      const prefix = triggerCode && triggerCode !== 'NONE' ? `[${triggerCode}] ` : '';
      showToast(`${prefix}แตะพร้อมกัน ${btns.length} จุด`, labels, 'success');

      if (switchSceneId) {
        window.setTimeout(() => switchToScene(switchSceneId!), 130);
        return true;
      }
      return false;
    },
    [
      activeScene,
      activeProfile.scenes,
      demoState,
      focusedId,
      liveSource.kind,
      settings.soundEnabled,
      settings.hapticsEnabled,
      activateButton,
      spawnRipple,
      triggerConfirmPulse,
      showToast,
      switchToScene,
    ]
  );

  const activatePoint = useCallback(
    (x: number, y: number) => {
      if (!activeScene) return;
      const hit = findButtonAtPoint(activeScene.buttons, x, y);
      if (hit) {
        activateButton(hit);
      } else {
        executeTapAt(x, y, 'แตะตำแหน่งอิสระ');
      }
    },
    [activeScene, activateButton, executeTapAt]
  );

  const handleDirection = useCallback(
    (dir: Direction) => {
      if (!activeScene) return;
      if (mode === 'cursor') {
        const step = 36;
        setCursor((prev) => ({
          x: Math.max(0, Math.min(1000, prev.x + (dir === 'right' ? step : dir === 'left' ? -step : 0))),
          y: Math.max(0, Math.min(1000, prev.y + (dir === 'down' ? step : dir === 'up' ? -step : 0))),
        }));
        return;
      }
      const next = findNextButton(
        activeScene.buttons,
        focusedId,
        dir,
        settings.wrapAround,
        activeNavGroup
      );
      if (next && next.id !== focusedId) {
        setFocusedId(next.id);
        playMoveSound(settings.soundEnabled);
        triggerGamepadHaptic(settings.hapticsEnabled, 18, 0.12, 0);
      }
    },
    [
      activeScene,
      activeNavGroup,
      mode,
      focusedId,
      settings.wrapAround,
      settings.soundEnabled,
      settings.hapticsEnabled,
    ]
  );

  const handleCursorDelta = useCallback(
    (dx: number, dy: number, dtSec: number) => {
      if (mode !== 'cursor' && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        // Right stick smoothly activates cursor mode when pushed intentionally
        setMode('cursor');
      }
      setCursor((prev) => ({
        x: Math.max(0, Math.min(1000, prev.x + dx * settings.cursorSpeed * dtSec)),
        y: Math.max(0, Math.min(1000, prev.y + dy * settings.cursorSpeed * dtSec)),
      }));
    },
    [mode, settings.cursorSpeed]
  );

  const handlePadButton = useCallback(
    (code: Exclude<PadInputCode, 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'>) => {
      if (!activeScene) return;

      if (code === 'A') {
        if (mode === 'cursor') {
          activatePoint(cursor.x, cursor.y);
          return;
        }
        if (focusedButton) {
          activateButton(focusedButton);
        } else if (activeScene.buttons.length > 0) {
          const first = pickDefaultButton(
            activeScene.buttons,
            activeScene.defaultFocusId,
            activeNavGroup
          );
          if (first) setFocusedId(first.id);
        }
        return;
      }

      const matchedBtns = activeScene.buttons.filter((b) => buttonHasShortcut(b, code));
      const isSwitchKey = Boolean(activeScene.groupSwitchKeys?.includes(code));

      if (matchedBtns.length > 0 || isSwitchKey) {
        let switchedScene = false;
        if (matchedBtns.length > 0) {
          switchedScene = activateButtons(matchedBtns, code);
        }
        if (isSwitchKey && !switchedScene) {
          switchNavGroup(undefined, true);
        }
        return;
      }

      if (code === 'SELECT') {
        setMode((prev) => {
          const next = prev === 'cursor' ? 'play' : 'cursor';
          showToast(next === 'cursor' ? 'สลับเป็นโหมดเคอร์เซอร์อิสระ' : 'สลับเป็นโหมดเลื่อนตามปุ่ม');
          return next;
        });
        return;
      }

      if (code === 'B') {
        // Fallback: find any navigable back-category button (never trigger locked button without shortcut)
        const backBtn = activeScene.buttons.find((b) => b.category === 'back' && !b.shortcutOnly);
        if (backBtn) {
          activateButton(backBtn);
          return;
        }
        if (mode === 'cursor') {
          setMode('play');
          playBackSound(settings.soundEnabled);
          showToast('กลับสู่โหมดเลื่อนตามปุ่ม');
          return;
        }
      }

      if (code === 'LT' || code === 'RT' || code === 'LB' || code === 'RB') {
        const triggerName = code === 'LT' || code === 'RT' ? 'triggers' : 'bumpers';
        const matchedZone = pickScrollZone(activeScene.scrollZones, focusedButton, triggerName);
        if (matchedZone) {
          const positiveDir = code === 'LT' || code === 'LB';
          triggerScrollZonePreview(matchedZone, positiveDir);
        }
      }
    },
    [
      activeScene,
      activeNavGroup,
      mode,
      cursor,
      focusedButton,
      activateButton,
      activateButtons,
      activatePoint,
      switchNavGroup,
      settings.soundEnabled,
      showToast,
      triggerScrollZonePreview,
    ]
  );

  const cycleNextButton = useCallback(() => {
    if (!activeScene || activeScene.buttons.length === 0) return;
    const pool =
      mode === 'edit'
        ? activeScene.buttons
        : activeScene.buttons.filter(
            (b) => !b.shortcutOnly && getButtonNavGroup(b) === activeNavGroup
          );
    if (pool.length === 0) return;
    const idx = pool.findIndex((b) => b.id === focusedId);
    const next = pool[(idx + 1) % pool.length];
    setFocusedId(next.id);
    if (mode === 'cursor') setMode('play');
    playMoveSound(settings.soundEnabled);
  }, [activeScene, activeNavGroup, focusedId, mode, settings.soundEnabled]);

  // Real physical gamepad polling
  const { connectedName, isConnected, snapshot } = useGamepad({
    enabled: activeTab === 'studio' && !isScanning,
    mode,
    deadzone: settings.deadzone,
    repeatMs: settings.repeatMs,
    onDirection: handleDirection,
    onButton: handlePadButton,
    onCursorDelta: handleCursorDelta,
    onActiveChange: setPadActive,
    publishSnapshot: activeTab === 'controller',
  });

  // Keyboard navigation controls (only when not focused in a text input/select)
  useEffect(() => {
    if (activeTab !== 'studio') return;

    const mapKey = (key: string): PadInputCode | null => {
      switch (key.toLowerCase()) {
        case 'arrowup':
        case 'w':
          return 'UP';
        case 'arrowdown':
        case 's':
          return 'DOWN';
        case 'arrowleft':
        case 'a':
          return 'LEFT';
        case 'arrowright':
        case 'd':
          return 'RIGHT';
        case 'enter':
        case ' ':
        case 'z':
          return 'A';
        case 'escape':
        case 'backspace':
        case 'x':
          return 'B';
        case 'c':
          return 'X';
        case 'v':
          return 'Y';
        case 'q':
          return 'LB';
        case 'e':
          return 'RB';
        case 'm':
          return 'SELECT';
        default:
          return null;
      }
    };

    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        cycleNextButton();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && mode === 'edit' && focusedId) {
        e.preventDefault();
        mutateActiveScene((s) => {
          const remaining = s.buttons.filter((b) => b.id !== focusedId);
          setFocusedId(remaining[0]?.id ?? null);
          return { ...s, buttons: remaining };
        });
        return;
      }

      const code = mapKey(e.key);
      if (!code) return;
      e.preventDefault();

      setKbdActive((prev) => {
        if (prev.has(code)) return prev;
        const next = new Set(prev);
        next.add(code);
        return next;
      });

      if (code === 'UP' || code === 'DOWN' || code === 'LEFT' || code === 'RIGHT') {
        handleDirection(code.toLowerCase() as Direction);
      } else if (!e.repeat) {
        handlePadButton(code);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const code = mapKey(e.key);
      if (!code) return;
      setKbdActive((prev) => {
        if (!prev.has(code)) return prev;
        const next = new Set(prev);
        next.delete(code);
        return next;
      });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [activeTab, mode, focusedId, cycleNextButton, handleDirection, handlePadButton, mutateActiveScene]);

  // Ensure visual fingerprints exist in cache for every scene in the active profile
  const ensureSceneFingerprints = useCallback(
    async (scenes: GameScene[]) => {
      for (const scene of scenes) {
        if (scene.fingerprint) {
          fpCacheRef.current.set(scene.id, scene.fingerprint);
          fpKeyRef.current.set(scene.id, 'stored');
          continue;
        }
        const sig = scene.imageUrl
          ? `img:${scene.imageUrl.length}:${scene.imageUrl.slice(-16)}`
          : scene.demoKind
            ? `demo:${scene.demoKind}`
            : '';
        if (!sig) continue;
        if (fpKeyRef.current.get(scene.id) === sig && fpCacheRef.current.has(scene.id)) {
          continue;
        }
        let fp: SceneFingerprint | null = null;
        if (scene.imageUrl) {
          fp = await extractFingerprintFromImageUrl(scene.imageUrl, scene.orientation);
        } else if (scene.demoKind) {
          try {
            const canvas = await renderDemoSceneToCanvas(scene.demoKind, demoState);
            fp = extractFingerprintFromCanvas(canvas, scene.orientation);
          } catch {
            fp = null;
          }
        }
        if (fp) {
          fpCacheRef.current.set(scene.id, fp);
          fpKeyRef.current.set(scene.id, sig);
        }
      }
    },
    [demoState]
  );

  // Warm fingerprints in background when active profile or scenes change
  useEffect(() => {
    if (!activeProfile) return;
    void ensureSceneFingerprints(activeProfile.scenes);
  }, [activeProfile, ensureSceneFingerprints]);

  // Real Gemini Vision scan
  const handleScanScreen = useCallback(
    async (override?: {
      createNew?: boolean;
      newSceneName?: string;
      imageDataUrl?: string;
      orientation?: Orientation;
      fingerprint?: SceneFingerprint | null;
      quiet?: boolean;
    }) => {
      if (!activeScene || isScanning) return;
      if (!override?.quiet) setActiveTab('studio');
      setScanError('');
      setUnmatchedUpload(null);
      setIsScanning(true);

      try {
        let payload: { imageBase64: string; mimeType: 'image/jpeg' };
        let orientation: Orientation = override?.orientation ?? activeScene.orientation;
        let capturedFp: SceneFingerprint | null = override?.fingerprint ?? null;
        let savedImageUrl: string | undefined = override?.imageDataUrl;

        if (override?.imageDataUrl) {
          payload = await imageUrlToScanPayload(override.imageDataUrl);
          if (!capturedFp) {
            capturedFp = await extractFingerprintFromImageUrl(override.imageDataUrl, orientation);
          }
        } else if (liveSource.kind !== 'none' && videoRef.current && videoRef.current.videoWidth > 0) {
          const frame = videoFrameToScanPayload(videoRef.current);
          payload = { imageBase64: frame.imageBase64, mimeType: frame.mimeType };
          orientation = frame.height > frame.width ? 'portrait' : 'landscape';
          if (!capturedFp) {
            capturedFp = extractFingerprintFromVideo(videoRef.current);
          }
        } else if (activeScene.imageUrl) {
          payload = await imageUrlToScanPayload(activeScene.imageUrl);
          if (!capturedFp) {
            capturedFp = await extractFingerprintFromImageUrl(activeScene.imageUrl, orientation);
          }
        } else if (activeScene.demoKind) {
          const canvas = await renderDemoSceneToCanvas(activeScene.demoKind, demoState);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
          payload = { imageBase64: dataUrl.split(',')[1] ?? '', mimeType: 'image/jpeg' };
          if (!capturedFp) {
            capturedFp = extractFingerprintFromCanvas(canvas, orientation);
          }
        } else {
          setScanError('กรุณาอัปโหลดภาพหน้าจอเกม แชร์หน้าจอสด หรือเลือกหน้าจอตัวอย่างก่อนสแกน');
          setIsScanning(false);
          return;
        }

        const response = await fetch('/api/scan-screen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: payload.imageBase64,
            mimeType: payload.mimeType,
            precision: settings.scanPrecision,
            orientation,
          }),
        });

        const data = (await response.json().catch(() => ({}))) as {
          sceneTitle?: string;
          buttons?: Array<{
            label: string;
            category: VirtualButton['category'];
            shortcut: ShortcutKey;
            box: Box2D;
          }>;
          error?: string;
        };

        if (!response.ok) {
          setScanError(data.error || 'ไม่สามารถวิเคราะห์หน้าจอได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
          setIsScanning(false);
          return;
        }

        const detected = Array.isArray(data.buttons) ? data.buttons : [];
        if (detected.length === 0) {
          if (!override?.quiet) {
            setScanError('ไม่พบปุ่มเมนูที่ชัดเจนบนภาพนี้ ลองอัปโหลดภาพที่คมชัดขึ้นหรือวาดปุ่มเองในโหมดแก้ไข');
          }
          setIsScanning(false);
          return;
        }

        const newButtons: VirtualButton[] = detected.map((d) => ({
          id: makeId('btn'),
          label: d.label,
          category: d.category,
          shortcut: d.shortcut,
          gesture: 'tap',
          box: d.box,
        }));

        const nextDefault = pickDefaultButton(newButtons);

        if (override?.createNew) {
          const newId = makeId('scene');
          const createdScene: GameScene = {
            id: newId,
            name:
              data.sceneTitle?.trim() ||
              override.newSceneName ||
              `หน้าจอ ${activeProfile.scenes.length + 1}`,
            orientation,
            imageUrl: savedImageUrl,
            fingerprint: capturedFp ?? undefined,
            buttons: newButtons,
            defaultFocusId: nextDefault?.id,
            lastScannedAt: Date.now(),
          };
          if (capturedFp) {
            fpCacheRef.current.set(newId, capturedFp);
            fpKeyRef.current.set(newId, 'stored');
          }
          mutateActiveProfile((p) => ({
            ...p,
            scenes: [...p.scenes, createdScene],
          }));
          setActiveSceneId(newId);
        } else {
          if (capturedFp) {
            fpCacheRef.current.set(activeScene.id, capturedFp);
            fpKeyRef.current.set(activeScene.id, 'stored');
          }
          mutateActiveScene((s) => ({
            ...s,
            orientation,
            fingerprint: capturedFp ?? s.fingerprint,
            name:
              !s.demoKind && data.sceneTitle && s.name.startsWith('หน้าจอ')
                ? data.sceneTitle
                : s.name,
            buttons: newButtons,
            defaultFocusId: nextDefault?.id,
            lastScannedAt: Date.now(),
          }));
        }

        setFocusedId(nextDefault?.id ?? null);
        setMode('play');
        playScanDoneSound(settings.soundEnabled);
        showToast(`สแกนเสร็จสิ้น · พบ ${newButtons.length} ปุ่มเสมือน`, undefined, 'success');
      } catch (err) {
        console.error('Scan error:', err);
        setScanError('เชื่อมต่อเซิร์ฟเวอร์สแกนไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      } finally {
        setIsScanning(false);
      }
    },
    [
      activeScene,
      activeProfile.scenes.length,
      isScanning,
      liveSource.kind,
      demoState,
      settings.scanPrecision,
      settings.soundEnabled,
      mutateActiveProfile,
      mutateActiveScene,
      showToast,
    ]
  );

  // Live automatic scene-matching loop (runs locally in <1ms using UI-anchor fingerprints)
  const prevLiveFpRef = useRef<SceneFingerprint | null>(null);
  const pendingMatchRef = useRef<{ sceneId: string; streak: number }>({ sceneId: '', streak: 0 });
  const unknownStreakRef = useRef(0);
  const linkedMissStreakRef = useRef(0);
  const lastAutoScanRef = useRef<{ at: number; fp: SceneFingerprint | null }>({ at: 0, fp: null });

  useEffect(() => {
    linkedMissStreakRef.current = 0;
  }, [activeScene?.id]);

  useEffect(() => {
    if (
      liveSource.kind === 'none' ||
      !liveSource.stream ||
      !settings.autoMatchScene ||
      activeTab !== 'studio' ||
      mode === 'edit' ||
      isScanning ||
      !activeScene
    ) {
      if (!settings.autoMatchScene) setMatchStatus(null);
      return;
    }

    const timer = window.setInterval(() => {
      const vid = videoRef.current;
      if (!vid || vid.videoWidth === 0) return;
      const curFp = extractFingerprintFromVideo(vid);
      if (!curFp) return;

      const prevFp = prevLiveFpRef.current;
      prevLiveFpRef.current = curFp;
      // Wait until fade/transition animations settle before switching scenes
      if (prevFp && computeFrameDelta(curFp, prevFp) > 0.085) {
        pendingMatchRef.current = { sceneId: '', streak: 0 };
        unknownStreakRef.current = 0;
        return;
      }

      const patchExtractor = (box: Box2D, pw: number, ph: number) =>
        extractPatchFromVideo(vid, box, pw, ph);
      const { scopedScenes, linkedCount } = getLinkedCandidateScenes(
        activeScene,
        activeProfile.scenes
      );

      let result: { best: SceneMatchCandidate | null; all: SceneMatchCandidate[] };
      if (linkedCount > 0 && linkedMissStreakRef.current < TRANSITION_FALLBACK_MISS_LIMIT) {
        result = findBestSceneMatch(
          curFp,
          scopedScenes,
          fpCacheRef.current,
          settings.matchThreshold,
          patchExtractor,
          'linked'
        );
        if (result.best?.matched) {
          linkedMissStreakRef.current = 0;
        } else {
          linkedMissStreakRef.current += 1;
          if (linkedMissStreakRef.current >= TRANSITION_FALLBACK_MISS_LIMIT) {
            result = findBestSceneMatch(
              curFp,
              activeProfile.scenes,
              fpCacheRef.current,
              settings.matchThreshold,
              patchExtractor,
              'global'
            );
            if (result.best?.matched) linkedMissStreakRef.current = 0;
          }
        }
      } else {
        result = findBestSceneMatch(
          curFp,
          activeProfile.scenes,
          fpCacheRef.current,
          settings.matchThreshold,
          patchExtractor,
          'global'
        );
        if (result.best?.matched) linkedMissStreakRef.current = 0;
      }

      const { best, all } = result;
      setMatchStatus(best);
      setRunnerUpMatch(all[1] ?? null);

      if (best?.matched) {
        unknownStreakRef.current = 0;
        if (best.sceneId === activeScene.id) {
          pendingMatchRef.current = { sceneId: best.sceneId, streak: 0 };
          return;
        }
        const prevPending = pendingMatchRef.current;
        const streak = prevPending.sceneId === best.sceneId ? prevPending.streak + 1 : 1;
        pendingMatchRef.current = { sceneId: best.sceneId, streak };

        if (streak >= 2 || best.score >= 0.9) {
          pendingMatchRef.current = { sceneId: '', streak: 0 };
          linkedMissStreakRef.current = 0;
          const pct = Math.round(best.score * 100);
          switchToScene(best.sceneId);
          showToast(`สลับอัตโนมัติ: ${best.sceneName}`, `${pct}%`, 'success');
        }
      } else {
        pendingMatchRef.current = { sceneId: '', streak: 0 };
        unknownStreakRef.current += 1;

        if (settings.autoScanUnknown && unknownStreakRef.current >= 4) {
          const now = Date.now();
          const last = lastAutoScanRef.current;
          const cooledDown = now - last.at > 8000;
          const isDifferentFromLast = !last.fp || computeFrameDelta(curFp, last.fp) > 0.1;
          if (cooledDown && isDifferentFromLast) {
            unknownStreakRef.current = 0;
            lastAutoScanRef.current = { at: now, fp: curFp };
            showToast('พบหน้าจอใหม่ · กำลังสแกนอัตโนมัติ...');
            void handleScanScreen({
              createNew: true,
              fingerprint: curFp,
              quiet: true,
            });
          }
        }
      }
    }, 450);

    return () => window.clearInterval(timer);
  }, [
    liveSource.kind,
    liveSource.stream,
    settings.autoMatchScene,
    settings.matchThreshold,
    settings.autoScanUnknown,
    activeTab,
    mode,
    isScanning,
    activeScene,
    activeProfile.scenes,
    switchToScene,
    showToast,
    handleScanScreen,
  ]);

  // Match an uploaded screenshot against all saved scenes in the active profile
  const handleMatchScreenshot = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeProfile) return;
    setScanError('');
    setUnmatchedUpload(null);

    try {
      const { dataUrl, width, height } = await readFileAsResizedDataUrl(file);
      const orientation: Orientation = height > width ? 'portrait' : 'landscape';
      const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 28) || 'หน้าจอใหม่';
      const probeFp = await extractFingerprintFromImageUrl(dataUrl, orientation);
      if (!probeFp) {
        setScanError('ไม่สามารถอ่านลักษณะภาพของไฟล์นี้ได้');
        return;
      }

      await ensureSceneFingerprints(activeProfile.scenes);
      const probeImg = await loadImageElement(dataUrl);
      const { best, all } = findBestSceneMatch(
        probeFp,
        activeProfile.scenes,
        fpCacheRef.current,
        settings.matchThreshold,
        probeImg ? (box, pw, ph) => extractPatchFromImage(probeImg, box, pw, ph) : undefined
      );
      setMatchStatus(best);
      setRunnerUpMatch(all[1] ?? null);

      setActiveTab('studio');
      setMobilePanel('none');

      if (best?.matched) {
        const pct = Math.round(best.score * 100);
        switchToScene(best.sceneId);
        showToast(`ตรงกับ “${best.sceneName}”`, `ความเหมือน ${pct}%`, 'success');
      } else {
        setUnmatchedUpload({
          dataUrl,
          name: baseName,
          orientation,
          fingerprint: probeFp,
          closest: best,
        });
      }
    } catch {
      setScanError('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้ กรุณาลองไฟล์ PNG หรือ JPG');
    }
  };

  // Upload screenshot
  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeScene) return;
    setScanError('');
    stopLiveSource();

    try {
      const { dataUrl, width, height } = await readFileAsResizedDataUrl(file);
      const orientation: Orientation = height > width ? 'portrait' : 'landscape';
      const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 28) || 'หน้าจอใหม่';
      const fp = (await extractFingerprintFromImageUrl(dataUrl, orientation)) ?? undefined;

      if (activeScene.demoKind) {
        // Create a fresh scene so we never overwrite the user's built-in interactive showcase
        const newScene: GameScene = {
          id: makeId('scene'),
          name: baseName,
          orientation,
          imageUrl: dataUrl,
          fingerprint: fp,
          buttons: [],
        };
        if (fp) {
          fpCacheRef.current.set(newScene.id, fp);
          fpKeyRef.current.set(newScene.id, 'stored');
        }
        mutateActiveProfile((p) => ({
          ...p,
          scenes: [...p.scenes, newScene],
        }));
        setActiveSceneId(newScene.id);
        setFocusedId(null);
      } else {
        if (fp) {
          fpCacheRef.current.set(activeScene.id, fp);
          fpKeyRef.current.set(activeScene.id, 'stored');
        }
        mutateActiveScene((s) => ({
          ...s,
          name: s.name.startsWith('หน้าจอ') ? baseName : s.name,
          orientation,
          imageUrl: dataUrl,
          fingerprint: fp,
          demoKind: undefined,
        }));
      }

      setActiveTab('studio');
      setMobilePanel('none');
      showToast('โหลดภาพหน้าจอแล้ว', 'กด “สแกนหน้าจอ” เพื่อสร้างปุ่ม');
    } catch {
      setScanError('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้ กรุณาลองไฟล์ PNG หรือ JPG');
    }
  };

  // Start live screen share
  const handleStartScreenShare = async () => {
    setScanError('');
    stopLiveSource();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setScanError('เบราว์เซอร์นี้ไม่รองรับการแชร์หน้าจอสด กรุณาใช้วิธีอัปโหลดภาพแคปหน้าจอแทน');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: false,
      });
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        setLiveSource({ kind: 'none', stream: null });
      });
      setLiveSource({ kind: 'screen', stream });
      setActiveTab('studio');
      setMobilePanel('none');
      showToast('เริ่มรับภาพหน้าจอแล้ว', 'กด “สแกนหน้าจอ” ได้ทันที');
    } catch {
      setScanError('ไม่สามารถแชร์หน้าจอได้ (ผู้ใช้ยกเลิก หรือเบราว์เซอร์ไม่อนุญาตในกรอบนี้) — ใช้อัปโหลดภาพแทนได้');
    }
  };

  // Start camera scan
  const handleStartCamera = async () => {
    setScanError('');
    stopLiveSource();
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('อุปกรณ์นี้ไม่รองรับการเปิดกล้อง กรุณาใช้อัปโหลดภาพหน้าจอแทน');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      setLiveSource({ kind: 'camera', stream });
      setActiveTab('studio');
      setMobilePanel('none');
      showToast('เปิดกล้องแล้ว', 'เล็งไปที่หน้าจอเกมแล้วกด “สแกนหน้าจอ”');
    } catch {
      setScanError('ไม่สามารถเข้าถึงกล้องได้ กรุณาอนุญาตสิทธิ์กล้องหรือใช้อัปโหลดภาพแทน');
    }
  };

  const handleFreezeLiveFrame = () => {
    if (!videoRef.current || !videoRef.current.videoWidth) return;
    try {
      const frame = videoFrameToScanPayload(videoRef.current, 1600);
      const dataUrl = `data:image/jpeg;base64,${frame.imageBase64}`;
      const orientation: Orientation = frame.height > frame.width ? 'portrait' : 'landscape';
      const fp = extractFingerprintFromVideo(videoRef.current) ?? undefined;
      const newScene: GameScene = {
        id: makeId('scene'),
        name: `ภาพจับ ${activeProfile.scenes.length + 1}`,
        orientation,
        imageUrl: dataUrl,
        fingerprint: fp,
        buttons: [],
      };
      if (fp) {
        fpCacheRef.current.set(newScene.id, fp);
        fpKeyRef.current.set(newScene.id, 'stored');
      }
      mutateActiveProfile((p) => ({
        ...p,
        scenes: [...p.scenes, newScene],
      }));
      setActiveSceneId(newScene.id);
      setFocusedId(null);
      stopLiveSource();
      showToast('บันทึกภาพนิ่งเป็นหน้าจอใหม่แล้ว');
    } catch {
      setScanError('ไม่สามารถจับภาพจากสตรีมได้');
    }
  };

  // Button CRUD
  const handleUpdateButton = (id: string, patch: Partial<VirtualButton>) => {
    let nextSafeFocusId: string | null | undefined;
    if (activeScene && patch.shortcutOnly === true && mode !== 'edit' && focusedId === id) {
      const nextButtons = activeScene.buttons.map((b) =>
        b.id === id ? { ...b, ...patch } : b
      );
      const nextDefaultId =
        activeScene.defaultFocusId === id
          ? pickDefaultButton(nextButtons)?.id
          : activeScene.defaultFocusId;
      nextSafeFocusId = pickDefaultButton(nextButtons, nextDefaultId)?.id ?? null;
    }
    mutateActiveScene((s) => {
      const nextButtons = s.buttons.map((b) =>
        b.id === id
          ? { ...b, ...patch, ...(patch.shortcutOnly === false ? { shortcutOnly: undefined } : {}) }
          : b
      );
      const nextDefaultId =
        patch.shortcutOnly === true && s.defaultFocusId === id
          ? pickDefaultButton(nextButtons)?.id
          : s.defaultFocusId;
      return { ...s, buttons: nextButtons, defaultFocusId: nextDefaultId };
    });
    if (nextSafeFocusId !== undefined) {
      setFocusedId(nextSafeFocusId);
    }
  };

  const handleSetDefaultFocus = (id: string) => {
    if (!activeScene) return;
    const btn = activeScene.buttons.find((b) => b.id === id);
    if (!btn || btn.shortcutOnly) return;
    mutateActiveScene((s) => ({ ...s, defaultFocusId: id }));
    showToast('ตั้งปุ่มเริ่มต้นแล้ว', btn.label, 'success');
  };

  useEffect(() => {
    if (mode !== 'play' || !activeScene) return;
    const groupButtons = activeScene.buttons.filter(
      (b) => !b.shortcutOnly && getButtonNavGroup(b) === activeNavGroup
    );
    if (groupButtons.length === 0) {
      const otherGroup: NavGroup = activeNavGroup === 1 ? 2 : 1;
      const otherButtons = activeScene.buttons.filter(
        (b) => !b.shortcutOnly && getButtonNavGroup(b) === otherGroup
      );
      if (otherButtons.length > 0) {
        const fallback = pickDefaultButton(
          activeScene.buttons,
          lastFocusByGroupRef.current[activeScene.id]?.[otherGroup] ?? activeScene.defaultFocusId,
          otherGroup
        );
        setActiveNavGroup(otherGroup);
        setFocusedId(fallback?.id ?? null);
      } else if (focusedId !== null) {
        setFocusedId(null);
      }
      return;
    }
    const cur = groupButtons.find((b) => b.id === focusedId);
    if (!cur) {
      const remembered = lastFocusByGroupRef.current[activeScene.id]?.[activeNavGroup];
      const fallback = pickDefaultButton(
        activeScene.buttons,
        remembered ?? activeScene.defaultFocusId,
        activeNavGroup
      );
      if ((fallback?.id ?? null) !== focusedId) {
        setFocusedId(fallback?.id ?? null);
      }
    }
  }, [mode, activeScene, activeNavGroup, focusedId]);

  const handleUpdateButtonBox = (id: string, box: Box2D) => {
    handleUpdateButton(id, { box });
  };

  const handleToggleGroupSwitchKey = (key: ShortcutKey) => {
    mutateActiveScene((s) => {
      if (key === 'NONE') {
        return { ...s, groupSwitchKeys: undefined };
      }
      const cur = s.groupSwitchKeys ?? [];
      const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
      return {
        ...s,
        groupSwitchKeys: next.length > 0 ? next : undefined,
      };
    });
  };

  const handleAssignShortcut = (id: string, shortcut: ShortcutKey) => {
    mutateActiveScene((s) => {
      if (shortcut === 'NONE') {
        return {
          ...s,
          buttons: s.buttons.map((b) => (b.id === id ? applyButtonShortcuts(b, []) : b)),
        };
      }
      return {
        ...s,
        buttons: s.buttons.map((b) => {
          if (b.id !== id) return b;
          const cur = getButtonShortcuts(b);
          const next = cur.includes(shortcut)
            ? cur.filter((k) => k !== shortcut)
            : [...cur, shortcut];
          return applyButtonShortcuts(b, next);
        }),
      };
    });
  };

  const handleCreateButton = (box: Box2D) => {
    if (!activeScene) return;
    const created: VirtualButton = {
      id: makeId('btn'),
      label: `ปุ่ม ${activeScene.buttons.length + 1}`,
      category: 'menu',
      shortcut: 'NONE',
      gesture: 'tap',
      box,
    };
    mutateActiveScene((s) => ({
      ...s,
      buttons: [...s.buttons, created],
    }));
    setFocusedId(created.id);
    setActiveEditKind('button');
  };

  const handleDeleteButton = (id: string) => {
    if (!activeScene) return;
    const nextRemaining = activeScene.buttons.filter((b) => b.id !== id);
    const nextSafeDefault =
      activeScene.defaultFocusId === id
        ? pickDefaultButton(nextRemaining)?.id
        : activeScene.defaultFocusId;
    mutateActiveScene((s) => {
      const remaining = s.buttons.filter((b) => b.id !== id);
      const nextDefaultId =
        s.defaultFocusId === id ? pickDefaultButton(remaining)?.id : s.defaultFocusId;
      return { ...s, buttons: remaining, defaultFocusId: nextDefaultId };
    });
    if (focusedId === id) {
      setFocusedId(pickDefaultButton(nextRemaining, nextSafeDefault)?.id ?? null);
    }
  };

  // Scroll zone CRUD
  const handleCreateScrollZone = (box: Box2D) => {
    if (!activeScene) return;
    const existing = activeScene.scrollZones ?? [];
    const created: ScrollZone = {
      id: makeId('sz'),
      label: `โซนเลื่อน ${existing.length + 1}`,
      box,
      axis: 'vertical',
      style: 'inherit',
      distancePct: 55,
      durationMs: 240,
      wheelSteps: 4,
      invert: false,
      triggers: ['right_stick', 'triggers', 'bumpers', 'edge'],
    };
    mutateActiveScene((s) => ({
      ...s,
      scrollZones: [...(s.scrollZones ?? []), created],
    }));
    setSelectedScrollZoneId(created.id);
    setActiveEditKind('scroll');
    setShowScrollZones(true);
    showToast('เพิ่มโซนเลื่อนแล้ว', created.label, 'success');
  };

  const handleAddDefaultScrollZone = () => {
    if (!activeScene) return;
    const isPortrait = activeScene.orientation === 'portrait';
    const box: Box2D = isPortrait
      ? { ymin: 220, xmin: 120, ymax: 780, xmax: 880 }
      : { ymin: 180, xmin: 240, ymax: 840, xmax: 760 };
    handleCreateScrollZone(box);
  };

  const handleUpdateScrollZone = (id: string, patch: Partial<ScrollZone>) => {
    mutateActiveScene((s) => ({
      ...s,
      scrollZones: (s.scrollZones ?? []).map((z) => (z.id === id ? { ...z, ...patch } : z)),
    }));
  };

  const handleUpdateScrollZoneBox = (id: string, box: Box2D) => {
    handleUpdateScrollZone(id, { box });
  };

  const handleDeleteScrollZone = (id: string) => {
    mutateActiveScene((s) => {
      const remaining = (s.scrollZones ?? []).filter((z) => z.id !== id);
      if (selectedScrollZoneId === id) {
        setSelectedScrollZoneId(remaining[0]?.id ?? null);
      }
      return { ...s, scrollZones: remaining };
    });
  };

  // Custom auto-match ROI helpers
  const extractSyncPatchForScene = useCallback(
    (scene: GameScene, box: Box2D): RegionPatch | null => {
      const vid = videoRef.current;
      if (liveSource.kind !== 'none' && liveSource.stream && vid && vid.videoWidth > 0) {
        return extractPatchFromVideo(vid, box);
      }
      if (scene.imageUrl) {
        const cached = imgElCacheRef.current.get(scene.imageUrl);
        if (cached) return extractPatchFromImage(cached, box);
      }
      return null;
    },
    [liveSource.kind, liveSource.stream]
  );

  const handleToggleSceneAutoMatch = (enabled: boolean) => {
    mutateActiveScene((s) => ({
      ...s,
      autoMatchEnabled: enabled ? undefined : false,
    }));
    showToast(
      enabled ? 'เปิดตรวจจับอัตโนมัติในหน้านี้แล้ว' : 'ปิดตรวจจับอัตโนมัติในหน้านี้แล้ว',
      activeScene?.name,
      'neutral'
    );
  };

  const handleCreateMatchRegion = (regionMode: MatchRegionMode, box: Box2D) => {
    if (!activeScene) return;
    const existing = activeScene.matchRegions ?? [];
    if (existing.length >= 16) {
      showToast('กรอบตรวจจับเต็ม 16 กรอบแล้ว', undefined, 'error');
      return;
    }
    const id = makeId('roi');
    const labelPrefix = regionMode === 'include' ? 'จุดตรวจ' : 'ละเว้น';
    const count = existing.filter((r) => r.mode === regionMode).length + 1;
    const initialPatch =
      regionMode === 'include' ? extractSyncPatchForScene(activeScene, box) : null;
    const created: MatchRegion = {
      id,
      label: `${labelPrefix} ${count}`,
      box,
      mode: regionMode,
      ...(initialPatch ? { patch: initialPatch } : {}),
    };
    mutateActiveScene((s) => ({
      ...s,
      matchRegions: [...(s.matchRegions ?? []), created],
    }));
    setSelectedMatchRegionId(id);
    setActiveEditKind('roi');
    setShowMatchRegions(true);

    // If image wasn't preloaded yet or it's a demo scene, asynchronously extract the 16x10 patch
    if (regionMode === 'include' && !initialPatch) {
      if (activeScene.imageUrl) {
        const targetUrl = activeScene.imageUrl;
        void loadImageElement(targetUrl).then((img) => {
          if (!img) return;
          imgElCacheRef.current.set(targetUrl, img);
          const asyncPatch = extractPatchFromImage(img, box);
          if (!asyncPatch) return;
          mutateActiveScene((s) => ({
            ...s,
            matchRegions: (s.matchRegions ?? []).map((r) =>
              r.id === id && r.mode === 'include' ? { ...r, patch: asyncPatch } : r
            ),
          }));
        });
      } else if (activeScene.demoKind) {
        const demoKind = activeScene.demoKind;
        void renderDemoSceneToCanvas(demoKind, demoState).then((canvas) => {
          const asyncPatch = extractPatchFromCanvas(canvas, box);
          if (!asyncPatch) return;
          mutateActiveScene((s) => ({
            ...s,
            matchRegions: (s.matchRegions ?? []).map((r) =>
              r.id === id && r.mode === 'include' ? { ...r, patch: asyncPatch } : r
            ),
          }));
        });
      }
    }

    showToast(
      regionMode === 'include' ? 'เพิ่มกรอบจุดตรวจแล้ว' : 'เพิ่มกรอบละเว้นแล้ว',
      created.label,
      'success'
    );
  };

  const handleAddDefaultMatchRegion = (regionMode: MatchRegionMode) => {
    if (!activeScene) return;
    const count = (activeScene.matchRegions ?? []).filter((r) => r.mode === regionMode).length;
    const box: Box2D =
      regionMode === 'include'
        ? count % 2 === 0
          ? { ymin: 25, xmin: 760, ymax: 210, xmax: 985 }
          : { ymin: 740, xmin: 765, ymax: 975, xmax: 985 }
        : { ymin: 180, xmin: 180, ymax: 760, xmax: 740 };
    handleCreateMatchRegion(regionMode, box);
  };

  const handleUpdateMatchRegion = (id: string, patch: Partial<MatchRegion>) => {
    if (!activeScene) return;
    mutateActiveScene((s) => ({
      ...s,
      matchRegions: (s.matchRegions ?? []).map((r) => {
        if (r.id !== id) return r;
        const next: MatchRegion = { ...r, ...patch };
        if (patch.mode === 'ignore') {
          delete next.patch;
        } else if (patch.mode === 'include' && !next.patch) {
          const p = extractSyncPatchForScene(s, next.box);
          if (p) next.patch = p;
        }
        return next;
      }),
    }));
  };

  const handleUpdateMatchRegionBox = (id: string, box: Box2D) => {
    mutateActiveScene((s) => ({
      ...s,
      matchRegions: (s.matchRegions ?? []).map((r) => {
        if (r.id !== id) return r;
        if (r.mode !== 'include') return { ...r, box };
        const nextPatch = extractSyncPatchForScene(s, box);
        return { ...r, box, ...(nextPatch ? { patch: nextPatch } : {}) };
      }),
    }));
  };

  const handleDeleteMatchRegion = (id: string) => {
    mutateActiveScene((s) => {
      const remaining = (s.matchRegions ?? []).filter((r) => r.id !== id);
      if (selectedMatchRegionId === id) {
        setSelectedMatchRegionId(remaining[0]?.id ?? null);
      }
      return {
        ...s,
        matchRegions: remaining.length > 0 ? remaining : undefined,
      };
    });
  };

  const handleRecaptureMatchData = () => {
    if (!activeScene) return;
    const vid = videoRef.current;
    const runUpdate = (
      fp: SceneFingerprint | null,
      patchFn: (box: Box2D) => RegionPatch | null
    ) => {
      mutateActiveScene((s) => ({
        ...s,
        ...(fp ? { fingerprint: fp } : {}),
        matchRegions: s.matchRegions?.map((r) => {
          if (r.mode !== 'include') return r;
          const p = patchFn(r.box);
          return p ? { ...r, patch: p } : r;
        }),
      }));
      if (fp) {
        fpCacheRef.current.set(activeScene.id, fp);
      }
      showToast('เก็บลายนิ้วมือและแพตช์ใหม่แล้ว', activeScene.name, 'success');
    };

    if (liveSource.kind !== 'none' && liveSource.stream && vid && vid.videoWidth > 0) {
      runUpdate(extractFingerprintFromVideo(vid), (box) => extractPatchFromVideo(vid, box));
      return;
    }
    if (activeScene.imageUrl) {
      const targetUrl = activeScene.imageUrl;
      void (async () => {
        const [fp, img] = await Promise.all([
          extractFingerprintFromImageUrl(targetUrl, activeScene.orientation),
          loadImageElement(targetUrl),
        ]);
        if (img) imgElCacheRef.current.set(targetUrl, img);
        runUpdate(fp, (box) => (img ? extractPatchFromImage(img, box) : null));
      })();
      return;
    }
    if (activeScene.demoKind) {
      const demoKind = activeScene.demoKind;
      const orientation = activeScene.orientation;
      void renderDemoSceneToCanvas(demoKind, demoState).then((canvas) => {
        runUpdate(extractFingerprintFromCanvas(canvas, orientation), (box) =>
          extractPatchFromCanvas(canvas, box)
        );
      });
    }
  };

  const handleAddBlankScene = (folder?: string) => {
    const cleanFolder = typeof folder === 'string' ? folder.trim().slice(0, 40) : '';
    const newScene: GameScene = {
      id: makeId('scene'),
      name: `หน้าจอ ${activeProfile.scenes.length + 1}`,
      orientation: activeProfile.orientation,
      ...(cleanFolder ? { folder: cleanFolder } : {}),
      buttons: [],
    };
    mutateActiveProfile((p) => ({
      ...p,
      scenes: [...p.scenes, newScene],
    }));
    setActiveSceneId(newScene.id);
    setFocusedId(null);
    stopLiveSource();
    setMobilePanel('none');
  };

  const handleDeleteScene = (sceneId: string) => {
    if (activeProfile.scenes.length <= 1) return;
    const remaining = activeProfile.scenes.filter((s) => s.id !== sceneId);
    mutateActiveProfile((p) => ({ ...p, scenes: remaining }));
    if (activeSceneId === sceneId) {
      const next = remaining[0];
      setActiveSceneId(next.id);
      setFocusedId(pickDefaultButton(next.buttons, next.defaultFocusId)?.id ?? null);
    }
  };

  // Profile management
  const handleSelectProfile = (id: string) => {
    const target = profiles.find((p) => p.id === id);
    if (!target) return;
    setActiveProfileId(id);
    const first = target.scenes[0];
    setActiveSceneId(first?.id ?? '');
    setFocusedId(first ? pickDefaultButton(first.buttons, first.defaultFocusId)?.id ?? null : null);
    stopLiveSource();
    setActiveTab('studio');
  };

  const handleCreateProfile = (name: string, orientation: Orientation, w: number, h: number) => {
    const firstScene: GameScene = {
      id: makeId('scene'),
      name: 'หน้าจอ 1',
      orientation,
      buttons: [],
    };
    const created: GameProfile = {
      id: makeId('profile'),
      name,
      orientation,
      targetWidth: w,
      targetHeight: h,
      scenes: [firstScene],
      updatedAt: Date.now(),
    };
    setProfiles((prev) => [created, ...prev]);
    setActiveProfileId(created.id);
    setActiveSceneId(firstScene.id);
    setFocusedId(null);
    stopLiveSource();
    setActiveTab('studio');
  };

  const handleRenameProfile = (id: string, name: string) => {
    setProfiles((prev) => prev.map((p) => (p.id === id ? { ...p, name, updatedAt: Date.now() } : p)));
  };

  const handleDuplicateProfile = (id: string) => {
    const orig = profiles.find((p) => p.id === id);
    if (!orig) return;
    const copy: GameProfile = {
      ...orig,
      id: makeId('profile'),
      name: `${orig.name} (สำเนา)`,
      isBuiltIn: false,
      updatedAt: Date.now(),
      scenes: orig.scenes.map((s) => ({
        ...s,
        buttons: s.buttons.map((b) => ({ ...b, box: { ...b.box } })),
        ...(s.autoMatchEnabled === false ? { autoMatchEnabled: false } : {}),
        ...(s.matchRegions && s.matchRegions.length > 0
          ? {
              matchRegions: s.matchRegions.map((r) => ({
                ...r,
                box: { ...r.box },
                ...(r.patch ? { patch: { ...r.patch } } : {}),
              })),
            }
          : {}),
        ...(s.scrollZones && s.scrollZones.length > 0
          ? {
              scrollZones: s.scrollZones.map((z) => ({
                ...z,
                box: { ...z.box },
                triggers: [...z.triggers],
              })),
            }
          : {}),
      })),
    };
    setProfiles((prev) => [copy, ...prev]);
  };

  const handleDeleteProfile = (id: string) => {
    if (profiles.length <= 1) return;
    const remaining = profiles.filter((p) => p.id !== id);
    setProfiles(remaining);
    if (activeProfileId === id) {
      setActiveProfileId(remaining[0].id);
    }
  };

  const handleImportProfile = (jsonText: string): boolean => {
    const parsed = parseImportedProfile(jsonText);
    if (!parsed) return false;
    setProfiles((prev) => [parsed, ...prev]);
    setActiveProfileId(parsed.id);
    setActiveSceneId(parsed.scenes[0]?.id ?? '');
    setFocusedId(
      parsed.scenes[0]
        ? pickDefaultButton(parsed.scenes[0].buttons, parsed.scenes[0].defaultFocusId)?.id ?? null
        : null
    );
    setActiveTab('studio');
    return true;
  };

  const handleResetSamples = () => {
    const defaults = createDefaultProfiles();
    setProfiles((prev) => {
      const custom = prev.filter((p) => !p.isBuiltIn);
      return [...defaults, ...custom];
    });
    setActiveProfileId(defaults[0].id);
    setActiveSceneId(defaults[0].scenes[0].id);
    setFocusedId(defaults[0].scenes[0].defaultFocusId ?? null);
    setSettings((s) => ({ ...DEFAULT_SETTINGS, ...s }));
    setDemoState(createInitialDemoState());
  };

  const NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
    { id: 'studio', label: 'พื้นที่ควบคุม' },
    { id: 'profiles', label: 'โปรไฟล์เกม' },
    { id: 'controller', label: 'ตั้งค่าจอย' },
    { id: 'export', label: 'ส่งออกแอป' },
  ];

  const scenesSidebarContent = (
    <div className="flex h-full flex-col bg-[#12161F]">
      {/* Source inputs */}
      <div className="border-b border-white/[0.08] p-3.5 space-y-1.5">
        <div className="text-xs font-semibold text-[#94A0B4] mb-2">แหล่งภาพหน้าจอ</div>
        <button
          type="button"
          onClick={() => uploadInputRef.current?.click()}
          className="flex w-full items-center gap-2 rounded-lg bg-[#181E2B] px-3 py-2 text-xs font-semibold text-[#F1F4F9] border border-white/10 hover:bg-[#21293B] transition-colors whitespace-nowrap"
        >
          <ImagePlus className="h-3.5 w-3.5 text-[#F5A524] shrink-0" />
          <span>อัปโหลดภาพเกม</span>
        </button>
        <button
          type="button"
          onClick={() => matchInputRef.current?.click()}
          className="flex w-full items-center gap-2 rounded-lg bg-[#0B0E14] px-3 py-2 text-xs text-[#C6D0E0] border border-white/[0.08] hover:border-white/20 hover:text-white transition-colors whitespace-nowrap"
        >
          <ScanSearch className="h-3.5 w-3.5 text-[#94A0B4] shrink-0" />
          <span>เทียบหาหน้าจอที่ตั้งไว้</span>
        </button>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={handleStartScreenShare}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs border transition-colors whitespace-nowrap ${
              liveSource.kind === 'screen'
                ? 'bg-emerald-600/20 border-emerald-400/50 text-emerald-200 font-semibold'
                : 'bg-[#0B0E14] border-white/[0.08] text-[#C6D0E0] hover:border-white/20 hover:text-white'
            }`}
          >
            <Monitor className="h-3.5 w-3.5 shrink-0" />
            <span>แชร์จอสด</span>
          </button>
          <button
            type="button"
            onClick={handleStartCamera}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs border transition-colors whitespace-nowrap ${
              liveSource.kind === 'camera'
                ? 'bg-emerald-600/20 border-emerald-400/50 text-emerald-200 font-semibold'
                : 'bg-[#0B0E14] border-white/[0.08] text-[#C6D0E0] hover:border-white/20 hover:text-white'
            }`}
          >
            <Camera className="h-3.5 w-3.5 shrink-0" />
            <span>กล้อง</span>
          </button>
        </div>
      </div>

      {/* Active profile selector & scenes */}
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="border-b border-white/[0.08] px-3.5 py-3">
          <label className="block text-[11px] text-[#94A0B4] mb-1">โปรไฟล์ที่เปิดอยู่</label>
          <select
            value={activeProfile.id}
            onChange={(e) => handleSelectProfile(e.target.value)}
            className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-2.5 py-1.5 text-xs font-semibold text-[#F1F4F9] focus:border-[#F5A524] focus:outline-none truncate"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-1.5">
          <span className="truncate text-xs font-semibold text-[#94A0B4]">
            หน้าจอในโปรไฟล์ ({activeProfile.scenes.length})
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowTransitionModal(true)}
              className="inline-flex items-center gap-0.5 text-xs text-[#38BDF8] hover:underline whitespace-nowrap"
              title="เปิดตารางและแผนผังความเชื่อมโยงหน้าจอ"
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>ผัง</span>
            </button>
            <button
              type="button"
              onClick={() => handleAddBlankScene()}
              className="inline-flex items-center gap-0.5 text-xs text-[#F5A524] hover:underline whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>เพิ่ม</span>
            </button>
          </div>
        </div>

        <SceneFolderList
          profileId={activeProfile.id}
          scenes={activeProfile.scenes}
          activeSceneId={activeScene?.id ?? ''}
          onSelectScene={switchToScene}
          onAddSceneInFolder={(folder) => handleAddBlankScene(folder)}
          onDeleteScene={handleDeleteScene}
          onMoveSceneToFolder={(sceneId, folder) => {
            mutateActiveProfile((p) => ({
              ...p,
              scenes: p.scenes.map((sc) =>
                sc.id === sceneId ? { ...sc, folder: folder || undefined } : sc
              ),
            }));
          }}
          onRenameFolder={(oldName, newName) => {
            mutateActiveProfile((p) => ({
              ...p,
              scenes: p.scenes.map((sc) =>
                sc.folder === oldName ? { ...sc, folder: newName } : sc
              ),
            }));
          }}
          onDissolveFolder={(folderName) => {
            mutateActiveProfile((p) => ({
              ...p,
              scenes: p.scenes.map((sc) =>
                sc.folder === folderName ? { ...sc, folder: undefined } : sc
              ),
            }));
            showToast(`ยุบโฟลเดอร์ "${folderName}" แล้ว`, undefined, 'neutral');
          }}
        />
      </div>

      {/* Quiet bottom summary */}
      <div className="border-t border-white/[0.08] px-3.5 py-2.5 text-[11px] text-[#94A0B4] font-mono tabular-nums">
        {activeProfile.targetWidth}×{activeProfile.targetHeight} px
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0E14] text-[#F1F4F9]">
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleUploadFile}
        className="hidden"
      />
      <input
        ref={matchInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleMatchScreenshot}
        className="hidden"
      />

      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-8 border-b border-white/[0.08] bg-[#0B0E14]/95 px-4 sm:px-6 backdrop-blur-xs">
        <button
          type="button"
          onClick={() => setActiveTab('studio')}
          className="inline-flex items-center gap-2 font-display text-lg font-bold tracking-tight text-[#F1F4F9] whitespace-nowrap shrink-0"
        >
          <img src="/fgocon-logo.svg" alt="" className="h-7 w-7 rounded-md shrink-0" />
          <span>FGOCON</span>
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm" aria-label="เมนูหลัก">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'font-semibold text-[#F1F4F9] underline decoration-[#F5A524] decoration-2 underline-offset-8'
                    : 'text-[#94A0B4] hover:text-[#F1F4F9]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => void handleScanScreen()}
            disabled={isScanning}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5A524] px-4 py-2 text-xs font-semibold text-[#0B0E14] hover:bg-[#FFB642] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {isScanning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Scan className="h-3.5 w-3.5" />
            )}
            <span>{isScanning ? 'กำลังสแกน...' : 'สแกนหน้าจอ'}</span>
          </button>
        </div>
      </header>

      {/* Mobile non-sticky navigation strip */}
      <nav
        className="flex md:hidden items-center gap-5 overflow-x-auto border-b border-white/[0.08] bg-[#10141C] px-4 py-2 text-xs"
        aria-label="เมนูหลักมือถือ"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`whitespace-nowrap shrink-0 py-0.5 ${
                active ? 'font-semibold text-[#F5A524]' : 'text-[#94A0B4]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Main Content */}
      {activeTab === 'studio' && activeScene && (
        <div className="flex flex-1 flex-col lg:flex-row lg:h-[calc(100vh-56px)] lg:overflow-hidden">
          {/* Left rail (desktop) */}
          <aside className="hidden lg:block w-[228px] xl:w-[248px] shrink-0 border-r border-white/[0.08] overflow-hidden">
            {scenesSidebarContent}
          </aside>

          {/* Center stage */}
          <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
            {/* Workspace toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0F131B] px-4 py-2">
              <div className="flex flex-wrap items-center gap-2">
                {/* Mobile drawer triggers */}
                <button
                  type="button"
                  onClick={() => setMobilePanel('scenes')}
                  className="inline-flex lg:hidden items-center gap-1 rounded-md bg-[#171C27] px-2.5 py-1.5 text-xs text-[#F1F4F9] border border-white/10 whitespace-nowrap"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>หน้าจอ</span>
                </button>

                {/* Mode segmented control */}
                <div className="flex items-center gap-0.5 rounded-lg bg-[#0B0E14] p-0.5 border border-white/[0.08]">
                  {(
                    [
                      { id: 'play', label: 'ทดสอบเล่น', icon: Play },
                      { id: 'edit', label: 'แก้ไขปุ่ม', icon: Pencil },
                      { id: 'cursor', label: 'เคอร์เซอร์', icon: MousePointer2 },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setMode(id);
                        if (id !== 'edit') setEditTool('button');
                        setConfirmClear(false);
                      }}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                        mode === id
                          ? 'bg-[#202736] text-[#F1F4F9]'
                          : 'text-[#94A0B4] hover:text-[#F1F4F9]'
                      }`}
                    >
                      <Icon className="h-3 w-3" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {mode === 'edit' && (
                  <div className="flex items-center gap-0.5 rounded-lg bg-[#0B0E14] p-0.5 border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => setEditTool('button')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                        editTool === 'button'
                          ? 'bg-[#F5A524]/20 text-[#F5A524]'
                          : 'text-[#94A0B4] hover:text-[#F1F4F9]'
                      }`}
                    >
                      <Pencil className="h-3 w-3" />
                      <span>ปุ่มกด</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditTool('scroll');
                        setShowScrollZones(true);
                      }}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                        editTool === 'scroll'
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'text-[#94A0B4] hover:text-[#F1F4F9]'
                      }`}
                    >
                      <ArrowUpDown className="h-3 w-3" />
                      <span>โซนเลื่อน</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditTool('roi_include');
                        setShowMatchRegions(true);
                      }}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                        editTool === 'roi_include'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'text-[#94A0B4] hover:text-[#F1F4F9]'
                      }`}
                    >
                      <ScanSearch className="h-3 w-3" />
                      <span>จุดตรวจ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditTool('roi_ignore');
                        setShowMatchRegions(true);
                      }}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                        editTool === 'roi_ignore'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'text-[#94A0B4] hover:text-[#F1F4F9]'
                      }`}
                    >
                      <EyeOff className="h-3 w-3" />
                      <span>ละเว้น</span>
                    </button>
                  </div>
                )}

                {/* Overlay display toggles */}
                <button
                  type="button"
                  onClick={() => updateSettings({ showNavGraph: !settings.showNavGraph })}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs border transition-colors whitespace-nowrap ${
                    settings.showNavGraph
                      ? 'bg-[#F5A524]/15 border-[#F5A524]/45 text-[#F5A524]'
                      : 'bg-transparent border-white/10 text-[#94A0B4] hover:text-white'
                  }`}
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">เส้นนำทาง</span>
                </button>

                <button
                  type="button"
                  onClick={() => updateSettings({ showAllFrames: !settings.showAllFrames })}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs border transition-colors whitespace-nowrap ${
                    settings.showAllFrames
                      ? 'bg-[#171C27] border-white/12 text-[#E2E8F0]'
                      : 'bg-transparent border-white/10 text-[#94A0B4] hover:text-white'
                  }`}
                >
                  {settings.showAllFrames ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden sm:inline">กรอบทั้งหมด</span>
                </button>

                <button
                  type="button"
                  onClick={() => updateSettings({ showVirtualPad: !settings.showVirtualPad })}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs border transition-colors whitespace-nowrap ${
                    settings.showVirtualPad
                      ? 'bg-[#171C27] border-white/12 text-[#E2E8F0]'
                      : 'bg-transparent border-white/10 text-[#94A0B4] hover:text-white'
                  }`}
                >
                  <Gamepad2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">จอยจำลอง</span>
                </button>

                {(activeScene.scrollZones?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowScrollZones((prev) => !prev)}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs border transition-colors whitespace-nowrap ${
                      showScrollZones
                        ? 'bg-sky-500/15 border-sky-400/45 text-sky-300'
                        : 'bg-transparent border-white/10 text-[#94A0B4] hover:text-white'
                    }`}
                  >
                    <ArrowUpDown className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline tabular-nums">
                      โซนเลื่อน ({activeScene.scrollZones?.length ?? 0})
                    </span>
                  </button>
                )}

                {(activeScene.matchRegions?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowMatchRegions((prev) => !prev)}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs border transition-colors whitespace-nowrap ${
                      showMatchRegions
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                        : 'bg-transparent border-white/10 text-[#94A0B4] hover:text-white'
                    }`}
                  >
                    <ScanSearch className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline tabular-nums">
                      กรอบตรวจ ({activeScene.matchRegions?.length ?? 0})
                    </span>
                  </button>
                )}

                {liveSource.kind !== 'none' && (
                  <button
                    type="button"
                    onClick={() => updateSettings({ autoMatchScene: !settings.autoMatchScene })}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs border transition-colors whitespace-nowrap ${
                      settings.autoMatchScene
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                        : 'bg-transparent border-white/10 text-[#94A0B4] hover:text-white'
                    }`}
                  >
                    <ScanSearch className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">จำหน้าอัตโนมัติ</span>
                  </button>
                )}

                {mode === 'edit' && activeScene.buttons.length > 0 && (
                  confirmClear ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          mutateActiveScene((s) => ({ ...s, buttons: [] }));
                          setFocusedId(null);
                          setConfirmClear(false);
                        }}
                        className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white whitespace-nowrap"
                      >
                        ยืนยันล้าง
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className="rounded-md px-2 py-1 text-xs text-[#94A0B4] hover:text-white whitespace-nowrap"
                      >
                        ยกเลิก
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClear(true)}
                      className="rounded-md px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/12 transition-colors whitespace-nowrap"
                    >
                      ล้างทั้งหมด
                    </button>
                  )
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('controller')}
                  className="hidden sm:inline-flex items-center gap-1.5 text-xs text-[#94A0B4] hover:text-[#F1F4F9] transition-colors whitespace-nowrap max-w-[200px]"
                >
                  {isConnected ? (
                    <>
                      <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
                      <span className="truncate text-emerald-300 font-semibold">{connectedName}</span>
                    </>
                  ) : (
                    <>
                      <Gamepad2 className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">คีย์บอร์ด / จอยจำลอง</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setMobilePanel('inspector')}
                  className="inline-flex lg:hidden items-center gap-1 rounded-md bg-[#171C27] px-2.5 py-1.5 text-xs text-[#F1F4F9] border border-white/10 whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>ปุ่ม ({activeScene.buttons.length})</span>
                </button>
              </div>
            </div>

            {/* Inline error banner (only when an actual scan/capture error happens) */}
            {scanError && (
              <div className="mx-4 mt-3 flex items-start justify-between gap-3 rounded-lg bg-[#2A1215] border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 text-rose-400 shrink-0" />
                  <span>{scanError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setScanError('')}
                  aria-label="ปิดข้อความแจ้งเตือน"
                  className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20 shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Unmatched screenshot match banner */}
            {unmatchedUpload && (
              <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#161C28] border border-[#F5A524]/40 px-3.5 py-2.5 text-xs text-[#F1F4F9]">
                <div className="flex items-center gap-2 min-w-0">
                  <ScanSearch className="h-4 w-4 text-[#F5A524] shrink-0" />
                  <span className="truncate">
                    ไม่ตรงกับหน้าจอที่บันทึกไว้
                    {unmatchedUpload.closest && (
                      <span className="text-[#94A0B4] tabular-nums">
                        {' '}
                        · ใกล้เคียงสุด: “{unmatchedUpload.closest.sceneName}” (
                        {Math.round(unmatchedUpload.closest.score * 100)}%)
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const u = unmatchedUpload;
                      stopLiveSource();
                      void handleScanScreen({
                        createNew: true,
                        newSceneName: u.name,
                        imageDataUrl: u.dataUrl,
                        orientation: u.orientation,
                        fingerprint: u.fingerprint,
                      });
                    }}
                    className="rounded-md bg-[#F5A524] px-3 py-1 text-xs font-semibold text-[#0B0E14] hover:bg-[#FFB642] whitespace-nowrap"
                  >
                    เพิ่มเป็นหน้าจอใหม่และสแกน
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnmatchedUpload(null)}
                    aria-label="ปิด"
                    className="rounded p-1 text-[#94A0B4] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Center canvas */}
            <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-5 sm:px-6">
              <PhoneStage
                scene={activeScene}
                mode={mode}
                demoState={demoState}
                liveSource={liveSource}
                matchStatus={matchStatus}
                runnerUpMatch={runnerUpMatch}
                autoMatchEnabled={settings.autoMatchScene}
                videoRef={videoRef}
                focusedId={focusedId}
                activeNavGroup={activeNavGroup}
                confirmPulse={confirmPulse}
                neighbors={neighbors}
                showNavGraph={settings.showNavGraph}
                showAllFrames={settings.showAllFrames}
                showScrollZones={showScrollZones}
                showMatchRegions={showMatchRegions}
                editTool={editTool}
                selectedScrollZoneId={selectedScrollZoneId}
                selectedMatchRegionId={selectedMatchRegionId}
                activeEditKind={activeEditKind}
                scrollTrail={scrollTrail}
                glyphStyle={settings.glyphStyle}
                cursor={cursor}
                ripples={ripples}
                isScanning={isScanning}
                toast={toast}
                onSelectButton={(id) => {
                  setFocusedId(id);
                  if (id) {
                    setActiveEditKind('button');
                    playMoveSound(settings.soundEnabled);
                  }
                }}
                onSelectScrollZone={(id) => {
                  setSelectedScrollZoneId(id);
                  if (id) setActiveEditKind('scroll');
                }}
                onSelectMatchRegion={(id) => {
                  setSelectedMatchRegionId(id);
                  if (id) setActiveEditKind('roi');
                }}
                onSelectOverlapHit={handleSelectOverlapHit}
                onActivateButton={activateButton}
                onActivatePoint={activatePoint}
                onUpdateButtonBox={handleUpdateButtonBox}
                onCreateButton={handleCreateButton}
                onUpdateScrollZoneBox={handleUpdateScrollZoneBox}
                onCreateScrollZone={handleCreateScrollZone}
                onUpdateMatchRegionBox={handleUpdateMatchRegionBox}
                onCreateMatchRegion={handleCreateMatchRegion}
                onRequestUpload={() => uploadInputRef.current?.click()}
                onStopLive={stopLiveSource}
                onFreezeLiveFrame={handleFreezeLiveFrame}
              />

              {settings.showVirtualPad && (
                <VirtualController
                  mode={mode}
                  glyphStyle={settings.glyphStyle}
                  activeKeys={combinedActiveKeys}
                  focusedButton={focusedButton}
                  cursor={cursor}
                  targetWidth={activeProfile.targetWidth}
                  targetHeight={activeProfile.targetHeight}
                  repeatMs={settings.repeatMs}
                  onDirection={handleDirection}
                  onButton={handlePadButton}
                  onCycleNext={cycleNextButton}
                  onToggleCursor={() =>
                    setMode((prev) => (prev === 'cursor' ? 'play' : 'cursor'))
                  }
                />
              )}
            </div>
          </main>

          {/* Right inspector rail (desktop) */}
          <aside className="hidden lg:block w-[276px] xl:w-[304px] shrink-0 border-l border-white/[0.08] overflow-hidden">
            <InspectorPanel
              scene={activeScene}
              allScenes={activeProfile.scenes}
              selectedButton={focusedButton}
              selectedScrollZone={selectedScrollZone}
              selectedMatchRegion={selectedMatchRegion}
              neighbors={neighbors}
              targetWidth={activeProfile.targetWidth}
              targetHeight={activeProfile.targetHeight}
              glyphStyle={settings.glyphStyle}
              isScanning={isScanning}
              matchStatus={matchStatus}
              runnerUpMatch={runnerUpMatch}
              requestedTab={inspectorTabReq}
              onSelectButton={(id) => {
                setFocusedId(id);
                if (id) setActiveEditKind('button');
              }}
              onUpdateButton={handleUpdateButton}
              onAssignShortcut={handleAssignShortcut}
              onDeleteButton={handleDeleteButton}
              onTestButton={activateButton}
              activeNavGroup={activeNavGroup}
              onSwitchNavGroup={(g) => switchNavGroup(g, true)}
              onToggleGroupSwitchKey={handleToggleGroupSwitchKey}
              onSelectScrollZone={(id) => {
                setSelectedScrollZoneId(id);
                if (id) setActiveEditKind('scroll');
              }}
              onAddScrollZone={handleAddDefaultScrollZone}
              onUpdateScrollZone={handleUpdateScrollZone}
              onDeleteScrollZone={handleDeleteScrollZone}
              onTestScrollZone={triggerScrollZonePreview}
              onEnterDrawScrollMode={() => {
                setMode('edit');
                setEditTool('scroll');
                setShowScrollZones(true);
              }}
              onSelectMatchRegion={(id) => {
                setSelectedMatchRegionId(id);
                if (id) setActiveEditKind('roi');
              }}
              onToggleSceneAutoMatch={handleToggleSceneAutoMatch}
              onAddMatchRegion={handleAddDefaultMatchRegion}
              onUpdateMatchRegion={handleUpdateMatchRegion}
              onDeleteMatchRegion={handleDeleteMatchRegion}
              onRecaptureMatchData={handleRecaptureMatchData}
              onEnterDrawRoiMode={(roiMode) => {
                setMode('edit');
                setEditTool(roiMode === 'include' ? 'roi_include' : 'roi_ignore');
                setShowMatchRegions(true);
              }}
              onEnterDrawMode={() => {
                setMode('edit');
                setEditTool('button');
              }}
              onScanScreen={() => void handleScanScreen()}
              onToggleManualLink={(sourceSceneId, targetSceneId, enabled) => {
                mutateActiveProfile((p) => {
                  const validIds = new Set(p.scenes.map((sc) => sc.id));
                  return {
                    ...p,
                    scenes: p.scenes.map((sc) => {
                      if (sc.id !== sourceSceneId) return sc;
                      const cur = sc.nextSceneIds ?? [];
                      const next = enabled ? [...cur, targetSceneId] : cur.filter((x) => x !== targetSceneId);
                      return { ...sc, nextSceneIds: normalizeNextSceneIds(sc.id, next, validIds) };
                    }),
                  };
                });
                linkedMissStreakRef.current = 0;
              }}
              onSelectScene={(sceneId) => switchToScene(sceneId)}
              onOpenTransitionGraph={() => setShowTransitionModal(true)}
              onSetDefaultFocus={handleSetDefaultFocus}
            />
          </aside>

          {/* Mobile slide-over drawer */}
          {mobilePanel !== 'none' && (
            <div className="fixed inset-0 z-50 flex lg:hidden">
              <div
                onClick={() => setMobilePanel('none')}
                className="flex-1 bg-black/65"
                aria-hidden="true"
              />
              <div className="flex h-full w-[86%] max-w-[320px] flex-col bg-[#12161F] border-l border-white/12 shadow-2xl">
                <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
                  <span className="text-sm font-semibold text-white">
                    {mobilePanel === 'scenes' ? 'แหล่งภาพและหน้าจอ' : 'ตัวจัดการปุ่มเสมือน'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobilePanel('none')}
                    aria-label="ปิดแผง"
                    className="rounded p-1 text-[#94A0B4] hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-hidden">
                  {mobilePanel === 'scenes' ? (
                    scenesSidebarContent
                  ) : (
                    <InspectorPanel
                      scene={activeScene}
                      allScenes={activeProfile.scenes}
                      selectedButton={focusedButton}
                      selectedScrollZone={selectedScrollZone}
                      selectedMatchRegion={selectedMatchRegion}
                      neighbors={neighbors}
                      targetWidth={activeProfile.targetWidth}
                      targetHeight={activeProfile.targetHeight}
                      glyphStyle={settings.glyphStyle}
                      isScanning={isScanning}
                      matchStatus={matchStatus}
                      runnerUpMatch={runnerUpMatch}
                      requestedTab={inspectorTabReq}
                      onSelectButton={(id) => {
                        setFocusedId(id);
                        if (id) setActiveEditKind('button');
                      }}
                      onUpdateButton={handleUpdateButton}
                      onAssignShortcut={handleAssignShortcut}
                      onDeleteButton={handleDeleteButton}
                      onTestButton={(b) => {
                        setMobilePanel('none');
                        activateButton(b);
                      }}
                      activeNavGroup={activeNavGroup}
                      onSwitchNavGroup={(g) => switchNavGroup(g, true)}
                      onToggleGroupSwitchKey={handleToggleGroupSwitchKey}
                      onSelectScrollZone={(id) => {
                        setSelectedScrollZoneId(id);
                        if (id) setActiveEditKind('scroll');
                      }}
                      onAddScrollZone={handleAddDefaultScrollZone}
                      onUpdateScrollZone={handleUpdateScrollZone}
                      onDeleteScrollZone={handleDeleteScrollZone}
                      onTestScrollZone={(zone, positiveDir) => {
                        setMobilePanel('none');
                        triggerScrollZonePreview(zone, positiveDir);
                      }}
                      onEnterDrawScrollMode={() => {
                        setMode('edit');
                        setEditTool('scroll');
                        setShowScrollZones(true);
                        setMobilePanel('none');
                      }}
                      onSelectMatchRegion={(id) => {
                        setSelectedMatchRegionId(id);
                        if (id) setActiveEditKind('roi');
                      }}
                      onToggleSceneAutoMatch={handleToggleSceneAutoMatch}
                      onAddMatchRegion={handleAddDefaultMatchRegion}
                      onUpdateMatchRegion={handleUpdateMatchRegion}
                      onDeleteMatchRegion={handleDeleteMatchRegion}
                      onRecaptureMatchData={handleRecaptureMatchData}
                      onEnterDrawRoiMode={(roiMode) => {
                        setMode('edit');
                        setEditTool(roiMode === 'include' ? 'roi_include' : 'roi_ignore');
                        setShowMatchRegions(true);
                        setMobilePanel('none');
                      }}
                      onEnterDrawMode={() => {
                        setMode('edit');
                        setEditTool('button');
                        setMobilePanel('none');
                      }}
                      onScanScreen={() => {
                        setMobilePanel('none');
                        void handleScanScreen();
                      }}
                      onToggleManualLink={(sourceSceneId, targetSceneId, enabled) => {
                        mutateActiveProfile((p) => {
                          const validIds = new Set(p.scenes.map((sc) => sc.id));
                          return {
                            ...p,
                            scenes: p.scenes.map((sc) => {
                              if (sc.id !== sourceSceneId) return sc;
                              const cur = sc.nextSceneIds ?? [];
                              const next = enabled ? [...cur, targetSceneId] : cur.filter((x) => x !== targetSceneId);
                              return { ...sc, nextSceneIds: normalizeNextSceneIds(sc.id, next, validIds) };
                            }),
                          };
                        });
                        linkedMissStreakRef.current = 0;
                      }}
                      onSelectScene={(sceneId) => {
                        setMobilePanel('none');
                        switchToScene(sceneId);
                      }}
                      onOpenTransitionGraph={() => {
                        setMobilePanel('none');
                        setShowTransitionModal(true);
                      }}
                      onSetDefaultFocus={handleSetDefaultFocus}
                    />
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'profiles' && (
        <ProfilesView
          profiles={profiles}
          activeProfileId={activeProfile.id}
          onSelectProfile={handleSelectProfile}
          onCreateProfile={handleCreateProfile}
          onRenameProfile={handleRenameProfile}
          onDuplicateProfile={handleDuplicateProfile}
          onDeleteProfile={handleDeleteProfile}
          onImportProfile={handleImportProfile}
          onResetSamples={handleResetSamples}
        />
      )}

      {activeTab === 'controller' && (
        <ControllerSettingsView
          settings={settings}
          activeProfile={activeProfile}
          connectedName={connectedName}
          snapshot={snapshot}
          onUpdateSettings={updateSettings}
          onUpdateResolution={(w, h) =>
            mutateActiveProfile((p) => ({ ...p, targetWidth: w, targetHeight: h }))
          }
        />
      )}

      {activeTab === 'export' && activeScene && (
        <ExportBridgeView
          profile={activeProfile}
          activeScene={activeScene}
          onSelectScene={switchToScene}
        />
      )}

      <TransitionGraphModal
        open={showTransitionModal}
        scenes={activeProfile.scenes}
        activeSceneId={activeScene?.id ?? ''}
        onClose={() => setShowTransitionModal(false)}
        onSelectScene={(sceneId) => switchToScene(sceneId)}
        onToggleManualLink={(sourceSceneId, targetSceneId, enabled) => {
          mutateActiveProfile((p) => {
            const validIds = new Set(p.scenes.map((sc) => sc.id));
            return {
              ...p,
              scenes: p.scenes.map((sc) => {
                if (sc.id !== sourceSceneId) return sc;
                const cur = sc.nextSceneIds ?? [];
                const next = enabled ? [...cur, targetSceneId] : cur.filter((x) => x !== targetSceneId);
                return { ...sc, nextSceneIds: normalizeNextSceneIds(sc.id, next, validIds) };
              }),
            };
          });
          linkedMissStreakRef.current = 0;
        }}
      />
    </div>
  );
}
