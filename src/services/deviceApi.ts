import { apiClient, ApiError } from './apiClient';
import type { ApiResponse } from '../types/auth';
import type { DeviceEnergyBreakdown } from '../types/energy';
import type {
  DeviceCommandResult,
  DeviceResponse,
  DeviceStateHistoryResponse,
  DeviceUpdateRequest,
  ManualCommandResponse,
  ManualOverrideRecord,
  DeviceUptimeResponse,
  DeviceHealthResponse,
  DeviceShadowResponse,
} from '../types/device';
import { cachedFetch, invalidateCache } from './queryCache';
import { getDeviceEnergy as getEnergyApiDeviceEnergy } from './energyApi';

// Cache key helpers
export const homeDevicesKey = (homeId: string): string => `devices:home:${homeId}`;
export const homeRecentActivityKey = (homeId: string, limit = 5): string => `home:activity:${homeId}:${limit}`;
export const deviceHistoryKey = (deviceId: string): string => `device:history:${deviceId}`;
export const deviceUptimeKey = (deviceId: string, days = 7): string => `device:uptime:${deviceId}:${days}`;
export const deviceHealthKey = (deviceId: string): string => `device:health:${deviceId}`;
export const deviceShadowKey = (deviceId: string): string => `device:shadow:${deviceId}`;

export const invalidateDeviceMutations = (deviceId: string): void => {
  invalidateCache(`device:history:${deviceId}`);
  invalidateCache(`device:health:${deviceId}`);
  invalidateCache(`device:shadow:${deviceId}`);
  invalidateCache(`energy:device:${deviceId}`);
  invalidateCache('energy:home:');
  invalidateCache('devices:home:');
  invalidateCache('home:activity:');
};

function unwrapCommandResult(response: {
  status?: number;
  data?: { code?: number; result?: DeviceCommandResult };
}): DeviceCommandResult {
  const result = response.data?.result as DeviceCommandResult;
  if (result && result.success === false) {
    throw new ApiError(
      result.message || 'Thiết bị không thể thực thi lệnh',
      response.status,
      response.data?.code,
      result.errorCode
    );
  }
  return result;
}

export interface DevicePublicPreviewResponse {
  deviceId: string;
  name: string;
  deviceType: string;
  model?: string;
  serialNumber?: string;
  status: string;
}

export interface DeviceClaimRequest {
  token: string;
  homeId: string;
  roomId: string;
  name?: string;
  nodeCode?: string;
}

export const resolveQrToken = async (token: string): Promise<DevicePublicPreviewResponse> => {
  const prefix = 'syna://device/register?token=';
  const cleanToken = token.startsWith(prefix) ? token.slice(prefix.length) : token.trim();
  const response = await apiClient.get(`/devices/qr/${cleanToken}`);
  return response.data.result;
};

export const claimDevice = async (deviceId: string, request: DeviceClaimRequest): Promise<DeviceResponse> => {
  const response = await apiClient.post(`/devices/${deviceId}/claim`, request);
  invalidateCache('devices:home:');
  return response.data.result;
};

export interface HomeActivityItemResponse {
  id: string;
  deviceId: string;
  deviceName: string;
  deviceType?: string;
  previousState?: Record<string, unknown>;
  newState?: Record<string, unknown>;
  source?: string;
  changedAt: string;
}

const FAVORITE_WRITE_TIMEOUT_MS = 8_000;
interface HomeFavoriteRequests {
  revision: number;
  readers: number;
  writes: Set<Promise<DeviceResponse>>;
}
const favoriteRequestsByHome = new Map<string, HomeFavoriteRequests>();

function getHomeFavoriteRequests(homeId: string): HomeFavoriteRequests {
  const existing = favoriteRequestsByHome.get(homeId);
  if (existing) return existing;
  const requests: HomeFavoriteRequests = { revision: 0, readers: 0, writes: new Set() };
  favoriteRequestsByHome.set(homeId, requests);
  return requests;
}

function releaseHomeFavoriteRequests(homeId: string, requests: HomeFavoriteRequests): void {
  if (requests.readers === 0 && requests.writes.size === 0) favoriteRequestsByHome.delete(homeId);
}

export const getDevicesByHome = async (homeId: string): Promise<DeviceResponse[]> => {
  const requests = getHomeFavoriteRequests(homeId);
  requests.readers += 1;
  try {
    while (true) {
      while (requests.writes.size > 0) await Promise.allSettled(requests.writes);
      const revision = requests.revision;
      const [result] = await Promise.allSettled([
        cachedFetch(homeDevicesKey(homeId), async () => {
          const response = await apiClient.get<ApiResponse<DeviceResponse[]>>(`/homes/${homeId}/devices`);
          return response.data.result ?? [];
        }, { ttlMs: 20_000 }),
      ]);
      // Retry an outdated read before returning its data or error to the page.
      if (requests.writes.size > 0) await Promise.allSettled(requests.writes);
      if (revision !== requests.revision) continue;
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    }
  } finally {
    requests.readers -= 1;
    releaseHomeFavoriteRequests(homeId, requests);
  }
};

export const getHomeRecentActivity = async (
  homeId: string,
  limit = 5
): Promise<HomeActivityItemResponse[]> => {
  return cachedFetch(
    homeRecentActivityKey(homeId, limit),
    async () => {
      const response = await apiClient.get(
        `/homes/${encodeURIComponent(homeId)}/devices/recent-activity`,
        { params: { limit } }
      );
      return response.data.result;
    },
    { ttlMs: 15_000 }
  );
};

export const getDevicesByRoom = async (roomId: string): Promise<DeviceResponse[]> => {
  const response = await apiClient.get(`/rooms/${roomId}/devices`);
  return response.data.result;
};

export const getDeviceEnergy = async (deviceId: string, period = '30D'): Promise<DeviceEnergyBreakdown> => {
  return getEnergyApiDeviceEnergy(deviceId, period);
};

export const getDeviceDetail = async (deviceId: string): Promise<DeviceResponse> => {
  const response = await apiClient.get(`/devices/${deviceId}`);
  return response.data.result;
};

export const setDeviceFavorite = async (homeId: string, deviceId: string, favorite: boolean): Promise<DeviceResponse> => {
  const requests = getHomeFavoriteRequests(homeId);
  const deadline = AbortSignal.timeout(FAVORITE_WRITE_TIMEOUT_MS);
  const write = apiClient.put<ApiResponse<DeviceResponse>>(
    `/devices/${encodeURIComponent(deviceId)}/favorite`, { favorite },
    { signal: deadline },
  ).then(({ data }) => {
    if (!data.result || data.result.isFavorite !== favorite) {
      throw new Error('Không nhận được trạng thái yêu thích đã lưu.');
    }
    return data.result;
  }).catch((error: unknown) => {
    if (deadline.aborted) throw new Error('Hết thời gian chờ lưu thiết bị yêu thích.');
    throw error;
  }).finally(() => {
    // A timed-out request can still have committed on the server.
    invalidateCache(homeDevicesKey(homeId));
    requests.revision += 1;
    requests.writes.delete(write);
    releaseHomeFavoriteRequests(homeId, requests);
  });
  requests.writes.add(write);
  return write;
};

export const updateDeviceConfig = async (deviceId: string, request: DeviceUpdateRequest): Promise<DeviceResponse> => {
  const response = await apiClient.put(`/devices/${deviceId}`, request);
  invalidateDeviceMutations(deviceId);
  return response.data.result;
};

export const removeDevice = async (deviceId: string): Promise<void> => {
  await apiClient.delete(`/devices/${deviceId}`);
  invalidateDeviceMutations(deviceId);
};

export const getDeviceHistory = async (deviceId: string): Promise<DeviceStateHistoryResponse[]> => {
  return cachedFetch(
    deviceHistoryKey(deviceId),
    async () => {
      const response = await apiClient.get(`/devices/${deviceId}/history`);
      return response.data.result;
    },
    { ttlMs: 20_000 }
  );
};

export const sendDeviceCommand = async (
  deviceId: string,
  action: string,
  parameters?: Record<string, unknown>,
): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/command`, {
    action,
    parameters: parameters || {}
  });
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const sendRoomCommand = async (
  roomId: string,
  action: string,
  parameters?: Record<string, unknown>,
): Promise<DeviceCommandResult[]> => {
  const response = await apiClient.post(`/rooms/${roomId}/command`, {
    action,
    parameters: parameters || {}
  });
  invalidateCache('devices:home:');
  return response.data.result;
};

export const sendManualPowerCommand = async (deviceId: string, action: 'TURN_ON' | 'TURN_OFF'): Promise<ManualCommandResponse> => {
  const command = await sendDeviceCommand(deviceId, action);
  invalidateDeviceMutations(deviceId);
  return {
    command,
    overrideUntil: null,
  };
};

export const cancelDeviceAutomation = async (deviceId: string, minutes: number = 30): Promise<string> => {
  const response = await apiClient.post(`/devices/${deviceId}/automation/cancel`, { minutes });
  invalidateDeviceMutations(deviceId);
  return response.data.result;
};

export const resumeDeviceAutomation = async (deviceId: string): Promise<void> => {
  await apiClient.post(`/devices/${deviceId}/automation/resume`);
  invalidateDeviceMutations(deviceId);
};

export const getDeviceOverrideHistory = async (deviceId: string): Promise<ManualOverrideRecord[]> => {
  const response = await apiClient.get(`/devices/${deviceId}/automation/overrides`);
  return response.data.result;
};

// ===== Air Conditioner API =====
export const setAcPower = async (deviceId: string, power: boolean): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/power?power=${power}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const setAcTemperature = async (deviceId: string, temperature: number): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/temperature?temperature=${temperature}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const adjustAcTempUp = async (deviceId: string): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/temperature-plus`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const adjustAcTempDown = async (deviceId: string): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/temperature-minus`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const setAcFan = async (deviceId: string, fan: string): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/fan?fan=${fan}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const setAcMode = async (deviceId: string, mode: string): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/mode?mode=${mode}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const setAcSwing = async (deviceId: string, enabled: boolean): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/swing?enabled=${enabled}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const setAcTimer = async (deviceId: string, hour: number, halfHour = false): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/timer?hour=${hour}&halfHour=${halfHour}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const cancelAcTimer = async (deviceId: string): Promise<DeviceCommandResult> => {
  const response = await apiClient.post(`/devices/${deviceId}/air-conditioner/timer/cancel`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const getAcState = async (deviceId: string): Promise<DeviceCommandResult> => {
  const response = await apiClient.get(`/devices/${deviceId}/air-conditioner/state`);
  return response.data.result;
};

// ===== Gate API =====
export const openGate = async (deviceId: string, nodeId?: string): Promise<DeviceCommandResult> => {
  const params = nodeId ? `?nodeId=${nodeId}` : '';
  const response = await apiClient.post(`/devices/${deviceId}/gate/open${params}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const closeGate = async (deviceId: string, nodeId?: string): Promise<DeviceCommandResult> => {
  const params = nodeId ? `?nodeId=${nodeId}` : '';
  const response = await apiClient.post(`/devices/${deviceId}/gate/close${params}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const stopGate = async (deviceId: string, nodeId?: string): Promise<DeviceCommandResult> => {
  const params = nodeId ? `?nodeId=${nodeId}` : '';
  const response = await apiClient.post(`/devices/${deviceId}/gate/stop${params}`);
  invalidateDeviceMutations(deviceId);
  return unwrapCommandResult(response);
};

export const getGateState = async (deviceId: string): Promise<{ deviceId: string; state: string; currentState: Record<string, unknown> }> => {
  const response = await apiClient.get(`/devices/${deviceId}/gate/state`);
  return response.data.result;
};

export const exportDeviceHistoryCsv = async (deviceId: string, filename?: string): Promise<void> => {
  const response = await apiClient.get(`/devices/${deviceId}/history/export`, {
    responseType: 'blob',
  });
  const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename || `device_audit_${deviceId}.csv`);
  document.body.appendChild(link);
  link.click();
  link.parentNode?.removeChild(link);
  window.URL.revokeObjectURL(url);
};

export const exportHomeDeviceHistoryCsv = async (homeId: string, filename?: string): Promise<void> => {
  const response = await apiClient.get(`/homes/${homeId}/devices/history/export`, {
    responseType: 'blob',
  });
  const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename || `home_audit_${homeId}.csv`);
  document.body.appendChild(link);
  link.click();
  link.parentNode?.removeChild(link);
  window.URL.revokeObjectURL(url);
};

export const getDeviceUptime = async (deviceId: string, days = 7): Promise<DeviceUptimeResponse> => {
  return cachedFetch(
    deviceUptimeKey(deviceId, days),
    async () => {
      const response = await apiClient.get(`/devices/${deviceId}/analytics/uptime`, {
        params: { days },
      });
      return response.data.result;
    },
    { ttlMs: 45_000 }
  );
};

export const getDeviceHealth = async (deviceId: string): Promise<DeviceHealthResponse> => {
  return cachedFetch(
    deviceHealthKey(deviceId),
    async () => {
      const response = await apiClient.get(`/devices/${deviceId}/health`);
      return response.data.result;
    },
    { ttlMs: 45_000 }
  );
};

export const exportDeviceHistoryExcel = async (
  deviceId: string,
  filename?: string,
  from?: string,
  to?: string
): Promise<void> => {
  const response = await apiClient.get(`/devices/${deviceId}/history/export/excel`, {
    responseType: 'blob',
    params: {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    },
  });
  const blob = new Blob([response.data], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename || `device_history_${deviceId}.xlsx`);
  document.body.appendChild(link);
  link.click();
  link.parentNode?.removeChild(link);
  window.URL.revokeObjectURL(url);
};

export const extendDeviceAutomation = async (deviceId: string, hours = 1): Promise<string> => {
  const response = await apiClient.post(`/devices/${deviceId}/automation/extend`, { hours });
  invalidateDeviceMutations(deviceId);
  return response.data.result;
};

// ===== Admin Device Onboarding & QR API =====
export interface AdminCreateDevicePayload {
  name?: string;
  deviceType: string;
  model?: string;
  serialNumber: string;
  nodeCode?: string;
  localId?: string;
  icon?: string;
  capabilities?: Record<string, string[]>;
}

export interface QrInfo {
  payload: string;
  token: string;
  expiresAt: string;
  singleUse: boolean;
}

export interface AdminDeviceCreatedResponse {
  device: DeviceResponse;
  qr: QrInfo;
}

export const adminCreateDevice = async (payload: AdminCreateDevicePayload): Promise<AdminDeviceCreatedResponse> => {
  const response = await apiClient.post('/admin/devices', payload);
  invalidateCache('devices:home:');
  return response.data.result;
};

export const adminGetDeviceQr = async (deviceId: string): Promise<QrInfo> => {
  const response = await apiClient.get(`/admin/devices/${deviceId}/qr`);
  return response.data.result;
};

export const adminRegenerateQr = async (deviceId: string): Promise<QrInfo> => {
  const response = await apiClient.post(`/admin/devices/${deviceId}/qr/regenerate`);
  return response.data.result;
};

export const getHomeDeviceCapabilities = async (homeId: string): Promise<import('../types/automation').HomeCapabilitiesResponse> => {
  const response = await apiClient.get(`/homes/${homeId}/device-capabilities`);
  return response.data.result;
};

export const getDeviceCapabilities = async (deviceId: string): Promise<import('../types/automation').DeviceCapabilityInfo> => {
  const response = await apiClient.get(`/devices/${deviceId}/capabilities`);
  return response.data.result;
};

// Device Shadow (Desired vs Reported State)
export const getDeviceShadow = async (deviceId: string): Promise<DeviceShadowResponse> => {
  return cachedFetch(
    deviceShadowKey(deviceId),
    async () => {
      const response = await apiClient.get(`/devices/${deviceId}/shadow`);
      return response.data.result;
    },
    { ttlMs: 20_000 }
  );
};

export const updateDesiredShadow = async (
  deviceId: string,
  desiredState: Record<string, unknown>
): Promise<DeviceShadowResponse> => {
  const response = await apiClient.put(`/devices/${deviceId}/shadow/desired`, desiredState);
  invalidateDeviceMutations(deviceId);
  return response.data.result;
};

export const reconcileDeviceShadow = async (deviceId: string): Promise<DeviceShadowResponse> => {
  const response = await apiClient.post(`/devices/${deviceId}/shadow/reconcile`);
  invalidateDeviceMutations(deviceId);
  return response.data.result;
};
