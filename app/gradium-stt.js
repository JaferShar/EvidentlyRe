/**
 * Browser client for real-time Gradium Speech-to-Text (ASR) via the local /ws/gradium-stt proxy.
 * Captures microphone audio, downsamples to 24 kHz mono 16-bit PCM in 1920-sample (80 ms) frames,
 * streams binary frames over WebSocket, and surfaces live words + Semantic VAD turn boundaries.
 */

const TARGET_SAMPLE_RATE = 24000;
const FRAME_SAMPLES = 1920; // 80 ms at 24 kHz

const WORKLET_CODE = `
class Pcm24kProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / ${TARGET_SAMPLE_RATE};
    this.srcOffset = 0;
    this.outBuffer = new Int16Array(${FRAME_SAMPLES});
    this.outIndex = 0;
    this.rmsAccum = 0;
    this.rmsCount = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) return true;
    const channel = input[0];

    for (let i = 0; i < channel.length; i++) {
      this.rmsAccum += channel[i] * channel[i];
      this.rmsCount++;
    }

    let pos = this.srcOffset;
    while (pos < channel.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = channel[idx];
      const s1 = idx + 1 < channel.length ? channel[idx + 1] : s0;
      let sample = s0 + (s1 - s0) * frac;
      if (sample > 1) sample = 1;
      else if (sample < -1) sample = -1;

      this.outBuffer[this.outIndex++] = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);

      if (this.outIndex >= ${FRAME_SAMPLES}) {
        const rms = this.rmsCount > 0 ? Math.sqrt(this.rmsAccum / this.rmsCount) : 0;
        this.rmsAccum = 0;
        this.rmsCount = 0;

        const copy = new Int16Array(this.outBuffer);
        this.port.postMessage({ pcm: copy.buffer, rms }, [copy.buffer]);
        this.outIndex = 0;
      }
      pos += this.ratio;
    }

    this.srcOffset = pos - channel.length;
    return true;
  }
}
registerProcessor('pcm-24k-processor', Pcm24kProcessor);
`;

function appendToken(current, token) {
  const clean = String(token || '').trim();
  if (!clean) return current;
  if (!current) return clean;
  // Don't insert a space before standalone punctuation
  if (/^[.,!?;:)\]]/.test(clean)) {
    return current + clean;
  }
  return `${current} ${clean}`;
}

export class GradiumSTTClient {
  constructor() {
    this.ws = null;
    this.stream = null;
    this.ownsStream = false;
    this.audioCtx = null;
    this.sourceNode = null;
    this.workletNode = null;
    this.scriptNode = null;
    this.muteGain = null;
    this.workletUrl = null;

    this.active = false;
    this.stopping = false;
    this.currentText = '';
    this.highInactivityStreak = 0;
    this.lastWordMs = 0;
    this.turnRmsSum = 0;
    this.turnRmsCount = 0;
    this.turnPeakRms = 0;
    this.recentRmsWindow = [];
    this.callbacks = {};
  }

  async start(options = {}) {
    if (this.active) await this.stop();

    this.callbacks = options;
    this.active = true;
    this.stopping = false;
    this.currentText = '';
    this.highInactivityStreak = 0;
    this.lastWordMs = 0;
    this.turnRmsSum = 0;
    this.turnRmsCount = 0;
    this.turnPeakRms = 0;
    this.recentRmsWindow = [];

    const language = options.language || 'en,de';
    const region = options.region || 'eu';

    // 1. Obtain microphone stream (or reuse provided stream)
    if (options.stream) {
      this.stream = options.stream;
      this.ownsStream = false;
    } else {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      this.ownsStream = true;
    }

    // 2. Open WebSocket to our local proxy -> Gradium ASR
    const proxyOrigin = await resolveGradiumProxyOrigin();
    const wsBase = proxyOrigin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    const wsUrl = `${wsBase}/ws/gradium-stt?language=${encodeURIComponent(language)}&region=${encodeURIComponent(region)}`;

    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      let settled = false;
      const fail = (msg) => {
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        }
      };

      ws.onopen = () => {
        // Wait for server 'ready' event or proceed immediately if open
      };

      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          if (!settled) {
            settled = true;
            resolve(msg);
          }
          this.callbacks.onReady?.(msg);
          return;
        }

        if (msg.type === 'error') {
          const message = msg.message || 'Gradium STT error';
          fail(message);
          this.callbacks.onError?.(message);
          return;
        }

        if (msg.type === 'text') {
          this.highInactivityStreak = 0;
          this.lastWordMs = Date.now();
          // Seed turn RMS from recent ~800ms window when a new turn begins
          if (!this.currentText && this.recentRmsWindow.length > 0) {
            for (const r of this.recentRmsWindow) {
              this.turnRmsSum += r;
              this.turnRmsCount += 1;
              if (r > this.turnPeakRms) this.turnPeakRms = r;
            }
          }
          this.currentText = appendToken(this.currentText, msg.text);
          this.callbacks.onWord?.(msg.text, msg.start_s);
          this.callbacks.onInterim?.(this.currentText);
          return;
        }

        if (msg.type === 'step' && Array.isArray(msg.vad)) {
          const vad1s = msg.vad.find((v) => v.horizon_s === 1.0) || msg.vad[1] || msg.vad[0];
          const vad2s = msg.vad.find((v) => v.horizon_s === 2.0) || msg.vad[2] || vad1s;
          const inactivity1s = vad1s ? vad1s.inactivity_prob : 0;
          const inactivity2s = vad2s ? vad2s.inactivity_prob : 0;

          this.callbacks.onVad?.({
            inactivity1s,
            inactivity2s,
            speakingProb: Math.max(0, Math.min(1, 1 - inactivity1s)),
            totalDurationS: msg.total_duration_s || 0,
          });

          // Commit finalized utterance when Semantic VAD indicates end of turn
          if (this.currentText.trim()) {
            const endsWithPunct = /[.!?]$/.test(this.currentText.trim());
            const threshold = endsWithPunct ? 0.78 : 0.88;
            if (inactivity1s >= threshold) {
              this.highInactivityStreak += 1;
            } else {
              this.highInactivityStreak = 0;
            }

            const silentMs = this.lastWordMs ? Date.now() - this.lastWordMs : 0;
            if (this.highInactivityStreak >= 5 || (silentMs > 1600 && inactivity1s >= 0.75)) {
              this._flushCurrentTurn();
            }
          }
          return;
        }

        if (msg.type === 'end_of_stream' || msg.type === 'upstream_closed') {
          this._flushCurrentTurn();
          if (this.stopping) {
            this._cleanup();
          }
        }
      };

      ws.onerror = () => {
        const message = 'Could not connect to Gradium STT proxy (/ws/gradium-stt).';
        fail(message);
        this.callbacks.onError?.(message);
      };

      ws.onclose = () => {
        this._flushCurrentTurn();
        if (!settled) {
          fail('Gradium STT WebSocket closed before ready.');
        }
        const wasActive = this.active;
        this._cleanup();
        if (wasActive) this.callbacks.onClose?.();
      };
    });

    // 3. Start Web Audio PCM capture & 24 kHz resampling
    await this._startAudioPipeline();
  }

  _flushCurrentTurn() {
    const finalized = this.currentText.trim();
    if (!finalized) return;
    const avgRms = this.turnRmsCount > 0 ? this.turnRmsSum / this.turnRmsCount : 0;
    const peakRms = this.turnPeakRms;
    this.currentText = '';
    this.highInactivityStreak = 0;
    this.turnRmsSum = 0;
    this.turnRmsCount = 0;
    this.turnPeakRms = 0;
    this.callbacks.onInterim?.('');
    this.callbacks.onTurnFinal?.(finalized, { avgRms, peakRms });
  }

  _recordFrameMetrics(pcmBuffer, rms) {
    this.recentRmsWindow.push(rms);
    if (this.recentRmsWindow.length > 10) this.recentRmsWindow.shift();
    if (this.currentText) {
      this.turnRmsSum += rms;
      this.turnRmsCount += 1;
      if (rms > this.turnPeakRms) this.turnPeakRms = rms;
    }
    this.callbacks.onLevel?.(Math.min(1, rms * 6), rms);
    if (this.callbacks.onPcmFrame) {
      this.callbacks.onPcmFrame(new Int16Array(pcmBuffer.slice(0)));
    }
  }

  async _startAudioPipeline() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }

    this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);
    this.muteGain = this.audioCtx.createGain();
    this.muteGain.gain.value = 0;

    if (this.audioCtx.audioWorklet) {
      const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
      this.workletUrl = URL.createObjectURL(blob);
      await this.audioCtx.audioWorklet.addModule(this.workletUrl);

      this.workletNode = new AudioWorkletNode(this.audioCtx, 'pcm-24k-processor');
      this.workletNode.port.onmessage = (ev) => {
        if (!this.active || this.stopping) return;
        const { pcm, rms } = ev.data;
        this._recordFrameMetrics(pcm, rms);
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(pcm);
        }
      };

      this.sourceNode.connect(this.workletNode);
      this.workletNode.connect(this.muteGain);
      this.muteGain.connect(this.audioCtx.destination);
    } else {
      // Fallback for older browsers without AudioWorklet
      const ratio = this.audioCtx.sampleRate / TARGET_SAMPLE_RATE;
      let srcOffset = 0;
      const outBuf = new Int16Array(FRAME_SAMPLES);
      let outIdx = 0;

      this.scriptNode = this.audioCtx.createScriptProcessor(4096, 1, 1);
      this.scriptNode.onaudioprocess = (ev) => {
        if (!this.active || this.stopping) return;
        const input = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
        const rms = Math.sqrt(sumSq / input.length);
        let sentFrame = false;

        let pos = srcOffset;
        while (pos < input.length) {
          const idx = Math.floor(pos);
          const frac = pos - idx;
          const s0 = input[idx];
          const s1 = idx + 1 < input.length ? input[idx + 1] : s0;
          const s = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
          outBuf[outIdx++] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
          if (outIdx >= FRAME_SAMPLES) {
            const copy = new Int16Array(outBuf).buffer;
            this._recordFrameMetrics(copy, rms);
            sentFrame = true;
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
              this.ws.send(copy);
            }
            outIdx = 0;
          }
          pos += ratio;
        }
        if (!sentFrame) this.callbacks.onLevel?.(Math.min(1, rms * 6), rms);
        srcOffset = pos - input.length;
      };

      this.sourceNode.connect(this.scriptNode);
      this.scriptNode.connect(this.muteGain);
      this.muteGain.connect(this.audioCtx.destination);
    }
  }

  async stop() {
    if (!this.active && !this.ws) return;
    this.stopping = true;

    // Stop capturing new mic samples immediately
    this._stopAudioNodes();

    // Send brief trailing silence + end_of_stream so Gradium flushes final words
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        const trailingSilence = new Int16Array(FRAME_SAMPLES * 4); // ~320 ms
        this.ws.send(trailingSilence.buffer);
        this.ws.send(JSON.stringify({ type: 'end_of_stream' }));
      } catch {
        // ignore
      }
      // Give Gradium up to 800 ms to deliver trailing text before forcing close
      await new Promise((r) => setTimeout(r, 800));
    }

    this._flushCurrentTurn();
    this._cleanup();
  }

  _stopAudioNodes() {
    try {
      this.workletNode?.disconnect();
      this.scriptNode?.disconnect();
      this.sourceNode?.disconnect();
      this.muteGain?.disconnect();
    } catch {
      // ignore
    }
    this.workletNode = null;
    this.scriptNode = null;
    this.sourceNode = null;
    this.muteGain = null;

    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }

    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }

    if (this.ownsStream && this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
    }
    this.stream = null;
    this.ownsStream = false;
  }

  _cleanup() {
    this.active = false;
    this.stopping = false;
    this._stopAudioNodes();
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
          sock.close();
        }
      } catch {
        // ignore
      }
    }
  }
}

let cachedProxyOrigin = null;

async function probeOrigin(origin) {
  try {
    const res = await fetch(`${origin}/api/gradium/status`, { cache: 'no-store' });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const data = await res.json();
    return { origin, data };
  } catch {
    return null;
  }
}

export async function resolveGradiumProxyOrigin() {
  if (cachedProxyOrigin) return cachedProxyOrigin;
  const host = window.location.hostname || 'localhost';
  const candidates = [window.location.origin];
  const fallback = `http://${host}:8081`;
  if (!candidates.includes(fallback)) candidates.push(fallback);
  if (host !== 'localhost') candidates.push('http://localhost:8081');

  for (const origin of candidates) {
    const hit = await probeOrigin(origin);
    if (hit && hit.data && typeof hit.data.configured === 'boolean') {
      cachedProxyOrigin = origin;
      return origin;
    }
  }
  return `http://${host}:8081`;
}

export async function checkGradiumAvailability() {
  const host = window.location.hostname || 'localhost';
  const candidates = [window.location.origin];
  const fallback = `http://${host}:8081`;
  if (!candidates.includes(fallback)) candidates.push(fallback);
  if (host !== 'localhost') candidates.push('http://localhost:8081');

  for (const origin of candidates) {
    const hit = await probeOrigin(origin);
    if (hit && hit.data && typeof hit.data.configured === 'boolean') {
      cachedProxyOrigin = origin;
      return { ...hit.data, origin };
    }
  }
  return { ok: false, configured: false };
}
