import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Minimize2 } from 'lucide-react';
import { Icon } from './HomeIcons';
import { notify } from '../ui/notify';
import { fallDetectionService } from '../../services/fallDetectionService';
import { useAppSelector } from '../../store/hooks';
import { selectAccessToken, selectCurrentUser } from '../../store/selectors';
import { FallCameraImage } from '../emergency/FallCameraImage';
import { useFallCamera } from '../emergency/useFallCamera';
import { ACTIVE_POWER_TOOLTIP, formatWattage } from '../device/devicePageHelpers';

export type CameraState = 'live' | 'loading' | 'offline' | 'empty';

interface HomeHeroLiveCameraProps {
  homeId?: string;
  totalDevices: number;
  onlineDevices: number;
  activeLightsCount: number;
  avgTemperature?: number | null;
  avgHumidity?: number | null;
  activePowerWatts?: number;
  state?: CameraState;
}

export const HomeHeroLiveCamera: React.FC<HomeHeroLiveCameraProps> = ({
  homeId,
  totalDevices = 0,
  onlineDevices = 0,
  activeLightsCount = 0,
  avgTemperature = null,
  avgHumidity = null,
  activePowerWatts = 0,
  state: requestedState,
}) => {
  const navigate = useNavigate();
  const userId = useAppSelector(selectCurrentUser)?.id;
  const accessToken = useAppSelector(selectAccessToken);
  const [selectedCamera, setSelectedCamera] = useState('Camera phòng khách');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { status, online, isLive: hasFrame, onLiveChange, onUnavailable } = useFallCamera(homeId, accessToken);
  const state = !homeId || !accessToken ? 'empty' : requestedState && requestedState !== 'live'
    ? requestedState
    : status === undefined ? 'loading' : online ? 'live' : 'offline';
  const illustrationOnly = selectedCamera !== 'Camera phòng khách';
  const canStream = state === 'live' && !illustrationOnly;
  const isLive = canStream && hasFrame;
  const showIllustration = illustrationOnly || (state === 'offline' && status != null);
  const zoomLabel = expanded ? 'Thoát toàn màn hình' : 'Xem camera toàn màn hình';
  const [alertScope, setAlertScope] = useState<{ homeId: string; userId: string } | null>(null);
  const hasFallAlert = alertScope !== null && alertScope.homeId === homeId && alertScope.userId === userId;

  const cameras = ['Camera phòng khách', 'Camera sân trước', 'Camera ban công'];

  // Expand in place so the authenticated MJPEG stream and its current frame stay mounted.
  useEffect(() => {
    if (!expanded) return;
    const syncFullscreen = () => {
      if (!document.fullscreenElement) setExpanded(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) setExpanded(false);
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      window.removeEventListener('keydown', onKeyDown);
      if (document.fullscreenElement === document.documentElement) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, [expanded]);

  useEffect(() => {
    if (!homeId || !userId) return;
    let active = true;
    let timer: number;
    const fetchAlert = async () => {
      if (!document.hidden) {
        const incidents = await fallDetectionService.getActiveIncidents();
        if (!active) return;
        setAlertScope(incidents.some((incident) => incident.homeId === homeId) ? { homeId, userId } : null);
      }
      timer = window.setTimeout(fetchAlert, 3000);
    };
    void fetchAlert();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [homeId, userId]);

  const handleFullscreen = () => {
    setIsDropdownOpen(false);
    setExpanded(!expanded);
    if (!expanded && document.fullscreenEnabled && !document.fullscreenElement) {
      // Keep SOS overlays visible. CSS also covers browsers that deny native fullscreen.
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  return (
    <section className={`hero camera-card camera-${state}${expanded ? ' camera-expanded' : ''}`}>
      <div className="camera-viewport">
        {state !== 'empty' && showIllustration && (
          <img className="camera-illustration" src="/camera_living_room.jpg" alt="" />
        )}
        {state !== 'empty' && !showIllustration && !isLive && (
          <span role="status" className="rounded-xl bg-surface px-4 py-2 text-sm text-text">
            {state === 'offline' ? 'Đang kết nối lại camera…' : 'Đang kết nối camera…'}
          </span>
        )}

        {canStream && homeId && accessToken && (
          <FallCameraImage
            homeId={homeId}
            accessToken={accessToken}
            className={`camera-image ${!isLive ? 'invisible' : ''}`}
            alt={expanded ? 'Camera trực tiếp toàn màn hình' : 'Hình ảnh trực tiếp camera an ninh'}
            onLiveChange={onLiveChange}
            onUnavailable={onUnavailable}
          />
        )}

        {state === 'empty' && (
          <div className="camera-state">
            <Icon name="camera" size={38} />
            <strong>Chưa có camera</strong>
            <button
              type="button"
              className="camera-light-btn active"
              onClick={() => notify.info('Thêm camera an ninh mới')}
            >
              <Icon name="plus" size={16} />
              <span>Thêm camera</span>
            </button>
          </div>
        )}

        {/* ── Top HUD Header Bar ── */}
        {expanded && showIllustration && (
          <span className="camera-illustration-label absolute top-4 left-4">Ảnh minh họa</span>
        )}
        {state !== 'empty' && !expanded && (
          <div className="camera-hud-header">
            <div className="camera-hud-left">
              {isLive ? (
                <div className="camera-live-badge">
                  <span className="camera-live-dot" />
                  <span>TRỰC TIẾP</span>
                </div>
              ) : showIllustration ? (
                <span className="camera-illustration-label">Ảnh minh họa</span>
              ) : null}

              {/* Camera Selector Dropdown */}
              <div className="relative min-w-0" hidden={state !== 'live'}>
                <button
                  type="button"
                  className="camera-name-pill"
                  onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                  aria-label={`Chọn camera quan sát, hiện tại là ${selectedCamera}`}
                  aria-expanded={isDropdownOpen}
                  title="Chọn camera quan sát"
                >
                  <Icon name="camera" size={14} className="opacity-80" />
                  <span>{selectedCamera}</span>
                  <Icon
                    name="chevronDown"
                    size={13}
                    className={`opacity-70 transition-transform duration-200 ${
                      isDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isDropdownOpen && state === 'live' && (
                  <div className="camera-dropdown-menu">
                    {cameras.map((cam) => {
                      const isSelected = selectedCamera === cam;
                      return (
                        <button
                          key={cam}
                          type="button"
                          onClick={() => {
                            setSelectedCamera(cam);
                            setIsDropdownOpen(false);
                            notify.info(`Đã chuyển sang ${cam}`);
                          }}
                          className={`camera-dropdown-item ${isSelected ? 'active' : ''}`}
                        >
                          <span>{cam}</span>
                          {isSelected && (
                            <Icon name="check" size={14} className="shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="camera-hud-right">
              {/* AI Fall Detection Live Badge */}
              <button
                type="button"
                onClick={() =>
                  navigate(
                    homeId
                      ? `/home/${encodeURIComponent(homeId)}/fall-detection`
                      : '/fall-detection'
                  )
                }
                className={`camera-ai-pill ${hasFallAlert ? 'alert' : ''}`}
                title="Mở Trung Tâm Giám Sát Thị Giác & Cứu Hộ Té Ngã AI"
              >
                {(hasFallAlert || isLive) && <span className={`camera-ai-dot ${hasFallAlert ? 'alert' : ''}`} />}
                <span>
                  {hasFallAlert
                    ? 'CẢNH BÁO TÉ NGÃ!'
                    : isLive
                    ? `AI Pose · ${Math.round(status?.fps || 30)} FPS`
                    : 'AI Giám Sát'}
                </span>
              </button>

              {/* Compact Environment Chip */}
              {(avgTemperature != null || avgHumidity != null || totalDevices > 0) && (
                <div className="camera-env-pill">
                  {avgTemperature != null && (
                    <span className="flex items-center gap-1">
                      <Icon name="thermometer" size={13} className="text-amber-400" />
                      <span>{avgTemperature.toFixed(1)}°C</span>
                    </span>
                  )}
                  {avgTemperature != null && avgHumidity != null && (
                    <span className="opacity-40">·</span>
                  )}
                  {avgHumidity != null && (
                    <span className="flex items-center gap-1 opacity-90">
                      <Icon name="droplet" size={13} className="text-sky-400" />
                      <span>{avgHumidity.toFixed(0)}%</span>
                    </span>
                  )}
                  {totalDevices > 0 && (
                    <>
                      {(avgTemperature != null || avgHumidity != null) && <span className="opacity-40">·</span>}
                      <span
                        className="flex items-center gap-1 text-emerald-400"
                        title={ACTIVE_POWER_TOOLTIP}
                      >
                        <Icon name="energy" size={13} />
                        <span>{formatWattage(activePowerWatts)}</span>
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Bottom HUD Footer Bar ── */}
        {state !== 'empty' && (
          <div className="camera-bottom">
            <div className="camera-bottom-status">
              <span className="camera-safe-dot" />
              <span>
                Nhà an toàn
                <span className="opacity-40 mx-1.5">·</span>
                {activeLightsCount} đèn bật
                <span className="opacity-40 mx-1.5">·</span>
                {onlineDevices}/{totalDevices} trực tuyến
              </span>
            </div>

            <div className="camera-controls">
              <button
                type="button"
                className="camera-control-btn"
                aria-label={zoomLabel}
                title={expanded ? 'Thoát toàn màn hình (Esc)' : zoomLabel}
                onClick={handleFullscreen}
              >
                {expanded ? <Minimize2 size={20} /> : <Icon name="maximize" size={17} />}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
