// Pure helpers for the automation rule editor: loading a rule into the form, templates, validation
// and list edits. Kept free of React so the editor component only wires state to the UI.
import type {
  AutomationRule,
  DeviceSummary,
  RuleActionInput,
  RuleConditionInput,
} from '../../types/automation';
import type { AutomationTemplate } from './TemplateGrid';

// Kept local (= DELAY_ACTION in types/automation): this file stays free of runtime imports.
const DELAY_ACTION = 'DELAY';

export type TriggerType = 'SENSOR' | 'EVENT' | 'SCHEDULE';
export type LogicalOp = 'AND' | 'OR';

export interface RuleDraftParts {
  triggerType: TriggerType;
  conditions: RuleConditionInput[];
  actions: RuleActionInput[];
}

/** Re-numbers `order` after any add/remove/move so it always matches the array index. */
export function withOrder<T extends { order: number }>(items: T[]): T[] {
  return items.map((item, index) => ({ ...item, order: index }));
}

export function removeAt<T extends { order: number }>(items: T[], index: number): T[] {
  return withOrder(items.filter((_, i) => i !== index));
}

export function moveItem<T extends { order: number }>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return items;
  const copy = [...items];
  const [moved] = copy.splice(from, 1);
  copy.splice(to, 0, moved);
  return withOrder(copy);
}

/** Converts a saved rule into editable form state. */
export function ruleToDraft(rule: AutomationRule): RuleDraftParts & { logicalOp: LogicalOp; mixedOps: boolean } {
  const conditions: RuleConditionInput[] = (rule.conditions || []).map((c, order) => ({
    deviceId: c.deviceId,
    groupId: c.groupId ?? undefined,
    attribute: c.attribute,
    operator: c.operator,
    expectedValue: c.expectedValue,
    logicalOperator: c.logicalOperator || 'AND',
    order,
  }));
  const actions: RuleActionInput[] = (rule.actions || []).map((a, order) => ({
    deviceId: a.deviceId,
    sceneId: a.sceneId,
    groupId: a.groupId ?? undefined,
    action: a.action,
    parameters: a.parameters || {},
    order,
  }));
  // The editor shows one AND/OR switch for all conditions; older rules may mix both.
  const ops = new Set(conditions.slice(1).map((c) => c.logicalOperator));
  return {
    triggerType: rule.triggerType || 'SENSOR',
    conditions,
    actions,
    mixedOps: ops.size > 1,
    logicalOp: ((conditions[1] ?? conditions[0])?.logicalOperator as LogicalOp) || 'AND',
  };
}

const turnOn = (): RuleActionInput => ({ action: 'TURN_ON', parameters: {}, order: 0 });

/** Starting conditions/actions for a template picked in the template grid. */
export function templateToDraft(template: AutomationTemplate): RuleDraftParts {
  if (template.id === 'blank') return { triggerType: 'SENSOR', conditions: [], actions: [] };
  switch (template.triggerType) {
    case 'SENSOR':
      return {
        triggerType: 'SENSOR',
        conditions: [{ attribute: 'motion', operator: 'EQ', expectedValue: true, logicalOperator: 'AND', order: 0 }],
        actions: [turnOn()],
      };
    case 'EVENT': {
      const isDoor = template.id === 'door-ac';
      const eventCode = template.sampleCondition?.expected || (isDoor ? 'DOOR_OPENED' : 'GAS_LEAK_DETECTED');
      const actionCode = template.sampleAction?.action || (isDoor ? 'TURN_OFF' : 'TURN_ON');
      return {
        triggerType: 'EVENT',
        conditions: [{ attribute: 'eventType', operator: 'EQ', expectedValue: eventCode, logicalOperator: 'AND', order: 0 }],
        actions: [{ action: actionCode, parameters: {}, order: 0 }],
      };
    }
    default:
      return { triggerType: 'SCHEDULE', conditions: [], actions: [turnOn()] };
  }
}

/** First thing the user still has to fill in, or null when the rule can be saved. */
export function validateRuleDraft(
  name: string,
  triggerType: TriggerType,
  conditions: RuleConditionInput[],
  actions: RuleActionInput[],
  activeScheduleCount = 0,
): string | null {
  if (!name.trim()) return 'Nhập tên quy tắc (tối đa 40 ký tự)';
  if (triggerType === 'SCHEDULE' && activeScheduleCount === 0) return 'Thêm ít nhất 1 giờ chạy';
  if (triggerType === 'SENSOR') {
    if (conditions.length === 0) return 'Thêm ít nhất 1 điều kiện cho cảm biến';
    if (conditions.some((c) => (c.groupId !== undefined ? !c.groupId : !c.deviceId))) return 'Chọn thiết bị hoặc nhóm cho điều kiện';
  }
  if (triggerType === 'EVENT' && !conditions[0]?.expectedValue) return 'Chọn sự kiện kích hoạt';
  if (actions.length === 0) return 'Thêm ít nhất 1 hành động thực thi';
  if (actions.every((a) => a.action === DELAY_ACTION)) return 'Thêm ít nhất 1 hành động ngoài bước chờ';
  const incomplete = actions.some((a) => {
    if (a.action === DELAY_ACTION) return !(Number(a.parameters?.seconds) >= 1);
    if (a.action === 'EXECUTE_SCENE') return !a.sceneId;
    return a.groupId !== undefined ? !a.groupId : !a.deviceId;
  });
  if (incomplete) return 'Chọn thiết bị, nhóm hoặc kịch bản cho hành động';
  return findRuleConflict(conditions, actions);
}

// Commands that set the same thing on a device: two of them before any wait clash or repeat.
const COMMAND_GROUPS: Record<string, string> = {
  TURN_ON: 'power', TURN_OFF: 'power', TOGGLE: 'power', SET_POWER: 'power',
  OPEN: 'aperture', CLOSE: 'aperture', STOP: 'aperture', SET_ANGLE: 'aperture',
  ENABLE_AUTO_LIGHT: 'autoLight', DISABLE_AUTO_LIGHT: 'autoLight',
  SET_RGB: 'color', SET_COLOR: 'color',
  SET_SPEED: 'speed', SET_FAN: 'speed',
};
const POWER_ATTRIBUTES = ['power', 'state'];

const targetOf = (x: { deviceId?: string; groupId?: string; sceneId?: string }) =>
  x.groupId ? `group:${x.groupId}` : x.sceneId ? `scene:${x.sceneId}` : `device:${x.deviceId ?? ''}`;

const sortedJson = (value: unknown): string =>
  JSON.stringify(value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    : value ?? null);

/**
 * A repeated condition, a repeated or clashing command on one device before any wait,
 * or a command that switches the very device a condition watches (the rule would undo or retrigger itself).
 */
export function findRuleConflict(conditions: RuleConditionInput[], actions: RuleActionInput[]): string | null {
  const conditionKey = (c: RuleConditionInput) =>
    `${targetOf(c)}|${c.attribute.toLowerCase()}|${c.operator}|${String(c.expectedValue)}`;
  for (let i = 0; i < conditions.length; i++) {
    const first = conditions.findIndex((c) => conditionKey(c) === conditionKey(conditions[i]));
    if (first < i) return `Điều kiện ${i + 1} trùng với điều kiện ${first + 1}`;
  }

  let segmentStart = 0;
  for (let i = 0; i < actions.length; i++) {
    const act = actions[i];
    if (act.action === DELAY_ACTION) {
      segmentStart = i + 1;
      continue;
    }
    const group = COMMAND_GROUPS[act.action] ?? act.action;
    for (let j = segmentStart; j < i; j++) {
      const prev = actions[j];
      if (targetOf(prev) !== targetOf(act) || (COMMAND_GROUPS[prev.action] ?? prev.action) !== group) continue;
      return prev.action === act.action && sortedJson(prev.parameters) === sortedJson(act.parameters)
        ? `Hành động ${i + 1} trùng với hành động ${j + 1}`
        : `Hành động ${i + 1} mâu thuẫn với hành động ${j + 1} trên cùng thiết bị. Thêm bước chờ ở giữa nếu muốn chạy lần lượt`;
    }
    if (group === 'power') {
      const watched = conditions.findIndex((c) => POWER_ATTRIBUTES.includes(c.attribute.toLowerCase()) && targetOf(c) === targetOf(act));
      if (watched >= 0) return `Hành động ${i + 1} bật/tắt chính thiết bị ở điều kiện ${watched + 1}, quy tắc sẽ tự kích hoạt lại hoặc không có tác dụng`;
    }
  }
  return null;
}

// ── Condition readings per device type ──

export const COMMON_ATTRIBUTES = [
  { key: 'temperature', label: 'Nhiệt độ', unit: '°C', kind: 'number' },
  { key: 'humidity', label: 'Độ ẩm', unit: '%', kind: 'number' },
  { key: 'motion', label: 'Chuyển động', unit: '', kind: 'boolean' },
  { key: 'light', label: 'Ánh sáng', unit: 'lux', kind: 'number' },
  { key: 'smoke', label: 'Khói', unit: '', kind: 'boolean' },
  { key: 'flame', label: 'Lửa', unit: '', kind: 'boolean' },
  { key: 'power', label: 'Công suất', unit: 'W', kind: 'number' },
  { key: 'state', label: 'Trạng thái', unit: '', kind: 'boolean' },
];

export const DEFAULT_THRESHOLDS: Record<string, number> = { temperature: 28, humidity: 60, light: 100, power: 100 };

const POWER_SWITCH = { key: 'power', label: 'Bật / tắt', unit: '', kind: 'boolean' };

const pick = (...keys: string[]) => COMMON_ATTRIBUTES.filter((a) => keys.includes(a.key));

/** The readings a condition may watch on this device; keys match what the backend stores in currentState. */
export function conditionAttributesFor(device?: DeviceSummary) {
  if (!device) return COMMON_ATTRIBUTES;
  const type = (device.deviceType || '').toUpperCase();
  // Sensors first: LIGHT_SENSOR must not fall into the lamp ("LIGHT") branch below.
  if (type.includes('TEMP') || type.includes('DHT')) return pick('temperature', 'humidity');
  if (type.includes('MOTION') || type.includes('PIR')) return pick('motion');
  if (type.includes('LUX') || type.includes('LIGHT_SENSOR') || type.includes('LDR')) return pick('light');
  if (type.includes('SMOKE') || type.includes('GAS')) return pick('smoke');
  if (type.includes('FLAME') || type.includes('FIRE')) return pick('flame');
  // A light, fan, plug…: "when it turns on/off" (its reported power ON/OFF).
  if (device.actionable && !device.sensor && !type.includes('SENSOR')) return [POWER_SWITCH];
  return COMMON_ATTRIBUTES;
}

/** Keeps the condition when the new device reports its reading, else switches to the device's first reading. */
export function fitConditionToDevice(condition: RuleConditionInput, device?: DeviceSummary): RuleConditionInput {
  const attrs = conditionAttributesFor(device);
  if (attrs.some((a) => a.key.toLowerCase() === condition.attribute.toLowerCase())) return condition;
  const [first] = attrs;
  return {
    ...condition,
    attribute: first.key,
    operator: first.kind === 'boolean' ? 'EQ' : 'GT',
    expectedValue: first.kind === 'boolean' ? true : DEFAULT_THRESHOLDS[first.key] ?? 0,
  };
}
