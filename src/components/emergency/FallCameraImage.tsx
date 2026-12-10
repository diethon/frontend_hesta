import { useEffect, useState, type ReactEventHandler } from 'react';
import { localFallCameraStreamUrl, openFallCameraStream } from '../../services/fallDetectionService';
import { readMjpegFrames } from '../../services/mjpegStream';

interface FallCameraImageProps {
  homeId: string;
  accessToken: string;
  alt: string;
  className?: string;
  fallbackSrc?: string;
  onUnavailable?: () => void;
}

export function FallCameraImage({ homeId, accessToken, alt, className, fallbackSrc, onUnavailable }: FallCameraImageProps) {
  const [frame, setFrame] = useState<{ homeId: string; accessToken: string; src: string }>();

  useEffect(() => {
    if (localFallCameraStreamUrl) return;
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
      } catch {
        if (controller.signal.aborted) return;
        clearFrame();
        setFrame(undefined);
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
    };
  }, [homeId, accessToken, onUnavailable]);

  const frameSrc = frame?.homeId === homeId && frame.accessToken === accessToken ? frame.src : undefined;
  const src = localFallCameraStreamUrl || frameSrc || fallbackSrc;
  const onError: ReactEventHandler<HTMLImageElement> | undefined = localFallCameraStreamUrl
    ? onUnavailable
    : undefined;
  return src ? <img src={src} alt={alt} className={className} onError={onError} /> : null;
}
