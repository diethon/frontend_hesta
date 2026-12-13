import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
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
  const { status, online, isLive: hasFrame, onLiveChange, onUnavailable } = useFallCamera(homeId, accessToken);
  const state = !homeId || !accessToken ? 'empty' : requestedState && requestedState !== 'live'
    ? requestedState
    : status === undefined ? 'loading' : online ? 'live' : 'offline';
  const illustrationOnly = selectedCamera !== 'Camera phòng khách';
  const canStream = state === 'live' && !illustrationOnly;
  const isLive = canStream && hasFrame;
  const [alertScope, setAlertScope] = useState<{ homeId: string; userId: string } | null>(null);
  const hasFallAlert = alertScope !== null && alertScope.homeId === homeId && alertScope.userId === userId;

  const cameras = ['Camera phòng khách', 'Camera sân trước', 'Camera ban công'];

  // Ensure browser exits document-level fullscreen if user navigated back via browser history
  useEffect(() => {
    if (
      typeof document !== 'undefined' &&
      document.fullscreenElement === document.documentElement
    ) {
      void document.exitFullscreen().catch(() => {
        // Ignore exitFullscreen rejection in restricted browser contexts
      });
    }
  }, []);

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
    if (
      typeof document !== 'undefined' &&
      document.fullscreenEnabled &&
      !document.fullscreenElement
    ) {
      void document.documentElement.requestFullscreen().catch(() => {
        // Ignore fullscreen rejection in restricted browser contexts
      });
    }
    navigate(
      homeId
        ? `/home/${encodeURIComponent(homeId)}/fall-detection`
        : '/fall-detection',
      { state: { illustrationOnly } },
    );
  };

  return (
    <section className={`hero camera-card camera-${state}`}>
      <div className="camera-viewport">
        {state !== 'empty' && (
          <img
            className={isLive ? 'camera-ambient-blur' : 'camera-illustration'}
            src="/camera_living_room.jpg"
            alt=""
          />
        )}

        {canStream && homeId && accessToken && (
          <FallCameraImage
            homeId={homeId}
            accessToken={accessToken}
            className={`camera-image ${!isLive ? 'invisible' : ''}`}
            alt="Hình ảnh trực tiếp camera an ninh"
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
        {state !== 'empty' && (
          <div className="camera-hud-header">
            <div className="camera-hud-left">
              {isLive ? (
                <div className="camera-live-badge">
                  <span className="camera-live-dot" />
                  <span>TRỰC TIẾP</span>
                </div>
              ) : (
                <span className="camera-illustration-label">Ảnh minh họa</span>
              )}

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
                aria-label="Xem camera toàn màn hình"
                title="Xem camera toàn màn hình"
                onClick={handleFullscreen}
              >
                <Icon name="maximize" size={17} />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
