import { useMemo, useState } from 'react';
import { Check, Copy, Download, FolderArchive, Info, Loader2, Monitor, ShieldAlert } from 'lucide-react';
import type { GameProfile, GameScene } from '../types';
import {
  buildAdbScript,
  buildKotlinService,
  buildProfileJson,
  downloadTextFile,
} from '../utils/exporters';

interface ExportBridgeViewProps {
  profile: GameProfile;
  activeScene: GameScene;
  onSelectScene: (id: string) => void;
}

type ExportFormat = 'pc' | 'apk' | 'json' | 'adb' | 'kotlin';

export function ExportBridgeView({
  profile,
  activeScene,
  onSelectScene,
}: ExportBridgeViewProps) {
  const [format, setFormat] = useState<ExportFormat>('pc');
  const [copied, setCopied] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [downloadingTarget, setDownloadingTarget] = useState<'pc' | 'apk' | null>(null);
  const [zipStatus, setZipStatus] = useState<{
    target: 'pc' | 'apk';
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const serverOrigin = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return window.location.origin;
  }, []);

  const profileStats = useMemo(() => {
    const totalButtons = profile.scenes.reduce((sum, s) => sum + s.buttons.length, 0);
    const fingerprinted = profile.scenes.filter((s) => Boolean(s.fingerprint)).length;
    return { totalButtons, fingerprinted, totalScenes: profile.scenes.length };
  }, [profile]);

  const output = useMemo(() => {
    if (format === 'json') return buildProfileJson(profile);
    if (format === 'adb') return buildAdbScript(profile, activeScene);
    if (format === 'kotlin') return buildKotlinService(profile, activeScene);
    return '';
  }, [format, profile, activeScene]);

  const filename = useMemo(() => {
    const slug = profile.name.replace(/[^\wก-๙-]+/g, '_');
    if (format === 'json') return `${slug}.padgrid.json`;
    if (format === 'adb') return `${slug}_adb_taps.sh`;
    return 'PadGridService.kt';
  }, [format, profile.name]);

  const copyText = async (text: string, onDone: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone();
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      onDone();
    }
  };

  const handleCopy = () => {
    void copyText(output, () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleCopyUrl = () => {
    if (!serverOrigin) return;
    void copyText(serverOrigin, () => {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    });
  };

  const handleDownloadZip = async (target: 'pc' | 'apk') => {
    if (downloadingTarget) return;
    setDownloadingTarget(target);
    setZipStatus(null);
    const endpoint = target === 'pc' ? '/api/pc-project.zip' : '/api/android-project.zip';
    const downloadName =
      target === 'pc' ? 'padgrid-windows-pc.zip' : 'padgrid-android-project.zip';
    try {
      const profileJson = buildProfileJson(profile);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileJson }),
      });
      if (!res.ok) {
        let message = 'ไม่สามารถดาวน์โหลดไฟล์โปรเจกต์ได้';
        try {
          const data = (await res.json()) as { error?: string };
          if (data?.error) message = data.error;
        } catch {
          // Ignore non-JSON error body
        }
        setZipStatus({ target, tone: 'error', text: message });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setZipStatus({
        target,
        tone: 'success',
        text: `ดาวน์โหลดแล้ว (ฝังโปรไฟล์ "${profile.name}" เรียบร้อย)`,
      });
    } catch {
      setZipStatus({
        target,
        tone: 'error',
        text: 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อแพ็กไฟล์ ZIP ได้ กรุณาลองใหม่อีกครั้ง',
      });
    } finally {
      setDownloadingTarget(null);
    }
  };

  const isCodeTab = format === 'json' || format === 'adb' || format === 'kotlin';

  const renderServerUrlCard = (note: string) => (
    <div className="rounded-xl bg-[#12161F] border border-white/[0.08] p-5">
      <h3 className="text-sm font-semibold text-[#F1F4F9]">
        ลิงก์เซิร์ฟเวอร์สำหรับสแกนหน้าจอด้วย AI (ไม่บังคับ)
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-[#94A0B4]">{note}</p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-[#07090E] border border-white/[0.08] px-3 py-2 font-mono text-xs text-[#D8E1EE]">
          {serverOrigin || 'https://...'}
        </div>
        <button
          type="button"
          onClick={handleCopyUrl}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#171C27] px-3.5 py-2 text-xs font-semibold text-[#F1F4F9] border border-white/12 hover:bg-[#212838] transition-colors whitespace-nowrap shrink-0"
        >
          {copiedUrl ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span>คัดลอกลิงก์แล้ว</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>คัดลอกลิงก์</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <div className="border-b border-white/[0.08] pb-5">
        <h1 className="font-display text-2xl font-bold text-[#F1F4F9]">
          ส่งออกพิกัดและดาวน์โหลดแอป PC / Android
        </h1>
        <p className="mt-1 text-sm text-[#94A0B4]">
          เลือกดาวน์โหลดโปรแกรม Windows PC (.exe / Python), โปรเจกต์ Android (.apk) หรือไฟล์โปรไฟล์ JSON ที่ใช้ร่วมกันได้ทุกแพลตฟอร์ม
        </p>
      </div>

      {/* Controls row */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#12161F] p-1 border border-white/10">
          {(
            [
              { id: 'pc', label: 'โปรแกรม PC (Windows)' },
              { id: 'apk', label: 'ชุดสร้าง APK' },
              { id: 'json', label: 'โปรไฟล์ JSON' },
              { id: 'adb', label: 'คำสั่ง ADB / Termux' },
              { id: 'kotlin', label: 'Android Kotlin' },
            ] as Array<{ id: ExportFormat; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFormat(tab.id)}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                format === tab.id
                  ? 'bg-[#F5A524] text-[#0B0E14]'
                  : 'text-[#94A0B4] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {isCodeTab && (
          <div className="flex flex-wrap items-center gap-2">
            {format !== 'json' && (
              <select
                value={activeScene.id}
                onChange={(e) => onSelectScene(e.target.value)}
                className="rounded-lg bg-[#12161F] border border-white/12 px-3 py-2 text-xs text-[#F1F4F9] focus:border-[#F5A524] focus:outline-none"
              >
                {profile.scenes.map((s) => (
                  <option key={s.id} value={s.id}>
                    หน้าจอ: {s.name} ({s.buttons.length} ปุ่ม)
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#171C27] px-3.5 py-2 text-xs font-semibold text-[#F1F4F9] border border-white/12 hover:bg-[#212838] transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>คัดลอกแล้ว</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>คัดลอก</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  filename,
                  output,
                  format === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5A524] px-3.5 py-2 text-xs font-semibold text-[#0B0E14] hover:bg-[#FFB642] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>ดาวน์โหลด</span>
            </button>
          </div>
        )}
      </div>

      {format === 'pc' && (
        <div className="mt-6 space-y-6">
          <div className="rounded-xl bg-[#12161F] border border-white/[0.08] p-6">
            <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[#F1F4F9]">
                  <Monitor className="h-4 w-4 text-[#F5A524] shrink-0" />
                  <h2 className="text-base font-semibold">FGOCON สำหรับ Windows 10 / 11</h2>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#94A0B4]">
                  โอเวอร์เลย์โปร่งใสทะลุสัมผัสเกาะติดหน้าต่างเกม (รองรับ scrcpy, BlueStacks, LDPlayer, MuMu และเกม PC)
                  อ่านจอยและแกนอนาล็อกได้ครบ 100% (XInput + SDL2) จับคู่หน้าจอในเธรดเบื้องหลังไม่ทำให้ค้าง,
                  เครื่องมือวาดโซนเลื่อนเมนู (Scroll Zone), โหมด ADB ตรง
                  และเวิร์กโฟลว์สร้างไฟล์ <span className="font-mono text-[#D8E1EE]">FGOCON.exe</span>
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#C6D0E0]">
                  <span className="font-semibold text-white">{profile.name}</span>
                  <span aria-hidden="true" className="text-[#6E7B91]">·</span>
                  <span className="tabular-nums">{profileStats.totalScenes} หน้าจอ</span>
                  <span aria-hidden="true" className="text-[#6E7B91]">·</span>
                  <span className="tabular-nums">{profileStats.totalButtons} ปุ่ม</span>
                  <span aria-hidden="true" className="text-[#6E7B91]">·</span>
                  <span className="tabular-nums">
                    มีลายนิ้วมือภาพ {profileStats.fingerprinted}/{profileStats.totalScenes} หน้า
                  </span>
                </div>
              </div>

              <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadZip('pc')}
                  disabled={downloadingTarget !== null}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#F5A524] px-5 py-3 text-sm font-semibold text-[#0B0E14] hover:bg-[#FFB642] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  {downloadingTarget === 'pc' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>กำลังแพ็กไฟล์ ZIP...</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" />
                      <span>ดาวน์โหลดชุดโปรแกรม Windows (.zip)</span>
                    </>
                  )}
                </button>
                {zipStatus?.target === 'pc' && (
                  <p
                    className={`text-xs ${
                      zipStatus.tone === 'error' ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {zipStatus.text}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-5 flex items-start gap-2.5 border-t border-white/[0.06] pt-4 text-xs leading-relaxed text-[#94A0B4]">
              <Info className="mt-0.5 h-3.5 w-3.5 text-[#F5A524] shrink-0" />
              <p>
                พื้นที่ทำงานฝั่งเว็บเป็นระบบ Linux จึงไม่สามารถคอมไพล์ไฟล์ <span className="font-mono text-[#D8E1EE]">.exe</span>{' '}
                โดยตรงในหน้านี้ได้ คุณสามารถรันได้ทันทีบน Windows ผ่าน <span className="font-mono text-[#D8E1EE]">run.bat</span>{' '}
                หรือให้ GitHub Actions บิลด์ <span className="font-mono text-[#D8E1EE]">FGOCON.exe</span> ให้ฟรีบนคลาวด์
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <section className="rounded-xl bg-[#12161F] border border-white/[0.08] p-5">
              <h3 className="text-sm font-semibold text-[#F1F4F9]">
                วิธี A: รับไฟล์ FGOCON.exe จาก GitHub Actions (แนะนำ)
              </h3>
              <p className="mt-1 text-xs text-[#94A0B4]">ไม่ต้องติดตั้ง Python บนเครื่อง</p>
              <ol className="mt-4 divide-y divide-white/[0.06] text-xs leading-relaxed text-[#C6D0E0]">
                <li className="flex gap-3 pb-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">01</span>
                  <span>ซิงก์โปรเจกต์ขึ้น GitHub (หรือแตกไฟล์ ZIP แล้วอัปโหลดขึ้นรีโปใหม่พร้อมโฟลเดอร์เวิร์กโฟลว์)</span>
                </li>
                <li className="flex gap-3 py-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">02</span>
                  <span>
                    เปิดแท็บ <span className="font-semibold text-white">Actions</span> เลือก{' '}
                    <span className="font-semibold text-white">Build Windows EXE</span> แล้วกด{' '}
                    <span className="font-semibold text-white">Run workflow</span>
                  </span>
                </li>
                <li className="flex gap-3 pt-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">03</span>
                  <span>
                    ดาวน์โหลดไฟล์ <span className="font-mono text-white">FGOCON-Windows-exe</span> แตกไฟล์แล้วดับเบิลคลิก{' '}
                    <span className="font-mono text-white">FGOCON.exe</span> ได้ทันที
                  </span>
                </li>
              </ol>
            </section>

            <section className="rounded-xl bg-[#12161F] border border-white/[0.08] p-5">
              <h3 className="text-sm font-semibold text-[#F1F4F9]">
                วิธี B: รันทันทีด้วย Python บน Windows
              </h3>
              <p className="mt-1 text-xs text-[#94A0B4]">เหมาะสำหรับทดสอบหรือปรับแก้โค้ดเอง (Python 3.10 ขึ้นไป แนะนำ 3.12)</p>
              <ol className="mt-4 divide-y divide-white/[0.06] text-xs leading-relaxed text-[#C6D0E0]">
                <li className="flex gap-3 pb-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">01</span>
                  <span>แตกไฟล์ ZIP ให้ครบทุกไฟล์แล้วเปิดโฟลเดอร์ย่อย <span className="font-mono text-white">pc-windows</span></span>
                </li>
                <li className="flex gap-3 py-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">02</span>
                  <span>
                    ดับเบิลคลิก <span className="font-mono text-white">run.bat</span> (หาก Windows เตือนกด More info → Run anyway)
                    ครั้งแรกจะดาวน์โหลดไลบรารีประมาณ 1–3 นาทีแล้วเปิดโปรแกรมอัตโนมัติ
                  </span>
                </li>
                <li className="flex gap-3 pt-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">03</span>
                  <span>
                    หากอยากคอมไพล์เป็นไฟล์ <span className="font-mono text-white">.exe</span> เองบนเครื่อง ให้ดับเบิลคลิก{' '}
                    <span className="font-mono text-white">build_exe.bat</span>
                  </span>
                </li>
              </ol>
            </section>
          </div>

          {renderServerUrlCard(
            'โปรแกรม PC ไม่เก็บคีย์ API ไว้ในเครื่อง หากต้องการกด F9 เพื่อสแกนหน้าต่างเกมด้วย AI ให้วางลิงก์ HTTPS ของเว็บที่เผยแพร่แล้ว (หรือ http://127.0.0.1:3000 หากรันเซิร์ฟเวอร์ในเครื่องเดียวกัน)'
          )}

          <div className="flex items-start gap-3 rounded-xl bg-[#12161F] border border-white/[0.08] p-4 text-xs leading-relaxed text-[#C6D0E0]">
            <ShieldAlert className="mt-0.5 h-4 w-4 text-[#F5A524] shrink-0" />
            <div className="space-y-1.5">
              <p>
                <span className="font-semibold text-white">โหมดหน้าจอและสิทธิ์ Windows:</span>{' '}
                ตั้งเกมหรือโปรแกรมจำลองเป็นโหมด <span className="text-white">Windowed</span> หรือ{' '}
                <span className="text-white">Borderless Fullscreen</span> เพื่อให้มองเห็นโอเวอร์เลย์
                และหากเกมรันด้วยสิทธิ์ผู้ดูแลระบบ ให้คลิกขวาเปิด FGOCON แบบ{' '}
                <span className="text-white">Run as administrator</span>
              </p>
              <p className="text-[#94A0B4]">
                <span className="font-semibold text-[#C6D0E0]">คีย์ลัดหลัก:</span>{' '}
                <span className="font-mono text-[#D8E1EE]">F8</span> หรือ <span className="text-[#D8E1EE]">Select + Start</span> พัก/เปิดโอเวอร์เลย์ ·{' '}
                <span className="font-mono text-[#D8E1EE]">F9</span> สแกนหน้าจอด้วย AI ·{' '}
                <span className="font-mono text-[#D8E1EE]">F10</span> หรือ <span className="text-[#D8E1EE]">Select / R3</span> สลับโหมดเคอร์เซอร์
              </p>
            </div>
          </div>
        </div>
      )}

      {format === 'apk' && (
        <div className="mt-6 space-y-6">
          <div className="rounded-xl bg-[#12161F] border border-white/[0.08] p-6">
            <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[#F1F4F9]">
                  <FolderArchive className="h-4 w-4 text-[#F5A524] shrink-0" />
                  <h2 className="text-base font-semibold">โปรเจกต์ Android แท้พร้อมบิลด์ APK</h2>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#94A0B4]">
                  รวมแอป Kotlin, โอเวอร์เลย์กรอบโฟกัสทะลุสัมผัส, ระบบสั่งแตะ/ปัดด้วยจอย, จับคู่หน้าจออัตโนมัติแบบออฟไลน์
                  และเวิร์กโฟลว์ GitHub Actions โดยจะฝังโปรไฟล์ที่เปิดอยู่เข้าไปในชุดไฟล์ทันที
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#C6D0E0]">
                  <span className="font-semibold text-white">{profile.name}</span>
                  <span aria-hidden="true" className="text-[#6E7B91]">·</span>
                  <span className="tabular-nums">{profileStats.totalScenes} หน้าจอ</span>
                  <span aria-hidden="true" className="text-[#6E7B91]">·</span>
                  <span className="tabular-nums">{profileStats.totalButtons} ปุ่ม</span>
                  <span aria-hidden="true" className="text-[#6E7B91]">·</span>
                  <span className="tabular-nums">
                    มีลายนิ้วมือภาพ {profileStats.fingerprinted}/{profileStats.totalScenes} หน้า
                  </span>
                </div>
                {profileStats.fingerprinted < profileStats.totalScenes && (
                  <p className="mt-2 text-xs text-[#F5A524]/90">
                    แนะนำ: หากต้องการสลับหน้าจออัตโนมัติบนมือถือทันที ให้เปิดหรือสแกนหน้าจอที่เหลือในสตูดิโอก่อนดาวน์โหลด
                  </p>
                )}
              </div>

              <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadZip('apk')}
                  disabled={downloadingTarget !== null}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#F5A524] px-5 py-3 text-sm font-semibold text-[#0B0E14] hover:bg-[#FFB642] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  {downloadingTarget === 'apk' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>กำลังแพ็กไฟล์ ZIP...</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-4 w-4" />
                      <span>ดาวน์โหลดโปรเจกต์ Android (.zip)</span>
                    </>
                  )}
                </button>
                {zipStatus?.target === 'apk' && (
                  <p
                    className={`text-xs ${
                      zipStatus.tone === 'error' ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {zipStatus.text}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-5 flex items-start gap-2.5 border-t border-white/[0.06] pt-4 text-xs leading-relaxed text-[#94A0B4]">
              <Info className="mt-0.5 h-3.5 w-3.5 text-[#F5A524] shrink-0" />
              <p>
                พื้นที่ทำงานฝั่งเว็บไม่มี Android SDK จึงไม่สามารถคอมไพล์ไฟล์ <span className="font-mono text-[#D8E1EE]">.apk</span>{' '}
                สำเร็จรูปได้โดยตรงในหน้านี้ แต่สามารถให้ GitHub Actions บิลด์ให้ฟรีบนคลาวด์ หรือเปิดด้วย Android Studio ได้ทันที
                (รองรับ Android 8.0–15)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <section className="rounded-xl bg-[#12161F] border border-white/[0.08] p-5">
              <h3 className="text-sm font-semibold text-[#F1F4F9]">
                วิธี A: สร้าง APK บน GitHub Actions (แนะนำ)
              </h3>
              <p className="mt-1 text-xs text-[#94A0B4]">ไม่ต้องติดตั้งโปรแกรมบนคอมพิวเตอร์</p>
              <ol className="mt-4 divide-y divide-white/[0.06] text-xs leading-relaxed text-[#C6D0E0]">
                <li className="flex gap-3 pb-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">01</span>
                  <span>ซิงก์โปรเจกต์ขึ้น GitHub (หรือแตกไฟล์ ZIP แล้วอัปโหลดขึ้นรีโปใหม่พร้อมโฟลเดอร์เวิร์กโฟลว์ที่แนบไป)</span>
                </li>
                <li className="flex gap-3 py-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">02</span>
                  <span>
                    เปิดแท็บ <span className="font-semibold text-white">Actions</span> เลือก{' '}
                    <span className="font-semibold text-white">Build Android APK</span> แล้วกด{' '}
                    <span className="font-semibold text-white">Run workflow</span>
                  </span>
                </li>
                <li className="flex gap-3 pt-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">03</span>
                  <span>
                    เมื่อบิลด์เสร็จ ให้ดาวน์โหลดไฟล์ <span className="font-mono text-white">padgrid-debug-apk</span>{' '}
                    แตกไฟล์แล้วส่ง <span className="font-mono text-white">app-debug.apk</span> ไปติดตั้งบนมือถือ
                  </span>
                </li>
              </ol>
            </section>

            <section className="rounded-xl bg-[#12161F] border border-white/[0.08] p-5">
              <h3 className="text-sm font-semibold text-[#F1F4F9]">
                วิธี B: บิลด์ด้วย Android Studio
              </h3>
              <p className="mt-1 text-xs text-[#94A0B4]">เหมาะสำหรับปรับแต่งโค้ดหรือเซ็นไฟล์ Release เอง</p>
              <ol className="mt-4 divide-y divide-white/[0.06] text-xs leading-relaxed text-[#C6D0E0]">
                <li className="flex gap-3 pb-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">01</span>
                  <span>แตกไฟล์ ZIP ที่ดาวน์โหลด แล้วเปิดโฟลเดอร์ย่อย <span className="font-mono text-white">android</span> ใน Android Studio</span>
                </li>
                <li className="flex gap-3 py-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">02</span>
                  <span>ตรวจสอบให้ Gradle ใช้ JDK 17 และรอซิงก์ไลบรารี (Gradle 8.11.1 / SDK 35) ให้เสร็จ</span>
                </li>
                <li className="flex gap-3 pt-3">
                  <span className="font-mono font-semibold text-[#F5A524] tabular-nums">03</span>
                  <span>
                    เลือกเมนู <span className="font-semibold text-white">Build → Build APK(s)</span> หรือกด{' '}
                    <span className="font-semibold text-white">Run</span> ลงมือถือที่เสียบสาย USB
                  </span>
                </li>
              </ol>
            </section>
          </div>

          {renderServerUrlCard(
            'แอป Android ไม่เก็บคีย์ API ไว้ในไฟล์ APK หากต้องการกดสแกนหน้าจอเกมใหม่จากปุ่มลอยบนมือถือ ให้นำลิงก์ HTTPS ของเว็บ PadGrid ที่เผยแพร่แล้วไปวางในหน้าตั้งค่าของแอป'
          )}

          <div className="flex items-start gap-3 rounded-xl bg-[#12161F] border border-white/[0.08] p-4 text-xs leading-relaxed text-[#C6D0E0]">
            <ShieldAlert className="mt-0.5 h-4 w-4 text-[#F5A524] shrink-0" />
            <div className="space-y-1.5">
              <p>
                <span className="font-semibold text-white">Android 13 ขึ้นไป:</span>{' '}
                หลังติดตั้งไฟล์ APK นอก Play Store หากเปิดสวิตช์บริการการเข้าถึงไม่ได้ ให้เข้า{' '}
                <span className="text-white">ข้อมูลแอป → จุดสามจุดมุมขวาบน → อนุญาตการตั้งค่าที่จำกัด</span> ก่อนแล้วจึงเปิดสวิตช์
              </p>
              <p className="text-[#94A0B4]">
                <span className="font-semibold text-[#C6D0E0]">ปุ่มจอยที่รองรับระหว่างเปิดเกมอื่น:</span>{' '}
                ระบบ Android ส่งเฉพาะปุ่มดิจิทัลให้บริการการเข้าถึง (D-Pad เลื่อนโฟกัส · A ตกลง · B/X/Y/LB/RB/Start ปุ่มลัด ·
                LT/RT ปัดเลื่อนขึ้น–ลง · Select สลับเคอร์เซอร์) ส่วนแกนอนาล็อกจะส่งตรงให้ตัวเกมใช้ควบคุมตัวละครหรือมุมกล้องตามปกติ
              </p>
            </div>
          </div>
        </div>
      )}

      {isCodeTab && (
        <>
          <div className="mt-5 flex items-start gap-3 rounded-xl bg-[#12161F] border border-white/[0.08] p-4 text-xs leading-relaxed text-[#C6D0E0]">
            <Info className="mt-0.5 h-4 w-4 text-[#F5A524] shrink-0" />
            <p>
              คุณสามารถส่งออกไฟล์ <span className="font-semibold text-white">.padgrid.json</span>{' '}
              เพื่อนำไปนำเข้าได้ทั้งใน <span className="font-semibold text-white">โปรแกรม PC (Windows)</span>{' '}
              และ <span className="font-semibold text-white">แอป Android (APK)</span>{' '}
              หรือใช้คำสั่ง <span className="font-semibold text-white">ADB / Termux</span> และโค้ดเริ่มต้น{' '}
              <span className="font-semibold text-white">Android Kotlin</span> ด้านล่างได้
            </p>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#94A0B4]">
            <span className="font-mono">{filename}</span>
            <span aria-hidden="true">·</span>
            <span>{profile.name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {profile.targetWidth}×{profile.targetHeight}
            </span>
          </div>

          <pre className="mt-2 max-h-[540px] overflow-auto rounded-xl bg-[#07090E] border border-white/[0.08] p-4 font-mono text-xs leading-relaxed text-[#D8E1EE]">
            <code>{output}</code>
          </pre>
        </>
      )}
    </div>
  );
}
