import { useCallback, useEffect, useRef, useState } from 'react';
import { localFallCameraStreamUrl, openFallCameraStream } from '../../services/fallDetectionService';
import { readMjpegFrames } from '../../services/mjpegStream';

interface FallCameraImageProps {
  homeId: string;
  accessToken: string;
  alt: string;
  className?: string;
  onLiveChange?: (live: boolean) => void;
  onUnavailable?: () => void;
}

export function FallCameraImage({ homeId, accessToken, alt, className, onLiveChange, onUnavailable }: FallCameraImageProps) {
  const [frame, setFrame] = useState<{ homeId: string; accessToken: string; src: string }>();
  const live = useRef(false);
  const reportLive = useCallback((value: boolean) => {
    if (live.current === value) return;
    live.current = value;
    onLiveChange?.(value);
  }, [onLiveChange]);

  useEffect(() => {
    if (localFallCameraStreamUrl) return () => reportLive(false);
    const controller = new AbortController();
    let frameUrl: string | undefined;
    let retryTimer: number | undefined;
    let idleTimer: number | undefined;

    const clearFrame = () => {
      if (frameUrl) URL.revokeObjectURL(frameUrl);
      frameUrl = undefined;
    };

    const connect = async () => {
      const attempt = new AbortController();
      const waitForFrame = () => {
        window.clearTimeout(idleTimer);
        idleTimer = window.setTimeout(() => attempt.abort(), 15000);
      };
      let receivedFrame = false;
      try {
        waitForFrame();
        const signal = AbortSignal.any([controller.signal, attempt.signal]);
        const response = await openFallCameraStream(homeId, accessToken, signal);
        if (!response.ok || !response.body ||
            !response.headers.get('Content-Type')?.toLowerCase().startsWith('multipart/x-mixed-replace')) {
          if (response.status === 401 || response.status === 403 || response.status === 404) {
            if (!controller.signal.aborted) {
              clearFrame();
              setFrame(undefined);
              reportLive(false);
              onUnavailable?.();
            }
            return;
          }
          throw new Error('Fall camera stream unavailable');
        }
        await readMjpegFrames(response.body, (data) => {
          if (controller.signal.aborted) return;
          receivedFrame = true;
          waitForFrame();
          clearFrame();
          frameUrl = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }));
          setFrame({ homeId, accessToken, src: frameUrl });
        });
        if (!receivedFrame) throw new Error('Fall camera stream ended before the first frame');
        if (onLiveChange && !controller.signal.aborted) {
          clearFrame();
          setFrame(undefined);
          reportLive(false);
        }
      } catch {
        if (controller.signal.aborted) return;
        clearFrame();
        setFrame(undefined);
        reportLive(false);
        onUnavailable?.();
      } finally {
        attempt.abort();
        window.clearTimeout(idleTimer);
      }
      if (!controller.signal.aborted) {
        retryTimer = window.setTimeout(() => void connect(), 1500);
      }
    };

    void connect();
    return () => {
      controller.abort();
      window.clearTimeout(retryTimer);
      window.clearTimeout(idleTimer);
      clearFrame();
      reportLive(false);
    };
  }, [homeId, accessToken, onLiveChange, onUnavailable, reportLive]);

  const frameSrc = frame?.homeId === homeId && frame.accessToken === accessToken ? frame.src : undefined;
  const src = localFallCameraStreamUrl || frameSrc;
  return src ? (
    <img
      src={src}
      alt={alt}
      className={className}
      onLoad={onLiveChange ? () => reportLive(true) : undefined}
      onError={() => {
        reportLive(false);
        if (localFallCameraStreamUrl) onUnavailable?.();
      }}
    />
  ) : null;
}
