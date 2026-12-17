import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Crosshair,
  Plus,
  RotateCcw,
  Scan,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  ButtonCategory,
  Direction,
  GameScene,
  GestureType,
  GlyphStyle,
  ShortcutKey,
  VirtualButton,
} from '../types';
import {
  CATEGORY_LABELS,
  SHORTCUT_OPTIONS,
  clampBox,
  formatGlyph,
  getBoxCenter,
  getFaceButtonStyle,
  toPixelCoords,
} from '../utils/spatialNav';

interface InspectorPanelProps {
  scene: GameScene;
  allScenes: GameScene[];
  selectedButton: VirtualButton | null;
  neighbors: Record<Direction, VirtualButton | null>;
  targetWidth: number;
  targetHeight: number;
  glyphStyle: GlyphStyle;
  isScanning: boolean;
  onSelectButton: (id: string) => void;
  onUpdateButton: (id: string, patch: Partial<VirtualButton>) => void;
  onAssignShortcut: (id: string, shortcut: ShortcutKey) => void;
  onDeleteButton: (id: string) => void;
  onTestButton: (btn: VirtualButton) => void;
  onEnterDrawMode: () => void;
  onScanScreen: () => void;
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
  neighbors,
  targetWidth,
  targetHeight,
  glyphStyle,
  isScanning,
  onSelectButton,
  onUpdateButton,
  onAssignShortcut,
  onDeleteButton,
  onTestButton,
  onEnterDrawMode,
  onScanScreen,
}: InspectorPanelProps) {
  const [subTab, setSubTab] = useState<'props' | 'list'>('props');
  const [query, setQuery] = useState('');

  const filteredButtons = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scene.buttons;
    return scene.buttons.filter(
      (b) =>
        b.label.toLowerCase().includes(q) ||
        CATEGORY_LABELS[b.category].toLowerCase().includes(q) ||
        (b.shortcut !== 'NONE' && b.shortcut.toLowerCase().includes(q))
    );
  }, [scene.buttons, query]);

  const otherButtons = useMemo(
    () => (selectedButton ? scene.buttons.filter((b) => b.id !== selectedButton.id) : []),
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
      <div className="border-b border-white/[0.08] p-3">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#0B0E14] p-1">
          <button
            type="button"
            onClick={() => setSubTab('props')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'props'
                ? 'bg-[#1C2230] text-[#F1F4F9]'
                : 'text-[#94A0B4] hover:text-[#F1F4F9]'
            }`}
          >
            คุณสมบัติ
          </button>
          <button
            type="button"
            onClick={() => setSubTab('list')}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
              subTab === 'list'
                ? 'bg-[#1C2230] text-[#F1F4F9]'
                : 'text-[#94A0B4] hover:text-[#F1F4F9]'
            }`}
          >
            รายการ ({scene.buttons.length})
          </button>
        </div>
      </div>

      {/* Empty scene state */}
      {scene.buttons.length === 0 ? (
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
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold text-[#F1F4F9]">
                          {btn.label}
                        </span>
                        {btn.shortcut !== 'NONE' && (
                          <span
                            className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full border px-1 font-display text-[9px] font-bold shrink-0 ${getFaceButtonStyle(
                              btn.shortcut
                            )}`}
                          >
                            {formatGlyph(btn.shortcut, glyphStyle)}
                          </span>
                        )}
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
            <div className="flex items-baseline justify-between mb-2">
              <span className="text-xs font-semibold text-[#F1F4F9]">ปุ่มลัดบนจอย</span>
              <span className="text-[11px] text-[#94A0B4]">
                กด {formatGlyph('A', glyphStyle)} ใช้ตกลงปุ่มที่เลือก
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {SHORTCUT_OPTIONS.map((key) => {
                const active = selectedButton.shortcut === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onAssignShortcut(selectedButton.id, key)}
                    className={`h-8 rounded-md border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? key === 'NONE'
                          ? 'bg-[#263044] text-white border-[#F5A524]'
                          : `${getFaceButtonStyle(key)} ring-1 ring-white`
                        : 'bg-[#0B0E14] text-[#94A0B4] border-white/10 hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {formatGlyph(key, glyphStyle)}
                  </button>
                );
              })}
            </div>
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
              {hasOverrides && (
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
