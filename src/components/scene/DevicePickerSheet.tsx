import React, { useState, useMemo } from 'react';
import type { DeviceSummary } from '../../types/automation';
import type { RoomResponse } from '../../types/room';
import { Icon, type IconName } from '../ui/LucideIcon';
import { getFigmaIconForDevice } from './ScenePage';

interface DevicePickerSheetProps {
  devices: DeviceSummary[];
  selectedDeviceId?: string;
  onSelect: (device: DeviceSummary) => void;
  onClose: () => void;
  /** all: controllable selectable, sensors shown read-only; any: everything selectable; sensors-only: only sensors listed. */
  filterMode?: 'all' | 'any' | 'sensors-only' | 'actionable-only';
  title?: string;
  /** Home rooms; their `floor` adds a floor filter when the home has 2+ floors. */
  rooms?: RoomResponse[];
}

const SENSOR_TYPES = ['SENSOR', 'TEMP_HUMID', 'MOTION', 'SMOKE', 'DOOR_SENSOR', 'WATER_LEAK', 'DHT', 'PIR', 'LDR'];

export function isDeviceControllable(device: DeviceSummary): boolean {
  if (device.sensor === true && !device.actionable) return false;
  const type = (device.deviceType || '').toUpperCase();
  return !SENSOR_TYPES.some((s) => type.includes(s));
}

export function isSensorDevice(device: DeviceSummary): boolean {
  if (device.sensor === true) return true;
  const type = (device.deviceType || '').toUpperCase();
  return SENSOR_TYPES.some((s) => type.includes(s));
}

export function getDeviceTypeLabel(device: DeviceSummary): string {
  const type = (device.deviceType || '').toUpperCase();
  if (type.includes('LED_RGB') || (type.includes('LIGHT') && type.includes('RGB'))) return 'Đèn RGB';
  if (type.includes('LIGHT') || type.includes('LED') || type.includes('LAMP')) return 'Đèn chiếu sáng';
  if (type.includes('AC') || type.includes('AIR')) return 'Điều hòa';
  if (type.includes('GATE') || type.includes('ROLLING_DOOR') || type.includes('DOOR')) return 'Cổng tự động';
  if (type.includes('FAN')) return 'Quạt điện';
  if (type.includes('PUMP')) return 'Máy bơm';
  if (type.includes('LOCK')) return 'Khóa thông minh';
  if (type.includes('SOCKET') || type.includes('PLUG')) return 'Ổ cắm điện';
  if (type.includes('SENSOR') || type.includes('TEMP')) return 'Cảm biến';
  if (type.includes('CURTAIN') || type.includes('BLIND')) return 'Rèm cửa';
  if (type === 'TV' || type.includes('TELEVISION')) return 'Tivi';
  return device.deviceType || 'Thiết bị';
}

export const DevicePickerSheet: React.FC<DevicePickerSheetProps> = ({
  devices,
  selectedDeviceId,
  onSelect,
  onClose,
  filterMode = 'all',
  title,
  rooms: homeRooms,
}) => {
  const [search, setSearch] = useState('');
  const [selectedRoom, setSelectedRoom] = useState<string>('Tất cả');
  const [selectedFloor, setSelectedFloor] = useState<number | null>(null);

  const floorOf = useMemo(() => {
    const byRoom = new Map((homeRooms ?? []).map((r) => [r.id, r.floor ?? null]));
    return (d: DeviceSummary) => (d.roomId ? byRoom.get(d.roomId) ?? null : null);
  }, [homeRooms]);

  const floors = useMemo(
    () => Array.from(new Set((homeRooms ?? []).map((r) => r.floor).filter((f): f is number => f != null))).sort((a, b) => a - b),
    [homeRooms]
  );

  // Extract available rooms (only those on the chosen floor, and only rooms holding a device this picker lists)
  const rooms = useMemo(() => {
    const set = new Set<string>();
    devices.forEach((d) => {
      if (filterMode === 'sensors-only' && isDeviceControllable(d)) return;
      if (selectedFloor !== null && floorOf(d) !== selectedFloor) return;
      const room = d.roomName || d.room || 'Khác';
      set.add(room);
    });
    return ['Tất cả', ...Array.from(set)];
  }, [devices, selectedFloor, floorOf, filterMode]);

  // Separate controllable devices vs read-only sensors
  const { controllable, sensors } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = devices.filter((d) => {
      const matchSearch =
        !q ||
        d.name.toLowerCase().includes(q) ||
        (d.roomName && d.roomName.toLowerCase().includes(q)) ||
        (d.deviceType && d.deviceType.toLowerCase().includes(q));

      const room = d.roomName || d.room || 'Khác';
      const matchRoom = selectedRoom === 'Tất cả' || room === selectedRoom;

      const matchFloor = selectedFloor === null || floorOf(d) === selectedFloor;

      return matchSearch && matchRoom && matchFloor;
    });

    const ctrl: DeviceSummary[] = [];
    const sens: DeviceSummary[] = [];

    filtered.forEach((d) => {
      if (isDeviceControllable(d)) {
        ctrl.push(d);
      } else {
        sens.push(d);
      }
    });

    return { controllable: ctrl, sensors: sens };
  }, [devices, search, selectedRoom, selectedFloor, floorOf]);

  // Choose selectable vs non-selectable based on filterMode
  const isSensorsMode = filterMode === 'sensors-only';
  // [selectable, shown read-only]; "any" lists sensors first because conditions usually watch a sensor.
  const [selectableDevices, nonSelectableDevices] = {
    all: [controllable, sensors],
    any: [[...sensors, ...controllable], []],
    'sensors-only': [sensors, []],
    'actionable-only': [controllable, []],
  }[filterMode];
  const nonSelectableTitle = isSensorsMode ? `Thiết bị khác (${controllable.length})` : `Cảm biến (${sensors.length})`;
  const nonSelectableCaption = isSensorsMode ? 'Không phải cảm biến' : 'Chỉ đọc · không thể điều khiển';

  // Group selectable devices by room
  const groupedSelectable = useMemo(() => {
    const groups: Record<string, DeviceSummary[]> = {};
    selectableDevices.forEach((d) => {
      const room = d.roomName || d.room || 'Phòng khác';
      if (!groups[room]) groups[room] = [];
      groups[room].push(d);
    });
    return groups;
  }, [selectableDevices]);

  return (
    <div className="sub-sheet-layer">
      <header className="sub-sheet-header">
        <strong>{title || (isSensorsMode ? 'Chọn cảm biến' : 'Chọn thiết bị')}</strong>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="Đóng"
        >
          <span className="text-xl leading-none">×</span>
        </button>
      </header>

      <div className="sub-sheet-scroll">
        {/* Search Field */}
        <input
          autoFocus
          className="picker-search search"
          placeholder={isSensorsMode ? "Tìm theo tên cảm biến hoặc phòng..." : "Tìm theo tên thiết bị hoặc phòng..."}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        {/* Floor Filter Strip (only for multi-floor homes) */}
        {floors.length > 1 && (
          <div className="picker-room-chips" role="group" aria-label="Lọc theo tầng">
            {[null, ...floors].map((floor) => (
              <button
                key={floor ?? 'all'}
                type="button"
                className={`command-chip ${selectedFloor === floor ? 'active' : ''}`}
                aria-pressed={selectedFloor === floor}
                onClick={() => {
                  setSelectedFloor(floor);
                  setSelectedRoom('Tất cả');
                }}
              >
                {floor === null ? 'Tất cả tầng' : `Tầng ${floor}`}
              </button>
            ))}
          </div>
        )}

        {/* Room Filter Strip */}
        <div className="picker-room-chips">
          {rooms.map((room) => (
            <button
              key={room}
              type="button"
              className={`command-chip ${selectedRoom === room ? 'active' : ''}`}
              onClick={() => setSelectedRoom(room)}
            >
              {room}
            </button>
          ))}
        </div>

        {/* Selectable Devices Grouped by Room */}
        {Object.keys(groupedSelectable).length > 0 ? (
          Object.entries(groupedSelectable).map(([roomName, roomDevs]) => (
            <div key={roomName} className="space-y-2">
              <span className="text-[11px] font-bold text-[var(--secondary)] uppercase tracking-wider block">
                {roomName} ({roomDevs.length})
              </span>
              <div className="space-y-2">
                {roomDevs.map((dev) => {
                  const isSelected = dev.id === selectedDeviceId;
                  const isOnline = dev.online !== false && dev.status !== 'OFFLINE';
                  const iconName: IconName = isSensorsMode ? 'activity' : getFigmaIconForDevice(dev.deviceType, dev.name);

                  return (
                    <div
                      key={dev.id}
                      role="button"
                      tabIndex={0}
                      className={`picker-device-row ${isSelected ? 'selected' : ''}`}
                      onClick={() => {
                        onSelect(dev);
                        onClose();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          onSelect(dev);
                          onClose();
                        }
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="action-step-bubble-36">
                          <Icon name={iconName} size={18} />
                        </div>
                        <div className="min-w-0">
                          <strong className="text-xs font-semibold text-[var(--text)] block truncate">
                            {dev.name}
                          </strong>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-[10px] text-[var(--tertiary)]">
                              {getDeviceTypeLabel(dev)}
                            </span>
                            <span className="text-[10px] text-[var(--tertiary)]">·</span>
                            <span className="flex items-center gap-1 text-[10px]">
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                                }`}
                              />
                              <span className={isOnline ? 'text-emerald-600' : 'text-slate-400'}>
                                {isOnline ? 'Trực tuyến' : 'Ngoại tuyến'}
                              </span>
                            </span>
                          </div>
                        </div>
                      </div>

                      {isSelected && (
                        <div className="w-6 h-6 rounded-full bg-[var(--accent)] text-white flex items-center justify-center shrink-0">
                          <Icon name="check" size={14} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        ) : selectableDevices.length === 0 && nonSelectableDevices.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--tertiary)]">
            {filterMode === 'sensors-only' ? 'Không tìm thấy cảm biến nào phù hợp.' : 'Không tìm thấy thiết bị nào phù hợp.'}
          </div>
        ) : null}

        {/* Non-selectable Devices Section (Dimmed, non-selectable) */}
        {nonSelectableDevices.length > 0 && (
          <div className="mt-4 pt-4 border-t border-[var(--border)] space-y-2 opacity-60">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-[var(--tertiary)] uppercase tracking-wider">
                {nonSelectableTitle}
              </span>
              <span className="text-[10px] text-[var(--tertiary)] italic">
                {nonSelectableCaption}
              </span>
            </div>
            <div className="space-y-2">
              {nonSelectableDevices.map((dev) => (
                <div
                  key={dev.id}
                  className="picker-device-row disabled"
                  title={`${dev.name} - ${nonSelectableCaption}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="action-step-bubble-36">
                      <Icon name={isSensorsMode ? getFigmaIconForDevice(dev.deviceType, dev.name) : 'activity'} size={18} />
                    </div>
                    <div className="min-w-0">
                      <strong className="text-xs text-[var(--text)] block truncate">
                        {dev.name}
                      </strong>
                      <span className="text-[10px] text-[var(--tertiary)]">
                        {dev.roomName || 'Thiết bị'} · {nonSelectableCaption}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
