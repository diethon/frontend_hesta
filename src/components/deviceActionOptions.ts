import type { DeviceSummary } from '../types/automation';
import { isAcDevice, normalizeDeviceCapabilities } from './device/deviceHelpers.ts';

export type ActionValueKind = 'none' | 'percentage' | 'number' | 'text' | 'color' | 'json';
export type ActionOption = { code: string; label: string; valueLabel?: string; defaultValue: string } & (
  | { valueKind: Extract<ActionValueKind, 'none' | 'json'>; parameterKey?: never }
  | { valueKind: Extract<ActionValueKind, 'percentage' | 'number' | 'text' | 'color'>; parameterKey: string }
);

export const actionOptions: ActionOption[] = [
  { code: 'TURN_ON', label: 'Bật nguồn', valueKind: 'none', defaultValue: '' },
  { code: 'TURN_OFF', label: 'Tắt nguồn', valueKind: 'none', defaultValue: '' },
  { code: 'TOGGLE', label: 'Đổi bật ⇄ tắt', valueKind: 'none', defaultValue: '' },
  { code: 'SET_BRIGHTNESS', label: 'Đặt độ sáng', valueKind: 'percentage', valueLabel: 'Độ sáng (%)', parameterKey: 'level', defaultValue: '50' },
  { code: 'SET_RGB', label: 'Đặt màu RGB', valueKind: 'color', valueLabel: 'Mã màu RGB (HEX)', parameterKey: 'color', defaultValue: '#ffc107' },
  { code: 'SET_COLOR', label: 'Đổi màu', valueKind: 'color', valueLabel: 'Mã màu (HEX hoặc RGB)', parameterKey: 'color', defaultValue: '#ffc107' },
  { code: 'SET_TEMPERATURE', label: 'Đặt nhiệt độ', valueKind: 'number', valueLabel: 'Nhiệt độ (°C)', parameterKey: 'temperature', defaultValue: '26' },
  { code: 'SET_SPEED', label: 'Đặt tốc độ', valueKind: 'percentage', valueLabel: 'Tốc độ (%)', parameterKey: 'speed', defaultValue: '50' },
  { code: 'SET_MODE', label: 'Đặt chế độ', valueKind: 'text', valueLabel: 'Chế độ', parameterKey: 'mode', defaultValue: 'COOL' },
  { code: 'OPEN', label: 'Mở cửa', valueKind: 'none', defaultValue: '' },
  { code: 'CLOSE', label: 'Đóng cửa', valueKind: 'none', defaultValue: '' },
  { code: 'STOP', label: 'Dừng cửa', valueKind: 'none', defaultValue: '' },
  { code: 'SET_STATE', label: 'Đặt trạng thái nâng cao', valueKind: 'json', valueLabel: 'Trạng thái (JSON)', defaultValue: '' },
];

// Automation-only commands (scene and twin keep their own lists); values match the firmware.
const automationOnlyOptions: ActionOption[] = [
  { code: 'SET_FAN', label: 'Đặt tốc độ quạt', valueKind: 'text', valueLabel: 'Tốc độ quạt', parameterKey: 'fan', defaultValue: 'AUTO' },
  { code: 'SET_ANGLE', label: 'Đặt góc mở', valueKind: 'number', valueLabel: 'Góc mở (°)', parameterKey: 'angle', defaultValue: '90' },
  { code: 'VOL_UP', label: 'Tăng âm lượng', valueKind: 'none', defaultValue: '' },
  { code: 'VOL_DOWN', label: 'Giảm âm lượng', valueKind: 'none', defaultValue: '' },
  { code: 'MUTE', label: 'Tắt / mở tiếng', valueKind: 'none', defaultValue: '' },
  { code: 'CH_UP', label: 'Kênh tiếp theo', valueKind: 'none', defaultValue: '' },
  { code: 'CH_DOWN', label: 'Kênh trước', valueKind: 'none', defaultValue: '' },
  { code: 'ENABLE_AUTO_LIGHT', label: 'Bật tự sáng khi có người', valueKind: 'none', defaultValue: '' },
  { code: 'DISABLE_AUTO_LIGHT', label: 'Tắt tự sáng khi có người', valueKind: 'none', defaultValue: '' },
];

/** Label for any command, including the automation-only ones. */
export function actionLabel(code: string): string {
  return [...actionOptions, ...automationOnlyOptions].find((o) => o.code === code)?.label ?? code;
}

/** Scenes store one plain value per command; this is the parameter it stands for. */
export const SCENE_VALUE_KEY: Record<string, string> = {
  SET_BRIGHTNESS: 'level',
  SET_TEMPERATURE: 'temperature',
  SET_SPEED: 'speed',
  SET_FAN: 'fan',
  SET_MODE: 'mode',
  SET_ANGLE: 'angle',
};

/** Fan firmware takes speed 1–3, not a percentage. */
export const FAN_SPEED_LEVELS = [
  { value: 1, label: 'Số 1' },
  { value: 2, label: 'Số 2' },
  { value: 3, label: 'Số 3' },
];

/** Daikin AC firmware: SET_FAN { fan } and SET_MODE { mode }. */
export const AC_FAN_SPEEDS = [
  { value: 'AUTO', label: 'Tự động' },
  { value: 'QUIET', label: 'Êm' },
  { value: 'LOW', label: 'Thấp' },
  { value: 'MID', label: 'Vừa' },
  { value: 'HIGH', label: 'Cao' },
  { value: 'TURBO', label: 'Turbo' },
];

export const AC_MODES = [
  { value: 'COOL', label: 'Làm mát' },
  { value: 'HEAT', label: 'Sưởi' },
  { value: 'DRY', label: 'Hút ẩm' },
  { value: 'FAN', label: 'Quạt' },
];

/** The chosen value in words, e.g. "số 2", "tự động", "45°"; '' when the command has none. */
export function describeActionValue(code: string, parameters?: Record<string, unknown>): string {
  const p = parameters ?? {};
  const pick = (list: { value: string | number; label: string }[], v: unknown) =>
    list.find((o) => String(o.value) === String(v).toUpperCase())?.label.toLowerCase() ?? String(v ?? '');
  switch (code) {
    case 'SET_BRIGHTNESS': return `${p.level ?? p.brightness ?? 50}%`;
    case 'SET_TEMPERATURE': return `${p.temperature ?? 26}°C`;
    case 'SET_SPEED': return `số ${p.speed ?? 2}`;
    case 'SET_FAN': return pick(AC_FAN_SPEEDS, p.fan ?? 'AUTO');
    case 'SET_MODE': return pick(AC_MODES, p.mode ?? 'COOL');
    case 'SET_ANGLE': return `${p.angle ?? 90}°`;
    default: return '';
  }
}

const defaultActionsByDeviceType: Record<string, string[]> = {
  LIGHT: ['TURN_ON', 'TURN_OFF', 'TOGGLE', 'SET_BRIGHTNESS'],
  LED: ['TURN_ON', 'TURN_OFF', 'TOGGLE', 'SET_BRIGHTNESS'],
  LED_RGB: ['TURN_ON', 'TURN_OFF', 'TOGGLE', 'SET_BRIGHTNESS', 'SET_RGB', 'SET_COLOR'],
  FAN: ['TURN_ON', 'TURN_OFF', 'TOGGLE', 'SET_SPEED'],
  AC: ['TURN_ON', 'TURN_OFF', 'TOGGLE', 'SET_TEMPERATURE', 'SET_MODE', 'SET_FAN'],
  AIR_CONDITIONER: ['TURN_ON', 'TURN_OFF', 'TOGGLE', 'SET_TEMPERATURE', 'SET_MODE', 'SET_FAN'],
  TV: ['TURN_ON', 'TURN_OFF', 'TOGGLE', 'VOL_UP', 'VOL_DOWN', 'MUTE', 'CH_UP', 'CH_DOWN'],
  SOCKET: ['TURN_ON', 'TURN_OFF', 'TOGGLE'],
  SMART_PLUG: ['TURN_ON', 'TURN_OFF', 'TOGGLE'],
  // Firmware reports the pump as PUMP; the catalog calls it WATER_PUMP.
  WATER_PUMP: ['TURN_ON', 'TURN_OFF', 'TOGGLE'],
  PUMP: ['TURN_ON', 'TURN_OFF', 'TOGGLE'],
  GATE: ['OPEN', 'CLOSE', 'STOP'],
  GATE_MOTOR: ['OPEN', 'CLOSE', 'STOP'],
  ROLLING_DOOR: ['OPEN', 'CLOSE', 'STOP'],
  DOOR: ['OPEN', 'CLOSE', 'STOP', 'SET_ANGLE'],
  CURTAIN: ['OPEN', 'CLOSE', 'STOP'],
};

export function getDeviceActions(device?: DeviceSummary | any): ActionOption[] {
  if (!device) return [];
  const normalizedCaps = normalizeDeviceCapabilities(device.capabilities);
  let allowed: string[] = [];

  if (Object.keys(normalizedCaps).length > 0) {
    allowed = Object.values(normalizedCaps).flat();
    for (const key of Object.keys(normalizedCaps)) {
      const uKey = key.toUpperCase();
      if (uKey === 'POWER' && !allowed.some((a) => ['TURN_ON', 'TURN_OFF', 'TOGGLE'].includes(a))) {
        allowed.push('TURN_ON', 'TURN_OFF', 'TOGGLE');
      }
      if ((uKey === 'COLOR' || uKey === 'RGB') && !allowed.includes('SET_RGB') && !allowed.includes('SET_COLOR')) {
        allowed.push('SET_RGB', 'SET_COLOR');
      }
      if (uKey === 'BRIGHTNESS' && !allowed.includes('SET_BRIGHTNESS')) {
        allowed.push('SET_BRIGHTNESS');
      }
      if ((uKey === 'CLIMATE' || uKey === 'TEMPERATURE') && !allowed.includes('SET_TEMPERATURE')) {
        allowed.push('SET_TEMPERATURE');
      }
      if ((uKey === 'SPEED' || uKey === 'FAN' || uKey === 'FANSPEED') && !allowed.includes('SET_SPEED')) {
        allowed.push('SET_SPEED');
      }
      if (uKey === 'MODE' && !allowed.includes('SET_MODE')) {
        allowed.push('SET_MODE');
      }
      if ((uKey === 'GATE' || uKey === 'DOOR' || uKey === 'CURTAIN') && !allowed.includes('OPEN')) {
        allowed.push('OPEN', 'CLOSE', 'STOP');
      }
    }
    // Capabilities describe state (a sensor reports "temperature"); keep only commands this device type accepts.
    const upperType = (device.deviceType || '').trim().toUpperCase();
    const typeDefaults = defaultActionsByDeviceType[isAcDevice(device) ? 'AIR_CONDITIONER' : upperType];
    if (typeDefaults) {
      allowed = allowed.filter((a) => typeDefaults.includes(a) || (a === 'SET_SPEED' && typeDefaults.includes('SET_FAN')));
    } else if (upperType.includes('SENSOR')) {
      allowed = [];
    }
  } else {
    const isAc = isAcDevice(device);
    const effType = isAc ? 'AIR_CONDITIONER' : (device.deviceType?.toUpperCase() ?? '');
    allowed = defaultActionsByDeviceType[effType] ?? [];
  }

  if ((device.deviceType || '').trim().toUpperCase() === 'LIGHT') {
    allowed = allowed.filter((act) => {
      const upper = act.trim().toUpperCase();
      return upper !== 'SET_RGB' && upper !== 'SET_COLOR';
    });
  }

  // Cross-mapping equivalents
  if (allowed.includes('SET_RGB') && !allowed.includes('SET_COLOR')) allowed.push('SET_COLOR');
  if (allowed.includes('SET_COLOR') && !allowed.includes('SET_RGB')) allowed.push('SET_RGB');
  const type = (device.deviceType || '').trim().toUpperCase();
  const fanSpeed = allowed.some((a) => ['SET_SPEED', 'SET_FAN'].includes(a.trim().toUpperCase()));
  // The AC firmware only knows SET_FAN (AUTO/LOW/…); a fan only SET_SPEED (1–3). Offer exactly one.
  allowed = allowed.filter((a) => !['SET_SPEED', 'SET_FAN'].includes(a.trim().toUpperCase()));
  if (fanSpeed) allowed.push(isAcDevice(device) ? 'SET_FAN' : 'SET_SPEED');
  // Only the servo door takes an angle; only the garage light reports autoLight.
  if (type === 'DOOR') allowed.push('SET_ANGLE');
  if (device.currentState?.autoLight !== undefined) allowed.push('ENABLE_AUTO_LIGHT', 'DISABLE_AUTO_LIGHT');
  // Raw-state escape hatch only for devices that accept commands at all.
  if (allowed.length) allowed.push('SET_STATE');

  const allowedSet = new Set(allowed.map((v) => v.trim().toUpperCase()));
  return [...actionOptions, ...automationOnlyOptions].filter((option) => allowedSet.has(option.code));
}
