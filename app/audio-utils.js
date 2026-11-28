/**
 * Client-side WAV encoding & AudioBlob conversion utilities for Gemini acoustic grounding
 * and localStorage Appraiser voice anchor persistence.
 */

function bytesToBase64(uint8) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < uint8.length; i += chunkSize) {
    const slice = uint8.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Downsample Int16Array mono PCM from srcRate to targetRate and encode as a RIFF WAVE (16-bit PCM).
 */
export function encodeInt16ChunksToWavBase64(chunks, srcRate = 24000, targetRate = 16000) {
  let totalSrcSamples = 0;
  for (const c of chunks) totalSrcSamples += c.length;
  if (totalSrcSamples === 0) return null;

  const merged = new Int16Array(totalSrcSamples);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  let samples = merged;
  let outRate = srcRate;

  if (targetRate && targetRate < srcRate) {
    const ratio = srcRate / targetRate;
    const outLen = Math.max(1, Math.floor(totalSrcSamples / ratio));
    const down = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = merged[idx];
      const s1 = idx + 1 < totalSrcSamples ? merged[idx + 1] : s0;
      down[i] = Math.round(s0 + (s1 - s0) * frac);
    }
    samples = down;
    outRate = targetRate;
  }

  return int16PcmToWavBase64(samples, outRate);
}

export function int16PcmToWavBase64(samples, sampleRate = 16000) {
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < samples.length; i++, pos += 2) {
    view.setInt16(pos, samples[i], true);
  }

  return {
    base64: bytesToBase64(new Uint8Array(buffer)),
    mimeType: 'audio/wav',
    durationSec: Number((samples.length / sampleRate).toFixed(2)),
    byteSize: buffer.byteLength,
  };
}

/**
 * Decode a MediaRecorder Blob (e.g. audio/webm) and re-encode as compact 16 kHz mono WAV base64
 * so Gemini Interactions API accepts it universally across all browsers.
 */
export async function audioBlobToWavBase64(blob, targetRate = 16000) {
  if (!blob || blob.size === 0) return null;
  const arrayBuf = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuf);
    const channelData = decoded.getChannelData(0);
    const srcRate = decoded.sampleRate;
    const ratio = srcRate / targetRate;
    const outLen = Math.max(1, Math.floor(channelData.length / ratio));
    const pcm = new Int16Array(outLen);

    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = channelData[idx] || 0;
      const s1 = idx + 1 < channelData.length ? channelData[idx + 1] : s0;
      const s = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
      pcm[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
    }
    return int16PcmToWavBase64(pcm, targetRate);
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Compute mean RMS from an array of Int16 PCM chunks (0.0 to 1.0).
 */
export function computeChunksRms(chunks) {
  let sumSq = 0;
  let count = 0;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      const n = c[i] / 32768;
      sumSq += n * n;
      count++;
    }
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}
