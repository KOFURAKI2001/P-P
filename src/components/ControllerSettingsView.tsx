import { Gamepad2 } from 'lucide-react';
import type {
  AppSettings,
  GameProfile,
  GamepadSnapshot,
  GlyphStyle,
  ScanPrecision,
} from '../types';

interface ControllerSettingsViewProps {
  settings: AppSettings;
  activeProfile: GameProfile;
  connectedName: string;
  snapshot: GamepadSnapshot;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateResolution: (width: number, height: number) => void;
}

const BUTTON_LABELS = [
  'A / 0',
  'B / 1',
  'X / 2',
  'Y / 3',
  'LB / 4',
  'RB / 5',
  'LT / 6',
  'RT / 7',
  'SEL / 8',
  'STR / 9',
  'L3 / 10',
  'R3 / 11',
  'ขึ้น / 12',
  'ลง / 13',
  'ซ้าย / 14',
  'ขวา / 15',
];

const RESOLUTION_PRESETS = [
  { label: '2400×1080 (Android FHD+)', w: 2400, h: 1080 },
  { label: '1920×1080 (16:9 มาตรฐาน)', w: 1920, h: 1080 },
  { label: '2532×1170 (iPhone)', w: 2532, h: 1170 },
  { label: '3120×1440 (QHD+)', w: 3120, h: 1440 },
  { label: '2388×1668 (แท็บเล็ต)', w: 2388, h: 1668 },
  { label: '1080×2400 (แนวตั้ง FHD+)', w: 1080, h: 2400 },
];

function StickPlot({ label, x, y, deadzone }: { label: string; x: number; y: number; deadzone: number }) {
  const clampedX = Math.max(-1, Math.min(1, x));
  const clampedY = Math.max(-1, Math.min(1, y));
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative h-24 w-24 rounded-full bg-[#0B0E14] border border-white/14">
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/[0.08]" />
        <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/[0.08]" />
        {/* Deadzone ring */}
        <div
          style={{
            width: `${deadzone * 100}%`,
            height: `${deadzone * 100}%`,
          }}
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-[#F5A524]/45"
        />
        {/* Live dot */}
        <div
          style={{
            left: `${50 + clampedX * 42}%`,
            top: `${50 + clampedY * 42}%`,
          }}
          className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#F5A524]"
        />
      </div>
      <div className="text-center">
        <div className="text-xs font-semibold text-[#F1F4F9]">{label}</div>
        <div className="font-mono text-[11px] tabular-nums text-[#94A0B4]">
          {clampedX.toFixed(2)}, {clampedY.toFixed(2)}
        </div>
      </div>
    </div>
  );
}

export function ControllerSettingsView({
  settings,
  activeProfile,
  connectedName,
  snapshot,
  onUpdateSettings,
  onUpdateResolution,
}: ControllerSettingsViewProps) {
  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <div className="border-b border-white/[0.08] pb-5">
        <h1 className="font-display text-2xl font-bold text-[#F1F4F9]">ตั้งค่าจอยและการควบคุม</h1>
        <p className="mt-1 text-sm text-[#94A0B4]">
          รองรับจอย Xbox, PlayStation DualSense/DS4, Nintendo Switch Pro, 8BitDo, GameSir และ Backbone ผ่าน Bluetooth หรือสาย USB
        </p>
      </div>

      {/* Live hardware gamepad tester */}
      <section className="mt-6 rounded-xl bg-[#12161F] border border-white/[0.08] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Gamepad2 className="h-5 w-5 text-[#F5A524]" />
            <h2 className="text-base font-semibold text-[#F1F4F9]">ทดสอบจอยคอนโทรลเลอร์สด</h2>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {snapshot.connected ? (
              <>
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-semibold text-emerald-300">{connectedName}</span>
                <span aria-hidden="true" className="text-[#647084]">·</span>
                <span className="text-[#94A0B4]">{snapshot.mapping}</span>
              </>
            ) : (
              <span className="text-[#94A0B4]">
                ยังไม่พบจอย — เสียบสายหรือเชื่อม Bluetooth แล้วกดปุ่มใดก็ได้บนจอยเพื่อปลุกการเชื่อมต่อ
              </span>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-5">
            <StickPlot
              label="แกนซ้าย (L)"
              x={snapshot.axes[0]}
              y={snapshot.axes[1]}
              deadzone={settings.deadzone}
            />
            <StickPlot
              label="แกนขวา (R)"
              x={snapshot.axes[2]}
              y={snapshot.axes[3]}
              deadzone={settings.deadzone}
            />
          </div>

          <div className="grid min-w-[260px] flex-1 grid-cols-4 gap-2">
            {BUTTON_LABELS.map((lbl, idx) => {
              const pressed = Boolean(snapshot.buttons[idx]);
              return (
                <div
                  key={lbl}
                  className={`rounded-md border px-2 py-2 text-center font-mono text-[11px] tabular-nums transition-colors ${
                    pressed
                      ? 'bg-[#F5A524] border-[#F5A524] text-[#0B0E14] font-semibold'
                      : 'bg-[#0B0E14] border-white/[0.08] text-[#94A0B4]'
                  }`}
                >
                  {lbl}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Settings grid */}
      <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-2">
        {/* Column 1: Control behavior */}
        <section className="space-y-5">
          <h2 className="text-base font-semibold text-[#F1F4F9] border-b border-white/[0.08] pb-2">
            การตอบสนองและป้ายปุ่ม
          </h2>

          <div>
            <label className="block text-xs text-[#94A0B4] mb-2">รูปแบบสัญลักษณ์ปุ่มจอย</label>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#12161F] p-1 border border-white/10">
              {(
                [
                  { id: 'xbox', label: 'Xbox (A B X Y)' },
                  { id: 'playstation', label: 'PS (✕ ○ □ △)' },
                  { id: 'nintendo', label: 'Switch (B A Y X)' },
                ] as Array<{ id: GlyphStyle; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ glyphStyle: opt.id })}
                  className={`rounded-md px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.glyphStyle === opt.id
                      ? 'bg-[#F5A524] text-[#0B0E14]'
                      : 'text-[#94A0B4] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[#F1F4F9]">ระยะเดดโซนอนาล็อก (Deadzone)</span>
              <span className="font-mono tabular-nums text-[#94A0B4]">
                {Math.round(settings.deadzone * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={0.65}
              step={0.05}
              value={settings.deadzone}
              onChange={(e) => onUpdateSettings({ deadzone: Number(e.target.value) })}
              className="w-full accent-[#F5A524]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[#F1F4F9]">ความเร็วเลื่อนซ้ำเมื่อกดค้าง</span>
              <span className="font-mono tabular-nums text-[#94A0B4]">{settings.repeatMs} ms</span>
            </div>
            <input
              type="range"
              min={80}
              max={300}
              step={15}
              value={settings.repeatMs}
              onChange={(e) => onUpdateSettings({ repeatMs: Number(e.target.value) })}
              className="w-full accent-[#F5A524]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="text-[#F1F4F9]">ความเร็วโหมดเคอร์เซอร์</span>
              <span className="font-mono tabular-nums text-[#94A0B4]">{settings.cursorSpeed}</span>
            </div>
            <input
              type="range"
              min={280}
              max={1000}
              step={40}
              value={settings.cursorSpeed}
              onChange={(e) => onUpdateSettings({ cursorSpeed: Number(e.target.value) })}
              className="w-full accent-[#F5A524]"
            />
          </div>

          <div className="space-y-3 pt-1">
            {(
              [
                {
                  key: 'wrapAround',
                  label: 'วนลูปเมื่อเลื่อนถึงขอบสุด',
                  desc: 'เลื่อนข้ามไปปุ่มฝั่งตรงข้ามเมื่อไม่มีปุ่มต่อในทิศทางนั้น',
                },
                {
                  key: 'soundEnabled',
                  label: 'เสียงคลิกนำทาง',
                  desc: 'เล่นเสียงคลิกเบาๆ เมื่อย้ายโฟกัสหรือกดตกลง',
                },
                {
                  key: 'hapticsEnabled',
                  label: 'การสั่นจอยเมื่อกดตกลง',
                  desc: 'ส่งแรงสั่นสั้นๆ หากจอยที่เชื่อมต่อรองรับ Vibration API',
                },
              ] as const
            ).map((item) => {
              const checked = settings[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onUpdateSettings({ [item.key]: !checked })}
                  className="flex w-full items-center justify-between gap-4 py-1 text-left"
                >
                  <div>
                    <div className="text-xs font-semibold text-[#F1F4F9]">{item.label}</div>
                    <div className="text-[11px] text-[#94A0B4]">{item.desc}</div>
                  </div>
                  <div
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      checked ? 'bg-[#16A34A]' : 'bg-[#2A3242]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                        checked ? 'translate-x-4.5' : 'translate-x-0.5'
                      }`}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Column 2: Target phone resolution & AI scan */}
        <section className="space-y-5">
          <h2 className="text-base font-semibold text-[#F1F4F9] border-b border-white/[0.08] pb-2">
            ความละเอียดมือถือและการสแกน AI
          </h2>

          <div>
            <label className="block text-xs text-[#94A0B4] mb-1.5">
              ความละเอียดหน้าจอของโปรไฟล์ “{activeProfile.name}”
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <span className="block text-[11px] text-[#94A0B4] mb-1">ความกว้าง (px)</span>
                <input
                  type="number"
                  min={320}
                  max={6000}
                  value={activeProfile.targetWidth}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 320) {
                      onUpdateResolution(Math.round(v), activeProfile.targetHeight);
                    }
                  }}
                  className="w-full rounded-md bg-[#12161F] border border-white/12 px-3 py-1.5 font-mono text-xs tabular-nums text-white focus:border-[#F5A524] focus:outline-none"
                />
              </div>
              <div>
                <span className="block text-[11px] text-[#94A0B4] mb-1">ความสูง (px)</span>
                <input
                  type="number"
                  min={320}
                  max={6000}
                  value={activeProfile.targetHeight}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 320) {
                      onUpdateResolution(activeProfile.targetWidth, Math.round(v));
                    }
                  }}
                  className="w-full rounded-md bg-[#12161F] border border-white/12 px-3 py-1.5 font-mono text-xs tabular-nums text-white focus:border-[#F5A524] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
              {RESOLUTION_PRESETS.map((preset) => {
                const active =
                  activeProfile.targetWidth === preset.w && activeProfile.targetHeight === preset.h;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => onUpdateResolution(preset.w, preset.h)}
                    className={`rounded-md border px-2.5 py-1.5 text-left text-[11px] transition-colors truncate ${
                      active
                        ? 'bg-[#F5A524]/15 border-[#F5A524]/60 text-[#F5A524] font-semibold'
                        : 'bg-[#12161F] border-white/[0.08] text-[#94A0B4] hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-white/[0.08] pt-4">
            <label className="block text-xs text-[#94A0B4] mb-2">ความละเอียดการวิเคราะห์ปุ่มด้วย AI</label>
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#12161F] p-1 border border-white/10">
              {(
                [
                  { id: 'fast', label: 'สแกนเร็ว' },
                  { id: 'accurate', label: 'สแกนละเอียด (แนะนำ)' },
                ] as Array<{ id: ScanPrecision; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ scanPrecision: opt.id })}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    settings.scanPrecision === opt.id
                      ? 'bg-[#F5A524] text-[#0B0E14]'
                      : 'text-[#94A0B4] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#94A0B4]">
              โหมดสแกนละเอียดช่วยให้จับขอบปุ่มและไอคอนขนาดเล็กในเมนูเกมที่มีรายละเอียดเยอะได้แม่นยำขึ้น
            </p>
          </div>

          <div className="border-t border-white/[0.08] pt-4 space-y-3.5">
            <div className="text-xs font-semibold text-[#F1F4F9]">การจำและสลับหน้าจออัตโนมัติ</div>

            <button
              type="button"
              onClick={() => onUpdateSettings({ autoMatchScene: !settings.autoMatchScene })}
              className="flex w-full items-center justify-between gap-4 text-left"
            >
              <div>
                <div className="text-xs font-semibold text-[#F1F4F9]">
                  สลับหน้าจออัตโนมัติเมื่อแชร์จอสด
                </div>
                <div className="text-[11px] text-[#94A0B4]">
                  เทียบลายนิ้วมือภาพในเครื่องแบบไม่เสียโควตา AI แล้วสลับชุดปุ่มให้ทันทีเมื่อตรงกับหน้าที่บันทึกไว้
                </div>
              </div>
              <div
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                  settings.autoMatchScene ? 'bg-[#16A34A]' : 'bg-[#2A3242]'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                    settings.autoMatchScene ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </div>
            </button>

            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="text-[#F1F4F9]">ค่าความเหมือนขั้นต่ำ</span>
                <span className="font-mono tabular-nums text-[#94A0B4]">
                  {Math.round(settings.matchThreshold * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.6}
                max={0.95}
                step={0.01}
                value={settings.matchThreshold}
                onChange={(e) => onUpdateSettings({ matchThreshold: Number(e.target.value) })}
                className="w-full accent-[#F5A524]"
              />
            </div>

            <button
              type="button"
              onClick={() => onUpdateSettings({ autoScanUnknown: !settings.autoScanUnknown })}
              className="flex w-full items-center justify-between gap-4 text-left"
            >
              <div>
                <div className="text-xs font-semibold text-[#F1F4F9]">
                  สแกน AI อัตโนมัติเมื่อเจอหน้าจอใหม่
                </div>
                <div className="text-[11px] text-[#94A0B4]">
                  เมื่อภาพนิ่งและไม่ตรงกับหน้าใดในโปรไฟล์ จะสร้างเป็นหน้าจอใหม่และสแกนให้อัตโนมัติ (ไม่ทับหน้าเดิม)
                </div>
              </div>
              <div
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                  settings.autoScanUnknown ? 'bg-[#16A34A]' : 'bg-[#2A3242]'
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                    settings.autoScanUnknown ? 'translate-x-4.5' : 'translate-x-0.5'
                  }`}
                />
              </div>
            </button>
          </div>

          <div className="border-t border-white/[0.08] pt-4 text-xs text-[#94A0B4] space-y-1.5">
            <div className="font-semibold text-[#F1F4F9]">คีย์ลัดบนคีย์บอร์ด (ในหน้าพื้นที่ควบคุม)</div>
            <div className="grid grid-cols-2 gap-y-1">
              <span>เลื่อนโฟกัส / เคอร์เซอร์</span>
              <span className="font-mono text-[#E2E8F0]">ลูกศร หรือ W A S D</span>
              <span>ตกลง (ปุ่ม A)</span>
              <span className="font-mono text-[#E2E8F0]">Enter / Space / Z</span>
              <span>ย้อนกลับ (ปุ่ม B)</span>
              <span className="font-mono text-[#E2E8F0]">Esc / Backspace / X</span>
              <span>ปุ่ม X / Y / LB / RB</span>
              <span className="font-mono text-[#E2E8F0]">C / V / Q / E</span>
              <span>สลับโหมดเคอร์เซอร์</span>
              <span className="font-mono text-[#E2E8F0]">M</span>
              <span>วนไปปุ่มถัดไป</span>
              <span className="font-mono text-[#E2E8F0]">Tab</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
