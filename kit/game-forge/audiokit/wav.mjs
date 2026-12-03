// audiokit/wav.mjs — 零依赖 WAV 解析（只做 PCM）：8/16/24/32-bit、单/双声道、时长/峰值/RMS。
// 非 PCM（如 IEEE float）会明确报错：请先用外部工具（ffmpeg/sox）转成 PCM WAV。
import { AudiokitError, fail } from './errors.mjs';

export const WAV_PCM_FORMAT = 1;
export const WAV_EXTENSIBLE_FORMAT = 0xfffe;
export const WAV_BITS = [8, 16, 24, 32];

function asBytes(input) {
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return fail('parseWav: 需要 Buffer / Uint8Array / ArrayBuffer', 'WAV_INPUT');
}

function readAscii(bytes, offset, length) {
  let text = '';
  for (let i = 0; i < length; i += 1) text += String.fromCharCode(bytes[offset + i]);
  return text;
}

function toView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** 只看头 12 字节判断是不是 RIFF/WAVE（不解析内容，不抛错）。 */
export function isWav(input) {
  try {
    const bytes = asBytes(input);
    return bytes.length >= 12 && readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WAVE';
  } catch (error) {
    return false;
  }
}

function parseFmt(view, bytes, body, size) {
  if (size < 16) fail('WAV fmt 块长度 ' + size + ' < 16，文件损坏', 'WAV_FMT');
  let audioFormat = view.getUint16(body, true);
  const channels = view.getUint16(body + 2, true);
  const sampleRate = view.getUint32(body + 4, true);
  const byteRate = view.getUint32(body + 8, true);
  const blockAlign = view.getUint16(body + 12, true);
  const bitsPerSample = view.getUint16(body + 14, true);
  if (audioFormat === WAV_EXTENSIBLE_FORMAT) {
    if (size < 40) fail('WAVE_FORMAT_EXTENSIBLE 但 fmt 块不足 40 字节', 'WAV_FMT');
    // wSubFormat GUID 的前 2 字节就是真正的 format code（1=PCM）
    audioFormat = view.getUint16(body + 24, true);
  }
  if (audioFormat !== WAV_PCM_FORMAT) {
    fail(
      '只支持 PCM WAV（当前 audioFormat=' + audioFormat + '）。float/WMA/ADPCM 请先用 ffmpeg 转 PCM16：' +
        'ffmpeg -i in.wav -c:a pcm_s16le out.wav',
      'WAV_FORMAT_UNSUPPORTED'
    );
  }
  if (channels !== 1 && channels !== 2) {
    fail('只支持单声道/双声道 WAV（当前 ' + channels + ' 声道）', 'WAV_CHANNELS');
  }
  if (!WAV_BITS.includes(bitsPerSample)) {
    fail('只支持 8/16/24/32 bit PCM（当前 ' + bitsPerSample + ' bit）', 'WAV_BITS');
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) fail('WAV 采样率非法：' + sampleRate, 'WAV_RATE');
  const expectedAlign = channels * (bitsPerSample / 8);
  if (blockAlign !== expectedAlign) {
    fail('WAV blockAlign 非法：' + blockAlign + '（期望 ' + expectedAlign + '）', 'WAV_FMT');
  }
  return { audioFormat, channels, sampleRate, byteRate, blockAlign, bitsPerSample };
}

function readSample(bytes, view, offset, bits) {
  if (bits === 8) return (bytes[offset] - 128) / 128;
  if (bits === 16) return view.getInt16(offset, true) / 32768;
  if (bits === 24) {
    const value = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
    const signed = value & 0x800000 ? value - 0x1000000 : value;
    return signed / 8388608;
  }
  return view.getInt32(offset, true) / 2147483648;
}

function analyzePcm(bytes, view, dataStart, dataSize, fmt) {
  const { channels, bitsPerSample, blockAlign } = fmt;
  const frames = Math.floor(dataSize / blockAlign);
  const total = frames * channels;
  let peak = 0;
  let sumSquares = 0;
  const channelPeak = new Array(channels).fill(0);
  const channelSquares = new Array(channels).fill(0);
  const bytesPerSample = bitsPerSample / 8;
  for (let frame = 0; frame < frames; frame += 1) {
    const base = dataStart + frame * blockAlign;
    for (let channel = 0; channel < channels; channel += 1) {
      const value = readSample(bytes, view, base + channel * bytesPerSample, bitsPerSample);
      const abs = Math.abs(value);
      if (abs > peak) peak = abs;
      if (abs > channelPeak[channel]) channelPeak[channel] = abs;
      const square = value * value;
      sumSquares += square;
      channelSquares[channel] += square;
    }
  }
  return {
    frames,
    duration: fmt.sampleRate > 0 ? frames / fmt.sampleRate : 0,
    peak,
    rms: total > 0 ? Math.sqrt(sumSquares / total) : 0,
    channelPeak,
    channelRms: channelSquares.map((sum) => (frames > 0 ? Math.sqrt(sum / frames) : 0)),
    dataSize,
    remainder: dataSize - frames * blockAlign,
  };
}

/**
 * 解析 PCM WAV。
 * @param {Buffer|Uint8Array|ArrayBuffer} input
 * @returns {{format:string,audioFormat:number,channels:number,sampleRate:number,bitsPerSample:number,
 *   byteRate:number,blockAlign:number,frames:number,duration:number,peak:number,rms:number,
 *   channelPeak:number[],channelRms:number[],dataSize:number,remainder:number}}
 */
export function parseWav(input) {
  const bytes = asBytes(input);
  const view = toView(bytes);
  if (bytes.length < 12) fail('WAV 太短（' + bytes.length + ' 字节），不是有效 RIFF/WAVE', 'WAV_HEADER');
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') {
    fail('不是 RIFF/WAVE 文件（WAV 头校验失败）', 'WAV_HEADER');
  }
  let fmt = null;
  let dataStart = -1;
  let dataSize = 0;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (size > bytes.length - body) {
      fail('WAV 块 "' + id + '" 声明 ' + size + ' 字节但文件只剩 ' + (bytes.length - body) + ' 字节（文件截断）', 'WAV_TRUNCATED');
    }
    if (id === 'fmt ') fmt = parseFmt(view, bytes, body, size);
    else if (id === 'data') {
      dataStart = body;
      dataSize = size;
    }
    offset = body + size + (size % 2);
  }
  if (!fmt) fail('WAV 缺少 fmt 块', 'WAV_FMT_MISSING');
  if (dataStart < 0) fail('WAV 缺少 data 块', 'WAV_DATA_MISSING');
  const stats = analyzePcm(bytes, view, dataStart, dataSize, fmt);
  return {
    format: 'wav',
    audioFormat: fmt.audioFormat,
    channels: fmt.channels,
    sampleRate: fmt.sampleRate,
    bitsPerSample: fmt.bitsPerSample,
    byteRate: fmt.byteRate,
    blockAlign: fmt.blockAlign,
    frames: stats.frames,
    duration: stats.duration,
    peak: stats.peak,
    rms: stats.rms,
    channelPeak: stats.channelPeak,
    channelRms: stats.channelRms,
    dataSize: stats.dataSize,
    remainder: stats.remainder,
  };
}

export { AudiokitError };
