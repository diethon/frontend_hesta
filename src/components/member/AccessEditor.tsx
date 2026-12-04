import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  getMemberAccess,
  getHomeRooms,
  type AccessScope,
  type AccessLevel,
  type MemberAccessDetailResponse,
  type MemberDeviceAccessDto,
  type UpdateMemberAccessPayload,
} from '../../services/homeApi';
import { getDevicesByHome } from '../../services/deviceApi';
import { getErrorMessage } from '../../utils/errors';
import { notify } from '../ui/notify';
import { Icon } from '../home/HomeIcons';
import { ConfirmModal } from '../ui/ConfirmModal';
import { ChevronRight } from 'lucide-react';

export interface AccessEditorProps {
  homeId: string;
  targetUserId?: string;
  initialData?: MemberAccessDetailResponse;
  onChange?: (payload: UpdateMemberAccessPayload) => void;
  onSave?: (payload: UpdateMemberAccessPayload) => Promise<void>;
  showSaveButton?: boolean;
}

const LEVEL_ORDER: Record<AccessLevel, number> = {
  NONE: 0,
  VIEW: 1,
  CONTROL: 2,
};

export const AccessEditor: React.FC<AccessEditorProps> = ({
  homeId,
  targetUserId,
  initialData,
  onChange,
  onSave,
  showSaveButton = true,
}) => {
  const [scope, setScope] = useState<AccessScope>(initialData?.scope ?? 'ALL');
  const [version, setVersion] = useState<string>(initialData?.version ?? '1');
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [devices, setDevices] = useState<MemberDeviceAccessDto[]>([]);
  const [roomLevels, setRoomLevels] = useState<Record<string, AccessLevel>>({});
  const [deviceOverrides, setDeviceOverrides] = useState<Record<string, AccessLevel | 'INHERIT'>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedRooms, setExpandedRooms] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Baselines for dirty checking and reduction confirmation
  const [initialScope, setInitialScope] = useState<AccessScope>(initialData?.scope ?? 'ALL');
  const [initialRoomLevels, setInitialRoomLevels] = useState<Record<string, AccessLevel>>({});
  const [initialDeviceOverrides, setInitialDeviceOverrides] = useState<Record<string, AccessLevel | 'INHERIT'>>({});

  const [showReductionConfirm, setShowReductionConfirm] = useState(false);
  const [pendingPayload, setPendingPayload] = useState<UpdateMemberAccessPayload | null>(null);

  // Load access detail if editing an existing member
  useEffect(() => {
    let active = true;

    if (initialData) {
      applyLoadedData(initialData);
      return;
    }

    if (targetUserId && homeId) {
      setLoading(true);
      setError(null);

      getMemberAccess(homeId, targetUserId)
        .then((data) => {
          if (active) {
            applyLoadedData(data);
          }
        })
        .catch((err: unknown) => {
          if (active) {
            setError(getErrorMessage(err, 'Không thể tải cấu hình phân quyền'));
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else if (homeId) {
      // Invitation mode: fetch rooms + devices and prepare default scope
      setLoading(true);
      Promise.all([
        getHomeRooms(homeId),
        getDevicesByHome(homeId).catch(() => []),
      ])
        .then(([roomsData, homeDevices]) => {
          if (!active) return;
          setRooms(roomsData);
          const deviceList: MemberDeviceAccessDto[] = homeDevices
            .filter((d) => d.status !== 'UNCLAIMED')
            .map((d) => ({
              deviceId: d.id,
              deviceName: d.name,
              roomId: d.roomId,
              roomName: d.roomName,
            }));
          setDevices(deviceList);
          const inherit: Record<string, AccessLevel | 'INHERIT'> = {};
          deviceList.forEach((d) => {
            if (d.roomId) inherit[d.deviceId] = 'INHERIT';
          });
          setDeviceOverrides(inherit);
          setInitialDeviceOverrides(inherit);
          const initialLevels: Record<string, AccessLevel> = {};
          roomsData.forEach((r) => {
            initialLevels[r.id] = 'CONTROL';
          });
          setRoomLevels(initialLevels);
          setInitialRoomLevels(initialLevels);
        })
        .catch((err: unknown) => {
          if (active) setError(getErrorMessage(err, 'Không thể tải danh sách phòng'));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }

    return () => {
      active = false;
    };
  }, [homeId, targetUserId, initialData, reloadKey]);

  const applyLoadedData = (data: MemberAccessDetailResponse) => {
    setScope(data.scope);
    setInitialScope(data.scope);
    setVersion(data.version);

    const rList = data.rooms.map((r) => ({ id: r.roomId, name: r.roomName || 'Phòng' }));
    setRooms(rList);
    setDevices(data.devices || []);

    const rLevels: Record<string, AccessLevel> = {};
    data.rooms.forEach((r) => {
      rLevels[r.roomId] = r.level;
    });
    setRoomLevels(rLevels);
    setInitialRoomLevels(rLevels);

    const dOverrides: Record<string, AccessLevel | 'INHERIT'> = {};
    (data.devices || []).forEach((d) => {
      if (d.isOverride && d.level) {
        dOverrides[d.deviceId] = d.level;
      } else {
        dOverrides[d.deviceId] = 'INHERIT';
      }
    });
    setDeviceOverrides(dOverrides);
    setInitialDeviceOverrides(dOverrides);
  };

  const getEffectiveDeviceLevel = useCallback(
    (dev: MemberDeviceAccessDto): AccessLevel => {
      const override = deviceOverrides[dev.deviceId];
      if (override && override !== 'INHERIT') {
        return override;
      }
      if (dev.roomId && roomLevels[dev.roomId]) {
        return roomLevels[dev.roomId];
      }
      return 'NONE';
    },
    [deviceOverrides, roomLevels]
  );

  const getInitialEffectiveDeviceLevel = useCallback(
    (dev: MemberDeviceAccessDto): AccessLevel => {
      if (initialScope === 'ALL') return 'CONTROL';
      const override = initialDeviceOverrides[dev.deviceId];
      if (override && override !== 'INHERIT') {
        return override;
      }
      if (dev.roomId && initialRoomLevels[dev.roomId]) {
        return initialRoomLevels[dev.roomId];
      }
      return 'NONE';
    },
    [initialScope, initialDeviceOverrides, initialRoomLevels]
  );

  // Build payload
  const currentPayload: UpdateMemberAccessPayload = useMemo(() => {
    const roomPayload = Object.entries(roomLevels).map(([roomId, level]) => ({
      roomId,
      level,
    }));

    const devicePayload = Object.entries(deviceOverrides)
      .filter(([_, level]) => level !== 'INHERIT')
      .map(([deviceId, level]) => ({
        deviceId,
        level: level as AccessLevel,
      }));

    return {
      scope,
      version,
      rooms: roomPayload,
      devices: devicePayload,
    };
  }, [scope, version, roomLevels, deviceOverrides]);

  // Notify parent on change. The callback is kept in a ref so an inline
  // `onChange` (new identity every parent render) cannot re-trigger this
  // effect and loop forever (parent setState -> rerender -> new onChange).
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    onChangeRef.current?.(currentPayload);
  }, [currentPayload]);

  // Check dirty state
  const isDirty = useMemo(() => {
    if (scope !== initialScope) return true;
    if (scope === 'ALL') return false;

    for (const r of rooms) {
      if ((roomLevels[r.id] || 'NONE') !== (initialRoomLevels[r.id] || 'NONE')) return true;
    }

    for (const d of devices) {
      if ((deviceOverrides[d.deviceId] || 'INHERIT') !== (initialDeviceOverrides[d.deviceId] || 'INHERIT')) {
        return true;
      }
    }

    return false;
  }, [scope, initialScope, rooms, roomLevels, initialRoomLevels, devices, deviceOverrides, initialDeviceOverrides]);

  // Check if lowering access
  const isReducingAccess = useCallback((): boolean => {
    if (initialScope === 'ALL' && scope === 'CUSTOM') {
      return true;
    }
    if (initialScope === 'CUSTOM' && scope === 'CUSTOM') {
      // Check rooms
      for (const r of rooms) {
        const prev = LEVEL_ORDER[initialRoomLevels[r.id] || 'NONE'];
        const curr = LEVEL_ORDER[roomLevels[r.id] || 'NONE'];
        if (curr < prev) return true;
      }
      // Check devices
      for (const d of devices) {
        const prev = LEVEL_ORDER[getInitialEffectiveDeviceLevel(d)];
        const curr = LEVEL_ORDER[getEffectiveDeviceLevel(d)];
        if (curr < prev) return true;
      }
    }
    return false;
  }, [initialScope, scope, rooms, roomLevels, initialRoomLevels, devices, getInitialEffectiveDeviceLevel, getEffectiveDeviceLevel]);

  const handleSaveClick = () => {
    if (!isDirty || saving) return;

    if (isReducingAccess()) {
      setPendingPayload(currentPayload);
      setShowReductionConfirm(true);
    } else {
      executeSave(currentPayload);
    }
  };

  const executeSave = async (payload: UpdateMemberAccessPayload) => {
    if (!onSave) return;
    try {
      setSaving(true);
      await onSave(payload);
      setInitialScope(payload.scope);
      setInitialRoomLevels({ ...roomLevels });
      setInitialDeviceOverrides({ ...deviceOverrides });
      notify.success('Cập nhật quyền truy cập thành công');
    } catch (err: unknown) {
      notify.error(getErrorMessage(err, 'Không thể cập nhật quyền truy cập'));
    } finally {
      setSaving(false);
      setShowReductionConfirm(false);
      setPendingPayload(null);
    }
  };

  const toggleRoomExpand = (roomId: string) => {
    setExpandedRooms((prev) => ({
      ...prev,
      [roomId]: !prev[roomId],
    }));
  };

  const handleRoomLevelChange = (roomId: string, level: AccessLevel) => {
    setRoomLevels((prev) => ({
      ...prev,
      [roomId]: level,
    }));
  };

  const handleDeviceLevelChange = (deviceId: string, level: AccessLevel | 'INHERIT') => {
    setDeviceOverrides((prev) => ({
      ...prev,
      [deviceId]: level,
    }));
  };

  // Group devices by room
  const devicesByRoom = useMemo(() => {
    const map: Record<string, MemberDeviceAccessDto[]> = {};
    const unassigned: MemberDeviceAccessDto[] = [];

    devices.forEach((d) => {
      if (d.roomId) {
        if (!map[d.roomId]) map[d.roomId] = [];
        map[d.roomId].push(d);
      } else {
        unassigned.push(d);
      }
    });

    return { map, unassigned };
  }, [devices]);

  // Filtered rooms and unassigned devices
  const filteredRooms = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return rooms;

    return rooms.filter((r) => {
      const matchRoom = r.name.toLowerCase().includes(query);
      const roomDevs = devicesByRoom.map[r.id] || [];
      const matchDev = roomDevs.some((d) => (d.deviceName || '').toLowerCase().includes(query));
      return matchRoom || matchDev;
    });
  }, [rooms, searchQuery, devicesByRoom]);

  const filteredUnassignedDevices = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return devicesByRoom.unassigned;
    return devicesByRoom.unassigned.filter((d) => (d.deviceName || '').toLowerCase().includes(query));
  }, [devicesByRoom.unassigned, searchQuery]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center space-y-3">
        <div className="w-6 h-6 border-2 border-[var(--accent)] border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-[var(--secondary)]">Đang tải thông tin phân quyền…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-600 text-xs text-center space-y-2">
        <p>{error}</p>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setReloadKey((k) => k + 1);
          }}
          className="px-3 py-1 text-xs font-semibold rounded-lg bg-rose-500/15 hover:bg-rose-500/25 transition-colors cursor-pointer"
        >
          Thử lại
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Scope Switch (Segmented Control) ── */}
      <div className="p-1 rounded-xl bg-[var(--muted)] border border-[var(--border)] grid grid-cols-2 gap-1">
        <button
          type="button"
          onClick={() => setScope('ALL')}
          className={`h-9 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
            scope === 'ALL'
              ? 'bg-[var(--solid)] text-[var(--text)] shadow-sm'
              : 'text-[var(--secondary)] hover:text-[var(--text)]'
          }`}
        >
          <Icon name="home" size={14} />
          <span>Toàn bộ nhà</span>
        </button>
        <button
          type="button"
          onClick={() => setScope('CUSTOM')}
          className={`h-9 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
            scope === 'CUSTOM'
              ? 'bg-[var(--solid)] text-[var(--text)] shadow-sm'
              : 'text-[var(--secondary)] hover:text-[var(--text)]'
          }`}
        >
          <Icon name="shield" size={14} />
          <span>Tùy chỉnh</span>
        </button>
      </div>

      {scope === 'ALL' ? (
        <div className="p-4 rounded-2xl bg-[var(--muted)] border border-[color-mix(in_srgb,var(--text)_9%,transparent)] text-xs text-[var(--secondary)] leading-relaxed space-y-1.5">
          <p className="font-medium text-[var(--text)]">Toàn quyền truy cập</p>
          <p>
            Thành viên có quyền xem trạng thái và điều khiển toàn bộ thiết bị trong nhà, chạy các kịch bản và theo dõi năng lượng.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Search Bar */}
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--secondary)] pointer-events-none">
              <Icon name="search" size={14} />
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm kiếm phòng hoặc thiết bị…"
              className="w-full h-10 pl-9 pr-3 rounded-xl bg-[var(--muted)] border border-[color-mix(in_srgb,var(--text)_9%,transparent)] text-xs text-[var(--text)] placeholder:text-[var(--secondary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--secondary)] hover:text-[var(--text)]"
              >
                <Icon name="x" size={14} />
              </button>
            )}
          </div>

          {/* Rooms List: its own bounded scroll area so the dialog/panel never grows past the screen */}
          <div
            className="space-y-2 max-h-[min(46vh,420px)] overflow-y-auto overscroll-contain pr-1.5 -mr-1.5 [scrollbar-width:thin] [scrollbar-color:color-mix(in_srgb,var(--text)_22%,transparent)_transparent]"
            aria-label="Danh sách phòng và thiết bị"
          >
            {filteredRooms.map((room) => {
              const currentRoomLevel = roomLevels[room.id] || 'NONE';
              const isExpanded = !!expandedRooms[room.id] || !!searchQuery;
              const roomDevices = devicesByRoom.map[room.id] || [];

              return (
                <div
                  key={room.id}
                  className="rounded-xl border border-[color-mix(in_srgb,var(--text)_9%,transparent)] bg-[var(--muted)]/60 overflow-hidden transition-all"
                >
                  {/* Room Header & Controls: one compact row (wraps on narrow screens) */}
                  <div className="px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <button
                      type="button"
                      onClick={() => toggleRoomExpand(room.id)}
                      disabled={roomDevices.length === 0}
                      aria-expanded={isExpanded}
                      className="flex items-center gap-2 min-w-[140px] flex-1 text-left cursor-pointer group disabled:cursor-default"
                    >
                      <span
                        className={`w-6 h-6 rounded-lg bg-[var(--muted)] flex items-center justify-center text-[var(--secondary)] transition-transform duration-200 shrink-0 group-hover:text-[var(--accent)] ${
                          isExpanded ? 'rotate-90' : ''
                        } ${roomDevices.length === 0 ? 'opacity-40' : ''}`}
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                      <span className="min-w-0">
                        <strong className="block text-[13px] font-semibold text-[var(--text)] group-hover:text-[var(--accent)] transition-colors truncate">
                          {room.name}
                        </strong>
                        <span className="block text-[11px] text-[var(--secondary)]">
                          {roomDevices.length} thiết bị
                        </span>
                      </span>
                    </button>

                    <div
                      role="radiogroup"
                      aria-label={`Quyền phòng ${room.name}`}
                      className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[var(--solid)] border border-[color-mix(in_srgb,var(--text)_9%,transparent)] w-full sm:w-[228px] shrink-0"
                    >
                      {(['NONE', 'VIEW', 'CONTROL'] as AccessLevel[]).map((lvl) => {
                        const isSelected = currentRoomLevel === lvl;
                        const label = lvl === 'NONE' ? 'Không' : lvl === 'VIEW' ? 'Chỉ xem' : 'Điều khiển';
                        return (
                          <button
                            key={lvl}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            onClick={() => handleRoomLevelChange(room.id, lvl)}
                            className={`h-7 px-1 rounded-md text-[11px] font-medium transition-all cursor-pointer flex items-center justify-center whitespace-nowrap ${
                              isSelected
                                ? lvl === 'NONE'
                                  ? 'bg-slate-500/10 text-[var(--secondary)] font-semibold'
                                  : lvl === 'VIEW'
                                  ? 'bg-emerald-500/10 text-emerald-600 font-semibold'
                                  : 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                                : 'text-[var(--secondary)] hover:text-[var(--text)]'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Devices in Room */}
                  {isExpanded && roomDevices.length > 0 && (
                    <div className="border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 pb-3 pt-2 space-y-1.5">
                      <div className="text-[11px] font-medium text-[var(--secondary)] flex items-center justify-between px-1">
                        <span>Thiết bị trong phòng</span>
                        <span>{roomDevices.length} thiết bị</span>
                      </div>
                      {roomDevices.map((dev) => {
                        const override = deviceOverrides[dev.deviceId] || 'INHERIT';
                        const effective = getEffectiveDeviceLevel(dev);
                        const effectiveLabel =
                          effective === 'NONE' ? 'Không' : effective === 'VIEW' ? 'Chỉ xem' : 'Điều khiển';

                        return (
                          <div
                            key={dev.deviceId}
                            className="px-3 py-2 rounded-lg bg-[var(--solid)] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-wrap items-center gap-x-3 gap-y-1.5"
                          >
                            {/* Device: name + effective level, controls on the same row */}
                            <div className="flex items-start justify-between gap-2 min-w-[150px] flex-1">
                              <div className="min-w-0 flex-1">
                                <span className="text-xs font-semibold text-[var(--text)] block break-words">
                                  {dev.deviceName || 'Thiết bị'}
                                </span>
                                <span className="text-[11px] text-[var(--secondary)] block mt-0.5">
                                  {override === 'INHERIT'
                                    ? `Mặc định (Hiện tại: ${effectiveLabel})`
                                    : `Ghi đè riêng: ${effectiveLabel}`}
                                </span>
                              </div>
                            </div>

                            {/* Device Controls: 4 Full-Width Columns */}
                            <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[var(--muted)] w-full sm:w-[280px] shrink-0">
                              {(['INHERIT', 'NONE', 'VIEW', 'CONTROL'] as const).map((opt) => {
                                const isSelected = override === opt;
                                const label =
                                  opt === 'INHERIT' ? 'Mặc định' : opt === 'NONE' ? 'Không' : opt === 'VIEW' ? 'Chỉ xem' : 'Điều khiển';
                                return (
                                  <button
                                    key={opt}
                                    type="button"
                                    onClick={() => handleDeviceLevelChange(dev.deviceId, opt)}
                                    className={`min-h-[32px] py-1 px-0.5 rounded-md text-[10px] sm:text-[11px] tracking-tight font-medium transition-all cursor-pointer flex items-center justify-center text-center whitespace-nowrap ${
                                      isSelected
                                        ? 'bg-[var(--solid)] text-[var(--accent)] font-semibold shadow-xs border border-[var(--border)]'
                                        : 'text-[var(--secondary)] hover:text-[var(--text)] hover:bg-[var(--solid)]/40'
                                    }`}
                                  >
                                    <span>{label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {filteredRooms.length === 0 && filteredUnassignedDevices.length === 0 && (
              <p className="py-6 text-center text-xs text-[var(--secondary)]">
                Không tìm thấy phòng hoặc thiết bị phù hợp
              </p>
            )}

            {/* Unassigned Devices */}
            {filteredUnassignedDevices.length > 0 && (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--solid)] shadow-xs overflow-hidden">
                <div className="p-3.5 border-b border-[var(--border)] bg-[var(--muted)]/20">
                  <strong className="text-sm font-semibold text-[var(--text)] block">
                    Thiết bị chưa phân phòng
                  </strong>
                  <span className="text-xs text-[var(--secondary)] mt-0.5 block">
                    Mặc định: Không có quyền truy cập
                  </span>
                </div>

                <div className="p-3 space-y-2.5 bg-[var(--muted)]/30">
                  {filteredUnassignedDevices.map((dev) => {
                    const override = deviceOverrides[dev.deviceId] || 'NONE';
                    const effectiveLabel =
                      override === 'NONE' ? 'Không' : override === 'VIEW' ? 'Chỉ xem' : 'Điều khiển';
                    return (
                      <div
                        key={dev.deviceId}
                        className="p-3 rounded-xl bg-[var(--solid)] border border-[var(--border)] shadow-xs space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--text)] block break-words min-w-0 flex-1">
                            {dev.deviceName || 'Thiết bị'}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded shrink-0 border ${
                              override === 'CONTROL'
                                ? 'bg-blue-500/10 text-blue-600 border-blue-500/20'
                                : override === 'VIEW'
                                ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                                : 'bg-slate-500/10 text-slate-500 border-slate-500/20'
                            }`}
                          >
                            {effectiveLabel}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[var(--muted)] border border-[var(--border)]">
                          {(['NONE', 'VIEW', 'CONTROL'] as AccessLevel[]).map((lvl) => {
                            const isSelected = override === lvl;
                            const label = lvl === 'NONE' ? 'Không' : lvl === 'VIEW' ? 'Chỉ xem' : 'Điều khiển';
                            return (
                              <button
                                key={lvl}
                                type="button"
                                onClick={() => handleDeviceLevelChange(dev.deviceId, lvl)}
                                className={`min-h-[30px] py-1 px-1 rounded-md text-[11px] font-medium transition-all cursor-pointer flex items-center justify-center whitespace-nowrap ${
                                  isSelected
                                    ? 'bg-[var(--solid)] text-[var(--accent)] font-semibold shadow-xs border border-[var(--border)]'
                                    : 'text-[var(--secondary)] hover:text-[var(--text)] hover:bg-[var(--solid)]/40'
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Save Button for MemberPanel */}
      {showSaveButton && onSave && (
        <div className="pt-2">
          <button
            type="button"
            disabled={!isDirty || saving}
            onClick={handleSaveClick}
            className="w-full h-11 px-4 rounded-xl text-xs font-semibold bg-[var(--accent)] text-white hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center justify-center gap-2"
          >
            {saving ? 'Đang lưu…' : 'Lưu quyền'}
          </button>
        </div>
      )}

      {/* Reduction Warning Modal */}
      <ConfirmModal
        isOpen={showReductionConfirm}
        title="Giảm quyền truy cập của thành viên?"
        description="Thành viên sẽ mất quyền xem hoặc điều khiển các thiết bị tương ứng ngay lập tức, và kết nối thời gian thực sẽ được tải lại."
        confirmText="Xác nhận giảm quyền"
        cancelText="Hủy bỏ"
        variant="warning"
        loading={saving}
        onConfirm={() => {
          if (pendingPayload) {
            executeSave(pendingPayload);
          }
        }}
        onCancel={() => {
          setShowReductionConfirm(false);
          setPendingPayload(null);
        }}
      />
    </div>
  );
};
