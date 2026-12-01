/**
 * Voice API Service — gọi voice-service Python HTTP server
 * để xử lý lệnh voice dạng text.
 */

export const VOICE_SERVICE_URL = import.meta.env.VITE_VOICE_SERVICE_URL?.trim() || 'http://localhost:8001';

/**
 * Chế độ nhận diện giọng nói trên Web:
 * - 'edge' (mặc định): Ghi âm WAV 16kHz cục bộ trên trình duyệt → gửi về Voice Server chạy Sherpa-ONNX Zipformer VI (100% Edge AI, không dùng Google Speech API).
 * - 'web_speech': Chế độ dự phòng dùng W3C Web Speech API (chỉ bật khi cấu hình VITE_VOICE_STT_MODE=web_speech trong .env).
 */
export const VOICE_STT_MODE: 'edge' | 'web_speech' =
  import.meta.env.VITE_VOICE_STT_MODE?.trim().toLowerCase() === 'web_speech' ? 'web_speech' : 'edge';

export interface VoiceCommandRequest {
  text: string;
  homeId: string;
  userId?: string;
}

export interface SubCommandResult {
  message: string;
  success: boolean;
  action: string | null;
  room: string | null;
  deviceType: string | null;
  errorCode?: string | null;
  status?: string | null;
}

export interface VoiceCommandResponse {
  success: boolean;
  message: string;
  transcript: string;
  action: string | null;
  room: string | null;
  deviceType: string | null;
  errorCode?: string | null;
  status?: string | null;
  totalDurationMs: number;
  stepDurations: Record<string, number>;
  audioUrl?: string | null;
  audioData?: string | null;
  subCommands?: SubCommandResult[];
  needsFollowUp?: boolean;
}

/**
 * Trả về URL audio phát giọng nói tiếng Việt từ Server Neural TTS (Hoài My).
 */
export function getTtsAudioUrl(text: string): string {
  return `${VOICE_SERVICE_URL}/api/voice/tts?text=${encodeURIComponent(text.trim())}`;
}

/**
 * Gửi lệnh voice (dạng text) tới voice-service để xử lý.
 * Frontend dùng Web Speech API chuyển giọng → text, rồi gửi text về đây.
 */
export async function processVoiceCommand(
  request: VoiceCommandRequest,
  timeoutMs = 15000,
): Promise<VoiceCommandResponse> {
  const response = await fetch(`${VOICE_SERVICE_URL}/api/voice/process`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // voice.hesta.homes is public: nginx only forwards requests carrying a valid user JWT.
      ...(localStorage.getItem('accessToken') ? { Authorization: `Bearer ${localStorage.getItem('accessToken')}` } : {}),
    },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Voice service error: ${response.status} - ${errorBody}`);
  }

  return response.json();
}

/**
 * Gửi file ghi âm WAV 16kHz PCM trực tiếp tới voice-service để nhận diện bằng mô hình Edge AI cục bộ
 * (Sherpa-ONNX Zipformer VI INT8) — không gọi Google Web Speech API.
 */
export async function processVoiceAudio(
  wavBlob: Blob,
  homeId: string,
  userId?: string,
  timeoutMs = 15000,
): Promise<VoiceCommandResponse> {
  const qs = new URLSearchParams();
  if (homeId) qs.set('homeId', homeId);
  if (userId) qs.set('userId', userId);
  const query = qs.toString();
  const url = `${VOICE_SERVICE_URL}/api/voice/process-audio${query ? `?${query}` : ''}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'audio/wav',
      ...(localStorage.getItem('accessToken') ? { Authorization: `Bearer ${localStorage.getItem('accessToken')}` } : {}),
    },
    body: wavBlob,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Voice service error: ${response.status} - ${errorBody}`);
  }

  return response.json();
}

/**
 * Kiểm tra voice service có đang hoạt động không.
 */
export async function checkVoiceServiceHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${VOICE_SERVICE_URL}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return false;
    const data = await response.json();
    return data.pipelineReady === true;
  } catch {
    return false;
  }
}

/**
 * Lấy danh sách lệnh mẫu động dựa theo phòng, thiết bị & kịch bản thực tế của ngôi nhà.
 */
export async function getVoiceSuggestions(homeId: string, limit = 6): Promise<string[]> {
  try {
    const qs = new URLSearchParams();
    if (homeId) qs.set('homeId', homeId);
    qs.set('limit', String(limit));
    const response = await fetch(`${VOICE_SERVICE_URL}/api/voice/suggestions?${qs.toString()}`, {
      method: 'GET',
      headers: {
        ...(localStorage.getItem('accessToken') ? { Authorization: `Bearer ${localStorage.getItem('accessToken')}` } : {}),
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return [];
    const data = await response.json();
    return Array.isArray(data?.suggestions) ? data.suggestions.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0) : [];
  } catch {
    return [];
  }
}
