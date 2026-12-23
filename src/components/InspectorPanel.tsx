import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Crosshair,
  EyeOff,
  GitBranch,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Scan,
  ScanSearch,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  ButtonCategory,
  Direction,
  GameScene,
  GestureType,
  GlyphStyle,
  MatchRegion,
  MatchRegionMode,
  NavGroup,
  SceneMatchCandidate,
  ScrollAxis,
  ScrollStyle,
  ScrollTrigger,
  ScrollZone,
  ShortcutKey,
  VirtualButton,
} from '../types';
import {
  ALL_SCROLL_TRIGGERS,
  CATEGORY_LABELS,
  SCROLL_TRIGGER_LABELS,
  SHORTCUT_OPTIONS,
  clampBox,
  formatGlyph,
  getBoxCenter,
  getButtonNavGroup,
  getButtonShortcuts,
  getFaceButtonStyle,
  sceneHasTwoGroups,
  toPixelCoords,
} from '../utils/spatialNav';
import { getSceneTransitionLinks } from '../utils/sceneTransitions';

interface InspectorPanelProps {
  scene: GameScene;
  allScenes: GameScene[];
  selectedButton: VirtualButton | null;
  selectedScrollZone: ScrollZone | null;
  selectedMatchRegion: MatchRegion | null;
  neighbors: Record<Direction, VirtualButton | null>;
  targetWidth: number;
  targetHeight: number;
  glyphStyle: GlyphStyle;
  isScanning: boolean;
  matchStatus?: SceneMatchCandidate | null;
  runnerUpMatch?: SceneMatchCandidate | null;
  requestedTab?: { tab: 'props' | 'scroll' | 'match'; nonce: number } | null;
  onSelectButton: (id: string) => void;
  onUpdateButton: (id: string, patch: Partial<VirtualButton>) => void;
  onAssignShortcut: (id: string, shortcut: ShortcutKey) => void;
  onDeleteButton: (id: string) => void;
  onTestButton: (btn: VirtualButton) => void;
  onSelectScrollZone: (id: string | null) => void;
  onAddScrollZone: () => void;
  onUpdateScrollZone: (id: string, patch: Partial<ScrollZone>) => void;
  onDeleteScrollZone: (id: string) => void;
  onTestScrollZone: (zone: ScrollZone, positiveDir: boolean) => void;
  onEnterDrawScrollMode: () => void;
  onSelectMatchRegion: (id: string | null) => void;
  onToggleSceneAutoMatch: (enabled: boolean) => void;
  onAddMatchRegion: (mode: MatchRegionMode) => void;
  onUpdateMatchRegion: (id: string, patch: Partial<MatchRegion>) => void;
  onDeleteMatchRegion: (id: string) => void;
  onRecaptureMatchData: () => void;
  onEnterDrawRoiMode: (mode: MatchRegionMode) => void;
  onEnterDrawMode: () => void;
  onScanScreen: () => void;
  onToggleManualLink?: (sourceSceneId: string, targetSceneId: string, enabled: boolean) => void;
  onSelectScene?: (sceneId: string) => void;
  onOpenTransitionGraph?: () => void;
  onSetDefaultFocus?: (buttonId: string) => void;
  activeNavGroup?: NavGroup;
  onSwitchNavGroup?: (group?: NavGroup) => void;
  onToggleGroupSwitchKey?: (key: ShortcutKey) => void;
}

const DIR_META: Array<{ dir: Direction; label: string; icon: typeof ArrowUp }> = [
  { dir: 'up', label: 'ขึ้น', icon: ArrowUp },
  { dir: 'down', label: 'ลง', icon: ArrowDown },
  { dir: 'left', label: 'ซ้าย', icon: ArrowLeft },
  { dir: 'right', label: 'ขวา', icon: ArrowRight },
];

export function InspectorPanel({
  scene,
  allScenes,
  selectedButton,
  selectedScrollZone,
  selectedMatchRegion,
  neighbors,
  targetWidth,
  targetHeight,
  glyphStyle,
  isScanning,
  matchStatus,
  runnerUpMatch,
  requestedTab,
  onSelectButton,
  onUpdateButton,
  onAssignShortcut,
  onDeleteButton,
  onTestButton,
  onSelectScrollZone,
  onAddScrollZone,
  onUpdateScrollZone,
  onDeleteScrollZone,
  onTestScrollZone,
  onEnterDrawScrollMode,
  onSelectMatchRegion,
  onToggleSceneAutoMatch,
  onAddMatchRegion,
  onUpdateMatchRegion,
  onDeleteMatchRegion,
  onRecaptureMatchData,
  onEnterDrawRoiMode,
  onEnterDrawMode,
  onScanScreen,
  onToggleManualLink,
  onSelectScene,
  onOpenTransitionGraph,
  onSetDefaultFocus,
  activeNavGroup = 1,
  onSwitchNavGroup,
  onToggleGroupSwitchKey,
}: InspectorPanelProps) {
  const [subTab, setSubTab] = useState<'props' | 'list' | 'scroll' | 'match'>('props');
  const [linkQuery, setLinkQuery] = useState('');
  const [query, setQuery] = useState('');
  const scrollZones = scene.scrollZones ?? [];
  const matchRegions = scene.matchRegions ?? [];
  const sceneAutoEnabled = scene.autoMatchEnabled !== false;

  useEffect(() => {
    if (requestedTab) {
      setSubTab(requestedTab.tab);
    }
  }, [requestedTab]);

  const filteredButtons = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scene.buttons;
    return scene.buttons.filter(
      (b) =>
        b.label.toLowerCase().includes(q) ||
        CATEGORY_LABELS[b.category].toLowerCase().includes(q) ||
        getButtonShortcuts(b).some((k) => k.toLowerCase().includes(q))
    );
  }, [scene.buttons, query]);

  const otherButtons = useMemo(
    () =>
      selectedButton
        ? scene.buttons.filter(
            (b) =>
              b.id !== selectedButton.id &&
              !b.shortcutOnly &&
              getButtonNavGroup(b) === getButtonNavGroup(selectedButton)
          )
        : [],
    [scene.buttons, selectedButton]
  );

  const center = selectedButton ? getBoxCenter(selectedButton.box) : null;
  const px = center ? toPixelCoords(center.x, center.y, targetWidth, targetHeight) : null;

  const updateBoxField = (field: 'xmin' | 'ymin' | 'xmax' | 'ymax', raw: string) => {
    if (!selectedButton) return;
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    onUpdateButton(selectedButton.id, {
      box: clampBox({ ...selectedButton.box, [field]: val }),
    });
  };

  const setNavOverride = (dir: Direction, targetId: string) => {
    if (!selectedButton) return;
    const next = { ...(selectedButton.navOverrides ?? {}) };
    if (!targetId) {
      delete next[dir];
    } else {
      next[dir] = targetId;
    }
    onUpdateButton(selectedButton.id, {
      navOverrides: Object.keys(next).length > 0 ? next : undefined,
    });
  };

  const hasOverrides = Boolean(
    selectedButton?.navOverrides && Object.keys(selectedButton.navOverrides).length > 0
  );

  return (
    <div className="flex h-full flex-col bg-[#12161F]">
      {/* Segmented header */}
      <div className="border-b border-white/[0.08] p-2.5">
        <div className="grid grid-cols-4 gap-0.5 rounded-lg bg-[#0B0E14] p-1">
          <button
            type="button"
            onClick={() => setSubTab('props')}
            className={`rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              subTab === 'props'
                ? 'bg-[#1C2230] text-[#F1F4F9]'
                : 'text-[#94A0B4] hover:text-[#F1F4F9]'
            }`}
          >
            ตั้งค่า
          </button>
          <button
            type="button"
            onClick={() => setSubTab('list')}
            className={`rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
              subTab === 'list'
                ? 'bg-[#1C2230] text-[#F1F4F9]'
                : 'text-[#94A0B4] hover:text-[#F1F4F9]'
            }`}
          >
            ปุ่ม ({scene.buttons.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('scroll')}
            className={`rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
              subTab === 'scroll'
                ? 'bg-[#1C2230] text-[#38BDF8]'
                : 'text-[#94A0B4] hover:text-[#F1F4F9]'
            }`}
          >
            เลื่อน ({scrollZones.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('match')}
            className={`rounded-md px-1.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
              subTab === 'match'
                ? 'bg-[#1C2230] text-emerald-300'
                : 'text-[#94A0B4] hover:text-[#F1F4F9]'
            }`}
          >
            ตรวจ ({matchRegions.length})
          </button>
        </div>
      </div>

      {/* Auto-Match ROI Editor Tab */}
      {subTab === 'match' ? (
        <div className="flex flex-1 flex-col overflow-y-auto divide-y divide-white/[0.06]">
          <div className="p-3 space-y-3">
            <label className="flex items-start gap-2.5 text-xs text-[#E2E8F0] cursor-pointer">
              <input
                type="checkbox"
                checked={sceneAutoEnabled}
                onChange={(e) => onToggleSceneAutoMatch(e.target.checked)}
                className="mt-0.5 accent-emerald-400"
              />
              <span className="leading-snug">
                <span className="font-semibold">เปิดตรวจจับอัตโนมัติในหน้านี้</span>
                <span className="block text-[11px] text-[#94A0B4] mt-0.5">
                  ปิดไว้หากหน้านี้ซ้อนกับหน้าอื่นบ่อย แล้วสลับหน้าเองแทน
                </span>
              </span>
            </label>

            {matchStatus && (
              <div className="rounded-md bg-[#0B0E14] border border-white/[0.08] px-2.5 py-2 text-[11px] tabular-nums space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#94A0B4]">อันดับ 1</span>
                  <span
                    className={`truncate font-semibold ${
                      matchStatus.matched ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {matchStatus.sceneName} · {Math.round(matchStatus.score * 100)}%
                  </span>
                </div>
                {runnerUpMatch && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#647084]">อันดับ 2</span>
                    <span className="truncate text-[#94A0B4]">
                      {runnerUpMatch.sceneName} · {Math.round(runnerUpMatch.score * 100)}%
                    </span>
                  </div>
                )}
                {matchStatus.scope && (
                  <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-1 text-[10px]">
                    <span className="text-[#647084]">ขอบเขตตรวจ</span>
                    <span className={matchStatus.scope === 'linked' ? 'text-[#34D399]' : 'text-[#38BDF8]'}>
                      {matchStatus.scope === 'linked'
                        ? `เชื่อมโยง ${matchStatus.checkedCount ?? 1} หน้า`
                        : `ทั้งโปรไฟล์ ${matchStatus.checkedCount ?? allScenes.length} หน้า`}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onEnterDrawRoiMode('include')}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-500/18 px-2 py-1.5 text-[11px] font-semibold text-emerald-200 border border-emerald-400/35 hover:bg-emerald-500/28 transition-colors whitespace-nowrap"
              >
                <ScanSearch className="h-3.5 w-3.5" />
                <span>วาดจุดตรวจ</span>
              </button>
              <button
                type="button"
                onClick={() => onEnterDrawRoiMode('ignore')}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-rose-500/16 px-2 py-1.5 text-[11px] font-semibold text-rose-200 border border-rose-400/35 hover:bg-rose-500/26 transition-colors whitespace-nowrap"
              >
                <EyeOff className="h-3.5 w-3.5" />
                <span>วาดละเว้น</span>
              </button>
              <button
                type="button"
                onClick={() => onAddMatchRegion('include')}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#1A202D] px-2 py-1.5 text-[11px] font-semibold text-[#F1F4F9] border border-white/10 hover:bg-[#232B3C] transition-colors whitespace-nowrap"
              >
                <Plus className="h-3 w-3 text-emerald-300" />
                <span>จุดตรวจ</span>
              </button>
              <button
                type="button"
                onClick={() => onAddMatchRegion('ignore')}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#1A202D] px-2 py-1.5 text-[11px] font-semibold text-[#F1F4F9] border border-white/10 hover:bg-[#232B3C] transition-colors whitespace-nowrap"
              >
                <Plus className="h-3 w-3 text-rose-300" />
                <span>ละเว้น</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onRecaptureMatchData}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#171C27] px-2.5 py-1.5 text-[11px] font-semibold text-[#E2E8F0] border border-white/10 hover:bg-[#212838] transition-colors whitespace-nowrap"
            >
              <RefreshCw className="h-3 w-3 text-[#F5A524]" />
              <span>เก็บลายนิ้วมือและแพตช์ใหม่</span>
            </button>
          </div>

          {matchRegions.length === 0 ? (
            <div className="p-5 text-center text-xs text-[#94A0B4] space-y-1.5">
              <p className="font-semibold text-[#F1F4F9]">ใช้การเทียบภาพทั้งจออยู่</p>
              <p className="leading-relaxed text-[11px]">
                ถ้า 2 หน้าจอต่างกันแค่บางมุม เช่น หน้าเลือกการ์ด FGO กับหน้าเปิดสกิลมาสเตอร์
                ให้วาดกรอบสีเขียวคลุมเฉพาะจุดที่ต่างกัน (เช่น มุมขวาบน BATTLE SPEED / 戻る / Attack)
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-white/[0.05]">
                {matchRegions.map((reg) => {
                  const isSel = reg.id === selectedMatchRegion?.id;
                  const isInclude = reg.mode === 'include';
                  return (
                    <div
                      key={reg.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                        isSel
                          ? isInclude
                            ? 'bg-emerald-500/14'
                            : 'bg-rose-500/14'
                          : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectMatchRegion(reg.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-xs ${
                              isInclude ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {isInclude ? '◎' : '⊘'}
                          </span>
                          <span className="truncate text-xs font-semibold text-[#F1F4F9]">
                            {reg.label}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#94A0B4] tabular-nums">
                          {isInclude
                            ? reg.patch
                              ? `จุดตรวจ · แพตช์ ${reg.patch.w}×${reg.patch.h}`
                              : 'จุดตรวจ · ยังไม่มีแพตช์'
                            : 'ละเว้นพื้นที่นี้'}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMatchRegion(reg.id)}
                        aria-label={`ลบกรอบ ${reg.label}`}
                        className="rounded p-1.5 text-[#647084] hover:bg-rose-500/15 hover:text-rose-400 transition-colors shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {selectedMatchRegion && (
                <div className="p-3.5 space-y-3">
                  <div>
                    <label className="block text-xs text-[#94A0B4] mb-1">ชื่อกรอบ</label>
                    <input
                      type="text"
                      value={selectedMatchRegion.label}
                      maxLength={40}
                      onChange={(e) =>
                        onUpdateMatchRegion(selectedMatchRegion.id, { label: e.target.value })
                      }
                      className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-2.5 py-1.5 text-xs text-[#F1F4F9] focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#94A0B4] mb-1">หน้าที่ของกรอบ</label>
                    <select
                      value={selectedMatchRegion.mode}
                      onChange={(e) =>
                        onUpdateMatchRegion(selectedMatchRegion.id, {
                          mode: e.target.value as MatchRegionMode,
                        })
                      }
                      className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-2 py-1.5 text-xs text-[#F1F4F9] focus:border-emerald-400 focus:outline-none"
                    >
                      <option value="include">◎ จุดตรวจ (ต้องตรงกับหน้านี้)</option>
                      <option value="ignore">⊘ ละเว้น (ตัดออกจากคะแนน)</option>
                    </select>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#647084]">
                    แนะนำ: หน้าการ์ด FGO วางจุดตรวจที่มุมขวาบน (BATTLE SPEED) และมุมขวาล่าง (戻る) · หน้าเปิดสกิลวางที่ マスタースキル และปุ่ม Attack
                  </p>
                </div>
              )}
            </>
          )}

          {/* Scene Transition Graph links */}
          <div className="border-t border-white/[0.08] pt-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <GitBranch className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span className="text-xs font-semibold text-[#F1F4F9]">หน้าที่เชื่อมไปได้</span>
              </div>
              {onOpenTransitionGraph && (
                <button
                  type="button"
                  onClick={onOpenTransitionGraph}
                  className="text-[11px] font-medium text-[#38BDF8] hover:underline whitespace-nowrap"
                >
                  ตาราง / แผนผัง
                </button>
              )}
            </div>

            {(() => {
              const links = getSceneTransitionLinks(scene, allScenes);
              const manualSet = new Set(scene.nextSceneIds ?? []);
              const q = linkQuery.trim().toLowerCase();
              const candidates = allScenes.filter(
                (s) => s.id !== scene.id && (!q || s.name.toLowerCase().includes(q))
              );
              return (
                <>
                  <p className="text-[11px] leading-relaxed text-[#8E99AD]">
                    {links.length > 0
                      ? `ตรวจเฉพาะหน้านี้ + ${links.length} หน้าที่เชื่อมไว้ก่อน (พลาด 3 รอบจะค้นทั้งโปรไฟล์)`
                      : 'ยังไม่ได้เชื่อมหน้าปลายทาง — ระบบจะค้นทั้งโปรไฟล์'}
                  </p>

                  {links.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {links.map((lk) => (
                        <button
                          key={lk.targetId}
                          type="button"
                          onClick={() => onSelectScene?.(lk.targetId)}
                          className={`rounded border px-1.5 py-0.5 text-[10px] transition ${
                            lk.source === 'both'
                              ? 'border-[#F5A524]/35 bg-[#F5A524]/10 text-[#F5A524]'
                              : lk.source === 'button'
                                ? 'border-[#38BDF8]/35 bg-[#38BDF8]/10 text-[#38BDF8]'
                                : 'border-[#34D399]/35 bg-[#34D399]/10 text-[#34D399]'
                          }`}
                          title={
                            lk.source === 'button'
                              ? `เชื่อมจากปุ่ม: ${lk.buttonLabels.join(', ')}`
                              : lk.source === 'both'
                                ? `เชื่อมจากปุ่ม (${lk.buttonLabels.join(', ')}) + เพิ่มเอง`
                                : 'เพิ่มเอง'
                          }
                        >
                          {lk.targetName}
                        </button>
                      ))}
                    </div>
                  )}

                  {allScenes.length > 1 && onToggleManualLink && (
                    <div className="space-y-1.5">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#647084]" />
                        <input
                          value={linkQuery}
                          onChange={(e) => setLinkQuery(e.target.value)}
                          placeholder="ค้นหาหน้าเพื่อติ๊กเชื่อมเพิ่ม..."
                          className="w-full rounded-md border border-white/10 bg-[#0B0E14] py-1 pl-7 pr-2 text-[11px] text-[#F1F4F9] placeholder-[#647084] focus:border-[#34D399]/60 focus:outline-none"
                        />
                      </div>
                      <div className="max-h-36 space-y-0.5 overflow-y-auto rounded-md border border-white/[0.08] bg-[#0B0E14] p-1.5">
                        {candidates.length === 0 ? (
                          <p className="px-1.5 py-1 text-[10px] text-[#647084]">ไม่พบหน้าที่ค้นหา</p>
                        ) : (
                          candidates.map((target) => {
                            const checked = manualSet.has(target.id);
                            const fromBtn = scene.buttons.some((b) => b.targetSceneId === target.id);
                            return (
                              <label
                                key={target.id}
                                className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-white/[0.04]"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) =>
                                      onToggleManualLink(scene.id, target.id, e.target.checked)
                                    }
                                    className="accent-[#34D399]"
                                  />
                                  <span className="truncate text-[#E5E9F0]">{target.name}</span>
                                </span>
                                {fromBtn && (
                                  <span className="shrink-0 text-[10px] text-[#38BDF8]">ปุ่ม</span>
                                )}
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      ) : subTab === 'scroll' ? (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex items-center gap-2 border-b border-white/[0.08] p-3">
            <button
              type="button"
              onClick={onEnterDrawScrollMode}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0EA5E9]/20 px-2.5 py-1.5 text-xs font-semibold text-sky-200 border border-sky-400/35 hover:bg-[#0EA5E9]/30 transition-colors whitespace-nowrap"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
              <span>วาดโซนบนภาพ</span>
            </button>
            <button
              type="button"
              onClick={onAddScrollZone}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#1A202D] px-2.5 py-1.5 text-xs font-semibold text-[#F1F4F9] border border-white/10 hover:bg-[#232B3C] transition-colors whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>เพิ่ม</span>
            </button>
          </div>

          {scrollZones.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[#94A0B4]">
              <ArrowUpDown className="h-7 w-7 text-sky-400/60" />
              <p className="font-semibold text-[#F1F4F9]">ยังไม่มีโซนเลื่อนเมนู</p>
              <p className="leading-relaxed">
                กำหนดพื้นที่รายการที่เลื่อนขึ้น–ลง หรือซ้าย–ขวาได้ เช่น รายชื่อตัวละคร ร้านค้า หรือรายการไอเทม
              </p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
              {/* Zone picker list */}
              <div className="divide-y divide-white/[0.05]">
                {scrollZones.map((zone) => {
                  const isSel = zone.id === selectedScrollZone?.id;
                  return (
                    <div
                      key={zone.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                        isSel ? 'bg-sky-500/15' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectScrollZone(zone.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-sky-300 text-xs">
                            {zone.axis === 'horizontal' ? '↔' : '↕'}
                          </span>
                          <span className="truncate text-xs font-semibold text-[#F1F4F9]">
                            {zone.label}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#94A0B4] tabular-nums">
                          {zone.axis === 'horizontal' ? 'แนวนอน' : 'แนวตั้ง'} · ระยะ {zone.distancePct}% · {zone.durationMs}ms
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteScrollZone(zone.id)}
                        aria-label={`ลบโซน ${zone.label}`}
                        className="rounded p-1.5 text-[#647084] hover:bg-rose-500/15 hover:text-rose-400 transition-colors shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Selected zone properties */}
              {selectedScrollZone && (
                <div className="p-4 space-y-4">
                  <div>
                    <label className="block text-xs text-[#94A0B4] mb-1">ชื่อโซนเลื่อน</label>
                    <input
                      type="text"
                      value={selectedScrollZone.label}
                      maxLength={48}
                      onChange={(e) =>
                        onUpdateScrollZone(selectedScrollZone.id, { label: e.target.value })
                      }
                      className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-3 py-1.5 text-xs text-[#F1F4F9] focus:border-sky-400 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs text-[#94A0B4] mb-1">แกนการเลื่อน</label>
                      <select
                        value={selectedScrollZone.axis}
                        onChange={(e) =>
                          onUpdateScrollZone(selectedScrollZone.id, {
                            axis: e.target.value as ScrollAxis,
                          })
                        }
                        className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-2 py-1.5 text-xs text-[#F1F4F9] focus:border-sky-400 focus:outline-none"
                      >
                        <option value="vertical">แนวตั้ง (ขึ้น/ลง)</option>
                        <option value="horizontal">แนวนอน (ซ้าย/ขวา)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-[#94A0B4] mb-1">รูปแบบการเลื่อน</label>
                      <select
                        value={selectedScrollZone.style}
                        onChange={(e) =>
                          onUpdateScrollZone(selectedScrollZone.id, {
                            style: e.target.value as ScrollStyle,
                          })
                        }
                        className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-2 py-1.5 text-xs text-[#F1F4F9] focus:border-sky-400 focus:outline-none"
                      >
                        <option value="inherit">ตามตั้งค่าหลัก</option>
                        <option value="drag">ลากปัดนิ้ว</option>
                        <option value="wheel">ลูกกลิ้งเมาส์</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-white/[0.08] pt-3">
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-[#94A0B4]">ระยะลากต่อครั้ง</span>
                        <span className="font-mono tabular-nums text-[#F1F4F9]">
                          {selectedScrollZone.distancePct}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={90}
                        value={selectedScrollZone.distancePct}
                        onChange={(e) =>
                          onUpdateScrollZone(selectedScrollZone.id, {
                            distancePct: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#38BDF8]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-[#94A0B4]">ความเร็วปัด (ms)</span>
                        <span className="font-mono tabular-nums text-[#F1F4F9]">
                          {selectedScrollZone.durationMs} ms
                        </span>
                      </div>
                      <input
                        type="range"
                        min={80}
                        max={600}
                        step={10}
                        value={selectedScrollZone.durationMs}
                        onChange={(e) =>
                          onUpdateScrollZone(selectedScrollZone.id, {
                            durationMs: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#38BDF8]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-[#94A0B4]">จำนวนคลิกลูกกลิ้ง</span>
                        <span className="font-mono tabular-nums text-[#F1F4F9]">
                          {selectedScrollZone.wheelSteps}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={10}
                        value={selectedScrollZone.wheelSteps}
                        onChange={(e) =>
                          onUpdateScrollZone(selectedScrollZone.id, {
                            wheelSteps: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#38BDF8]"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-[#C6D0E0] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedScrollZone.invert}
                        onChange={(e) =>
                          onUpdateScrollZone(selectedScrollZone.id, { invert: e.target.checked })
                        }
                        className="accent-[#38BDF8]"
                      />
                      <span>กลับทิศทางการเลื่อน</span>
                    </label>
                  </div>

                  <div className="border-t border-white/[0.08] pt-3">
                    <span className="block text-xs font-semibold text-[#F1F4F9] mb-2">
                      ปุ่มจอยที่ใช้เลื่อนโซนนี้
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {ALL_SCROLL_TRIGGERS.map((trig) => {
                        const checked = selectedScrollZone.triggers.includes(trig);
                        return (
                          <label
                            key={trig}
                            className="flex items-center gap-2 text-xs text-[#C6D0E0] cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next: ScrollTrigger[] = checked
                                  ? selectedScrollZone.triggers.filter((t) => t !== trig)
                                  : [...selectedScrollZone.triggers, trig];
                                onUpdateScrollZone(selectedScrollZone.id, {
                                  triggers: next.length > 0 ? next : ['right_stick', 'triggers', 'edge'],
                                });
                              }}
                              className="accent-[#38BDF8]"
                            />
                            <span>{SCROLL_TRIGGER_LABELS[trig]}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 border-t border-white/[0.08] pt-3">
                    <button
                      type="button"
                      onClick={() => onTestScrollZone(selectedScrollZone, true)}
                      className="rounded-lg bg-[#1C2434] px-2.5 py-2 text-xs font-semibold text-sky-200 border border-sky-400/25 hover:bg-[#253046] transition-colors whitespace-nowrap"
                    >
                      {selectedScrollZone.axis === 'horizontal' ? 'ทดสอบซ้าย' : 'ทดสอบขึ้น'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onTestScrollZone(selectedScrollZone, false)}
                      className="rounded-lg bg-[#1C2434] px-2.5 py-2 text-xs font-semibold text-sky-200 border border-sky-400/25 hover:bg-[#253046] transition-colors whitespace-nowrap"
                    >
                      {selectedScrollZone.axis === 'horizontal' ? 'ทดสอบขวา' : 'ทดสอบลง'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : scene.buttons.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Scan className="h-7 w-7 text-[#647084]" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#F1F4F9]">ยังไม่มีปุ่มเสมือน</p>
            <p className="text-xs leading-relaxed text-[#94A0B4]">
              ให้ AI สแกนค้นหาปุ่มบนหน้าจออัตโนมัติ หรือสลับไปโหมดแก้ไขเพื่อลากวาดปุ่มเอง
            </p>
          </div>
          <div className="mt-1 flex flex-col gap-2 w-full max-w-[200px]">
            <button
              type="button"
              onClick={onScanScreen}
              disabled={isScanning}
              className="w-full rounded-lg bg-[#F5A524] px-3 py-2 text-xs font-semibold text-[#0B0E14] hover:bg-[#FFB642] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              สแกนหน้าจออัตโนมัติ
            </button>
            <button
              type="button"
              onClick={onEnterDrawMode}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#1A202D] px-3 py-2 text-xs font-semibold text-[#F1F4F9] border border-white/10 hover:bg-[#232B3C] transition-colors whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>วาดปุ่มเอง</span>
            </button>
          </div>
        </div>
      ) : subTab === 'list' ? (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="border-b border-white/[0.08] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#647084]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ค้นหาชื่อปุ่มหรือปุ่มลัด..."
                className="w-full rounded-md bg-[#0B0E14] border border-white/10 py-1.5 pl-8 pr-3 text-xs text-[#F1F4F9] placeholder:text-[#647084] focus:border-[#F5A524] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
            {filteredButtons.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94A0B4]">ไม่พบปุ่มที่ตรงกับคำค้นหา</div>
            ) : (
              filteredButtons.map((btn) => {
                const isSelected = btn.id === selectedButton?.id;
                const c = getBoxCenter(btn.box);
                const coords = toPixelCoords(c.x, c.y, targetWidth, targetHeight);
                return (
                  <div
                    key={btn.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 transition-colors ${
                      isSelected ? 'bg-[#F5A524]/12' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectButton(btn.id);
                        setSubTab('props');
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-[#F1F4F9]">
                          {btn.label}
                        </span>
                        {scene.defaultFocusId === btn.id && !btn.shortcutOnly && (
                          <Star
                            className="h-3 w-3 shrink-0 text-[#F5A524] fill-[#F5A524]/30"
                            aria-label="ปุ่มเริ่มต้น"
                          />
                        )}
                        {!btn.shortcutOnly &&
                          (sceneHasTwoGroups(scene.buttons) || getButtonNavGroup(btn) === 2) && (
                            <span
                              className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold border ${
                                getButtonNavGroup(btn) === 2
                                  ? 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#7DD3FC]'
                                  : 'border-[#F5A524]/35 bg-[#F5A524]/10 text-[#FCD385]'
                              }`}
                            >
                              วง{getButtonNavGroup(btn)}
                            </span>
                          )}
                        {btn.shortcutOnly && (
                          <Lock
                            className={`h-3 w-3 shrink-0 ${
                              getButtonShortcuts(btn).length === 0 ? 'text-[#F5A524]' : 'text-[#94A0B4]'
                            }`}
                            aria-label="กดได้เฉพาะปุ่มลัด"
                          />
                        )}
                        {getButtonShortcuts(btn).map((sc) => (
                          <span
                            key={sc}
                            className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full border px-1 font-display text-[9px] font-bold shrink-0 ${getFaceButtonStyle(
                              sc
                            )}`}
                          >
                            {formatGlyph(sc, glyphStyle)}
                          </span>
                        ))}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#94A0B4]">
                        <span>{CATEGORY_LABELS[btn.category]}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {coords.px},{coords.py}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteButton(btn.id)}
                      aria-label={`ลบปุ่ม ${btn.label}`}
                      className="rounded p-1.5 text-[#647084] hover:bg-rose-500/15 hover:text-rose-400 transition-colors shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : !selectedButton ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[#94A0B4]">
          <p>คลิกเลือกปุ่มเสมือนบนหน้าจอ หรือกดลูกศรเพื่อดูและแก้ไขรายละเอียด</p>
          <button
            type="button"
            onClick={() => setSubTab('list')}
            className="text-[#F5A524] hover:underline"
          >
            ดูรายการปุ่มทั้งหมด
          </button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {/* Basic details */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-[#94A0B4] mb-1">ชื่อปุ่มเสมือน</label>
              <input
                type="text"
                value={selectedButton.label}
                maxLength={42}
                onChange={(e) => onUpdateButton(selectedButton.id, { label: e.target.value })}
                className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-3 py-1.5 text-xs text-[#F1F4F9] focus:border-[#F5A524] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs text-[#94A0B4] mb-1">ประเภท</label>
                <select
                  value={selectedButton.category}
                  onChange={(e) =>
                    onUpdateButton(selectedButton.id, {
                      category: e.target.value as ButtonCategory,
                    })
                  }
                  className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-2 py-1.5 text-xs text-[#F1F4F9] focus:border-[#F5A524] focus:outline-none"
                >
                  {(Object.keys(CATEGORY_LABELS) as ButtonCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#94A0B4] mb-1">รูปแบบการแตะ</label>
                <select
                  value={selectedButton.gesture}
                  onChange={(e) =>
                    onUpdateButton(selectedButton.id, {
                      gesture: e.target.value as GestureType,
                    })
                  }
                  className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-2 py-1.5 text-xs text-[#F1F4F9] focus:border-[#F5A524] focus:outline-none"
                >
                  <option value="tap">แตะ (Tap)</option>
                  <option value="hold">กดค้าง (Hold)</option>
                  <option value="double_tap">แตะสองครั้ง</option>
                </select>
              </div>
            </div>
          </div>

          {/* Shortcut keybinding */}
          <div className="border-t border-white/[0.08] pt-4">
            {(() => {
              const boundKeys = getButtonShortcuts(selectedButton);
              const sharedInfo = boundKeys
                .map((k) => {
                  const others = scene.buttons.filter(
                    (b) => b.id !== selectedButton.id && getButtonShortcuts(b).includes(k)
                  );
                  return others.length > 0 ? { key: k, others } : null;
                })
                .filter((x): x is { key: Exclude<ShortcutKey, 'NONE'>; others: VirtualButton[] } => Boolean(x));
              return (
                <>
                  <div className="flex items-baseline justify-between mb-1.5">
                    <span className="text-xs font-semibold text-[#F1F4F9]">ปุ่มลัดบนจอย</span>
                    <span className="text-[11px] text-[#94A0B4]">
                      เลือกได้หลายปุ่ม ({boundKeys.length})
                    </span>
                  </div>
                  <p className="mb-2 text-[11px] text-[#8E99AD]">
                    ผูกคีย์เดียวกันให้หลายปุ่มบนจอได้เพื่อกดหลายจุดพร้อมกัน
                  </p>
                  <div className="grid grid-cols-5 gap-1.5">
                    {SHORTCUT_OPTIONS.map((key) => {
                      const active =
                        key === 'NONE'
                          ? boundKeys.length === 0
                          : boundKeys.includes(key);
                      const sharedCount =
                        key === 'NONE'
                          ? 0
                          : scene.buttons.filter(
                              (b) => b.id !== selectedButton.id && getButtonShortcuts(b).includes(key)
                            ).length;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => onAssignShortcut(selectedButton.id, key)}
                          title={
                            sharedCount > 0
                              ? `แชร์ปุ่มลัดนี้กับอีก ${sharedCount} ปุ่ม`
                              : undefined
                          }
                          className={`relative h-8 rounded-md border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                            active
                              ? key === 'NONE'
                                ? 'bg-[#263044] text-white border-[#F5A524]'
                                : `${getFaceButtonStyle(key)} ring-1 ring-white`
                              : sharedCount > 0
                                ? 'bg-[#0B0E14] text-[#CBD5E1] border-[#38BDF8]/40 hover:border-[#38BDF8]'
                                : 'bg-[#0B0E14] text-[#94A0B4] border-white/10 hover:border-white/25 hover:text-white'
                          }`}
                        >
                          {key === 'NONE' ? 'ล้าง' : formatGlyph(key, glyphStyle)}
                          {sharedCount > 0 && (
                            <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#38BDF8] px-0.5 text-[8px] font-bold text-[#0B0E14]">
                              +{sharedCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {sharedInfo.length > 0 && (
                    <div className="mt-2 space-y-1 rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2.5 py-1.5 text-[11px] leading-snug text-[#BAE6FD]">
                      {sharedInfo.map(({ key, others }) => (
                        <div key={key}>
                          <span className="font-semibold text-white">
                            {formatGlyph(key, glyphStyle)}
                          </span>{' '}
                          แชร์ร่วมกับ: {others.map((o) => o.label).join(', ')} (กดพร้อมกัน{' '}
                          {others.length + 1} จุด)
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}

            {/* Shortcut-only lock & default focus controls */}
            <div className="mt-3.5 space-y-2.5 border-t border-white/[0.06] pt-3">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-white/[0.08] bg-[#0B0E14] px-2.5 py-2 hover:border-white/20 transition-colors">
                <input
                  type="checkbox"
                  checked={Boolean(selectedButton.shortcutOnly)}
                  onChange={(e) =>
                    onUpdateButton(selectedButton.id, { shortcutOnly: e.target.checked })
                  }
                  className="mt-0.5 accent-[#F5A524]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F1F4F9]">
                    <Lock className="h-3.5 w-3.5 text-[#94A0B4]" />
                    <span>กดได้เฉพาะปุ่มลัด</span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-[#8E99AD]">
                    ข้ามปุ่มนี้เมื่อเลื่อน D-pad / อนาล็อก และไม่เลือกอัตโนมัติ
                  </p>
                </div>
              </label>

              {selectedButton.shortcutOnly && getButtonShortcuts(selectedButton).length === 0 && (
                <div className="flex items-start gap-2 rounded-md border border-[#F5A524]/35 bg-[#F5A524]/10 px-2.5 py-2 text-[11px] leading-snug text-[#FCD385]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F5A524]" />
                  <span>ยังไม่ได้ตั้งปุ่มลัด — ปุ่มนี้จะกดไม่ได้จนกว่าจะเลือกปุ่มลัดด้านบน</span>
                </div>
              )}

              {onSetDefaultFocus && (() => {
                const isDefault = scene.defaultFocusId === selectedButton.id && !selectedButton.shortcutOnly;
                const locked = Boolean(selectedButton.shortcutOnly);
                return (
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => onSetDefaultFocus(selectedButton.id)}
                    className={`flex w-full items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      locked
                        ? 'cursor-not-allowed border-white/[0.06] bg-[#0B0E14] text-[#5B667A]'
                        : isDefault
                          ? 'border-[#F5A524]/50 bg-[#F5A524]/14 text-[#F5A524]'
                          : 'border-white/12 bg-[#0B0E14] text-[#CBD5E1] hover:border-[#F5A524]/45 hover:text-white'
                    }`}
                  >
                    <Star className={`h-3.5 w-3.5 ${isDefault ? 'fill-[#F5A524]/35' : ''}`} />
                    <span>
                      {locked
                        ? 'ปุ่มที่ล็อกตั้งเป็นปุ่มเริ่มต้นไม่ได้'
                        : isDefault
                          ? 'เป็นปุ่มเริ่มต้นของหน้านี้'
                          : 'ตั้งเป็นปุ่มเริ่มต้นของหน้านี้'}
                    </span>
                  </button>
                );
              })()}
            </div>
          </div>

          {/* Dual navigation group (วง 1 / วง 2) & group switch key */}
          <div className="border-t border-white/[0.08] pt-4 space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-semibold text-[#F1F4F9]">ชุดปุ่มการเลื่อน (วง)</span>
                {onSwitchNavGroup && sceneHasTwoGroups(scene.buttons) && (
                  <button
                    type="button"
                    onClick={() => onSwitchNavGroup()}
                    className="text-[11px] font-semibold text-[#38BDF8] hover:underline"
                  >
                    สลับไปวง {activeNavGroup === 1 ? 2 : 1}
                  </button>
                )}
              </div>
              {selectedButton.shortcutOnly ? (
                <p className="text-[11px] text-[#8E99AD]">
                  ปุ่มที่ล็อกเฉพาะปุ่มลัดจะอยู่นอกทั้งวง 1 และวง 2
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  {([1, 2] as const).map((grp) => {
                    const isSelected = getButtonNavGroup(selectedButton) === grp;
                    const count = scene.buttons.filter(
                      (b) => !b.shortcutOnly && getButtonNavGroup(b) === grp
                    ).length;
                    return (
                      <button
                        key={grp}
                        type="button"
                        onClick={() =>
                          onUpdateButton(selectedButton.id, {
                            navGroup: grp === 2 ? 2 : undefined,
                          })
                        }
                        className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs font-semibold transition-colors ${
                          isSelected
                            ? grp === 2
                              ? 'border-[#38BDF8]/65 bg-[#38BDF8]/16 text-[#7DD3FC]'
                              : 'border-[#F5A524]/65 bg-[#F5A524]/16 text-[#FCD385]'
                            : 'border-white/10 bg-[#0B0E14] text-[#94A0B4] hover:border-white/25 hover:text-white'
                        }`}
                      >
                        <span>วง {grp}</span>
                        <span className="text-[10px] opacity-75">({count})</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {onToggleGroupSwitchKey && (() => {
              const switchKeys = scene.groupSwitchKeys ?? [];
              const overlapping = switchKeys.filter((k) =>
                scene.buttons.some((b) => getButtonShortcuts(b).includes(k))
              );
              return (
                <div>
                  <div className="flex items-baseline justify-between mb-1.5">
                    <span className="text-xs font-semibold text-[#F1F4F9]">ปุ่มสลับวง (1 ↔ 2)</span>
                    <span className="text-[11px] text-[#94A0B4]">
                      หน้านี้ ({switchKeys.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {SHORTCUT_OPTIONS.map((key) => {
                      const active =
                        key === 'NONE' ? switchKeys.length === 0 : switchKeys.includes(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => onToggleGroupSwitchKey(key)}
                          className={`h-7 rounded-md border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                            active
                              ? key === 'NONE'
                                ? 'bg-[#263044] text-white border-[#38BDF8]'
                                : 'border-[#38BDF8] bg-[#38BDF8]/20 text-white'
                              : 'bg-[#0B0E14] text-[#94A0B4] border-white/10 hover:border-white/25 hover:text-white'
                          }`}
                        >
                          {key === 'NONE' ? 'ล้าง' : formatGlyph(key, glyphStyle)}
                        </button>
                      );
                    })}
                  </div>
                  {overlapping.length > 0 && (
                    <p className="mt-1.5 text-[11px] leading-snug text-[#8E99AD]">
                      คีย์ {overlapping.map((k) => formatGlyph(k, glyphStyle)).join(', ')}{' '}
                      ผูกกับปุ่มบนหน้าจอด้วย — จะกดปุ่มบนจอก่อนแล้วค่อยสลับวง
                    </p>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Link to another scene */}
          {allScenes.length > 1 && (
            <div className="border-t border-white/[0.08] pt-4">
              <label className="block text-xs font-semibold text-[#F1F4F9] mb-1.5">
                สลับหน้าจอเมื่อกดตกลง
              </label>
              <select
                value={selectedButton.targetSceneId ?? ''}
                onChange={(e) =>
                  onUpdateButton(selectedButton.id, {
                    targetSceneId: e.target.value || undefined,
                  })
                }
                className="w-full rounded-md bg-[#0B0E14] border border-white/12 px-2.5 py-1.5 text-xs text-[#F1F4F9] focus:border-[#F5A524] focus:outline-none"
              >
                <option value="">อยู่หน้าจอเดิม</option>
                {allScenes
                  .filter((s) => s.id !== scene.id)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      ไปที่: {s.name}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {/* Directional navigation overrides */}
          <div className="border-t border-white/[0.08] pt-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#F1F4F9]">ทิศทางการเลื่อนลูกศร</span>
              {hasOverrides && !selectedButton.shortcutOnly && (
                <button
                  type="button"
                  onClick={() => onUpdateButton(selectedButton.id, { navOverrides: undefined })}
                  className="inline-flex items-center gap-1 text-[11px] text-[#F5A524] hover:underline whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>อัตโนมัติ</span>
                </button>
              )}
            </div>
            {selectedButton.shortcutOnly ? (
              <p className="text-[11px] leading-relaxed text-[#8E99AD]">
                ปุ่มนี้ถูกล็อกให้กดเฉพาะปุ่มลัด จึงไม่เชื่อมกับปุ่มอื่นในการเลื่อนลูกศร
              </p>
            ) : (
              <div className="space-y-2">
                {DIR_META.map(({ dir, label, icon: Icon }) => {
                  const resolved = neighbors[dir];
                  const overrideVal = selectedButton.navOverrides?.[dir] ?? '';
                  return (
                    <div key={dir} className="flex items-center gap-2">
                      <div className="flex w-12 items-center gap-1 text-xs text-[#94A0B4] shrink-0">
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                      </div>
                      <select
                        value={overrideVal}
                        onChange={(e) => setNavOverride(dir, e.target.value)}
                        className="min-w-0 flex-1 rounded-md bg-[#0B0E14] border border-white/10 px-2 py-1 text-xs text-[#F1F4F9] focus:border-[#F5A524] focus:outline-none truncate"
                      >
                        <option value="">
                          อัตโนมัติ ({resolved ? resolved.label : 'ไม่มี'})
                        </option>
                        {otherButtons.map((b) => (
                          <option key={b.id} value={b.id}>
                            กำหนดเอง: {b.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Coordinates */}
          <div className="border-t border-white/[0.08] pt-4">
            <div className="flex items-baseline justify-between mb-2">
              <span className="text-xs font-semibold text-[#F1F4F9]">ตำแหน่งกรอบ (0–1000)</span>
              {px && (
                <span className="font-mono text-[11px] tabular-nums text-[#94A0B4]">
                  แตะ {px.px}, {px.py}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { field: 'xmin', label: 'ซ้าย (X1)' },
                  { field: 'ymin', label: 'บน (Y1)' },
                  { field: 'xmax', label: 'ขวา (X2)' },
                  { field: 'ymax', label: 'ล่าง (Y2)' },
                ] as const
              ).map(({ field, label }) => (
                <div key={field}>
                  <label className="block text-[11px] text-[#94A0B4] mb-0.5">{label}</label>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={selectedButton.box[field]}
                    onChange={(e) => updateBoxField(field, e.target.value)}
                    className="w-full rounded-md bg-[#0B0E14] border border-white/10 px-2 py-1 font-mono text-xs tabular-nums text-[#F1F4F9] focus:border-[#F5A524] focus:outline-none"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              onClick={() => onTestButton(selectedButton)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#1C2434] px-3 py-2 text-xs font-semibold text-[#F1F4F9] border border-white/12 hover:bg-[#253046] transition-colors whitespace-nowrap"
            >
              <Crosshair className="h-3.5 w-3.5 text-[#F5A524]" />
              <span>ทดสอบแตะ</span>
            </button>
            <button
              type="button"
              onClick={() => onDeleteButton(selectedButton.id)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-500/12 px-3 py-2 text-xs font-semibold text-rose-300 border border-rose-500/25 hover:bg-rose-500/22 transition-colors whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>ลบ</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
