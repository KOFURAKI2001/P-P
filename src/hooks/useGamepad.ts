import { useEffect, useRef, useState } from 'react';
import type { Direction, GamepadSnapshot, PadInputCode, StageMode } from '../types';

interface UseGamepadOptions {
  enabled: boolean;
  mode: StageMode;
  deadzone: number;
  repeatMs: number;
  onDirection: (dir: Direction) => void;
  onButton: (btn: Exclude<PadInputCode, 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'>) => void;
  onCursorDelta: (dx: number, dy: number, dtSec: number) => void;
  onActiveChange?: (active: Set<PadInputCode>) => void;
  publishSnapshot: boolean;
}

const BUTTON_INDEX_MAP: Array<{ index: number; code: Exclude<PadInputCode, 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'> }> = [
  { index: 0, code: 'A' },
  { index: 1, code: 'B' },
  { index: 2, code: 'X' },
  { index: 3, code: 'Y' },
  { index: 4, code: 'LB' },
  { index: 5, code: 'RB' },
  { index: 6, code: 'LT' },
  { index: 7, code: 'RT' },
  { index: 8, code: 'SELECT' },
  { index: 9, code: 'START' },
];

const INITIAL_REPEAT_DELAY = 310;

const EMPTY_SNAPSHOT: GamepadSnapshot = {
  connected: false,
  id: '',
  mapping: '',
  buttons: new Array(17).fill(false),
  axes: [0, 0, 0, 0],
};

function shortGamepadName(rawId: string): string {
  if (!rawId) return 'Gamepad';
  const cleaned = rawId.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 34) || 'Gamepad';
}

export function useGamepad(options: UseGamepadOptions) {
  const [connectedName, setConnectedName] = useState<string>('');
  const [snapshot, setSnapshot] = useState<GamepadSnapshot>(EMPTY_SNAPSHOT);

  const optsRef = useRef(options);
  optsRef.current = options;

  const prevButtonsRef = useRef<Record<string, boolean>>({});
  const dirTimersRef = useRef<Record<Direction, { held: boolean; nextFire: number }>>({
    up: { held: false, nextFire: 0 },
    down: { held: false, nextFire: 0 },
    left: { held: false, nextFire: 0 },
    right: { held: false, nextFire: 0 },
  });
  const lastFrameRef = useRef<number>(performance.now());
  const lastSnapshotRef = useRef<number>(0);
  const lastNameRef = useRef<string>('');
  const lastActiveSigRef = useRef<string>('');

  useEffect(() => {
    if (typeof window === 'undefined' || !navigator.getGamepads) return;

    let rafId = 0;

    const tick = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;

      const opts = optsRef.current;
      const pads = navigator.getGamepads();
      let pad: Gamepad | null = null;
      for (const p of pads) {
        if (p && p.connected) {
          pad = p;
          break;
        }
      }

      const name = pad ? shortGamepadName(pad.id) : '';
      if (name !== lastNameRef.current) {
        lastNameRef.current = name;
        setConnectedName(name);
        if (!pad) {
          setSnapshot(EMPTY_SNAPSHOT);
        }
      }

      const activeCodes = new Set<PadInputCode>();

      if (pad) {
        const dz = opts.deadzone;
        const lx = Math.abs(pad.axes[0] ?? 0) > dz ? (pad.axes[0] ?? 0) : 0;
        const ly = Math.abs(pad.axes[1] ?? 0) > dz ? (pad.axes[1] ?? 0) : 0;
        const rx = Math.abs(pad.axes[2] ?? 0) > dz ? (pad.axes[2] ?? 0) : 0;
        const ry = Math.abs(pad.axes[3] ?? 0) > dz ? (pad.axes[3] ?? 0) : 0;

        if (opts.publishSnapshot && now - lastSnapshotRef.current > 45) {
          lastSnapshotRef.current = now;
          const btns: boolean[] = [];
          for (let i = 0; i < 17; i++) {
            btns.push(Boolean(pad.buttons[i]?.pressed || (pad.buttons[i]?.value ?? 0) > 0.5));
          }
          setSnapshot({
            connected: true,
            id: pad.id,
            mapping: pad.mapping || 'standard',
            buttons: btns,
            axes: [pad.axes[0] ?? 0, pad.axes[1] ?? 0, pad.axes[2] ?? 0, pad.axes[3] ?? 0],
          });
        }

        if (opts.enabled) {
          // Face, shoulder, and system buttons (rising edge)
          for (const { index, code } of BUTTON_INDEX_MAP) {
            const b = pad.buttons[index];
            const pressed = Boolean(b?.pressed || (b?.value ?? 0) > 0.55);
            if (pressed) activeCodes.add(code);
            const wasPressed = Boolean(prevButtonsRef.current[code]);
            if (pressed && !wasPressed) {
              opts.onButton(code);
            }
            prevButtonsRef.current[code] = pressed;
          }

          const dUp = Boolean(pad.buttons[12]?.pressed) || ly < -dz;
          const dDown = Boolean(pad.buttons[13]?.pressed) || ly > dz;
          const dLeft = Boolean(pad.buttons[14]?.pressed) || lx < -dz;
          const dRight = Boolean(pad.buttons[15]?.pressed) || lx > dz;

          if (dUp) activeCodes.add('UP');
          if (dDown) activeCodes.add('DOWN');
          if (dLeft) activeCodes.add('LEFT');
          if (dRight) activeCodes.add('RIGHT');

          if (opts.mode === 'cursor') {
            let cx = lx || rx;
            let cy = ly || ry;
            if (pad.buttons[14]?.pressed) cx = -1;
            if (pad.buttons[15]?.pressed) cx = 1;
            if (pad.buttons[12]?.pressed) cy = -1;
            if (pad.buttons[13]?.pressed) cy = 1;
            if (cx !== 0 || cy !== 0) {
              opts.onCursorDelta(cx, cy, dtSec);
            }
          } else {
            // Discrete spatial navigation with repeat delay
            const dirStates: Array<[Direction, boolean]> = [
              ['up', dUp],
              ['down', dDown],
              ['left', dLeft],
              ['right', dRight],
            ];
            for (const [dir, held] of dirStates) {
              const st = dirTimersRef.current[dir];
              if (held && !st.held) {
                st.held = true;
                st.nextFire = now + INITIAL_REPEAT_DELAY;
                opts.onDirection(dir);
              } else if (held && st.held && now >= st.nextFire) {
                st.nextFire = now + Math.max(70, opts.repeatMs);
                opts.onDirection(dir);
              } else if (!held) {
                st.held = false;
              }
            }

            // Right analog stick still moves free cursor if user switches right stick strongly
            if (rx !== 0 || ry !== 0) {
              opts.onCursorDelta(rx, ry, dtSec);
            }
          }
        }
      }

      if (opts.onActiveChange) {
        const sig = [...activeCodes].sort().join(',');
        if (sig !== lastActiveSigRef.current) {
          lastActiveSigRef.current = sig;
          opts.onActiveChange(activeCodes);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    const handleConnect = () => {
      const pads = navigator.getGamepads();
      for (const p of pads) {
        if (p && p.connected) {
          const n = shortGamepadName(p.id);
          lastNameRef.current = n;
          setConnectedName(n);
          break;
        }
      }
    };

    window.addEventListener('gamepadconnected', handleConnect);
    window.addEventListener('gamepaddisconnected', handleConnect);
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('gamepadconnected', handleConnect);
      window.removeEventListener('gamepaddisconnected', handleConnect);
    };
  }, []);

  return { connectedName, isConnected: connectedName.length > 0, snapshot };
}
