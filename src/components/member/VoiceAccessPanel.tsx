import { useEffect, useState } from 'react';
import { AccessEditor } from './AccessEditor';
import { getHomeRooms, type MemberAccessDetailResponse, type UpdateMemberAccessPayload } from '../../services/homeApi';
import { getDevicesByHome } from '../../services/deviceApi';
import { getVoiceAccess, saveVoiceAccess } from '../../services/voiceOwnerApi';

interface Props {
  homeId: string;
  name: string;
  onClose: (changed: boolean) => void;
}

/**
 * Phân quyền thiết bị cho một giọng chủ nhà: dùng lại đúng bộ chỉnh quyền của tài khoản thành viên
 * (Toàn bộ nhà / Tùy chỉnh theo phòng, thiết bị; Ẩn / Xem / Điều khiển). Lưu trên thiết bị nghe (Pi).
 */
export function VoiceAccessPanel({ homeId, name, onClose }: Props) {
  const [data, setData] = useState<MemberAccessDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([getHomeRooms(homeId), getDevicesByHome(homeId).catch(() => []), getVoiceAccess(homeId, name)])
      .then(([rooms, devices, access]) => {
        if (!active) return;
        const roomLevel = new Map(access.rooms.map((r) => [r.roomId, r.level]));
        const devLevel = new Map(access.devices.map((d) => [d.deviceId, d.level]));
        setData({
          memberUserId: `voice:${name}`,
          fullName: name,
          role: 'MEMBER',
          scope: access.scope,
          version: '1',
          readOnly: false,
          rooms: rooms.map((r) => ({ roomId: r.id, roomName: r.name, level: roomLevel.get(r.id) ?? 'CONTROL' })),
          devices: devices
            .filter((d) => d.status !== 'UNCLAIMED')
            .map((d) => ({
              deviceId: d.id,
              deviceName: d.name,
              roomId: d.roomId,
              roomName: d.roomName,
              isOverride: devLevel.has(d.id),
              level: devLevel.get(d.id),
            })),
        });
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Không tải được phân quyền của giọng này');
      });
    return () => {
      active = false;
    };
  }, [homeId, name]);

  const handleSave = async (payload: UpdateMemberAccessPayload) => {
    await saveVoiceAccess(homeId, { name, scope: payload.scope, rooms: payload.rooms, devices: payload.devices });
    setSaved(true);
  };

  return (
    <div className="rounded-2xl border border-[var(--accent)]/30 bg-[var(--muted)]/20 p-4 space-y-3" role="region" aria-label={`Phân quyền giọng của ${name}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-sm font-semibold text-[var(--text)]">Phân quyền giọng của {name}</p>
          <p className="text-[11px] text-[var(--secondary)] max-w-xl">
            Khi {name} ra lệnh bằng giọng nói, chỉ những thiết bị được phép bên dưới mới chạy. Thiết bị khác, máy sẽ trả lời
            “không có quyền”. Không: không điều khiển, không hỏi trạng thái. Chỉ xem: chỉ hỏi trạng thái. Điều khiển: dùng đầy đủ.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onClose(saved)}
          className="h-8 px-3 rounded-xl text-xs font-semibold border border-[var(--border)] text-[var(--text)] hover:bg-[var(--muted)]/50 cursor-pointer shrink-0"
        >
          Đóng
        </button>
      </div>
      {error ? (
        <p className="text-xs rounded-xl px-3 py-2 bg-rose-500/10 text-rose-600 border border-rose-500/20">{error}</p>
      ) : !data ? (
        <div className="flex items-center gap-2 text-xs text-[var(--secondary)]">
          <div className="w-4 h-4 border-2 border-[var(--accent)] border-t-transparent rounded-full animate-spin" />
          Đang tải…
        </div>
      ) : (
        <AccessEditor homeId={homeId} initialData={data} onSave={handleSave} showSaveButton />
      )}
    </div>
  );
}
