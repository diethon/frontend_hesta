import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  Loader2,
  Lock,
  Mic,
  RotateCcw,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { useAppSelector } from '../../store/hooks';
import { selectCurrentHomeId, selectCurrentUser } from '../../store/selectors';
import {
  processVoiceCommand,
  processVoiceAudio,
  checkVoiceServiceHealth,
  getTtsAudioUrl,
  getVoiceSuggestions,
  VOICE_SERVICE_URL,
  VOICE_STT_MODE,
} from '../../services/voiceApi';
import type { VoiceCommandResponse, SubCommandResult } from '../../services/voiceApi';
import { startEdgeAudioCapture, type EdgeAudioRecorderHandle } from '../../services/webAudioRecorder';

/* ── Trạng thái voice ── */
type VoiceState = 'idle' | 'preparing' | 'listening' | 'processing' | 'success' | 'error';

/* ── Kiểm tra trình duyệt hỗ trợ Web Speech API ── */
// Guarded so importing this module outside a browser (Node tests) does not throw.
const SpeechRecognition = typeof window === 'undefined' ? undefined :
  (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

/* ── Kết quả hiển thị ── */
interface VoiceResult {
  success: boolean;
  message: string;
  transcript: string;
  errorCode?: string | null;
  status?: string | null;
  subCommands?: SubCommandResult[];
  audioPayload?: string | null;
}

/* ── 10ms Silent WAV data URI để mở khóa Autoplay Policy trên Chrome/Edge/Safari ── */
const SILENT_WAV_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

/* ── Chọn file âm thanh MP3 cục bộ dự phòng (phát được cả khi Voice Service trên Pi đang Offline!) ── */
function getLocalFallbackAudioUrl(errorCode?: string | null, message?: string): string | null {
  const code = (errorCode || '').toUpperCase();
  const msg = (message || '').toLowerCase();

  if (code === 'CONNECTION_ERROR' || msg.includes('không thể kết nối tới trợ lý') || msg.includes('failed to fetch')) {
    return '/audio/voice-offline.mp3';
  }
  if (code === 'INTENT_NOT_FOUND' || msg.includes('không hiểu') || msg.includes('chưa hiểu')) {
    return '/audio/voice-unknown.mp3';
  }
  if (code === 'ACCESS_DENIED' || code === 'UNAUTHORIZED' || msg.includes('không có quyền')) {
    return '/audio/voice-denied.mp3';
  }
  if (
    code === 'DEVICE_OFFLINE' ||
    code === 'GATEWAY_DISCONNECTED' ||
    code === 'TIMEOUT' ||
    msg.includes('ngoại tuyến') ||
    msg.includes('không phản hồi') ||
    msg.includes('chưa kết nối')
  ) {
    return '/audio/voice-device-offline.mp3';
  }
  if (code === 'SCENE_NOT_FOUND' || msg.includes('không tìm thấy')) {
    return '/audio/voice-not-found.mp3';
  }
  return null;
}

function polishVoiceTranscript(raw: string): string {
  if (!raw) return raw;
  let cleaned = raw.replace(/\s+/g, ' ').trim();
  // Lưu ý: KHÔNG dùng \b của JS vì JS \b chỉ nhận ASCII, sẽ cắt sai giữa ký tự có dấu tiếng Việt và chữ cái kế tiếp!
  // Luôn dùng Unicode boundary (?<![\p{L}\p{N}_]) và (?![\p{L}\p{N}_]) với cờ /giu.
  const B = '(?<![\\p{L}\\p{N}_])';
  const E = '(?![\\p{L}\\p{N}_])';
  const rules: Array<[RegExp, string]> = [
    [
      new RegExp(
        `${B}(bật|mở|chạy|kích\\s+hoạt|thực\\s+thi|áp\\s+dụng|chuyển\\s+sang|đổi\\s+sang|tắt|dừng|hủy|ngưng|thoát|đóng)((?:\\s+(?:dùm|giùm|hộ|giúp|cho|tôi|mình|anh|em|chị|cái))*)\\s+(?:kết\\s+bạn|kết\\s+bài|kịch\\s+bài|kích\\s+bài|kết\\s+bản|kích\\s+bản|kịch\\s+bảng|kết\\s+bảng|kích\\s+bảng|kịch\\s+bạn|kịch\\s+bãn|kịp\\s+bản)${E}`,
        'giu',
      ),
      '$1$2 kịch bản',
    ],
    [
      new RegExp(
        `${B}(có\\s+mấy|có\\s+những|có\\s+bao\\s+nhiêu|danh\\s+sách|liệt\\s+kê|xem\\s+các|các)\\s+(?:kết\\s+bạn|kết\\s+bài|kịch\\s+bài|kích\\s+bài|kết\\s+bản|kích\\s+bản|kịch\\s+bảng|kết\\s+bảng|kích\\s+bảng|kịch\\s+bạn|kịch\\s+bãn|kịp\\s+bản)${E}`,
        'giu',
      ),
      '$1 kịch bản',
    ],
    [new RegExp(`${B}(?:kịch\\s+bảng|kích\\s+bản|kết\\s+bảng|kích\\s+bảng|kịp\\s+bản|kịch\\s+bài|kích\\s+bài|kết\\s+bản|kịch\\s+bãn)${E}`, 'giu'), 'kịch bản'],
    [
      new RegExp(
        `${B}(?:tắc|bắt|đắt|bắc)\\s+(đèn|quạt|điều\\s+hòa|máy\\s+lạnh|tivi|ti\\s+vi|tv|rèm|cổng|máy\\s+bơm|kịch\\s+bản|tất\\s+cả|toàn\\s+bộ|cả\\s+nhà)${E}`,
        'giu',
      ),
      'tắt $1',
    ],
    [
      new RegExp(
        `${B}(phòng\\s+ngủ|phòng|đèn\\s+ngủ|đèn)\\s+(?:mắt\\s+tơ|mát\\s+tơ|mác\\s+tơ|ma\\s+tơ|mất\\s+tơ|mết\\s+tơ|mắc\\s+tơ|bác\\s+tơ|mặt\\s+tơ)${E}`,
        'giu',
      ),
      '$1 master',
    ],
    [new RegExp(`${B}cửa\\s+cuống${E}`, 'giu'), 'cửa cuốn'],
    [new RegExp(`${B}đèn\\s+(?:lét|lết|lép)${E}`, 'giu'), 'đèn LED'],
    [new RegExp(`${B}chế\\s+đồ${E}`, 'giu'), 'chế độ'],
  ];
  for (const [pat, repl] of rules) {
    cleaned = cleaned.replace(pat, repl);
  }
  return cleaned;
}

function formatVoiceNetworkError(err: any): string {
  const raw = String(err?.message || '').trim();
  const lower = raw.toLowerCase();
  if (
    !raw ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('aborted') ||
    lower.includes('timeout')
  ) {
    return 'Không thể kết nối tới trợ lý giọng nói. Vui lòng kiểm tra thiết bị trung tâm.';
  }
  if (raw.startsWith('Voice service error: 401') || raw.startsWith('Voice service error: 403')) {
    return 'Phiên đăng nhập đã hết hạn hoặc bạn không có quyền sử dụng trợ lý giọng nói.';
  }
  if (raw.startsWith('Voice service error: 502') || raw.startsWith('Voice service error: 503') || raw.startsWith('Voice service error: 504')) {
    return 'Trợ lý giọng nói đang tạm thời ngoại tuyến hoặc khởi động lại. Vui lòng thử lại sau giây lát.';
  }
  if (raw.startsWith('Voice service error: 500')) {
    return 'Trợ lý giọng nói gặp lỗi xử lý nội bộ. Vui lòng thử lại sau giây lát.';
  }
  return raw;
}

/* ── WaveformBars khi đang nghe ── */
const WaveformBars: React.FC = () => (
  <div className="voice-waveform flex items-center gap-[4px] h-7" aria-hidden="true">
    {[...Array(5)].map((_, i) => (
      <span
        key={i}
        className="voice-bar inline-block w-[3.5px] rounded-full bg-white shadow-sm"
        style={{
          animationDelay: `${i * 0.12}s`,
          height: '10px',
        }}
      />
    ))}
  </div>
);

const DEFAULT_QUICK_COMMANDS = [
  'Bật đèn phòng khách',
  'Bật kịch bản chào buổi sáng',
  'Đặt điều hòa 26 độ',
  'Nhà đang bật những thiết bị nào',
  'Ở nhà mình có những kịch bản nào',
  'Tắt tất cả đèn',
];

/* ══════════════════════════════════════════════════
   VoiceAssistantButton — nút microphone trên navbar
   ══════════════════════════════════════════════════ */
export const VoiceAssistantButton: React.FC = () => {
  const currentHomeId = useAppSelector(selectCurrentHomeId);
  const user = useAppSelector(selectCurrentUser);

  const [isOpen, setIsOpen] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [transcript, setTranscript] = useState('');
  const [result, setResult] = useState<VoiceResult | null>(null);
  const [serviceOnline, setServiceOnline] = useState<boolean | null>(null);
  const [quickCommands, setQuickCommands] = useState<string[]>(DEFAULT_QUICK_COMMANDS);
  const [history, setHistory] = useState<VoiceResult[]>([]);
  const [ttsEnabled, setTtsEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hesta_voice_tts') !== 'false';
    } catch {
      return true;
    }
  });
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);

  const recognitionRef = useRef<any>(null);
  const recorderRef = useRef<EdgeAudioRecorderHandle | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const autoCloseTimerRef = useRef<any>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const watchdogTimerRef = useRef<any>(null);
  const activeRequestIdRef = useRef<number>(0);

  /* ── Kích hoạt / Unlock Audio Player thực sự ngay trong user gesture (chống Chrome NotAllowedError) ── */
  const unlockAudioPlayer = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      if (!audioPlayerRef.current) {
        audioPlayerRef.current = new Audio();
      }
      const audio = audioPlayerRef.current;
      audio.volume = 1.0;
      // Phát 1 frame WAV câm 10ms ngay trong click handler để trình duyệt cấp quyền autoplay lâu dài
      if (audio.paused && !audio.dataset?.unlocked) {
        audio.muted = true;
        audio.src = SILENT_WAV_URI;
        const p = audio.play();
        if (p !== undefined) {
          p.then(() => {
            audio.pause();
            audio.currentTime = 0;
            audio.muted = false;
            if (audio.dataset) audio.dataset.unlocked = '1';
          }).catch(() => {
            audio.muted = false;
          });
        } else {
          audio.muted = false;
        }
      }
    } catch {}
  }, []);

  /* ── Dừng toàn bộ âm thanh (cả Audio stream và Web Speech) ── */
  const stopAllAudio = useCallback(() => {
    if (watchdogTimerRef.current) {
      clearTimeout(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
    if (audioPlayerRef.current) {
      try {
        audioPlayerRef.current.pause();
        audioPlayerRef.current.currentTime = 0;
      } catch {}
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    setIsSpeaking(false);
  }, []);

  /* ── Bật/tắt giọng đọc phản hồi ── */
  const toggleTts = useCallback(() => {
    unlockAudioPlayer();
    setTtsEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('hesta_voice_tts', String(next));
      } catch {}
      if (!next) {
        stopAllAudio();
      }
      return next;
    });
  }, [stopAllAudio, unlockAudioPlayer]);

  /* ── Fallback chỉ dùng Web Speech API NẾU máy có giọng tiếng Việt thực thụ ── */
  const fallbackLocalSpeech = useCallback((cleanMessage: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      const voices = window.speechSynthesis.getVoices();
      const viVoice =
        voices.find((v) => v.lang && v.lang.toLowerCase().replace('_', '-').startsWith('vi')) ||
        voices.find(
          (v) =>
            (v.name && v.name.toLowerCase().includes('vietnam')) ||
            (v.name && v.name.toLowerCase().includes('tiếng việt')),
        );

      // QUAN TRỌNG: Nếu Windows KHÔNG có gói giọng tiếng Việt cài sẵn, tuyệt đối KHÔNG cho đọc
      // để tránh việc Chrome lấy giọng tiếng Anh (Microsoft David) đọc tiếng Việt như "người Anh cố đọc"!
      if (!viVoice) {
        console.info('Hệ điều hành chưa cài giọng tiếng Việt cục bộ. Đã bỏ qua fallback tiếng Anh.');
        setIsSpeaking(false);
        return;
      }

      const utterance = new SpeechSynthesisUtterance(cleanMessage);
      utterance.voice = viVoice;
      utterance.lang = viVoice.lang;
      utterance.rate = 1.05;
      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);

      window.speechSynthesis.speak(utterance);
    } catch {
      setIsSpeaking(false);
    }
  }, []);

  /* ── Phát âm thanh giọng đọc phản hồi tiếng Việt (3 tầng: Base64/URL Server -> Static MP3 Cục Bộ -> Local Speech) ── */
  const speakResponse = useCallback(
    (text: string, customAudioPayload?: string | null, errorCode?: string | null) => {
      if (!ttsEnabled) return;
      stopAllAudio();

      const cleanMessage = text.replace(/[✅⚠️❌⚡📝🔒🔓💡🔌🌀❄️☀️🌡️🔊🔇\*_`~#]/g, '').trim();
      if (!cleanMessage) return;

      const localStaticFallback = getLocalFallbackAudioUrl(errorCode, cleanMessage);

      // Xác định nguồn audio ưu tiên:
      // 1. Base64 data URI hoặc URL từ server
      // 2. Nếu server trả null (TTS lỗi hoặc Voice Service offline) → dùng ngay MP3 tĩnh trong /audio/ (0ms!)
      // 3. Nếu không truyền (undefined) → dùng static fallback nếu là lỗi offline, ngược lại gọi /api/voice/tts
      let primarySrc: string | null = null;
      if (customAudioPayload) {
        primarySrc = customAudioPayload;
      } else if (customAudioPayload === null) {
        primarySrc = localStaticFallback;
      } else {
        primarySrc = localStaticFallback || getTtsAudioUrl(cleanMessage);
      }

      if (!primarySrc) {
        fallbackLocalSpeech(cleanMessage);
        return;
      }

      const playAudioUrl = (src: string, allowStaticFallback: boolean) => {
        try {
          if (!audioPlayerRef.current) {
            audioPlayerRef.current = new Audio();
          }
          const audio = audioPlayerRef.current;
          audio.pause();
          audio.muted = false;
          audio.volume = 1.0;
          audio.src = src;

          let finished = false;
          const finishSpeech = () => {
            if (finished) return;
            finished = true;
            setIsSpeaking(false);
            if (watchdogTimerRef.current) {
              clearTimeout(watchdogTimerRef.current);
              watchdogTimerRef.current = null;
            }
          };

          const handlePlaybackFailure = () => {
            finishSpeech();
            // Nếu nguồn server bị lỗi/timeout mà ta có file MP3 cục bộ tương ứng -> phát ngay!
            if (allowStaticFallback && localStaticFallback && src !== localStaticFallback) {
              playAudioUrl(localStaticFallback, false);
              return;
            }
            fallbackLocalSpeech(cleanMessage);
          };

          audio.onplay = () => setIsSpeaking(true);
          audio.onended = finishSpeech;
          audio.onerror = () => {
            console.warn('Audio playback error on', src.slice(0, 60));
            handlePlaybackFailure();
          };

          // Watchdog: Tự động giải phóng trạng thái isSpeaking sau 10s để không bao giờ bị đơ UI
          if (watchdogTimerRef.current) clearTimeout(watchdogTimerRef.current);
          watchdogTimerRef.current = setTimeout(finishSpeech, 10000);

          const playPromise = audio.play();
          if (playPromise !== undefined) {
            playPromise.catch((err) => {
              console.warn('Audio play() rejected:', err);
              handlePlaybackFailure();
            });
          }
        } catch (e) {
          console.warn('Could not initialize Audio player:', e);
          setIsSpeaking(false);
          fallbackLocalSpeech(cleanMessage);
        }
      };

      playAudioUrl(primarySrc, true);
    },
    [ttsEnabled, stopAllAudio, fallbackLocalSpeech],
  );

  /* ── Kiểm tra voice service & nạp lệnh mẫu động theo nhà hiện tại khi mở modal ── */
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    checkVoiceServiceHealth().then((ok) => {
      if (active) setServiceOnline(ok);
    });
    getVoiceSuggestions(currentHomeId || '').then((items) => {
      if (active && items.length > 0) {
        setQuickCommands(items);
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen, currentHomeId]);

  /* ── Đóng modal khi nhấn Escape ── */
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  /* ── Cleanup recognition, recorder & speech khi unmount ── */
  useEffect(() => {
    return () => {
      if (recorderRef.current) {
        try {
          recorderRef.current.cancel();
        } catch {}
        recorderRef.current = null;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
        recognitionRef.current = null;
      }
      if (autoCloseTimerRef.current) {
        clearTimeout(autoCloseTimerRef.current);
      }
      stopAllAudio();
    };
  }, [stopAllAudio]);

  /* ── Dọn dẹp khi đóng ── */
  const handleClose = useCallback(() => {
    activeRequestIdRef.current += 1;
    if (recorderRef.current) {
      try {
        recorderRef.current.cancel();
      } catch {}
      recorderRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {}
      recognitionRef.current = null;
    }
    if (autoCloseTimerRef.current) {
      clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
    stopAllAudio();
    setIsOpen(false);
    setVoiceState('idle');
    setTranscript('');
    setResult(null);
  }, [stopAllAudio]);

  /* ── Xử lý phản hồi chung cho cả text command và edge audio STT ── */
  const applyVoiceSuccessResponse = useCallback(
    (resp: VoiceCommandResponse, fallbackTranscript: string, reqId: number) => {
      if (activeRequestIdRef.current !== reqId) return;

      const finalTranscript = polishVoiceTranscript(resp.transcript || fallbackTranscript);
      if (finalTranscript) {
        setTranscript(finalTranscript);
      }

      const directUrl = resp.audioUrl ? `${VOICE_SERVICE_URL}${resp.audioUrl}` : null;
      const audioPayload = resp.audioData || directUrl;

      const voiceResult: VoiceResult = {
        success: resp.success,
        message: resp.message,
        transcript: finalTranscript,
        errorCode: resp.errorCode,
        status: resp.status,
        subCommands: resp.subCommands,
        audioPayload,
      };

      setServiceOnline(true);
      setResult(voiceResult);
      setVoiceState(resp.success ? 'success' : 'error');
      if (finalTranscript) {
        setHistory((prev) => [voiceResult, ...prev.filter((h) => h.transcript !== finalTranscript)].slice(0, 6));
      }

      if (resp.message) {
        speakResponse(resp.message, audioPayload, resp.errorCode);
      }

      autoCloseTimerRef.current = setTimeout(() => {
        if (activeRequestIdRef.current === reqId) {
          setVoiceState((prev) => (prev === 'success' || prev === 'error' ? 'idle' : prev));
        }
      }, 5000);
    },
    [speakResponse],
  );

  const applyVoiceErrorResponse = useCallback(
    (err: any, fallbackTranscript: string, reqId: number) => {
      if (activeRequestIdRef.current !== reqId) return;

      const rawErr = String(err?.message || '');
      const isHttp500 = rawErr.startsWith('Voice service error: 500');
      const isHttp4xx = rawErr.startsWith('Voice service error: 4');
      const isServerReachable = isHttp500 || isHttp4xx;

      const friendlyMsg = formatVoiceNetworkError(err);
      const errCode = isServerReachable ? 'INTERNAL_ERROR' : 'CONNECTION_ERROR';
      const fallbackAudio = isServerReachable
        ? getLocalFallbackAudioUrl('INTENT_NOT_FOUND', friendlyMsg)
        : getLocalFallbackAudioUrl('CONNECTION_ERROR', friendlyMsg);
      const voiceResult: VoiceResult = {
        success: false,
        message: friendlyMsg,
        transcript: fallbackTranscript,
        errorCode: errCode,
        status: 'ERROR',
        audioPayload: fallbackAudio,
      };
      if (!isServerReachable) {
        // Kiểm tra lại /health: nếu /health vẫn 200 OK thì service đang chạy (lỗi thường do phiên đăng nhập hết hạn bị nginx chặn 401 không CORS)
        void checkVoiceServiceHealth().then((alive) => {
          if (activeRequestIdRef.current !== reqId) return;
          setServiceOnline(alive);
          if (alive) {
            const authMsg = 'Phiên đăng nhập đã hết hạn hoặc cần đăng nhập lại để sử dụng trợ lý giọng nói.';
            setResult({
              ...voiceResult,
              message: authMsg,
              errorCode: 'UNAUTHORIZED',
              audioPayload: getLocalFallbackAudioUrl('UNAUTHORIZED', authMsg),
            });
          }
        });
      }
      setResult(voiceResult);
      setVoiceState('error');
      if (fallbackTranscript) {
        setHistory((prev) => [voiceResult, ...prev.filter((h) => h.transcript !== fallbackTranscript)].slice(0, 6));
      }
      speakResponse(voiceResult.message, fallbackAudio, errCode);
    },
    [speakResponse],
  );

  /* ── Gửi text command → voice service (dùng cho nút lệnh nhanh & fallback Web Speech) ── */
  const sendCommand = useCallback(
    async (text: string) => {
      const cleanText = polishVoiceTranscript(text);
      if (!cleanText) return;

      const reqId = ++activeRequestIdRef.current;

      if (autoCloseTimerRef.current) {
        clearTimeout(autoCloseTimerRef.current);
      }

      setVoiceState('processing');
      setTranscript(cleanText);

      try {
        const resp: VoiceCommandResponse = await processVoiceCommand({
          text: cleanText,
          homeId: currentHomeId || '',
          userId: user?.id,
        });
        applyVoiceSuccessResponse(resp, cleanText, reqId);
      } catch (err: any) {
        applyVoiceErrorResponse(err, cleanText, reqId);
      }
    },
    [currentHomeId, user?.id, applyVoiceSuccessResponse, applyVoiceErrorResponse],
  );

  /* ── Gửi file ghi âm WAV 16kHz → voice-service chạy Sherpa-ONNX Zipformer VI cục bộ ── */
  const sendAudioCommand = useCallback(
    async (wavBlob: Blob) => {
      const reqId = ++activeRequestIdRef.current;
      if (autoCloseTimerRef.current) {
        clearTimeout(autoCloseTimerRef.current);
      }

      setVoiceState('processing');
      setTranscript('');

      try {
        const resp = await processVoiceAudio(wavBlob, currentHomeId || '', user?.id);
        applyVoiceSuccessResponse(resp, '', reqId);
      } catch (err: any) {
        applyVoiceErrorResponse(err, '', reqId);
      }
    },
    [currentHomeId, user?.id, applyVoiceSuccessResponse, applyVoiceErrorResponse],
  );

  /* ── Luồng Web Speech API dự phòng (tạm tắt mặc định, bật lại bằng VITE_VOICE_STT_MODE=web_speech) ── */
  const startWebSpeechListening = useCallback(() => {
    if (!SpeechRecognition) {
      setResult({
        success: false,
        message: 'Trình duyệt không hỗ trợ nhận diện giọng nói. Vui lòng dùng Chrome hoặc Edge.',
        transcript: '',
      });
      setVoiceState('error');
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'vi-VN';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setVoiceState('listening');
      setTranscript('');
    };

    recognition.onresult = (event: any) => {
      let finalTranscript = '';
      let interimTranscript = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          finalTranscript += event.results[i][0].transcript;
        } else {
          interimTranscript += event.results[i][0].transcript;
        }
      }

      setTranscript(polishVoiceTranscript(finalTranscript || interimTranscript));

      if (finalTranscript) {
        sendCommand(polishVoiceTranscript(finalTranscript));
      }
    };

    recognition.onerror = (event: any) => {
      console.error('Speech recognition error:', event.error);
      if (event.error === 'no-speech') {
        setResult({
          success: false,
          message: 'Không nghe thấy giọng nói. Vui lòng nhấn micro và thử lại.',
          transcript: '',
        });
      } else if (event.error === 'not-allowed') {
        setResult({
          success: false,
          message: 'Microphone bị chặn. Vui lòng cấp quyền truy cập microphone trên thanh địa chỉ trình duyệt.',
          transcript: '',
        });
      } else {
        setResult({
          success: false,
          message: 'Không thể nhận diện giọng nói lúc này. Vui lòng thử lại.',
          transcript: '',
        });
      }
      setVoiceState('error');
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      setVoiceState((s) => (s === 'listening' ? 'idle' : s));
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch (e) {
      console.warn('Recognition start warning:', e);
    }
  }, [sendCommand]);

  /* ── Luồng Edge AI STT mặc định: ghi âm WAV 16kHz cục bộ → Sherpa-ONNX Zipformer VI trên server ── */
  const startEdgeAudioListening = useCallback(async () => {
    const captureReqId = activeRequestIdRef.current;
    setVoiceState('preparing');
    setTranscript('');
    try {
      const handle = await startEdgeAudioCapture({
        maxSilenceMs: 750,
        noSpeechTimeoutMs: 5500,
        maxDurationMs: 10000,
        prerollMs: 800,
      });

      if (activeRequestIdRef.current !== captureReqId) {
        handle.cancel();
        return;
      }

      recorderRef.current = handle;
      setVoiceState('listening');

      const capture = await handle.result;
      if (recorderRef.current === handle) {
        recorderRef.current = null;
      }
      if (capture.reason === 'cancelled' || activeRequestIdRef.current !== captureReqId) {
        return;
      }
      if (!capture.wavBlob || capture.reason === 'no-speech') {
        setResult({
          success: false,
          message: 'Không nghe thấy giọng nói. Vui lòng nhấn micro và thử lại.',
          transcript: '',
        });
        setVoiceState('error');
        return;
      }
      await sendAudioCommand(capture.wavBlob);
    } catch (err: any) {
      recorderRef.current = null;
      const errName = String(err?.name || err?.message || '');
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setResult({
          success: false,
          message: 'Microphone bị chặn. Vui lòng cấp quyền truy cập microphone trên thanh địa chỉ trình duyệt.',
          transcript: '',
        });
      } else if (errName === 'NOT_SUPPORTED') {
        setResult({
          success: false,
          message: 'Trình duyệt không hỗ trợ ghi âm microphone (cần HTTPS hoặc localhost).',
          transcript: '',
        });
      } else {
        setResult({
          success: false,
          message: 'Không thể mở microphone. Vui lòng kiểm tra thiết bị thu âm và thử lại.',
          transcript: '',
        });
      }
      setVoiceState('error');
    }
  }, [sendAudioCommand]);

  /* ── Bắt đầu nghe giọng nói (Mặc định Edge AI Local; Web Speech API tạm tắt để dự phòng) ── */
  const startListening = useCallback(() => {
    unlockAudioPlayer();
    stopAllAudio();

    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {}
      recognitionRef.current = null;
    }
    if (autoCloseTimerRef.current) {
      clearTimeout(autoCloseTimerRef.current);
    }
    setResult(null);

    if (VOICE_STT_MODE === 'web_speech') {
      startWebSpeechListening();
    } else {
      void startEdgeAudioListening();
    }
  }, [stopAllAudio, unlockAudioPlayer, startEdgeAudioListening, startWebSpeechListening]);

  /* ── Dừng nghe (với Edge AI sẽ chốt & gửi ngay đoạn đã nói) ── */
  const stopListening = useCallback(() => {
    if (recorderRef.current) {
      recorderRef.current.stopAndSubmit();
      return;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
    }
  }, []);

  /* ── Mở modal & kích hoạt mic ngay lập tức (không trễ 200ms để tránh cắt mất từ đầu) ── */
  const handleOpen = () => {
    unlockAudioPlayer();
    setIsOpen(true);
    setTranscript('');
    setResult(null);
    startListening();
  };

  /* ── Không hiện nút nếu không có home ── */
  if (!currentHomeId || !user) return null;

  const isOfflineError =
    result?.errorCode === 'DEVICE_OFFLINE' ||
    result?.errorCode === 'GATEWAY_DISCONNECTED' ||
    result?.errorCode === 'CONNECTION_ERROR';
  const isAuthError = result?.errorCode === 'ACCESS_DENIED' || result?.errorCode === 'UNAUTHORIZED';

  return (
    <>
      {/* ── Nút Microphone trên Navbar ── */}
      <button
        type="button"
        id="voice-assistant-btn"
        aria-label="Điều khiển giọng nói"
        onClick={handleOpen}
        className={`relative flex h-11 w-11 items-center justify-center rounded-2xl border border-line bg-surface text-icon shadow-soft transition-all hover:bg-sidebar-hover hover:text-primary-hover hover:scale-105 active:scale-95 ${
          isOpen ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''
        }`}
        title="Trợ lý giọng nói"
      >
        <Mic className="h-5 w-5" aria-hidden="true" />
      </button>

      {/* ── Voice Modal Overlay mount ngoài body qua createPortal ── */}
      {isOpen &&
        createPortal(
          <div
            className="voice-overlay fixed inset-0 z-[99999] flex items-end justify-center bg-text/25 backdrop-blur-sm p-3 sm:items-center sm:p-4 overflow-y-auto"
            onClick={handleClose}
          >
            <div
              ref={modalRef}
              role="dialog"
              aria-modal="true"
              aria-label="Trợ lý giọng nói HESTA"
              className="voice-modal relative w-full max-w-md my-auto rounded-3xl border border-line bg-surface text-text shadow-float overflow-hidden flex flex-col max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-line/80 bg-surface">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-info-soft text-primary-hover">
                    <Sparkles className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold leading-tight text-text truncate">
                      Trợ lý HESTA
                    </h2>
                    <p className="text-xs text-muted truncate mt-0.5">
                      Điều khiển ngôi nhà bằng giọng nói
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {/* Bật/tắt giọng đọc phản hồi */}
                  <button
                    type="button"
                    onClick={toggleTts}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                      ttsEnabled
                        ? 'border-line bg-info-soft/70 text-primary-hover hover:bg-info-soft'
                        : 'border-line bg-surface text-muted hover:bg-sidebar-hover hover:text-text'
                    }`}
                    title={ttsEnabled ? 'Tắt giọng đọc phản hồi' : 'Bật giọng đọc phản hồi'}
                    aria-label={ttsEnabled ? 'Tắt giọng đọc phản hồi' : 'Bật giọng đọc phản hồi'}
                  >
                    {ttsEnabled ? (
                      <Volume2
                        className={`h-4 w-4 ${isSpeaking ? 'animate-pulse text-primary-hover' : ''}`}
                        aria-hidden="true"
                      />
                    ) : (
                      <VolumeX className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">
                      {ttsEnabled ? (isSpeaking ? 'Đang nói' : 'Âm thanh') : 'Đã tắt tiếng'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleClose}
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-muted hover:bg-sidebar-hover hover:text-text transition-colors"
                    aria-label="Đóng"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="px-5 py-6 overflow-y-auto custom-scrollbar flex-1 space-y-5">
                {/* Chỉ hiện cảnh báo nhẹ khi trợ lý thật sự mất kết nối (tránh lặp lại khi khung kết quả đã báo lỗi kết nối) */}
                {serviceOnline === false && result?.errorCode !== 'CONNECTION_ERROR' && (
                  <div className="flex items-center gap-2.5 rounded-2xl border border-warning/40 bg-warning-soft px-3.5 py-2.5 text-xs font-medium text-text">
                    <WifiOff className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                    <span>Không thể kết nối tới trợ lý giọng nói. Vui lòng kiểm tra thiết bị trung tâm.</span>
                  </div>
                )}

                {/* Khu vực Micro trung tâm */}
                <div className="flex flex-col items-center justify-center pt-1 pb-1">
                  <div className="relative flex items-center justify-center">
                    {voiceState === 'listening' && (
                      <>
                        <span className="absolute h-28 w-28 rounded-full bg-primary/20 animate-ping pointer-events-none" />
                        <span className="absolute h-32 w-32 rounded-full border-2 border-primary/30 animate-pulse pointer-events-none" />
                      </>
                    )}
                    {voiceState === 'preparing' && (
                      <span className="absolute h-24 w-24 rounded-full border-2 border-primary/30 animate-pulse pointer-events-none" />
                    )}

                    <button
                      type="button"
                      onClick={voiceState === 'listening' ? stopListening : startListening}
                      disabled={voiceState === 'processing' || voiceState === 'preparing'}
                      aria-label={voiceState === 'listening' ? 'Dừng và gửi lệnh' : 'Nhấn để nói'}
                      className={`relative flex h-20 w-20 items-center justify-center rounded-full shadow-lg transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${
                        voiceState === 'listening'
                          ? 'bg-primary text-white shadow-primary/35 scale-105'
                          : voiceState === 'preparing' || voiceState === 'processing'
                            ? 'bg-sidebar-active text-primary-hover shadow-soft cursor-wait'
                            : voiceState === 'success'
                              ? 'bg-mint-hover text-white shadow-mint/30 hover:brightness-95'
                              : voiceState === 'error'
                                ? 'bg-error text-white shadow-error/30 hover:brightness-95'
                                : 'bg-primary text-white shadow-primary/30 hover:bg-primary-hover hover:scale-105 active:scale-95'
                      }`}
                    >
                      {voiceState === 'listening' ? (
                        <WaveformBars />
                      ) : voiceState === 'preparing' || voiceState === 'processing' ? (
                        <Loader2 className="h-7 w-7 animate-spin" aria-hidden="true" />
                      ) : voiceState === 'success' ? (
                        <Check className="h-8 w-8" strokeWidth={2.5} aria-hidden="true" />
                      ) : voiceState === 'error' ? (
                        <AlertCircle className="h-8 w-8" aria-hidden="true" />
                      ) : (
                        <Mic className="h-8 w-8" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  {/* Trạng thái gọn gàng, tự nhiên cho người dùng cuối */}
                  <div className="mt-4 text-center space-y-0.5">
                    <p className="text-sm font-semibold text-text">
                      {voiceState === 'idle' && 'Nhấn vào micro để nói'}
                      {voiceState === 'preparing' && 'Đang mở micro...'}
                      {voiceState === 'listening' && (
                        <span className="text-primary-hover">Đang lắng nghe...</span>
                      )}
                      {voiceState === 'processing' && 'Đang xử lý yêu cầu...'}
                      {voiceState === 'success' && 'Đã thực hiện'}
                      {voiceState === 'error' && 'Chưa thể thực hiện'}
                    </p>
                    <p className="text-xs text-muted">
                      {voiceState === 'listening'
                        ? 'Hãy nói lệnh rõ ràng, hoặc nhấn micro để gửi ngay'
                        : voiceState === 'preparing'
                          ? 'Chờ một giây để sẵn sàng thu âm'
                          : voiceState === 'error'
                            ? 'Nhấn micro để thử nói lại'
                            : voiceState === 'success'
                              ? 'Nhấn micro để tiếp tục ra lệnh'
                              : 'Ví dụ: Bật đèn phòng khách, đặt điều hòa 26 độ'}
                    </p>
                  </div>
                </div>

                {/* Câu lệnh người dùng vừa nói */}
                {transcript && (
                  <div className="rounded-2xl border border-line bg-sidebar/70 px-4 py-3 text-center">
                    <p className="text-[11px] font-medium text-muted mb-0.5">Bạn vừa nói</p>
                    <p className="text-sm font-semibold text-text leading-relaxed">“{transcript}”</p>
                  </div>
                )}

                {/* Phản hồi từ HESTA */}
                {result && (
                  <div
                    className={`rounded-2xl border px-4 py-3.5 transition-all ${
                      result.success
                        ? 'border-success/35 bg-success-soft text-text'
                        : isOfflineError
                          ? 'border-warning/40 bg-warning-soft text-text'
                          : 'border-error/35 bg-error-soft text-text'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${
                          result.success
                            ? 'bg-surface text-emerald-600'
                            : isOfflineError
                              ? 'bg-surface text-amber-600'
                              : 'bg-surface text-rose-500'
                        }`}
                      >
                        {result.success ? (
                          <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
                        ) : isOfflineError ? (
                          <WifiOff className="h-4 w-4" aria-hidden="true" />
                        ) : isAuthError ? (
                          <Lock className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <AlertCircle className="h-4 w-4" aria-hidden="true" />
                        )}
                      </span>

                      <p className="flex-1 min-w-0 text-sm font-medium leading-relaxed pt-0.5">
                        {result.message}
                      </p>

                      <button
                        type="button"
                        onClick={() => {
                          unlockAudioPlayer();
                          speakResponse(result.message, result.audioPayload, result.errorCode);
                        }}
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                          isSpeaking
                            ? 'border-primary bg-primary text-white animate-pulse'
                            : 'border-line bg-surface text-muted hover:text-primary-hover hover:bg-sidebar-hover'
                        }`}
                        title="Nghe lại phản hồi"
                        aria-label="Nghe lại phản hồi"
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Chi tiết lệnh ghép (nhiều thiết bị) */}
                    {result.subCommands && result.subCommands.length > 1 && (
                      <div className="mt-3 pt-2.5 border-t border-line/60 space-y-1.5">
                        {result.subCommands.map((sub, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-2 rounded-xl bg-surface/80 px-3 py-1.5 text-xs text-text"
                          >
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                sub.success
                                  ? 'bg-emerald-500'
                                  : sub.errorCode === 'DEVICE_OFFLINE'
                                    ? 'bg-amber-500'
                                    : 'bg-rose-500'
                              }`}
                            />
                            <span className="truncate font-medium">{sub.message}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Gợi ý lệnh nhanh */}
                <div>
                  <p className="text-xs font-semibold text-muted mb-2.5">Gợi ý nhanh</p>
                  <div className="flex flex-wrap gap-2">
                    {quickCommands.map((cmd) => (
                      <button
                        key={cmd}
                        type="button"
                        onClick={() => {
                          unlockAudioPlayer();
                          sendCommand(cmd);
                        }}
                        className="rounded-full border border-line bg-app px-3.5 py-1.5 text-xs font-medium text-text hover:border-primary/50 hover:bg-info-soft hover:text-primary-hover transition-colors active:scale-[0.98]"
                      >
                        {cmd}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Lệnh gần đây */}
                {history.length > 0 && (
                  <div className="border-t border-line/80 pt-4">
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-xs font-semibold text-muted">Gần đây</p>
                      <button
                        type="button"
                        onClick={() => setHistory([])}
                        className="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-rose-500 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Xóa</span>
                      </button>
                    </div>
                    <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                      {history.map((item, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            unlockAudioPlayer();
                            sendCommand(item.transcript);
                          }}
                          title="Thực hiện lại lệnh này"
                          className="group w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs bg-sidebar/40 hover:bg-sidebar-hover transition-colors"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                item.success ? 'bg-emerald-500' : 'bg-rose-400'
                              }`}
                            />
                            <span className="font-medium text-text truncate">{item.transcript}</span>
                          </span>
                          <RotateCcw
                            className="h-3.5 w-3.5 shrink-0 text-muted opacity-0 group-hover:opacity-100 transition-opacity"
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
