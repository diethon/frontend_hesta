/**
 * Giọng chủ nhà — gọi voice-service trên Pi (qua voice.hesta.homes, nginx kiểm tra JWT).
 * Thu mẫu bằng mic của Pi: web chỉ ra lệnh "thu câu này", Pi thu và kiểm tra chất lượng.
 */
import { VOICE_SERVICE_URL } from './voiceApi';
import type { AccessLevel, AccessScope } from './homeApi';

export interface VoiceOwnerPerson {
  name: string;
  clips: number;
  wakeClips: number;
  /** Câu gọi máy tự học thêm khi dùng (điểm cao + có lệnh theo sau). */
  learnedClips?: number;
  created?: string | null;
  updated?: string | null;
  /** Phân quyền thiết bị của giọng này (ALL = toàn quyền, CUSTOM = theo phòng/thiết bị). */
  accessScope?: AccessScope;
}

/** Phân quyền theo giọng — cùng dạng với phân quyền tài khoản thành viên. */
export interface VoiceAccess {
  name: string;
  scope: AccessScope;
  rooms: { roomId: string; level: AccessLevel }[];
  devices: { deviceId: string; level: AccessLevel }[];
}

export interface VoiceOwnerStatus {
  enabled: boolean;
  edgeOnline: boolean;
  canManage: boolean;
  people: VoiceOwnerPerson[];
  prompts: { enroll: string[]; wake: string[] };
  minEnroll: number;
  minWake: number;
  /** Số giọng chủ nhà tối đa (server cũ không gửi → coi như không giới hạn). */
  maxPeople?: number;
}

export type CaptureKind = 'enroll' | 'wake';

export interface SessionStatus {
  enroll: number[];
  wake: number[];
}

export interface CaptureResult {
  ok: boolean;
  error?: string;
  transcript?: string;
  duration?: number;
  session?: SessionStatus;
}

export interface FinishResult {
  ok: boolean;
  name: string;
  clips: number;
  wakeClips: number;
  templates: number;
  selfScoreMin: number;
  threshold: number;
}

export interface VoiceTestResult {
  ok: boolean;
  error?: string;
  accepted?: boolean;
  speaker?: string | null;
  score?: number;
  threshold?: number;
}

const BASE = `${VOICE_SERVICE_URL}/api/voice/speaker`;
// Một câu thu: chờ người nói (≤8 s) + câu dài (≤9 s) + nhận dạng; dư cho mạng qua tunnel.
const CAPTURE_TIMEOUT_MS = 45000;

export class VoiceOwnerError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  const token = localStorage.getItem('accessToken');
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new VoiceOwnerError('Không kết nối được thiết bị nghe của nhà (Pi). Kiểm tra Pi đã bật và có mạng.', 0);
  }
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = typeof body?.detail === 'string' ? body.detail : '';
    } catch {
      /* body không phải JSON */
    }
    throw new VoiceOwnerError(detail || `Lỗi thiết bị nghe (${response.status})`, response.status);
  }
  return response.json() as Promise<T>;
}

const q = (params: Record<string, string>) => `?${new URLSearchParams(params).toString()}`;

export function getVoiceOwnerStatus(homeId: string): Promise<VoiceOwnerStatus> {
  return call(q({ homeId }));
}

export function setVoiceOwnerEnabled(homeId: string, enabled: boolean): Promise<{ enabled: boolean }> {
  return call('/enabled', { method: 'PUT', body: JSON.stringify({ homeId, enabled }) });
}

export function getEnrollSession(homeId: string, name: string): Promise<SessionStatus> {
  return call(`/session${q({ homeId, name })}`);
}

export function captureVoiceSample(homeId: string, name: string, kind: CaptureKind, index: number): Promise<CaptureResult> {
  return call('/capture', { method: 'POST', body: JSON.stringify({ homeId, name, kind, index }) }, CAPTURE_TIMEOUT_MS);
}

export function finishEnrollment(homeId: string, name: string): Promise<FinishResult> {
  return call('/enroll/finish', { method: 'POST', body: JSON.stringify({ homeId, name }) }, 30000);
}

export function cancelEnrollment(homeId: string, name: string): Promise<{ ok: boolean }> {
  return call(`/session${q({ homeId, name })}`, { method: 'DELETE' });
}

export function removeVoiceOwner(homeId: string, name: string): Promise<{ ok: boolean }> {
  return call(`/people/${encodeURIComponent(name)}${q({ homeId })}`, { method: 'DELETE' });
}

export function getVoiceAccess(homeId: string, name: string): Promise<VoiceAccess> {
  return call(`/access${q({ homeId, name })}`);
}

export function saveVoiceAccess(homeId: string, access: VoiceAccess): Promise<VoiceAccess> {
  return call('/access', { method: 'PUT', body: JSON.stringify({ homeId, ...access }) });
}

export function testVoiceOwner(homeId: string): Promise<VoiceTestResult> {
  return call('/test', { method: 'POST', body: JSON.stringify({ homeId }) }, CAPTURE_TIMEOUT_MS);
}

/** Thứ tự các câu cần thu: câu dài trước, rồi các câu "Hét ta ơi". */
export function buildEnrollSteps(prompts: VoiceOwnerStatus['prompts']): { kind: CaptureKind; index: number; text: string }[] {
  return [
    ...prompts.enroll.map((text, i) => ({ kind: 'enroll' as const, index: i + 1, text })),
    ...prompts.wake.map((text, i) => ({ kind: 'wake' as const, index: i + 1, text })),
  ];
}

/** Bước đầu tiên chưa thu (để làm tiếp phiên dở). -1 = đã thu hết. */
export function firstPendingStep(steps: { kind: CaptureKind; index: number }[], session: SessionStatus): number {
  return steps.findIndex((s) => !session[s.kind].includes(s.index));
}

/** Mục "Giọng nói" trong Cài đặt (bản chính thức), bật mặc định. Đặt VITE_VOICE_SETTINGS_ENABLED=false để quay về bản thử trên trang Thành viên. */
export const VOICE_SETTINGS_ENABLED = import.meta.env.VITE_VOICE_SETTINGS_ENABLED !== 'false';
