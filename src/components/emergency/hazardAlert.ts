/** Fire / smoke / gas alarm raised by the backend (ANOMALY + HIGH), shown full screen by HazardAlertHost. */
export interface HazardAlert {
  id: string;
  homeId: string | null;
  title: string;
  message: string;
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
