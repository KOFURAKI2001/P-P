let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!audioCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function tone(
  freqStart: number,
  freqEnd: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = 'triangle',
  delaySec = 0
) {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  } catch {
    // Ignore audio errors when muted or blocked
  }
}

export function playMoveSound(enabled: boolean) {
  if (!enabled) return;
  tone(500, 410, 0.028, 0.032, 'triangle');
}

export function playConfirmSound(enabled: boolean) {
  if (!enabled) return;
  tone(520, 680, 0.045, 0.048, 'triangle');
  tone(780, 860, 0.048, 0.036, 'sine', 0.032);
}

export function playBackSound(enabled: boolean) {
  if (!enabled) return;
  tone(420, 290, 0.052, 0.04, 'triangle');
}

export function playScanDoneSound(enabled: boolean) {
  if (!enabled) return;
  tone(587, 587, 0.06, 0.038, 'sine');
  tone(880, 880, 0.09, 0.04, 'sine', 0.065);
}

export function triggerGamepadHaptic(
  enabled: boolean,
  durationMs: number,
  weak: number,
  strong: number
) {
  if (!enabled || typeof navigator === 'undefined' || !navigator.getGamepads) return;
  try {
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const actuator = (pad as Gamepad & {
        vibrationActuator?: {
          playEffect?: (
            type: string,
            params: { duration: number; weakMagnitude: number; strongMagnitude: number }
          ) => Promise<void>;
        };
      }).vibrationActuator;
      if (actuator?.playEffect) {
        void actuator.playEffect('dual-rumble', {
          duration: durationMs,
          weakMagnitude: weak,
          strongMagnitude: strong,
        });
        break;
      }
    }
  } catch {
    // Ignore unsupported vibration APIs
  }
}
