import { Buffer } from 'node:buffer';

export const SAMPLE_RATE = 22050;

function clampSample(value) {
  if (value > 1) return 1;
  if (value < -1) return -1;
  return value;
}

function square(phase) {
  const p = phase - Math.floor(phase);
  return p < 0.5 ? 1 : -1;
}

function triangle(phase) {
  const p = phase - Math.floor(phase);
  return 4 * Math.abs(p - 0.5) - 1;
}

function saw(phase) {
  const p = phase - Math.floor(phase);
  return 2 * p - 1;
}

function sine(phase) {
  return Math.sin(2 * Math.PI * phase);
}

function noise(index) {
  let t = Math.sin(index * 12.9898 + 78.233) * 43758.5453;
  t = t - Math.floor(t);
  return t * 2 - 1;
}

function envelope(t, attack, decay) {
  const a = attack <= 0 ? 1 : Math.min(1, t / attack);
  return a * Math.exp(-decay * t);
}

function sweep(f0, f1, t, duration) {
  return f0 * t + ((f1 - f0) / (2 * Math.max(0.0001, duration))) * t * t;
}

function render(duration, fn) {
  const length = Math.max(1, Math.floor(duration * SAMPLE_RATE));
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const t = i / SAMPLE_RATE;
    samples[i] = clampSample(fn(t, i, duration));
  }
  return samples;
}

function fadeEdges(samples, seconds) {
  const count = Math.max(1, Math.floor(seconds * SAMPLE_RATE));
  for (let i = 0; i < count && i < samples.length; i += 1) {
    const gain = i / count;
    samples[i] *= gain;
    samples[samples.length - 1 - i] *= gain;
  }
  return samples;
}

const ARP_UP = [523.25, 659.25, 783.99, 1046.5];
const ARP_HIGH = [1046.5, 1318.51, 1567.98, 2093.0];

const MUSIC_BPM = 120;
const MUSIC_BEAT = 60 / MUSIC_BPM;
const MUSIC_BAR = MUSIC_BEAT * 4;
const MUSIC_DURATION = 8;

const MUSIC_CHORDS = [
  [220.0, 261.63, 329.63],
  [174.61, 220.0, 261.63],
  [261.63, 329.63, 392.0],
  [196.0, 246.94, 293.66],
];
const MUSIC_ROOTS = [55.0, 43.65, 65.41, 49.0];
const MUSIC_ARP = [0, 1, 2, 1, 2, 0, 2, 1];

function musicSample(t, i) {
  const barIndex = Math.floor(t / MUSIC_BAR) % 4;
  const barLocal = t % MUSIC_BAR;
  const chord = MUSIC_CHORDS[barIndex];
  const root = MUSIC_ROOTS[barIndex];
  const beat = Math.floor(t / MUSIC_BEAT);
  const beatLocal = t % MUSIC_BEAT;
  const eighth = Math.floor(t / (MUSIC_BEAT / 2));
  const eighthLocal = t % (MUSIC_BEAT / 2);

  const kickPhase = beatLocal;
  const kick = sine(48 * t + 60 * MUSIC_BEAT) * Math.exp(-kickPhase * 18) * 0.34;
  const snareLocal = beatLocal - MUSIC_BEAT / 2;
  const snare = snareLocal > 0 ? noise(i * 3 + beat * 17) * Math.exp(-snareLocal * 30) * 0.12 : 0;
  const hat = noise(i * 7 + eighth * 31) * Math.exp(-eighthLocal * 70) * 0.035;

  const bassPhase = root * t * (beat % 2 === 0 ? 1 : 1.5);
  const bass = (square(bassPhase) * 0.65 + sine(root * t) * 0.35) * Math.exp(-beatLocal * 3.2) * 0.17;

  const arpNote = chord[MUSIC_ARP[eighth % MUSIC_ARP.length]] * (eighth % 8 >= 4 ? 2 : 1);
  const arp = (square(arpNote * t) * 0.5 + triangle(arpNote * 2 * t) * 0.5) * Math.exp(-eighthLocal * 9) * 0.075;

  const padGain = 0.045 * (0.5 + 0.5 * Math.sin(Math.PI * (barLocal / MUSIC_BAR)));
  const pad = (sine(chord[0] * t) + sine(chord[1] * t) + sine(chord[2] * t)) * padGain;

  const leadNote = ARP_HIGH[(eighth + barIndex * 2) % ARP_HIGH.length];
  const lead = triangle(leadNote * t) * Math.exp(-eighthLocal * 6) * 0.03;

  return kick + snare + hat + bass + arp + pad + lead;
}

export const SFX = {
  shoot: {
    duration: 0.08,
    volume: 0.28,
    samples: render(0.08, (t, i) => {
      const zap = square(sweep(1250, 320, t, 0.08)) * envelope(t, 0.003, 46) * 0.34;
      const click = noise(i) * envelope(t, 0.001, 120) * 0.16;
      return zap + click;
    }),
  },
  hit: {
    duration: 0.07,
    volume: 0.36,
    samples: render(0.07, (t, i) => {
      const body = sine(150 * t) * envelope(t, 0.002, 36) * 0.3;
      const crunch = noise(i) * envelope(t, 0.001, 60) * 0.36;
      const tick = square(760 * t) * envelope(t, 0.001, 90) * 0.12;
      return body + crunch + tick;
    }),
  },
  enemy_die: {
    duration: 0.24,
    volume: 0.4,
    samples: render(0.24, (t, i) => {
      const fall = square(sweep(420, 62, t, 0.24)) * envelope(t, 0.003, 14) * 0.28;
      const fizz = noise(i * 5) * envelope(t, 0.002, 20) * 0.22;
      const pop = sine(90 * t) * envelope(t, 0.001, 30) * 0.2;
      return fall + fizz + pop;
    }),
  },
  pickup: {
    duration: 0.16,
    volume: 0.32,
    samples: render(0.16, (t) => {
      const n1 = ARP_UP[1];
      const n2 = ARP_UP[2];
      const a = (triangle(n1 * t) * 0.6 + sine(n1 * 2 * t) * 0.4) * envelope(t, 0.002, 34) * 0.26;
      const b = t > 0.045 ? sine(n2 * t) * envelope(t - 0.045, 0.002, 26) * 0.24 : 0;
      return a + b;
    }),
  },
  levelup: {
    duration: 0.62,
    volume: 0.42,
    samples: render(0.62, (t) => {
      let value = 0;
      for (let n = 0; n < ARP_UP.length; n += 1) {
        const start = n * 0.085;
        if (t >= start) {
          value += square(ARP_UP[n] * t) * envelope(t - start, 0.004, 7) * 0.15;
          value += sine(ARP_UP[n] * 2 * t) * envelope(t - start, 0.004, 5) * 0.06;
        }
      }
      value += sine(1567.98 * t) * envelope(t, 0.04, 3.2) * 0.1;
      return value;
    }),
  },
  hurt: {
    duration: 0.26,
    volume: 0.44,
    samples: render(0.26, (t, i) => {
      const low = saw(sweep(210, 55, t, 0.26)) * envelope(t, 0.003, 10) * 0.34;
      const crack = noise(i * 11) * envelope(t, 0.002, 24) * 0.22;
      return low + crack;
    }),
  },
  boss_roar: {
    duration: 0.82,
    volume: 0.5,
    samples: render(0.82, (t, i) => {
      const wobble = 1 + 0.14 * Math.sin(2 * Math.PI * 6.5 * t);
      const low = saw(sweep(105, 46, t, 0.82) * wobble) * envelope(t, 0.02, 3.2) * 0.42;
      const growl = noise(i * 13) * envelope(t, 0.03, 4.6) * 0.14;
      const sub = sine(38 * t) * envelope(t, 0.02, 3) * 0.2;
      return low + growl + sub;
    }),
  },
  ui_click: {
    duration: 0.05,
    volume: 0.22,
    samples: render(0.05, (t) => {
      return square(1380 * t) * envelope(t, 0.001, 80) * 0.26 + sine(690 * t) * envelope(t, 0.001, 50) * 0.12;
    }),
  },
  orb_cast: {
    duration: 0.22,
    volume: 0.3,
    samples: render(0.22, (t, i) => {
      const whoosh = noise(i * 3) * envelope(t, 0.02, 16) * 0.2;
      const hum = (sine(sweep(320, 720, t, 0.22)) * 0.6 + triangle(sweep(160, 360, t, 0.22)) * 0.4) * envelope(t, 0.01, 9) * 0.24;
      return whoosh + hum;
    }),
  },
  frost_burst: {
    duration: 0.32,
    volume: 0.3,
    samples: render(0.32, (t, i) => {
      const shards =
        (sine(2100 * t) * 0.5 + sine(2790 * t) * 0.3 + sine(3380 * t) * 0.2) * envelope(t, 0.003, 13) * 0.2;
      const sparkle = noise(i * 19) * envelope(t, 0.002, 22) * 0.16;
      const thud = sine(120 * t) * envelope(t, 0.002, 20) * 0.14;
      return shards + sparkle + thud;
    }),
  },
  boss_die: {
    duration: 0.9,
    volume: 0.55,
    samples: render(0.9, (t, i) => {
      const blast = noise(i * 23) * envelope(t, 0.002, 4.2) * 0.4;
      const fall = saw(sweep(140, 28, t, 0.9)) * envelope(t, 0.004, 3.4) * 0.34;
      const sub = sine(46 * t) * envelope(t, 0.004, 4.4) * 0.3;
      const ring = sine(880 * t) * envelope(t, 0.01, 7) * 0.06;
      return blast + fall + sub + ring;
    }),
  },
  music_loop: {
    duration: MUSIC_DURATION,
    volume: 0.3,
    samples: fadeEdges(render(MUSIC_DURATION, musicSample), 0.012),
  },
};

export function toWav(samples, sampleRate = SAMPLE_RATE) {
  const dataLength = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataLength);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataLength, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.round(clampSample(samples[i]) * 32767);
    buffer.writeInt16LE(value, 44 + i * 2);
  }
  return buffer;
}
