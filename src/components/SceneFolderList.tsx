import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { GameScene } from '../types';

const UNGROUPED_KEY = '__ungrouped__';
const COLLAPSED_STORAGE_KEY = 'fgocon_collapsed_folders_v1';

interface SceneFolderListProps {
  profileId: string;
  scenes: GameScene[];
  activeSceneId: string;
  onSelectScene: (sceneId: string) => void;
  onAddSceneInFolder?: (folder: string) => void;
  onDeleteScene: (sceneId: string) => void;
  onMoveSceneToFolder: (sceneId: string, folder: string) => void;
  onRenameFolder: (oldName: string, newName: string) => void;
  onDissolveFolder: (folderName: string) => void;
}

function loadCollapsedSet(profileId: string): Set<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as Record<string, string[]>;
    const list = parsed?.[profileId];
    return Array.isArray(list) ? new Set(list) : new Set();
  } catch {
    return new Set();
  }
}

function saveCollapsedSet(profileId: string, set: Set<string>): void {
  try {
    const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    parsed[profileId] = Array.from(set);
    localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

export function SceneFolderList({
  profileId,
  scenes,
  activeSceneId,
  onSelectScene,
  onAddSceneInFolder,
  onDeleteScene,
  onMoveSceneToFolder,
  onRenameFolder,
  onDissolveFolder,
}: SceneFolderListProps) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => loadCollapsedSet(profileId));
  const [movingSceneId, setMovingSceneId] = useState<string | null>(null);
  const [newFolderInput, setNewFolderInput] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [creatingForActive, setCreatingForActive] = useState(false);

  // Sync collapsed state when switching profiles
  useEffect(() => {
    setCollapsed(loadCollapsedSet(profileId));
    setMovingSceneId(null);
    setRenamingFolder(null);
    setCreatingForActive(false);
  }, [profileId]);

  // Auto-expand the folder containing the active scene when switched externally
  useEffect(() => {
    const active = scenes.find((s) => s.id === activeSceneId);
    if (!active) return;
    const key = active.folder?.trim() || UNGROUPED_KEY;
    setCollapsed((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      saveCollapsedSet(profileId, next);
      return next;
    });
  }, [activeSceneId, profileId, scenes]);

  const folderNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of scenes) {
      const f = s.folder?.trim();
      if (f) set.add(f);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [scenes]);

  const hasAnyFolder = folderNames.length > 0;

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, GameScene[]>();
    for (const name of folderNames) map.set(name, []);
    const ungrouped: GameScene[] = [];

    for (const s of scenes) {
      const fname = s.folder?.trim() || '';
      if (q) {
        const matchScene = s.name.toLowerCase().includes(q);
        const matchFolder = fname.toLowerCase().includes(q);
        if (!matchScene && !matchFolder) continue;
      }
      if (fname && map.has(fname)) {
        map.get(fname)!.push(s);
      } else {
        ungrouped.push(s);
      }
    }

    const out: Array<{ key: string; label: string; isUngrouped: boolean; items: GameScene[] }> = [];
    for (const name of folderNames) {
      const items = map.get(name) ?? [];
      if (q && items.length === 0) continue;
      out.push({ key: name, label: name, isUngrouped: false, items });
    }
    if (ungrouped.length > 0 || out.length === 0) {
      out.push({
        key: UNGROUPED_KEY,
        label: 'ยังไม่จัดกลุ่ม',
        isUngrouped: true,
        items: ungrouped,
      });
    }
    return out;
  }, [scenes, folderNames, query]);

  const toggleGroup = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveCollapsedSet(profileId, next);
      return next;
    });
  };

  const commitMove = (sceneId: string, rawFolder: string) => {
    const clean = rawFolder.trim().slice(0, 40);
    onMoveSceneToFolder(sceneId, clean);
    setMovingSceneId(null);
    setNewFolderInput('');
    setCreatingForActive(false);
    if (clean) {
      setCollapsed((prev) => {
        if (!prev.has(clean)) return prev;
        const next = new Set(prev);
        next.delete(clean);
        saveCollapsedSet(profileId, next);
        return next;
      });
    }
  };

  const commitRename = (oldName: string) => {
    const clean = renameDraft.trim().slice(0, 40);
    if (clean && clean !== oldName) {
      onRenameFolder(oldName, clean);
    }
    setRenamingFolder(null);
    setRenameDraft('');
  };

  const isSearching = query.trim().length > 0;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Search + quick new folder button */}
      <div className="flex items-center gap-1.5 px-2.5 pb-2">
        <div className="relative flex-1 min-w-0">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#647084]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ค้นหาหน้าจอ / โฟลเดอร์..."
            className="w-full rounded-md border border-white/10 bg-[#0B0E14] py-1 pl-6 pr-6 text-[11px] text-[#F1F4F9] placeholder-[#647084] focus:border-[#38BDF8]/60 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="ล้างคำค้นหา"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#647084] hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setCreatingForActive((v) => !v);
            setMovingSceneId(null);
            setNewFolderInput('');
          }}
          title="สร้างโฟลเดอร์ใหม่และย้ายหน้าปัจจุบันเข้าไป"
          className={`rounded-md border p-1 transition shrink-0 ${
            creatingForActive
              ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]'
              : 'border-white/10 bg-[#0B0E14] text-[#94A0B4] hover:text-white'
          }`}
          aria-label="สร้างโฟลเดอร์ใหม่"
        >
          <FolderPlus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Inline quick-create folder bar for active scene */}
      {creatingForActive && activeSceneId && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (newFolderInput.trim()) {
              commitMove(activeSceneId, newFolderInput);
            }
          }}
          className="mx-2.5 mb-2 rounded-md border border-[#38BDF8]/30 bg-[#0B0E14] p-2 space-y-1.5"
        >
          <div className="text-[10px] text-[#94A0B4]">
            ตั้งชื่อโฟลเดอร์ให้หน้าที่กำลังเปิด
          </div>
          <div className="flex items-center gap-1">
            <input
              autoFocus
              value={newFolderInput}
              maxLength={40}
              onChange={(e) => setNewFolderInput(e.target.value)}
              placeholder="เช่น Battle, Menu, Shop"
              className="min-w-0 flex-1 rounded border border-white/10 bg-[#12161F] px-2 py-1 text-[11px] text-white placeholder-[#647084] focus:border-[#38BDF8]/60 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newFolderInput.trim()}
              className="rounded border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-2 py-1 text-[10px] font-medium text-[#38BDF8] disabled:opacity-40"
            >
              สร้าง
            </button>
          </div>
        </form>
      )}

      {/* Scrollable foldered list */}
      <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        {groups.length === 0 ? (
          <p className="px-2 py-3 text-center text-[11px] text-[#647084]">
            ไม่พบหน้าจอที่ตรงกับ "{query}"
          </p>
        ) : (
          groups.map((grp) => {
            const isOpen = isSearching || !collapsed.has(grp.key);
            const showHeader = hasAnyFolder || !grp.isUngrouped;
            const isRenaming = !grp.isUngrouped && renamingFolder === grp.key;

            return (
              <div key={grp.key} className="space-y-0.5">
                {showHeader && (
                  <div className="group flex items-center justify-between gap-1 rounded-md px-1.5 py-1 hover:bg-white/[0.04]">
                    {isRenaming ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitRename(grp.key);
                        }}
                        className="flex flex-1 items-center gap-1 min-w-0"
                      >
                        <input
                          autoFocus
                          value={renameDraft}
                          maxLength={40}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          className="min-w-0 flex-1 rounded border border-[#38BDF8]/50 bg-[#0B0E14] px-1.5 py-0.5 text-[11px] text-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label="บันทึกชื่อโฟลเดอร์"
                          className="rounded p-0.5 text-[#34D399] hover:bg-white/10"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingFolder(null)}
                          aria-label="ยกเลิก"
                          className="rounded p-0.5 text-[#8E99AD] hover:bg-white/10"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => toggleGroup(grp.key)}
                          className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-semibold text-[#94A0B4] hover:text-white"
                        >
                          {isOpen ? (
                            <ChevronDown className="h-3 w-3 shrink-0" />
                          ) : (
                            <ChevronRight className="h-3 w-3 shrink-0" />
                          )}
                          {isOpen ? (
                            <FolderOpen
                              className={`h-3.5 w-3.5 shrink-0 ${
                                grp.isUngrouped ? 'text-[#647084]' : 'text-[#F5A524]'
                              }`}
                            />
                          ) : (
                            <Folder
                              className={`h-3.5 w-3.5 shrink-0 ${
                                grp.isUngrouped ? 'text-[#647084]' : 'text-[#F5A524]'
                              }`}
                            />
                          )}
                          <span className="truncate">{grp.label}</span>
                          <span className="ml-0.5 shrink-0 font-mono text-[10px] font-normal text-[#647084] tabular-nums">
                            {grp.items.length}
                          </span>
                        </button>
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          {onAddSceneInFolder && (
                            <button
                              type="button"
                              onClick={() => {
                                const targetFolder = grp.isUngrouped ? '' : grp.key;
                                if (collapsed.has(grp.key)) {
                                  const next = new Set(collapsed);
                                  next.delete(grp.key);
                                  setCollapsed(next);
                                  saveCollapsedSet(profileId, next);
                                }
                                onAddSceneInFolder(targetFolder);
                              }}
                              title={
                                grp.isUngrouped
                                  ? 'เพิ่มหน้าจอใหม่ (ยังไม่จัดกลุ่ม)'
                                  : `เพิ่มหน้าจอใหม่ในโฟลเดอร์ ${grp.label}`
                              }
                              aria-label={
                                grp.isUngrouped
                                  ? 'เพิ่มหน้าจอใหม่ (ยังไม่จัดกลุ่ม)'
                                  : `เพิ่มหน้าจอใหม่ในโฟลเดอร์ ${grp.label}`
                              }
                              className="rounded p-0.5 text-[#647084] hover:text-[#34D399]"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          )}
                          {!grp.isUngrouped && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingFolder(grp.key);
                                  setRenameDraft(grp.label);
                                }}
                                title="เปลี่ยนชื่อโฟลเดอร์"
                                aria-label={`เปลี่ยนชื่อโฟลเดอร์ ${grp.label}`}
                                className="rounded p-0.5 text-[#647084] hover:text-white"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDissolveFolder(grp.key)}
                                title="ยุบโฟลเดอร์ (ย้ายหน้ากลับยังไม่จัดกลุ่ม)"
                                aria-label={`ยุบโฟลเดอร์ ${grp.label}`}
                                className="rounded p-0.5 text-[#647084] hover:text-rose-400"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {isOpen && (
                  <div className={showHeader ? 'space-y-0.5 pl-3' : 'space-y-0.5'}>
                    {grp.items.map((scene) => {
                      const isActive = scene.id === activeSceneId;
                      const isMoving = movingSceneId === scene.id;
                      return (
                        <div key={scene.id} className="space-y-1">
                          <div
                            className={`group flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 transition-colors ${
                              isActive
                                ? 'bg-[#1D2434] text-white'
                                : 'text-[#C6D0E0] hover:bg-white/[0.04]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onSelectScene(scene.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="truncate text-xs font-semibold">{scene.name}</div>
                              <div className="mt-0.5 text-[10.5px] text-[#94A0B4] tabular-nums">
                                {scene.buttons.length} ปุ่ม ·{' '}
                                {scene.orientation === 'portrait' ? 'แนวตั้ง' : 'แนวนอน'}
                              </div>
                            </button>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setCreatingForActive(false);
                                  setNewFolderInput('');
                                  setMovingSceneId(isMoving ? null : scene.id);
                                }}
                                title="ย้ายโฟลเดอร์"
                                aria-label={`ย้ายโฟลเดอร์ ${scene.name}`}
                                className={`rounded p-1 transition-opacity ${
                                  isMoving
                                    ? 'text-[#38BDF8] opacity-100'
                                    : 'text-[#647084] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-[#38BDF8]'
                                }`}
                              >
                                <FolderInput className="h-3.5 w-3.5" />
                              </button>
                              {scenes.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteScene(scene.id)}
                                  aria-label={`ลบหน้าจอ ${scene.name}`}
                                  className="rounded p-1 text-[#647084] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-rose-400 transition-opacity"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Inline folder picker popover */}
                          {isMoving && (
                            <div className="mx-1 rounded-md border border-white/12 bg-[#0B0E14] p-2 space-y-1.5 text-[11px]">
                              <div className="flex items-center justify-between text-[10px] text-[#94A0B4]">
                                <span>ย้ายไปโฟลเดอร์</span>
                                <button
                                  type="button"
                                  onClick={() => setMovingSceneId(null)}
                                  className="text-[#647084] hover:text-white"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                              <div className="max-h-28 space-y-0.5 overflow-y-auto">
                                <button
                                  type="button"
                                  onClick={() => commitMove(scene.id, '')}
                                  className={`flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-white/[0.05] ${
                                    !scene.folder ? 'text-[#38BDF8]' : 'text-[#C6D0E0]'
                                  }`}
                                >
                                  <span>ยังไม่จัดกลุ่ม</span>
                                  {!scene.folder && <Check className="h-3 w-3" />}
                                </button>
                                {folderNames.map((fn) => (
                                  <button
                                    key={fn}
                                    type="button"
                                    onClick={() => commitMove(scene.id, fn)}
                                    className={`flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-white/[0.05] ${
                                      scene.folder === fn ? 'text-[#F5A524]' : 'text-[#C6D0E0]'
                                    }`}
                                  >
                                    <span className="truncate">{fn}</span>
                                    {scene.folder === fn && <Check className="h-3 w-3 shrink-0" />}
                                  </button>
                                ))}
                              </div>
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (newFolderInput.trim()) {
                                    commitMove(scene.id, newFolderInput);
                                  }
                                }}
                                className="flex items-center gap-1 border-t border-white/[0.07] pt-1.5"
                              >
                                <input
                                  value={newFolderInput}
                                  maxLength={40}
                                  onChange={(e) => setNewFolderInput(e.target.value)}
                                  placeholder="ชื่อโฟลเดอร์ใหม่..."
                                  className="min-w-0 flex-1 rounded border border-white/10 bg-[#12161F] px-2 py-0.5 text-[11px] text-white placeholder-[#647084] focus:border-[#38BDF8]/60 focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={!newFolderInput.trim()}
                                  className="rounded border border-[#34D399]/35 bg-[#34D399]/10 px-2 py-0.5 text-[10px] text-[#34D399] disabled:opacity-40"
                                >
                                  ย้าย
                                </button>
                              </form>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
