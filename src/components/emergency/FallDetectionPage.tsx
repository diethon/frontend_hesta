import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { Minimize2 } from 'lucide-react';
import { getMyHomes } from '../../services/homeApi';
import { useAppSelector } from '../../store/hooks';
import { selectAccessToken, selectCurrentHomeId } from '../../store/selectors';
import { FallCameraImage } from './FallCameraImage';
import { useFallCamera } from './useFallCamera';

export const FallDetectionPage: React.FC = () => {
  const navigate = useNavigate();
  const illustrationOnly = useLocation().state?.illustrationOnly === true;
  const { homeId: routeHomeId } = useParams<{ homeId: string }>();
  const currentHomeId = useAppSelector(selectCurrentHomeId);
  const accessToken = useAppSelector(selectAccessToken);
  const requestedHomeId = routeHomeId ?? currentHomeId;
  const [access, setAccess] = useState<{
    accessToken: string;
    requestedHomeId?: string | null;
    homeId?: string;
    failed?: boolean;
  }>();
  const [retry, setRetry] = useState(0);
  const checked = access && access.accessToken === accessToken && access.requestedHomeId === requestedHomeId;
  const homeId = checked ? access.homeId : undefined;
  const { status, online, isLive, onLiveChange, onUnavailable } = useFallCamera(
    illustrationOnly ? undefined : homeId, accessToken,
  );
  const showIllustration = illustrationOnly || (status != null && !online);

  useEffect(() => {
    if (!accessToken) return;
    let active = true;
    void getMyHomes().then((homes) => {
      if (!active) return;
      const home = requestedHomeId ? homes.find(item => item.homeId === requestedHomeId) : homes[0];
      setAccess({ accessToken, requestedHomeId, homeId: home?.hasCamera === true ? home.homeId : undefined });
    }).catch(() => {
      if (active) setAccess({ accessToken, requestedHomeId, failed: true });
    });
    return () => { active = false; };
  }, [accessToken, requestedHomeId, retry]);

  const enteredFullscreenRef = useRef(
    typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  const isLeavingRef = useRef(false);

  const exitToHome = useCallback(() => {
    if (isLeavingRef.current) return;
    isLeavingRef.current = true;
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {
        // Ignore exitFullscreen errors in restricted browser contexts
      });
    }
    navigate(requestedHomeId ? `/home?homeId=${encodeURIComponent(requestedHomeId)}` : '/home', { replace: true });
  }, [navigate, requestedHomeId]);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      enteredFullscreenRef.current = true;
    }

    const onFullscreenChange = () => {
      if (document.fullscreenElement) {
        enteredFullscreenRef.current = true;
      } else if (enteredFullscreenRef.current) {
        exitToHome();
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) {
        exitToHome();
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [exitToHome]);

  return (
    <div
      id="main-content"
      role="main"
      className="fixed inset-0 z-40 bg-app overflow-hidden flex items-center justify-center"
    >
      {homeId && accessToken ? (
        <>
          {!isLive && !showIllustration && (
            <span role="status" className="text-sm text-text">
              {status === null ? 'Đang kết nối lại camera…' : 'Đang kết nối camera…'}
            </span>
          )}
          {showIllustration && (
            <>
              <img src="/camera_living_room.jpg" className="absolute inset-0 w-full h-full object-cover" alt="" />
              <span className="absolute top-4 left-4 rounded-full bg-surface text-text px-3 py-2 text-sm font-semibold shadow-sm">
                Ảnh minh họa
              </span>
            </>
          )}
          {online && (
            <FallCameraImage
              homeId={homeId}
              accessToken={accessToken}
              alt="Camera trực tiếp toàn màn hình"
              className={isLive ? 'w-full h-full object-contain select-none' : 'invisible'}
              onLiveChange={onLiveChange}
              onUnavailable={onUnavailable}
            />
          )}
        </>
      ) : (
        <div className="text-center px-6 text-text" role="status">
          {!checked ? 'Đang kiểm tra quyền xem camera…' : access.failed ? (
            <>
              <p>Không kiểm tra được quyền xem camera.</p>
              <button
                type="button"
                className="mt-3 rounded-xl bg-sidebar px-4 py-3 hover:bg-sidebar-hover"
                onClick={() => { setAccess(undefined); setRetry(value => value + 1); }}
              >
                Thử lại
              </button>
            </>
          ) : 'Camera không khả dụng cho nhà này.'}
        </div>
      )}

      <button
        type="button"
        onClick={exitToHome}
        aria-label="Thoát toàn màn hình"
        title="Thoát toàn màn hình (Esc)"
        className="absolute top-4 right-4 z-10 w-11 h-11 rounded-full bg-surface text-text shadow-sm hover:bg-sidebar-hover flex items-center justify-center cursor-pointer focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Minimize2 className="w-5 h-5" />
      </button>
    </div>
  );
};
