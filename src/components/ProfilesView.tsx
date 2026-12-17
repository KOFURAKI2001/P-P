import { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { GameProfile, Orientation } from '../types';
import { buildProfileJson, downloadTextFile } from '../utils/exporters';

interface ProfilesViewProps {
  profiles: GameProfile[];
  activeProfileId: string;
  onSelectProfile: (id: string) => void;
  onCreateProfile: (name: string, orientation: Orientation, w: number, h: number) => void;
  onRenameProfile: (id: string, name: string) => void;
  onDuplicateProfile: (id: string) => void;
  onDeleteProfile: (id: string) => void;
  onImportProfile: (jsonText: string) => boolean;
  onResetSamples: () => void;
}

export function ProfilesView({
  profiles,
  activeProfileId,
  onSelectProfile,
  onCreateProfile,
  onRenameProfile,
  onDuplicateProfile,
  onDeleteProfile,
  onImportProfile,
  onResetSamples,
}: ProfilesViewProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [newName, setNewName] = useState('');
  const [newOrientation, setNewOrientation] = useState<Orientation>('landscape');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [importError, setImportError] = useState<string>('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const w = newOrientation === 'portrait' ? 1080 : 2400;
    const h = newOrientation === 'portrait' ? 2400 : 1080;
    onCreateProfile(trimmed, newOrientation, w, h);
    setNewName('');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    try {
      const text = await file.text();
      const ok = onImportProfile(text);
      if (!ok) {
        setImportError('ไฟล์ JSON ไม่ตรงตามรูปแบบโปรไฟล์ PadGrid');
      }
    } catch {
      setImportError('ไม่สามารถอ่านไฟล์ที่เลือกได้');
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F1F4F9]">โปรไฟล์เกม</h1>
          <p className="mt-1 text-sm text-[#94A0B4]">
            จัดการชุดปุ่มเสมือนแยกตามแต่ละเกม บันทึกอัตโนมัติในเบราว์เซอร์และส่งออกเป็น JSON ได้
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#171C27] px-3.5 py-2 text-xs font-semibold text-[#F1F4F9] border border-white/12 hover:bg-[#202736] transition-colors whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>นำเข้า JSON</span>
          </button>
          <button
            type="button"
            onClick={onResetSamples}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#171C27] px-3.5 py-2 text-xs font-semibold text-[#94A0B4] border border-white/10 hover:text-[#F1F4F9] transition-colors whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>คืนค่าตัวอย่าง</span>
          </button>
        </div>
      </div>

      {importError && (
        <div className="mt-4 rounded-lg bg-rose-500/12 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
          {importError}
        </div>
      )}

      {/* Create new profile row */}
      <form
        onSubmit={handleCreate}
        className="mt-6 flex flex-wrap items-end gap-3 border-b border-white/[0.08] pb-6"
      >
        <div className="min-w-[220px] flex-1">
          <label className="block text-xs text-[#94A0B4] mb-1.5">สร้างโปรไฟล์เกมใหม่</label>
          <input
            type="text"
            value={newName}
            maxLength={60}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="เช่น Genshin Impact, RoV, Arknights..."
            className="w-full rounded-lg bg-[#12161F] border border-white/12 px-3.5 py-2 text-sm text-[#F1F4F9] placeholder:text-[#647084] focus:border-[#F5A524] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs text-[#94A0B4] mb-1.5">แนวหน้าจอ</label>
          <div className="flex rounded-lg bg-[#12161F] p-1 border border-white/10">
            <button
              type="button"
              onClick={() => setNewOrientation('landscape')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                newOrientation === 'landscape'
                  ? 'bg-[#222A3A] text-white'
                  : 'text-[#94A0B4] hover:text-white'
              }`}
            >
              แนวนอน 16:9
            </button>
            <button
              type="button"
              onClick={() => setNewOrientation('portrait')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                newOrientation === 'portrait'
                  ? 'bg-[#222A3A] text-white'
                  : 'text-[#94A0B4] hover:text-white'
              }`}
            >
              แนวตั้ง 9:16
            </button>
          </div>
        </div>
        <button
          type="submit"
          disabled={!newName.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5A524] px-4 py-2 text-xs font-semibold text-[#0B0E14] hover:bg-[#FFB642] disabled:opacity-45 transition-colors whitespace-nowrap h-[38px]"
        >
          <Plus className="h-4 w-4" />
          <span>สร้างโปรไฟล์</span>
        </button>
      </form>

      {/* Profiles list */}
      <div className="mt-4 divide-y divide-white/[0.08]">
        {profiles.map((profile) => {
          const isActive = profile.id === activeProfileId;
          const totalButtons = profile.scenes.reduce((sum, s) => sum + s.buttons.length, 0);
          const isEditing = editingId === profile.id;
          const isConfirmingDelete = confirmDeleteId === profile.id;

          return (
            <div
              key={profile.id}
              className="flex flex-wrap items-center justify-between gap-4 py-4"
            >
              <div className="min-w-0 flex-1">
                {isEditing ? (
                  <div className="flex items-center gap-2 max-w-md">
                    <input
                      type="text"
                      value={editingName}
                      maxLength={60}
                      autoFocus
                      onChange={(e) => setEditingName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && editingName.trim()) {
                          onRenameProfile(profile.id, editingName.trim());
                          setEditingId(null);
                        } else if (e.key === 'Escape') {
                          setEditingId(null);
                        }
                      }}
                      className="flex-1 rounded-md bg-[#12161F] border border-[#F5A524] px-3 py-1.5 text-sm text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (editingName.trim()) {
                          onRenameProfile(profile.id, editingName.trim());
                        }
                        setEditingId(null);
                      }}
                      className="rounded-md bg-[#F5A524] px-3 py-1.5 text-xs font-semibold text-[#0B0E14] whitespace-nowrap"
                    >
                      บันทึก
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5">
                    <h2 className="truncate text-base font-semibold text-[#F1F4F9]">
                      {profile.name}
                    </h2>
                    {isActive && (
                      <span className="text-xs font-semibold text-[#F5A524] whitespace-nowrap">
                        กำลังใช้งาน
                      </span>
                    )}
                  </div>
                )}

                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#94A0B4]">
                  <span>{profile.orientation === 'portrait' ? 'แนวตั้ง' : 'แนวนอน'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {profile.targetWidth}×{profile.targetHeight}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{profile.scenes.length} หน้าจอ</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{totalButtons} ปุ่มเสมือน</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!isActive && (
                  <button
                    type="button"
                    onClick={() => onSelectProfile(profile.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5A524] px-3.5 py-2 text-xs font-semibold text-[#0B0E14] hover:bg-[#FFB642] transition-colors whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>เลือกใช้งาน</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setEditingId(profile.id);
                    setEditingName(profile.name);
                  }}
                  aria-label={`เปลี่ยนชื่อ ${profile.name}`}
                  className="rounded-lg bg-[#171C27] p-2 text-[#94A0B4] border border-white/10 hover:text-white transition-colors"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => onDuplicateProfile(profile.id)}
                  aria-label={`ทำสำเนา ${profile.name}`}
                  className="rounded-lg bg-[#171C27] p-2 text-[#94A0B4] border border-white/10 hover:text-white transition-colors"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `${profile.name.replace(/[^\wก-๙-]+/g, '_')}.json`,
                      buildProfileJson(profile),
                      'application/json;charset=utf-8'
                    )
                  }
                  aria-label={`ส่งออก JSON ${profile.name}`}
                  className="rounded-lg bg-[#171C27] p-2 text-[#94A0B4] border border-white/10 hover:text-white transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>

                {profiles.length > 1 &&
                  (isConfirmingDelete ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteProfile(profile.id);
                          setConfirmDeleteId(null);
                        }}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 whitespace-nowrap"
                      >
                        ยืนยันลบ
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg bg-[#171C27] px-2.5 py-1.5 text-xs text-[#94A0B4] hover:text-white whitespace-nowrap"
                      >
                        ยกเลิก
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(profile.id)}
                      aria-label={`ลบ ${profile.name}`}
                      className="rounded-lg bg-[#171C27] p-2 text-[#94A0B4] border border-white/10 hover:border-rose-500/40 hover:text-rose-400 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
