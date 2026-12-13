import { useCallback, useEffect, useState } from 'react';
import { fallDetectionService, resetAiStatusCache, type AiEdgeStatusResponse } from '../../services/fallDetectionService';

export function useFallCamera(homeId?: string, accessToken?: string | null) {
  const [camera, setCamera] = useState<{
    homeId: string;
    accessToken: string;
    status: AiEdgeStatusResponse | null;
    live: boolean;
  }>();

  useEffect(() => {
    if (!homeId || !accessToken) return;
    let active = true;
    const check = async () => {
      if (document.hidden) return;
      const status = await fallDetectionService.checkAiStatus(homeId, accessToken);
      if (!active) return;
      setCamera(previous => ({
        homeId, accessToken, status,
        live: previous?.homeId === homeId && previous.accessToken === accessToken && previous.live,
      }));
    };
    void check();
    const timer = window.setInterval(check, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      resetAiStatusCache();
    };
  }, [homeId, accessToken]);

  const onLiveChange = useCallback((live: boolean) => {
    setCamera(current => current && current.homeId === homeId && current.accessToken === accessToken
      ? { ...current, live } : current);
  }, [homeId, accessToken]);

  // Unmount a failed stream until the next successful status check.
  const onUnavailable = useCallback(() => {
    setCamera(current => current && current.homeId === homeId && current.accessToken === accessToken
      ? { ...current, status: null, live: false } : current);
  }, [homeId, accessToken]);

  const status = camera && camera.homeId === homeId && camera.accessToken === accessToken
    ? camera.status : undefined;
  const online = Boolean(status && (status.is_camera_online ?? status.camera_health?.is_online ?? true));
  return { status, online, isLive: online && camera?.live === true, onLiveChange, onUnavailable };
}
