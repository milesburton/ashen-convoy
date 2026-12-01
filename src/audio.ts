import type { BattleEvent } from './core/battle.ts';

// Small synthesised sounds: no audio files. Gunfire is throttled so a dogfight does not become a
// wall of noise.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let lastGun = 0;
let lastFlak = 0;

export const unlockAudio = (): void => {
  if (ctx) {
    void ctx.resume();
    return;
  }
  try {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.35;
    master.connect(ctx.destination);
    // A low hull hum underneath everything.
    const hum = ctx.createOscillator();
    const humGain = ctx.createGain();
    hum.type = 'sawtooth';
    hum.frequency.value = 48;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 120;
    humGain.gain.value = 0.05;
    hum.connect(filter).connect(humGain).connect(master);
    hum.start();
  } catch {
    ctx = null;
  }
};

const noise = (seconds: number, gain: number, cutoff: number): void => {
  if (!ctx || !master) return;
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let s = 7;
  for (let i = 0; i < len; i++) {
    s = (s * 16807) % 2147483647;
    data[i] = ((s / 2147483647) * 2 - 1) * (1 - i / len) ** 2;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = cutoff;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(master);
  src.start();
};

export const playEvents = (events: BattleEvent[]): void => {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const e of events) {
    if (e.type === 'shot') {
      if (e.weapon === 'gun' && now - lastGun > 0.07) {
        lastGun = now;
        noise(0.04, 0.12, 3000);
      } else if (e.weapon === 'flak' && now - lastFlak > 0.12) {
        lastFlak = now;
        noise(0.12, 0.18, 900);
      } else if (e.weapon === 'cannon') noise(0.5, 0.6, 400);
      else if (e.weapon === 'missile') noise(0.4, 0.25, 1500);
    } else if (e.type === 'destroyed')
      noise(e.kind === 'raider' || e.kind === 'fighter' ? 0.4 : 1.6, 0.5, 300);
    else if (e.type === 'jumped') noise(2.5, 0.7, 200);
  }
};
