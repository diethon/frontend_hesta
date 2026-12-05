import type { DeviceSummary } from '../../types/automation';
import type { SceneResponse, SceneActionResponse, SceneActionRequest, SceneActionType, UpdateSceneRequest, DeviceResponse } from '../../types/scene';
import { SCENE_VALUE_KEY, actionLabel, describeActionValue, getDeviceActions } from '../deviceActionOptions.ts';
import { formatMultiActionSummary } from '../device/deviceMultiActionHelpers.ts';

export type AnyDevice = DeviceSummary | DeviceResponse;

export interface DraftSceneAction { deviceId: string; action: string; value: string }


// Keep this list aligned with supported Scene actions.
const sceneActionCodes = [
  'TURN_ON',
  'TURN_OFF',
  'TOGGLE',
  'SET_BRIGHTNESS',
  'SET_COLOR',
  'SET_RGB',
  'SET_TEMPERATURE',
  'SET_SPEED',
  'SET_FAN',
  'SET_MODE',
  'SET_ANGLE',
  'VOL_UP',
  'VOL_DOWN',
  'MUTE',
  'CH_UP',
  'CH_DOWN',
  'ENABLE_AUTO_LIGHT',
  'DISABLE_AUTO_LIGHT',
  'OPEN',
  'CLOSE',
  'STOP',
  'SET_STATE',
] as const satisfies readonly SceneActionType[];

/** Same per-device commands as automation, so both send only what the firmware accepts. */
export function getSceneDeviceActions(device?: AnyDevice, allowedTypes: readonly SceneActionType[] = sceneActionCodes) {
  return getDeviceActions(device).filter((option) => allowedTypes.length === 0 || (allowedTypes as readonly string[]).includes(option.code));
}

export function sceneActionsToDraft(actions: SceneActionResponse[]): DraftSceneAction[] {
  return [...actions].sort((first, second) => first.order - second.order).map((action) => ({
    deviceId: action.targetDeviceId,
    action: action.action,
    value: action.value == null ? '' : typeof action.value === 'string' ? action.value : JSON.stringify(action.value),
  }));
}

export function sceneToggleInput(scene: SceneResponse): UpdateSceneRequest {
  return { name: scene.name, icon: scene.icon, description: scene.description, enabled: !scene.enabled };
}

export function buildSceneActionInput(item: DraftSceneAction, order: number, devices: AnyDevice[], allowedTypes: readonly SceneActionType[] = sceneActionCodes): SceneActionRequest {
  const device = devices.find((candidate) => candidate.id === item.deviceId);
  if (!device) throw new Error(`Hành động ${order + 1} chưa chọn thiết bị.`);

  const rawAction = item.action.trim();
  const rawValue = item.value.trim();

  if (rawAction === 'SET_STATE') {
    let value: unknown;
    try {
      value = JSON.parse(rawValue) as unknown;
    } catch {
      throw new Error(`Dữ liệu của hành động ${order + 1} phải là JSON hợp lệ.`);
    }
    if (!value || Array.isArray(value) || typeof value !== 'object' || !Object.keys(value).length) {
      throw new Error(`Dữ liệu của hành động ${order + 1} không được rỗng.`);
    }
    return { targetDeviceId: device.id, action: 'SET_STATE', value, order };
  }

  const option = getSceneDeviceActions(device, allowedTypes).find((candidate) => candidate.code === item.action);
  if (!option) throw new Error(`Hành động ${order + 1} không phù hợp với thiết bị đã chọn.`);

  let value: unknown = null;
  if (option.valueKind === 'percentage' || option.valueKind === 'number') {
    const number = Number(rawValue);
    if (!rawValue || !Number.isFinite(number)
      || (option.valueKind === 'percentage' && (!Number.isInteger(number) || number < 0 || number > 100))) {
      throw new Error(`${option.valueLabel} của hành động ${order + 1} không hợp lệ.`);
    }
    value = number;
  } else if (option.valueKind === 'json') {
    try { value = JSON.parse(rawValue) as unknown; } catch { throw new Error(`Trạng thái của hành động ${order + 1} phải là JSON hợp lệ.`); }
    if (!value || Array.isArray(value) || typeof value !== 'object' || !Object.keys(value).length) {
      throw new Error(`Trạng thái của hành động ${order + 1} phải là một đối tượng JSON không rỗng.`);
    }
  } else if (option.valueKind === 'text' || option.valueKind === 'color') {
    value = rawValue || (option.valueKind === 'color' ? (option.defaultValue || '#ffc107') : '');
  }

  return { targetDeviceId: device.id, action: option.code as SceneActionType, value, order };
}

export function formatSceneAction(action: SceneActionResponse, devices?: AnyDevice[]): string {
  if (action.action === 'SET_STATE') {
    const parsed = typeof action.value === 'string' ? (() => { try { return JSON.parse(action.value); } catch { return action.value; } })() : action.value;
    return formatMultiActionSummary(action.action, parsed, devices, action.targetDeviceId);
  }
  const label = actionLabel(action.action);
  if (action.value == null || action.value === '') return label;
  const key = SCENE_VALUE_KEY[action.action];
  if (key) return `${label}: ${describeActionValue(action.action, { [key]: action.value })}`;
  const act = action.action as string;
  if (act === 'SET_COLOR' || act === 'SET_RGB') return `${label}: ${action.value}`;
  return `${label}: ${typeof action.value === 'object' ? JSON.stringify(action.value) : action.value}`;
}
