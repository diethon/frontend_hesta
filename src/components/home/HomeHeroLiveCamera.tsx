import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router';
import { Icon } from './HomeIcons';
import { notify } from '../ui/notify';
import { fallDetectionService, resetAiStatusCache, type AiEdgeStatusResponse } from '../../services/fallDetectionService';
import { useAppSelector } from '../../store/hooks';
import { selectAccessToken, selectCurrentUser } from '../../store/selectors';
import { FallCameraImage } from '../emergency/FallCameraImage';

export type CameraState = 'live' | 'loading' | 'offline' | 'empty';

interface HomeHeroLiveCameraProps {
  homeId?: string;
  totalDevices: number;
  onlineDevices: number;
  activeLightsCount: number;
  avgTemperature?: number | null;
  avgHumidity?: number | null;
  activePowerWatts?: number;
  onTurnOffAllLights?: () => void;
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
  onTurnOffAllLights,
  state: requestedState,
}) => {
  const navigate = useNavigate();
  const userId = useAppSelector(selectCurrentUser)?.id;
  const accessToken = useAppSelector(selectAccessToken);
  const [selectedCamera, setSelectedCamera] = useState('Camera phòng khách');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isSnapping, setIsSnapping] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<{
    homeId: string;
    accessToken: string;
    data: AiEdgeStatusResponse | null;
  }>();
  const [liveScope, setLiveScope] = useState<{ homeId: string; accessToken: string }>();
  const status = cameraStatus?.homeId === homeId && cameraStatus?.accessToken === accessToken
    ? cameraStatus?.data
    : undefined;
  const isCameraOnline = Boolean(status && (status.is_camera_online ?? status.camera_health?.is_online ?? true));
  const state = !homeId || !accessToken ? 'empty' : requestedState && requestedState !== 'live'
    ? requestedState
    : status === undefined ? 'loading' : isCameraOnline ? 'live' : 'offline';
  const canStream = state === 'live' && selectedCamera === 'Camera phòng khách';
  const isLive = canStream && liveScope?.homeId === homeId && liveScope?.accessToken === accessToken;
  const handleLiveChange = useCallback((live: boolean) => {
    setLiveScope(live && homeId && accessToken ? { homeId, accessToken } : undefined);
  }, [homeId, accessToken]);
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
    if (!homeId || !accessToken) return;
    let isMounted = true;
    const fetchStatus = async () => {
      if (document.hidden) return;
      const data = await fallDetectionService.checkAiStatus(homeId, accessToken);
      if (isMounted) setCameraStatus({ homeId, accessToken, data });
    };

    fetchStatus();
    const interval = setInterval(fetchStatus, 3000);
    return () => {
      isMounted = false;
      clearInterval(interval);
      resetAiStatusCache();
    };
  }, [homeId, accessToken]);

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

  const handleSnapshot = () => {
    setIsSnapping(true);
    setTimeout(() => {
      setIsSnapping(false);
      notify.success('Đã chụp ảnh camera', 'Hình ảnh camera an ninh đã được lưu vào nhật ký.');
    }, 400);
  };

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
        : '/fall-detection'
    );
  };

  const handleQuickTurnOff = () => {
    if (onTurnOffAllLights) {
      onTurnOffAllLights();
    } else {
      notify.success('Đã tắt nhanh các đèn đang bật trong phòng.');
    }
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
            className={`camera-image ${!isLive ? 'invisible' : ''} ${isSnapping ? 'brightness-125' : ''}`}
            alt="Hình ảnh trực tiếp camera an ninh"
            onLiveChange={handleLiveChange}
          />
        )}

        {isSnapping && isLive && <div className="camera-snap-flash" />}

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
              {(avgTemperature != null || avgHumidity != null || activePowerWatts > 0) && (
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
                  {activePowerWatts > 0 && (
                    <>
                      <span className="opacity-40">·</span>
                      <span className="flex items-center gap-1 text-emerald-400">
                        <Icon name="energy" size={13} />
                        <span>{activePowerWatts} W</span>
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
                aria-label="Chụp ảnh camera"
                title="Chụp ảnh camera"
                onClick={handleSnapshot}
                disabled={!isLive}
              >
                <Icon name="camera" size={17} />
              </button>

              <button
                type="button"
                className="camera-control-btn"
                aria-label="Xem camera toàn màn hình"
                title="Xem camera toàn màn hình"
                onClick={handleFullscreen}
                disabled={!isLive}
              >
                <Icon name="maximize" size={17} />
              </button>

              <button
                type="button"
                className={`camera-light-btn ${activeLightsCount > 0 ? 'active' : ''}`}
                onClick={handleQuickTurnOff}
                title={
                  activeLightsCount > 0
                    ? `Tắt nhanh ${activeLightsCount} đèn đang bật`
                    : 'Tắt nhanh đèn'
                }
              >
                <Icon name="power" size={15} />
                <span>
                  {activeLightsCount > 0 ? `Tắt ${activeLightsCount} đèn` : 'Tắt nhanh'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
