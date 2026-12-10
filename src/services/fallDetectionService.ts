import { API_BASE_URL, apiClient } from './apiClient';
import { notifySessionExpired } from './session';

export type FallIncidentState =
  | 'DETECTED'
  | 'COUNTDOWN_ACTIVE'
  | 'SUSPECTED_COUNTDOWN'
  | 'FALSE_ALARM'
  | 'ACKNOWLEDGED'
  | 'ESCALATED_SOS'
  | 'RESOLVED'
  | 'CANCELLED';

export type FallIncidentType =
  | 'ACCIDENTAL_FALL'
  | 'SAFE_ZONE_IMPACT_FALL'
  | 'HEAD_SLUMP_SUSPECTED'
  | 'FAINT_SYNCOPE'
  | 'BED_ROLL_OFF'
  | 'CONTROLLED_REST';

export interface FallMetrics {
  v_norm?: number;
  accel_g?: number;
  jerk_g_per_sec?: number;
  spine_angle?: number;
  ptt_sec?: number;
  has_freefall?: boolean;
  has_impact?: boolean;
  motion_energy?: number;
}

export interface FallIncidentDTO {
  id: string;
  homeId?: string;
  deviceId?: string;
  roomName?: string;
  incidentType: FallIncidentType;
  state: FallIncidentState;
  confidenceScore: number;
  detectedAt?: string;
  resolvedAt?: string;
  resolutionNote?: string;
  countdownRemainingSec?: number;
  metrics?: FallMetrics;
  snapshotUrl?: string;
}

export interface CameraHealthDTO {
  name?: string;
  source?: string;
  status: 'ONLINE' | 'OFFLINE' | 'RECONNECTING' | 'CONNECTING';
  is_online: boolean;
  measured_fps: number;
  last_frame_age_sec: number;
  reconnect_count: number;
  timestamp?: number;
}

const localCameraBaseUrl = (() => {
  const configured = import.meta.env?.DEV && import.meta.env.VITE_AI_CAMERA_URL?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    return ['http:', 'https:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username && !url.password && !url.search && !url.hash
      ? url.href.replace(/\/+$/, '')
      : null;
  } catch {
    return null;
  }
})();

export const localFallCameraStreamUrl = localCameraBaseUrl && `${localCameraBaseUrl}/video_feed`;

function cameraRequest(homeId: string, accessToken: string, path: string, init: RequestInit) {
  const baseUrl = localCameraBaseUrl ?? `${API_BASE_URL}/homes/${encodeURIComponent(homeId)}/fall-camera`;
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: localCameraBaseUrl ? undefined : { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
    redirect: 'error',
  }).then((response) => {
    if (!localCameraBaseUrl && response.status === 401 && !init.signal?.aborted &&
        localStorage.getItem('accessToken') === accessToken) {
      notifySessionExpired();
    }
    return response;
  });
}

export function openFallCameraStream(homeId: string, accessToken: string, signal: AbortSignal) {
  return cameraRequest(homeId, accessToken, '/video_feed', { signal });
}

export interface AiEdgeStatusResponse {
  state: string;
  alert: boolean;
  incident_type: string;
  metrics: FallMetrics;
  safe_zone: string;
  fps: number;
  is_camera_online?: boolean;
  camera_health?: CameraHealthDTO;
}

const STATUS_CACHE_TTL_MS = 1500;
let statusRequest: {
  homeId: string;
  accessToken: string;
  promise: Promise<AiEdgeStatusResponse | null>;
  expiresAt: number;
} | undefined;

export function resetAiStatusCache(): void {
  statusRequest = undefined;
}

export const fallDetectionService = {
  // --- Backend Spring Boot APIs ---
  async getActiveIncidents(): Promise<FallIncidentDTO[]> {
    try {
      const response = await apiClient.get<FallIncidentDTO[]>('/emergency/fall/active');
      return response.data;
    } catch {
      return [];
    }
  },

  async dismissIncident(id: string, note = 'Người dùng bấm xác nhận an toàn (Tôi ổn)'): Promise<void> {
    try {
      await apiClient.post(`/emergency/fall/${id}/dismiss`, { note });
    } catch (e) {
      console.warn('Could not dismiss incident on backend:', e);
    }
  },

  async acknowledgeIncident(id: string): Promise<void> {
    try {
      await apiClient.post(`/emergency/fall/${id}/acknowledge`);
    } catch (e) {
      console.warn('Could not acknowledge incident on backend:', e);
    }
  },

  async resolveIncident(id: string, note = 'Đã cấp cứu an toàn'): Promise<void> {
    try {
      await apiClient.post(`/emergency/fall/${id}/resolve`, { note });
    } catch (e) {
      console.warn('Could not resolve incident on backend:', e);
    }
  },

  // --- Local AI Edge Engine APIs (Port 5000) ---
  async checkAiStatus(homeId: string, accessToken: string): Promise<AiEdgeStatusResponse | null> {
    if (!homeId || !accessToken) return null;
    if (statusRequest?.homeId === homeId && statusRequest.accessToken === accessToken &&
        statusRequest.expiresAt > Date.now()) {
      return statusRequest.promise;
    }

    const promise = cameraRequest(homeId, accessToken, '/api/status', { signal: AbortSignal.timeout(4000) })
      .then(async (response) => response.ok ? (await response.json()) as AiEdgeStatusResponse : null)
      .catch(() => null)
      .then((status) => {
        if (statusRequest?.promise === promise) {
          statusRequest.expiresAt = status ? Date.now() + STATUS_CACHE_TTL_MS : 0;
        }
        return status;
      });
    statusRequest = { homeId, accessToken, promise, expiresAt: Infinity };
    return promise;
  },

  async triggerDemoFall(homeId: string, accessToken: string): Promise<boolean> {
    return postCameraAction(homeId, accessToken, '/api/trigger_demo_fall', 2000);
  },

  async dismissAiLocal(homeId: string, accessToken: string): Promise<boolean> {
    return postCameraAction(homeId, accessToken, '/api/dismiss', 3000);
  },
};

async function postCameraAction(homeId: string, accessToken: string, path: string, timeout: number) {
  if (!homeId || !accessToken) return false;
  resetAiStatusCache();
  try {
    const response = await cameraRequest(homeId, accessToken, path, { method: 'POST', signal: AbortSignal.timeout(timeout) });
    if (!response.ok) return false;
    const data: { success?: boolean; status?: string } = await response.json();
    return Boolean(data?.success || data?.status === 'ok');
  } catch {
    return false;
  }
}
