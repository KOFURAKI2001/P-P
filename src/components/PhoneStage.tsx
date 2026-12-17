import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Camera, ImagePlus, Square } from 'lucide-react';
import type {
  ActionToast,
  Box2D,
  DemoGameState,
  Direction,
  GameScene,
  GlyphStyle,
  LiveSourceState,
  SceneMatchCandidate,
  StageMode,
  TapRipple,
  VirtualButton,
} from '../types';
import { DemoGameScreen } from './DemoGameScreen';
import {
  clampBox,
  findButtonAtPoint,
  formatGlyph,
  getBoxCenter,
  getFaceButtonStyle,
} from '../utils/spatialNav';

interface PhoneStageProps {
  scene: GameScene;
  mode: StageMode;
  demoState: DemoGameState;
  liveSource: LiveSourceState;
  matchStatus: SceneMatchCandidate | null;
  autoMatchEnabled: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  focusedId: string | null;
  confirmPulse: number;
  neighbors: Record<Direction, VirtualButton | null>;
  showNavGraph: boolean;
  showAllFrames: boolean;
  glyphStyle: GlyphStyle;
  cursor: { x: number; y: number };
  ripples: TapRipple[];
  isScanning: boolean;
  toast: ActionToast | null;
  onSelectButton: (id: string | null) => void;
  onActivateButton: (btn: VirtualButton) => void;
  onActivatePoint: (x: number, y: number) => void;
  onUpdateButtonBox: (id: string, box: Box2D) => void;
  onCreateButton: (box: Box2D) => void;
  onRequestUpload: () => void;
  onStopLive: () => void;
  onFreezeLiveFrame: () => void;
}

type DragState =
  | { kind: 'draw'; startX: number; startY: number; curX: number; curY: number }
  | { kind: 'move'; id: string; startX: number; startY: number; origBox: Box2D }
  | {
      kind: 'resize';
      id: string;
      corner: 'nw' | 'ne' | 'sw' | 'se';
      origBox: Box2D;
    };

export function PhoneStage({
  scene,
  mode,
  demoState,
  liveSource,
  matchStatus,
  autoMatchEnabled,
  videoRef,
  focusedId,
  confirmPulse,
  neighbors,
  showNavGraph,
  showAllFrames,
  glyphStyle,
  cursor,
  ripples,
  isScanning,
  toast,
  onSelectButton,
  onActivateButton,
  onActivatePoint,
  onUpdateButtonBox,
  onCreateButton,
  onRequestUpload,
  onStopLive,
  onFreezeLiveFrame,
}: PhoneStageProps) {
  const screenRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [scene.id, scene.imageUrl]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (liveSource.stream) {
      vid.srcObject = liveSource.stream;
      void vid.play().catch(() => {});
    } else {
      vid.srcObject = null;
    }
  }, [liveSource.stream, videoRef]);

  const isPortrait = scene.orientation === 'portrait';
  const focusedBtn = scene.buttons.find((b) => b.id === focusedId) ?? null;
  const cursorHoverBtn = mode === 'cursor' ? findButtonAtPoint(scene.buttons, cursor.x, cursor.y) : null;

  const clientToNorm = (clientX: number, clientY: number): { x: number; y: number } => {
    const el = screenRef.current;
    if (!el) return { x: 500, y: 500 };
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1000, ((clientX - rect.left) / rect.width) * 1000));
    const y = Math.max(0, Math.min(1000, ((clientY - rect.top) / rect.height) * 1000));
    return { x, y };
  };

  const handleSurfacePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const { x, y } = clientToNorm(e.clientX, e.clientY);

    if (mode === 'edit') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ kind: 'draw', startX: x, startY: y, curX: x, curY: y });
      return;
    }

    if (mode === 'cursor') {
      onActivatePoint(x, y);
      return;
    }

    // Play mode: clicking directly focuses/triggers if over a button, or fires tap at point
    const hit = findButtonAtPoint(scene.buttons, x, y);
    if (hit) {
      if (hit.id === focusedId) {
        onActivateButton(hit);
      } else {
        onSelectButton(hit.id);
      }
    }
  };

  const handleSurfacePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const { x, y } = clientToNorm(e.clientX, e.clientY);

    if (drag.kind === 'draw') {
      setDrag({ ...drag, curX: x, curY: y });
    } else if (drag.kind === 'move') {
      const dx = x - drag.startX;
      const dy = y - drag.startY;
      const w = drag.origBox.xmax - drag.origBox.xmin;
      const h = drag.origBox.ymax - drag.origBox.ymin;
      const xmin = Math.max(0, Math.min(1000 - w, Math.round(drag.origBox.xmin + dx)));
      const ymin = Math.max(0, Math.min(1000 - h, Math.round(drag.origBox.ymin + dy)));
      onUpdateButtonBox(drag.id, { xmin, ymin, xmax: xmin + w, ymax: ymin + h });
    } else if (drag.kind === 'resize') {
      const b = { ...drag.origBox };
      if (drag.corner.includes('w')) b.xmin = Math.min(b.xmax - 20, x);
      if (drag.corner.includes('e')) b.xmax = Math.max(b.xmin + 20, x);
      if (drag.corner.includes('n')) b.ymin = Math.min(b.ymax - 20, y);
      if (drag.corner.includes('s')) b.ymax = Math.max(b.ymin + 20, y);
      onUpdateButtonBox(drag.id, clampBox(b));
    }
  };

  const handleSurfacePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag.kind === 'draw') {
      const w = Math.abs(drag.curX - drag.startX);
      const h = Math.abs(drag.curY - drag.startY);
      if (w >= 20 && h >= 20) {
        onCreateButton(
          clampBox({
            xmin: Math.min(drag.startX, drag.curX),
            xmax: Math.max(drag.startX, drag.curX),
            ymin: Math.min(drag.startY, drag.curY),
            ymax: Math.max(drag.startY, drag.curY),
          })
        );
      } else {
        onSelectButton(null);
      }
    }
    setDrag(null);
  };

  const startMove = (e: ReactPointerEvent, btn: VirtualButton) => {
    e.stopPropagation();
    if (mode !== 'edit') {
      if (btn.id === focusedId) {
        onActivateButton(btn);
      } else {
        onSelectButton(btn.id);
      }
      return;
    }
    onSelectButton(btn.id);
    const { x, y } = clientToNorm(e.clientX, e.clientY);
    screenRef.current?.setPointerCapture(e.pointerId);
    setDrag({ kind: 'move', id: btn.id, startX: x, startY: y, origBox: { ...btn.box } });
  };

  const startResize = (
    e: ReactPointerEvent,
    btn: VirtualButton,
    corner: 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    e.stopPropagation();
    if (mode !== 'edit') return;
    onSelectButton(btn.id);
    screenRef.current?.setPointerCapture(e.pointerId);
    setDrag({ kind: 'resize', id: btn.id, corner, origBox: { ...btn.box } });
  };

  const focusedCenter = focusedBtn ? getBoxCenter(focusedBtn.box) : null;
  const confirmGlyph = formatGlyph('A', glyphStyle);

  const hasLive = liveSource.kind !== 'none' && Boolean(liveSource.stream);
  const hasImage = Boolean(scene.imageUrl) && !imgFailed;
  const hasDemo = Boolean(scene.demoKind);

  return (
    <div className="relative flex w-full flex-col items-center justify-center">
      {/* Sleek matte hardware phone bezel */}
      <div
        className={`relative rounded-[26px] bg-[#06080C] p-[10px] border border-white/14 shadow-[0_24px_60px_rgba(0,0,0,0.6)] transition-[max-width] duration-200 ${
          isPortrait ? 'w-full max-w-[300px] sm:max-w-[330px]' : 'w-full max-w-[820px]'
        }`}
      >
        {/* Subtle hardware camera notch indicator */}
        {isPortrait ? (
          <div className="pointer-events-none absolute left-1/2 top-[16px] z-30 h-[10px] w-[54px] -translate-x-1/2 rounded-full bg-black/80 border border-white/10" />
        ) : (
          <div className="pointer-events-none absolute left-[16px] top-1/2 z-30 h-[44px] w-[6px] -translate-y-1/2 rounded-full bg-black/80 border border-white/10" />
        )}

        {/* Inner viewport (16:9 or 9:16) */}
        <div
          ref={screenRef}
          onPointerDown={handleSurfacePointerDown}
          onPointerMove={handleSurfacePointerMove}
          onPointerUp={handleSurfacePointerUp}
          onPointerCancel={handleSurfacePointerUp}
          className={`relative w-full overflow-hidden rounded-[16px] bg-[#0D1119] select-none touch-none ${
            isPortrait ? 'aspect-[9/16]' : 'aspect-[16/9]'
          } ${mode === 'edit' ? 'cursor-crosshair' : mode === 'cursor' ? 'cursor-none' : 'cursor-default'}`}
        >
          {/* Layer 1: Visual source */}
          <video
            ref={videoRef}
            muted
            playsInline
            className={`absolute inset-0 h-full w-full object-contain bg-black ${
              hasLive ? 'block' : 'hidden'
            }`}
          />

          {!hasLive && hasImage && scene.imageUrl && (
            <img
              src={scene.imageUrl}
              alt={`ภาพหน้าจอเกม ${scene.name}`}
              referrerPolicy="no-referrer"
              draggable={false}
              onError={() => setImgFailed(true)}
              className="absolute inset-0 h-full w-full object-fill pointer-events-none select-none"
            />
          )}

          {!hasLive && !hasImage && hasDemo && scene.demoKind && (
            <DemoGameScreen kind={scene.demoKind} state={demoState} />
          )}

          {!hasLive && !hasImage && !hasDemo && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#0F141E]">
              <ImagePlus className="h-8 w-8 text-[#647084]" />
              <div className="space-y-1 max-w-xs">
                <p className="text-sm font-semibold text-[#F1F4F9]">ยังไม่มีภาพหน้าจอเกม</p>
                <p className="text-xs text-[#94A0B4]">
                  อัปโหลดภาพแคปหน้าจอเกมมือถือ แชร์หน้าจอสด หรือสแกนจากกล้องเพื่อสร้างปุ่มเสมือน
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestUpload();
                }}
                className="mt-1 rounded-lg bg-[#F5A524] px-4 py-2 text-xs font-semibold text-[#0B0E14] hover:bg-[#FFB642] transition-colors whitespace-nowrap"
              >
                อัปโหลดภาพหน้าจอ
              </button>
            </div>
          )}

          {/* Live stream quick actions */}
          {hasLive && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute left-3 top-3 z-30 flex flex-wrap items-center gap-2 max-w-[calc(100%-24px)] rounded-lg bg-[#0B0E14]/88 px-2.5 py-1.5 border border-white/15 backdrop-blur-xs"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
              <span className="text-xs text-[#F1F4F9] whitespace-nowrap">
                {liveSource.kind === 'screen' ? 'รับภาพหน้าจอ' : 'เปิดกล้อง'}
              </span>
              {autoMatchEnabled && matchStatus && (
                <>
                  <span aria-hidden="true" className="text-[#647084]">·</span>
                  <span
                    className={`text-xs whitespace-nowrap truncate max-w-[170px] tabular-nums ${
                      matchStatus.matched ? 'text-emerald-300 font-semibold' : 'text-amber-300'
                    }`}
                  >
                    {matchStatus.matched
                      ? `${matchStatus.sceneName} (${Math.round(matchStatus.score * 100)}%)`
                      : `ไม่ตรง (${Math.round(matchStatus.score * 100)}%)`}
                  </span>
                </>
              )}
              <button
                type="button"
                onClick={onFreezeLiveFrame}
                className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-xs text-white hover:bg-white/20 transition-colors whitespace-nowrap"
              >
                <Camera className="h-3 w-3" />
                <span>จับภาพ</span>
              </button>
              <button
                type="button"
                onClick={onStopLive}
                className="inline-flex items-center gap-1 rounded bg-rose-600/80 px-2 py-1 text-xs text-white hover:bg-rose-600 transition-colors whitespace-nowrap"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>หยุด</span>
              </button>
            </div>
          )}

          {/* Layer 2: Spatial navigation graph from focused node */}
          {showNavGraph && mode !== 'cursor' && focusedCenter && (
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 z-10 h-full w-full"
            >
              {(['up', 'down', 'left', 'right'] as Direction[]).map((dir) => {
                const target = neighbors[dir];
                if (!target || target.id === focusedId) return null;
                const tc = getBoxCenter(target.box);
                return (
                  <g key={dir}>
                    <line
                      x1={focusedCenter.x}
                      y1={focusedCenter.y}
                      x2={tc.x}
                      y2={tc.y}
                      stroke="#F5A524"
                      strokeOpacity={0.5}
                      strokeWidth={2.2}
                      strokeDasharray="8 7"
                      vectorEffect="non-scaling-stroke"
                    />
                    <ellipse
                      cx={tc.x}
                      cy={tc.y}
                      rx={isPortrait ? 7 : 4}
                      ry={isPortrait ? 4 : 7}
                      fill="#F5A524"
                      fillOpacity={0.82}
                    />
                  </g>
                );
              })}
            </svg>
          )}

          {/* Layer 3: Virtual button overlays */}
          <div className="pointer-events-none absolute inset-0 z-20">
            {scene.buttons.map((btn) => {
              const isFocused = mode !== 'cursor' && btn.id === focusedId;
              const isHoveredByCursor = mode === 'cursor' && cursorHoverBtn?.id === btn.id;
              const wPct = (btn.box.xmax - btn.box.xmin) / 10;
              const hPct = (btn.box.ymax - btn.box.ymin) / 10;
              const hasShortcut = btn.shortcut !== 'NONE';
              const placePromptAbove = btn.box.ymax > 880;
              const showOutline =
                mode === 'edit' || isFocused || isHoveredByCursor || showAllFrames;

              return (
                <div
                  key={btn.id}
                  onPointerDown={(e) => startMove(e, btn)}
                  style={{
                    left: `${btn.box.xmin / 10}%`,
                    top: `${btn.box.ymin / 10}%`,
                    width: `${wPct}%`,
                    height: `${hPct}%`,
                  }}
                  className={`pointer-events-auto absolute rounded-md transition-[opacity,transform] duration-150 ${
                    mode === 'edit' ? 'cursor-move' : 'cursor-pointer'
                  } ${
                    isFocused && confirmPulse > 0 ? 'animate-focus-confirm' : ''
                  }`}
                >
                  {/* Unfocused frame */}
                  {showOutline && !isFocused && !isHoveredByCursor && (
                    <div
                      className={`h-full w-full rounded-md border ${
                        mode === 'edit'
                          ? 'border-sky-300/75 bg-sky-400/12'
                          : 'border-white/35 bg-white/[0.04]'
                      }`}
                    />
                  )}

                  {/* Cursor hover preview frame */}
                  {isHoveredByCursor && (
                    <div className="h-full w-full rounded-md border-2 border-[#F5A524]/85 bg-[#F5A524]/12" />
                  )}

                  {/* Active console focus reticle (corner brackets) */}
                  {isFocused && (
                    <div
                      className={`relative h-full w-full rounded-md ${
                        mode === 'edit'
                          ? 'border-2 border-[#F5A524] bg-[#F5A524]/18'
                          : 'bg-[#F5A524]/14 ring-2 ring-[#F5A524] shadow-[0_0_0_2px_rgba(11,14,20,0.85)]'
                      }`}
                    >
                      <span className="pointer-events-none absolute -left-[3px] -top-[3px] h-2.5 w-2.5 border-l-[3px] border-t-[3px] border-white" />
                      <span className="pointer-events-none absolute -right-[3px] -top-[3px] h-2.5 w-2.5 border-r-[3px] border-t-[3px] border-white" />
                      <span className="pointer-events-none absolute -bottom-[3px] -left-[3px] h-2.5 w-2.5 border-b-[3px] border-l-[3px] border-white" />
                      <span className="pointer-events-none absolute -bottom-[3px] -right-[3px] h-2.5 w-2.5 border-b-[3px] border-r-[3px] border-white" />
                    </div>
                  )}

                  {/* Edit mode compact label */}
                  {mode === 'edit' && (
                    <div className="pointer-events-none absolute left-1 top-1 max-w-[calc(100%-8px)] truncate rounded bg-[#0B0E14]/90 px-1.5 py-0.5 text-[10px] font-semibold text-[#F1F4F9] border border-white/15">
                      {btn.label}
                    </div>
                  )}

                  {/* Direct shortcut keycap badge */}
                  {hasShortcut && (
                    <div
                      className={`pointer-events-none absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border px-1 font-display text-[10px] font-bold shadow ${getFaceButtonStyle(
                        btn.shortcut
                      )}`}
                    >
                      {formatGlyph(btn.shortcut, glyphStyle)}
                    </div>
                  )}

                  {/* Focused Play mode confirm prompt */}
                  {isFocused && mode === 'play' && (
                    <div
                      className={`pointer-events-none absolute flex items-center gap-1 rounded bg-[#0B0E14]/94 px-1.5 py-0.5 border border-[#F5A524]/70 shadow-md whitespace-nowrap ${
                        btn.box.xmin < 220 ? 'left-0' : 'right-0'
                      } ${
                        placePromptAbove ? '-top-6' : '-bottom-6'
                      }`}
                    >
                      <span
                        className={`inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-0.5 font-display text-[9px] font-bold ${getFaceButtonStyle(
                          'A'
                        )}`}
                      >
                        {confirmGlyph}
                      </span>
                      <span className="text-[10px] font-semibold text-white max-w-[110px] truncate">
                        {btn.label}
                      </span>
                    </div>
                  )}

                  {/* Edit mode resize handles on focused node */}
                  {mode === 'edit' && isFocused && (
                    <>
                      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                        <div
                          key={corner}
                          onPointerDown={(e) => startResize(e, btn, corner)}
                          className={`absolute h-3 w-3 rounded-xs bg-white border border-[#0B0E14] shadow ${
                            corner === 'nw'
                              ? '-left-1.5 -top-1.5 cursor-nwse-resize'
                              : corner === 'ne'
                                ? '-right-1.5 -top-1.5 cursor-nesw-resize'
                                : corner === 'sw'
                                  ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                                  : '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                          }`}
                        />
                      ))}
                    </>
                  )}
                </div>
              );
            })}

            {/* Drag-to-create preview box */}
            {drag?.kind === 'draw' && (
              <div
                style={{
                  left: `${Math.min(drag.startX, drag.curX) / 10}%`,
                  top: `${Math.min(drag.startY, drag.curY) / 10}%`,
                  width: `${Math.abs(drag.curX - drag.startX) / 10}%`,
                  height: `${Math.abs(drag.curY - drag.startY) / 10}%`,
                }}
                className="pointer-events-none absolute rounded-md border-2 border-dashed border-[#F5A524] bg-[#F5A524]/18"
              />
            )}
          </div>

          {/* Cursor mode reticle */}
          {mode === 'cursor' && (
            <div
              style={{
                left: `${cursor.x / 10}%`,
                top: `${cursor.y / 10}%`,
              }}
              className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2"
            >
              <div
                className={`flex h-7 w-7 items-center justify-center rounded-full border-2 shadow-[0_0_0_2px_rgba(11,14,20,0.8)] transition-transform duration-100 ${
                  cursorHoverBtn
                    ? 'scale-115 border-[#F5A524] bg-[#F5A524]/25'
                    : 'border-white bg-black/25'
                }`}
              >
                <div className="h-1.5 w-1.5 rounded-full bg-white" />
              </div>
              {cursorHoverBtn && (
                <div className="absolute left-1/2 top-8 -translate-x-1/2 rounded bg-[#0B0E14]/92 px-2 py-0.5 text-[10px] font-semibold text-white border border-white/15 whitespace-nowrap">
                  {cursorHoverBtn.label}
                </div>
              )}
            </div>
          )}

          {/* Layer 4: Synthetic touch ripples */}
          <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
            {ripples.map((r) => (
              <div
                key={r.id}
                style={{ left: `${r.x / 10}%`, top: `${r.y / 10}%` }}
                className="absolute"
              >
                <div className="animate-tap-ripple h-10 w-10 rounded-full border-2 border-[#22C55E] bg-[#22C55E]/25" />
                <div className="absolute left-1/2 -top-6 -translate-x-1/2 rounded bg-[#0B0E14]/92 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-emerald-300 border border-emerald-400/40 whitespace-nowrap">
                  {r.pixelX},{r.pixelY}
                </div>
              </div>
            ))}
          </div>

          {/* AI Scanning sweep overlay */}
          {isScanning && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#0B0E14]/55 backdrop-blur-[1px]">
              <div className="animate-scan-sweep pointer-events-none absolute inset-x-0 top-0 h-[10%] bg-gradient-to-b from-transparent via-[#F5A524]/35 to-transparent border-b border-[#F5A524]" />
              <div className="rounded-lg bg-[#12161F]/95 px-4 py-2.5 border border-white/15 shadow-xl text-center">
                <p className="text-xs font-semibold text-[#F1F4F9]">
                  กำลังวิเคราะห์ปุ่มเมนูบนหน้าจอ...
                </p>
                <p className="mt-0.5 text-[11px] text-[#94A0B4]">
                  ค้นหาตำแหน่งปุ่มและกำหนดปุ่มลัดอัตโนมัติ
                </p>
              </div>
            </div>
          )}

          {/* Brief inline feedback banner */}
          {toast && !isScanning && (
            <div className="pointer-events-none absolute bottom-2.5 left-1/2 z-30 -translate-x-1/2 max-w-[92%]">
              <div
                className={`rounded-md px-3 py-1.5 text-xs shadow-lg border backdrop-blur-xs flex items-center gap-2 whitespace-nowrap truncate ${
                  toast.tone === 'error'
                    ? 'bg-[#2A1215]/95 border-rose-500/50 text-rose-200'
                    : toast.tone === 'success'
                      ? 'bg-[#0F2418]/95 border-emerald-500/50 text-emerald-200'
                      : 'bg-[#0D121B]/94 border-white/18 text-[#F1F4F9]'
                }`}
              >
                <span className="truncate font-semibold">{toast.text}</span>
                {toast.detail && (
                  <span className="font-mono text-[11px] tabular-nums text-[#94A0B4] shrink-0">
                    {toast.detail}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mode helper hint below bezel (quiet single line) */}
      {mode === 'edit' && (
        <p className="mt-2 text-xs text-[#94A0B4]">
          ลากพื้นที่ว่างเพื่อวาดปุ่มเสมือนใหม่ · ลากกรอบเพื่อย้าย · ลากมุมเพื่อปรับขนาด
        </p>
      )}
    </div>
  );
}
