/**
 * Trình ghi âm trình duyệt chuẩn Web Audio API → WAV 16kHz Mono 16-bit PCM
 * Có sẵn tự động phát hiện im lặng (Auto-stop VAD) + preroll giữ âm đầu câu,
 * phục vụ gửi trực tiếp về Edge Voice Server (Sherpa-ONNX Zipformer VI) mà không qua Google API.
 */

export interface EdgeAudioCaptureResult {
  wavBlob: Blob | null;
  reason: 'speech' | 'manual' | 'no-speech' | 'cancelled';
  durationMs: number;
}

export interface EdgeAudioRecorderOptions {
  /** Thời gian im lặng (ms) sau khi nói xong để tự chốt câu */
  maxSilenceMs?: number;
  /** Thời gian chờ tối đa (ms) nếu người dùng chưa bắt đầu nói */
  noSpeechTimeoutMs?: number;
  /** Thời lượng tối đa (ms) cho một câu lệnh */
  maxDurationMs?: number;
  /** Bộ đệm giữ trước khi phát hiện tiếng nói (ms) */
  prerollMs?: number;
  onSpeechDetected?: () => void;
}

export interface EdgeAudioRecorderHandle {
  /** Dừng ghi và trả về đoạn đã thu (nếu có) */
  stopAndSubmit: () => void;
  /** Hủy bỏ hoàn toàn, không gửi */
  cancel: () => void;
  /** Promise hoàn tất khi có WAV hoặc timeout/cancel */
  result: Promise<EdgeAudioCaptureResult>;
}

const TARGET_SAMPLE_RATE = 16000;

function downsampleTo16kInt16(chunks: Float32Array[], inputSampleRate: number): Int16Array {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  if (totalLen === 0) return new Int16Array(0);

  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(totalLen);
    for (let i = 0; i < totalLen; i++) {
      const s = Math.max(-1, Math.min(1, merged[i]));
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return out;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(totalLen / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(totalLen, Math.floor((i + 1) * ratio));
    let sum = 0;
    const count = Math.max(1, end - start);
    for (let j = start; j < end; j++) {
      sum += merged[j];
    }
    const sample = Math.max(-1, Math.min(1, sum / count));
    out[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return out;
}

function encodeWav16k(pcm: Int16Array): Blob {
  const dataSize = pcm.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < pcm.length; i++, pos += 2) {
    view.setInt16(pos, pcm[i], true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function computeRms(buf: Float32Array): number {
  if (buf.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    sum += buf[i] * buf[i];
  }
  return Math.sqrt(sum / buf.length);
}

/**
 * Bắt đầu ghi âm từ micro trình duyệt, tự động chốt khi người dùng ngừng nói.
 */
export async function startEdgeAudioCapture(
  options: EdgeAudioRecorderOptions = {},
): Promise<EdgeAudioRecorderHandle> {
  if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('NOT_SUPPORTED');
  }

  const maxSilenceMs = options.maxSilenceMs ?? 750;
  const noSpeechTimeoutMs = options.noSpeechTimeoutMs ?? 5500;
  const maxDurationMs = options.maxDurationMs ?? 10000;
  const prerollMs = options.prerollMs ?? 800;

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
  const audioCtx: AudioContext = new AudioCtx();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  const source = audioCtx.createMediaStreamSource(stream);
  // 2048 mẫu (~42.6ms @ 48kHz) giúp phát hiện âm tiết đầu câu nhạy gấp đôi so với 4096
  const processor = audioCtx.createScriptProcessor(2048, 1, 1);
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;

  const inputSampleRate = audioCtx.sampleRate || 48000;
  const chunkDurationMs = (2048 / inputSampleRate) * 1000;
  const maxPrerollChunks = Math.max(2, Math.ceil(prerollMs / chunkDurationMs));

  const prerollChunks: Float32Array[] = [];
  const speechChunks: Float32Array[] = [];
  let calibrationRmsSum = 0;
  let calibrationCount = 0;
  let speechThreshold = 0.011;
  let hasSpeech = false;
  let speechMs = 0;
  let silenceMs = 0;
  let totalElapsedMs = 0;
  let settled = false;

  let resolveResult!: (res: EdgeAudioCaptureResult) => void;
  const result = new Promise<EdgeAudioCaptureResult>((resolve) => {
    resolveResult = resolve;
  });

  const cleanup = () => {
    try {
      processor.onaudioprocess = null;
      source.disconnect();
      processor.disconnect();
      silentGain.disconnect();
    } catch {}
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {}
    try {
      void audioCtx.close();
    } catch {}
  };

  const finish = (reason: EdgeAudioCaptureResult['reason']) => {
    if (settled) return;
    settled = true;
    cleanup();

    if (reason === 'cancelled') {
      resolveResult({ wavBlob: null, reason, durationMs: 0 });
      return;
    }

    const finalChunks = hasSpeech ? speechChunks : reason === 'manual' ? prerollChunks : [];
    if (finalChunks.length === 0 || (reason !== 'manual' && !hasSpeech)) {
      resolveResult({ wavBlob: null, reason: 'no-speech', durationMs: 0 });
      return;
    }

    const pcm = downsampleTo16kInt16(finalChunks, inputSampleRate);
    if (pcm.length < TARGET_SAMPLE_RATE * 0.15) {
      resolveResult({ wavBlob: null, reason: 'no-speech', durationMs: 0 });
      return;
    }
    const wavBlob = encodeWav16k(pcm);
    resolveResult({
      wavBlob,
      reason,
      durationMs: Math.round((pcm.length / TARGET_SAMPLE_RATE) * 1000),
    });
  };

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (settled) return;
    const input = event.inputBuffer.getChannelData(0);
    const copy = new Float32Array(input.length);
    copy.set(input);

    const rms = computeRms(copy);
    totalElapsedMs += chunkDurationMs;

    // Hiệu chỉnh sàn nhiễu phòng nhẹ chỉ trên khung thật sự yên tĩnh (< 0.015)
    // để âm tiết "bật"/"tắt" nói nhẹ đầu câu không bị hiểu nhầm là tiếng ồn nền
    if (!hasSpeech && calibrationCount < 3 && rms < 0.015) {
      calibrationRmsSum += rms;
      calibrationCount += 1;
      const noiseFloor = calibrationRmsSum / calibrationCount;
      speechThreshold = Math.min(0.032, Math.max(0.009, noiseFloor * 1.9));
    }

    if (!hasSpeech) {
      prerollChunks.push(copy);
      if (prerollChunks.length > maxPrerollChunks) {
        prerollChunks.shift();
      }
      if (rms >= speechThreshold) {
        hasSpeech = true;
        speechChunks.push(...prerollChunks);
        prerollChunks.length = 0;
        speechMs = chunkDurationMs;
        silenceMs = 0;
        options.onSpeechDetected?.();
      } else if (totalElapsedMs >= noSpeechTimeoutMs) {
        finish('no-speech');
      }
    } else {
      speechChunks.push(copy);
      speechMs += chunkDurationMs;
      if (rms >= speechThreshold * 0.75) {
        silenceMs = 0;
      } else {
        silenceMs += chunkDurationMs;
      }
      if (silenceMs >= maxSilenceMs && speechMs >= 250) {
        finish('speech');
      } else if (speechMs >= maxDurationMs) {
        finish('speech');
      }
    }
  };

  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(audioCtx.destination);

  return {
    stopAndSubmit: () => finish('manual'),
    cancel: () => finish('cancelled'),
    result,
  };
}
