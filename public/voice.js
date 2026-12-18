(() => {
  const TARGET_SAMPLE_RATE = 16000;
  const FRAME_SAMPLES = 1600; // 100 ms at 16 kHz
  const VAD_RMS_THRESHOLD = 0.008;
  const VAD_HANGOVER_MS = 300;
  const BIAS = 0x84;
  const CLIP = 32635;

  // Build 256-entry G.711 u-law decode lookup table
  const ULAW_DECODE_TABLE = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const val = ~i & 0xff;
    const sign = val & 0x80;
    const exponent = (val >> 4) & 0x07;
    const mantissa = val & 0x0f;
    let sample = ((mantissa << 3) + BIAS) << exponent;
    sample -= BIAS;
    if (sign !== 0) sample = -sample;
    ULAW_DECODE_TABLE[i] = sample / 32768;
  }

  function linearToMuLawSample(sample) {
    let clamped = Math.max(-1, Math.min(1, sample));
    let pcm = Math.round(clamped * 32767);
    let sign = 0;
    if (pcm < 0) {
      pcm = -pcm;
      sign = 0x80;
    }
    if (pcm > CLIP) pcm = CLIP;
    pcm += BIAS;

    let exponent = 7;
    for (let expMask = 0x4000; (pcm & expMask) === 0 && exponent > 0; expMask >>= 1) {
      exponent -= 1;
    }
    const mantissa = (pcm >> (exponent + 3)) & 0x0f;
    return ~(sign | (exponent << 4) | mantissa) & 0xff;
  }

  function encodeMuLaw(float32Array) {
    const out = new Uint8Array(float32Array.length);
    for (let i = 0; i < float32Array.length; i += 1) {
      out[i] = linearToMuLawSample(float32Array[i]);
    }
    return out;
  }

  function decodeMuLaw(uint8Array) {
    const out = new Float32Array(uint8Array.length);
    for (let i = 0; i < uint8Array.length; i += 1) {
      out[i] = ULAW_DECODE_TABLE[uint8Array[i]];
    }
    return out;
  }

  function toUint8Array(rawAudio) {
    if (!rawAudio) return null;
    if (rawAudio instanceof Uint8Array) return rawAudio;
    if (rawAudio instanceof ArrayBuffer) return new Uint8Array(rawAudio);
    if (ArrayBuffer.isView(rawAudio)) {
      return new Uint8Array(rawAudio.buffer, rawAudio.byteOffset, rawAudio.byteLength);
    }
    if (Array.isArray(rawAudio.data)) {
      return new Uint8Array(rawAudio.data);
    }
    return null;
  }

  let captureCtx = null;
  let mediaStream = null;
  let sourceNode = null;
  let processorNode = null;
  let silentGainNode = null;

  let playbackCtx = null;
  let masterGainNode = null;
  const peerNextPlayTime = new Map();

  let muted = false;
  let deafened = false;
  let speaking = false;
  let lastSpeechAt = 0;
  let resamplePos = 0;
  let pendingSamples = [];
  let onChunkCb = null;
  let onSpeakingCb = null;

  function ensurePlaybackContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!playbackCtx) {
      playbackCtx = new AudioContextClass();
      masterGainNode = playbackCtx.createGain();
      masterGainNode.gain.value = deafened ? 0 : 1;
      masterGainNode.connect(playbackCtx.destination);
    }
    if (playbackCtx.state === 'suspended') {
      playbackCtx.resume().catch(() => {});
    }
    return playbackCtx;
  }

  function setSpeakingState(next) {
    if (speaking !== next) {
      speaking = next;
      onSpeakingCb?.(next);
    }
  }

  function processInputBuffer(inputData, inputSampleRate) {
    const step = inputSampleRate / TARGET_SAMPLE_RATE;

    while (resamplePos < inputData.length) {
      const idx = Math.floor(resamplePos);
      const frac = resamplePos - idx;
      const s0 = inputData[idx];
      const s1 = idx + 1 < inputData.length ? inputData[idx + 1] : s0;
      pendingSamples.push(s0 + (s1 - s0) * frac);
      resamplePos += step;
    }
    resamplePos -= inputData.length;

    while (pendingSamples.length >= FRAME_SAMPLES) {
      const frame = new Float32Array(pendingSamples.splice(0, FRAME_SAMPLES));
      if (muted) {
        setSpeakingState(false);
        continue;
      }

      let sumSq = 0;
      for (let i = 0; i < frame.length; i += 1) {
        sumSq += frame[i] * frame[i];
      }
      const rms = Math.sqrt(sumSq / frame.length);
      const now = Date.now();

      if (rms >= VAD_RMS_THRESHOLD) {
        lastSpeechAt = now;
        setSpeakingState(true);
        onChunkCb?.(encodeMuLaw(frame));
      } else if (now - lastSpeechAt <= VAD_HANGOVER_MS) {
        setSpeakingState(true);
        onChunkCb?.(encodeMuLaw(frame));
      } else {
        setSpeakingState(false);
      }
    }
  }

  async function startCapture({ onChunk, onSpeaking } = {}) {
    stopCapture();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microfone não suportado neste dispositivo.');
    }

    onChunkCb = onChunk || null;
    onSpeakingCb = onSpeaking || null;
    pendingSamples = [];
    resamplePos = 0;
    lastSpeechAt = 0;

    ensurePlaybackContext();

    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      video: false,
    });

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    captureCtx = new AudioContextClass();
    if (captureCtx.state === 'suspended') {
      await captureCtx.resume();
    }

    sourceNode = captureCtx.createMediaStreamSource(mediaStream);
    processorNode = captureCtx.createScriptProcessor(4096, 1, 1);
    silentGainNode = captureCtx.createGain();
    silentGainNode.gain.value = 0;

    processorNode.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      processInputBuffer(input, captureCtx.sampleRate);
    };

    sourceNode.connect(processorNode);
    processorNode.connect(silentGainNode);
    silentGainNode.connect(captureCtx.destination);
  }

  function playChunk(peerId, rawAudio, sampleRate = TARGET_SAMPLE_RATE) {
    if (deafened) return;
    const bytes = toUint8Array(rawAudio);
    if (!bytes || bytes.length === 0) return;

    const ctx = ensurePlaybackContext();
    if (!ctx || !masterGainNode) return;

    const floatData = decodeMuLaw(bytes);
    const buffer = ctx.createBuffer(1, floatData.length, sampleRate);
    buffer.copyToChannel(floatData, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(masterGainNode);

    const now = ctx.currentTime;
    let nextTime = peerNextPlayTime.get(peerId) || 0;
    if (nextTime < now + 0.02 || nextTime > now + 0.35) {
      nextTime = now + 0.06;
    }

    src.start(nextTime);
    peerNextPlayTime.set(peerId, nextTime + buffer.duration);
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (muted) {
      setSpeakingState(false);
    }
  }

  function setDeafened(nextDeafened) {
    deafened = Boolean(nextDeafened);
    if (masterGainNode && playbackCtx) {
      masterGainNode.gain.setValueAtTime(deafened ? 0 : 1, playbackCtx.currentTime);
    }
  }

  function stopCapture() {
    setSpeakingState(false);
    onChunkCb = null;
    onSpeakingCb = null;
    pendingSamples = [];
    resamplePos = 0;

    if (processorNode) {
      try {
        processorNode.disconnect();
      } catch {
        // ignore
      }
      processorNode.onaudioprocess = null;
      processorNode = null;
    }
    if (silentGainNode) {
      try {
        silentGainNode.disconnect();
      } catch {
        // ignore
      }
      silentGainNode = null;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {
        // ignore
      }
      sourceNode = null;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        track.stop();
      }
      mediaStream = null;
    }
    if (captureCtx) {
      captureCtx.close().catch(() => {});
      captureCtx = null;
    }
  }

  function stopAll() {
    stopCapture();
    peerNextPlayTime.clear();
    if (playbackCtx) {
      playbackCtx.close().catch(() => {});
      playbackCtx = null;
      masterGainNode = null;
    }
  }

  window.VitoVoice = {
    encodeMuLaw,
    decodeMuLaw,
    startCapture,
    playChunk,
    setMuted,
    setDeafened,
    stopCapture,
    stopAll,
  };
})();
