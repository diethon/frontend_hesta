/** Fire / smoke / gas alarm raised by the backend (ANOMALY + HIGH), shown full screen by HazardAlertHost. */
export interface HazardAlert {
  id: string;
  homeId: string | null;
  title: string;
  message: string;
}

export type HazardKind = 'fire' | 'smoke' | 'other';

/**
 * shortcut: notifications carry no anomaly type, so the kind is read from the backend's own Vietnamese title
 * ("🔥 CHÁY tại …", "💨 Phát hiện KHÓI …"); expose anomalyType in NotificationResponse if titles become editable.
 */
export function hazardKind(alert: Pick<HazardAlert, 'title'>): HazardKind {
  const title = alert.title.toLowerCase();
  if (title.includes('cháy') || title.includes('lửa')) return 'fire';
  if (title.includes('khói')) return 'smoke';
  return 'other';
}

type Listener = (alert: HazardAlert) => void;
const listeners = new Set<Listener>();

export function showHazardAlert(alert: HazardAlert) {
  listeners.forEach((listener) => listener(alert));
}

export function subscribeHazardAlert(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
