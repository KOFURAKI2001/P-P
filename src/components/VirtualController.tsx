import { useRef } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import type { Direction, GlyphStyle, PadInputCode, StageMode, VirtualButton } from '../types';
import { formatGlyph, getBoxCenter, getFaceButtonStyle, toPixelCoords } from '../utils/spatialNav';

interface VirtualControllerProps {
  mode: StageMode;
  glyphStyle: GlyphStyle;
  activeKeys: Set<PadInputCode>;
  focusedButton: VirtualButton | null;
  cursor: { x: number; y: number };
  targetWidth: number;
  targetHeight: number;
  repeatMs: number;
  onDirection: (dir: Direction) => void;
  onButton: (code: Exclude<PadInputCode, 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'>) => void;
  onCycleNext: () => void;
  onToggleCursor: () => void;
}

export function VirtualController({
  mode,
  glyphStyle,
  activeKeys,
  focusedButton,
  cursor,
  targetWidth,
  targetHeight,
  repeatMs,
  onDirection,
  onButton,
  onCycleNext,
  onToggleCursor,
}: VirtualControllerProps) {
  const holdTimeoutRef = useRef<number | null>(null);
  const holdIntervalRef = useRef<number | null>(null);

  const stopHold = () => {
    if (holdTimeoutRef.current !== null) {
      window.clearTimeout(holdTimeoutRef.current);
      holdTimeoutRef.current = null;
    }
    if (holdIntervalRef.current !== null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  };

  const startDirHold = (dir: Direction) => {
    stopHold();
    onDirection(dir);
    holdTimeoutRef.current = window.setTimeout(() => {
      holdIntervalRef.current = window.setInterval(() => {
        onDirection(dir);
      }, Math.max(85, repeatMs));
    }, 300);
  };

  const centerPoint =
    mode === 'cursor'
      ? cursor
      : focusedButton
        ? getBoxCenter(focusedButton.box)
        : null;
  const pxCoords = centerPoint
    ? toPixelCoords(centerPoint.x, centerPoint.y, targetWidth, targetHeight)
    : null;

  const isPressed = (code: PadInputCode) => activeKeys.has(code);

  return (
    <div className="w-full max-w-[820px] rounded-xl bg-[#12161F] border border-white/[0.08] px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-4 sm:flex-nowrap">
        {/* Left: Shoulder LB + D-Pad */}
        <div className="flex items-center gap-3">
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => onButton('LB')}
              className={`h-8 w-12 rounded-md border font-display text-xs font-semibold transition-transform whitespace-nowrap ${
                isPressed('LB')
                  ? 'scale-95 bg-[#F5A524] text-[#0B0E14] border-[#F5A524]'
                  : 'bg-[#1A202D] text-[#E2E8F0] border-white/12 hover:bg-[#222A3A]'
              }`}
              aria-label="ปุ่ม LB"
            >
              {formatGlyph('LB', glyphStyle)}
            </button>
            <button
              type="button"
              onClick={onToggleCursor}
              className={`h-8 w-12 rounded-md border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                mode === 'cursor' || isPressed('SELECT')
                  ? 'bg-[#F5A524]/20 text-[#F5A524] border-[#F5A524]/60'
                  : 'bg-[#171C27] text-[#94A0B4] border-white/10 hover:text-white'
              }`}
              aria-label="สลับโหมดเคอร์เซอร์"
            >
              เมาส์
            </button>
          </div>

          <div className="grid grid-cols-3 grid-rows-3 gap-0.5 select-none">
            <div />
            <button
              type="button"
              onPointerDown={() => startDirHold('up')}
              onPointerUp={stopHold}
              onPointerLeave={stopHold}
              onPointerCancel={stopHold}
              aria-label="เลื่อนขึ้น"
              className={`flex h-9 w-9 items-center justify-center rounded-t-md border transition-transform ${
                isPressed('UP')
                  ? 'scale-95 bg-[#F5A524] text-[#0B0E14] border-[#F5A524]'
                  : 'bg-[#1B2230] text-[#E2E8F0] border-white/12 hover:bg-[#242D3F]'
              }`}
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <div />

            <button
              type="button"
              onPointerDown={() => startDirHold('left')}
              onPointerUp={stopHold}
              onPointerLeave={stopHold}
              onPointerCancel={stopHold}
              aria-label="เลื่อนซ้าย"
              className={`flex h-9 w-9 items-center justify-center rounded-l-md border transition-transform ${
                isPressed('LEFT')
                  ? 'scale-95 bg-[#F5A524] text-[#0B0E14] border-[#F5A524]'
                  : 'bg-[#1B2230] text-[#E2E8F0] border-white/12 hover:bg-[#242D3F]'
              }`}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="h-9 w-9 bg-[#151A24] border border-white/[0.06]" />
            <button
              type="button"
              onPointerDown={() => startDirHold('right')}
              onPointerUp={stopHold}
              onPointerLeave={stopHold}
              onPointerCancel={stopHold}
              aria-label="เลื่อนขวา"
              className={`flex h-9 w-9 items-center justify-center rounded-r-md border transition-transform ${
                isPressed('RIGHT')
                  ? 'scale-95 bg-[#F5A524] text-[#0B0E14] border-[#F5A524]'
                  : 'bg-[#1B2230] text-[#E2E8F0] border-white/12 hover:bg-[#242D3F]'
              }`}
            >
              <ChevronRight className="h-4 w-4" />
            </button>

            <div />
            <button
              type="button"
              onPointerDown={() => startDirHold('down')}
              onPointerUp={stopHold}
              onPointerLeave={stopHold}
              onPointerCancel={stopHold}
              aria-label="เลื่อนลง"
              className={`flex h-9 w-9 items-center justify-center rounded-b-md border transition-transform ${
                isPressed('DOWN')
                  ? 'scale-95 bg-[#F5A524] text-[#0B0E14] border-[#F5A524]'
                  : 'bg-[#1B2230] text-[#E2E8F0] border-white/12 hover:bg-[#242D3F]'
              }`}
            >
              <ChevronDown className="h-4 w-4" />
            </button>
            <div />
          </div>
        </div>

        {/* Center: Active selection readout (clean unboxed text) */}
        <div className="order-3 flex w-full flex-col items-center text-center sm:order-2 sm:w-auto sm:min-w-0 sm:flex-1">
          <div className="flex items-center justify-center gap-2 text-sm font-semibold text-[#F1F4F9] max-w-full">
            <span className="truncate">
              {mode === 'cursor'
                ? 'โหมดเคอร์เซอร์อิสระ'
                : focusedButton
                  ? focusedButton.label
                  : 'ยังไม่ได้เลือกปุ่ม'}
            </span>
            {pxCoords && (
              <span className="font-mono text-xs font-normal tabular-nums text-[#94A0B4] shrink-0">
                {pxCoords.px}, {pxCoords.py}
              </span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[11px] text-[#94A0B4]">
            <span>ลูกศร / WASD เลื่อน</span>
            <span aria-hidden="true">·</span>
            <span>Enter / Space กด {formatGlyph('A', glyphStyle)}</span>
            <span aria-hidden="true">·</span>
            <span>Esc กด {formatGlyph('B', glyphStyle)}</span>
          </div>
          <button
            type="button"
            onClick={onCycleNext}
            className="mt-1.5 text-[11px] text-[#F5A524] hover:underline whitespace-nowrap"
          >
            สลับไปปุ่มถัดไป (Tab)
          </button>
        </div>

        {/* Right: ABXY Diamond + Shoulder RB */}
        <div className="order-2 flex items-center gap-3 sm:order-3">
          <div className="grid grid-cols-3 grid-rows-3 gap-1 select-none">
            <div />
            <button
              type="button"
              onClick={() => onButton('Y')}
              aria-label={`ปุ่ม ${formatGlyph('Y', glyphStyle)}`}
              className={`flex h-9 w-9 items-center justify-center rounded-full border font-display text-xs font-bold transition-transform ${getFaceButtonStyle(
                'Y'
              )} ${isPressed('Y') ? 'scale-90 brightness-125' : 'hover:brightness-110'}`}
            >
              {formatGlyph('Y', glyphStyle)}
            </button>
            <div />

            <button
              type="button"
              onClick={() => onButton('X')}
              aria-label={`ปุ่ม ${formatGlyph('X', glyphStyle)}`}
              className={`flex h-9 w-9 items-center justify-center rounded-full border font-display text-xs font-bold transition-transform ${getFaceButtonStyle(
                'X'
              )} ${isPressed('X') ? 'scale-90 brightness-125' : 'hover:brightness-110'}`}
            >
              {formatGlyph('X', glyphStyle)}
            </button>
            <div />
            <button
              type="button"
              onClick={() => onButton('B')}
              aria-label={`ปุ่ม ${formatGlyph('B', glyphStyle)}`}
              className={`flex h-9 w-9 items-center justify-center rounded-full border font-display text-xs font-bold transition-transform ${getFaceButtonStyle(
                'B'
              )} ${isPressed('B') ? 'scale-90 brightness-125' : 'hover:brightness-110'}`}
            >
              {formatGlyph('B', glyphStyle)}
            </button>

            <div />
            <button
              type="button"
              onClick={() => onButton('A')}
              aria-label={`ปุ่ม ${formatGlyph('A', glyphStyle)}`}
              className={`flex h-9 w-9 items-center justify-center rounded-full border font-display text-xs font-bold transition-transform ${getFaceButtonStyle(
                'A'
              )} ${isPressed('A') ? 'scale-90 brightness-125' : 'hover:brightness-110'}`}
            >
              {formatGlyph('A', glyphStyle)}
            </button>
            <div />
          </div>

          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => onButton('RB')}
              className={`h-8 w-12 rounded-md border font-display text-xs font-semibold transition-transform whitespace-nowrap ${
                isPressed('RB')
                  ? 'scale-95 bg-[#F5A524] text-[#0B0E14] border-[#F5A524]'
                  : 'bg-[#1A202D] text-[#E2E8F0] border-white/12 hover:bg-[#222A3A]'
              }`}
              aria-label="ปุ่ม RB"
            >
              {formatGlyph('RB', glyphStyle)}
            </button>
            <button
              type="button"
              onClick={() => onButton('START')}
              className={`h-8 w-12 rounded-md border font-display text-[11px] font-semibold transition-transform whitespace-nowrap ${
                isPressed('START')
                  ? 'scale-95 bg-[#F5A524] text-[#0B0E14] border-[#F5A524]'
                  : 'bg-[#171C27] text-[#94A0B4] border-white/10 hover:text-white'
              }`}
              aria-label="ปุ่ม Start"
            >
              {formatGlyph('START', glyphStyle)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
