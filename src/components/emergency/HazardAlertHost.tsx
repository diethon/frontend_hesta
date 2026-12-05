import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { CloudFog, Flame, TriangleAlert, Volume2, VolumeX } from 'lucide-react';
import { hazardKind, subscribeHazardAlert, type HazardAlert, type HazardKind } from './hazardAlert';

/** Fire and smoke look and sound different so people can tell them apart at a glance or from another room. */
const looks: Record<HazardKind, { label: string; Icon: typeof Flame; header: string; border: string; icon: string; soft: string; edge: string; beep: { hz: number; ms: number } }> = {
  fire: { label: 'Báo cháy', Icon: Flame, header: 'bg-error', border: 'border-error', icon: 'text-error', soft: 'bg-error-soft', edge: 'sos-screen-edge', beep: { hz: 880, ms: 250 } },
  smoke: { label: 'Báo khói', Icon: CloudFog, header: 'bg-warning', border: 'border-warning', icon: 'text-text', soft: 'bg-warning-soft', edge: 'hazard-edge-smoke', beep: { hz: 600, ms: 600 } },
  other: { label: 'Cảnh báo khẩn cấp', Icon: TriangleAlert, header: 'bg-error', border: 'border-error', icon: 'text-error', soft: 'bg-error-soft', edge: 'sos-screen-edge', beep: { hz: 880, ms: 450 } },
};

/** Beeps until stopped. Browsers block audio until the user has interacted with the page once. */
function useAlarmSound(active: boolean, hz: number, ms: number) {
  const ctx = useRef<AudioContext | null>(null);

  useEffect(() => {
    const unlock = () => {
      ctx.current ??= new AudioContext();
      if (ctx.current.state === 'suspended') void ctx.current.resume();
    };
    const events = ['click', 'keydown', 'touchstart'] as const;
    events.forEach((name) => window.addEventListener(name, unlock, { once: true }));
    return () => events.forEach((name) => window.removeEventListener(name, unlock));
  }, []);

  useEffect(() => {
    if (!active) return;
    try {
      ctx.current ??= new AudioContext();
    } catch {
      return; // No Web Audio: the visual alert still shows.
    }
    const audio = ctx.current;
    const gain = audio.createGain();
    gain.gain.value = 0;
    gain.connect(audio.destination);
    const osc = audio.createOscillator();
    osc.type = 'square';
    osc.frequency.value = hz;
    osc.connect(gain);
    osc.start();
    let on = false;
    const timer = window.setInterval(() => {
      on = !on;
      gain.gain.setValueAtTime(on ? 0.15 : 0, audio.currentTime);
    }, ms);
    return () => {
      window.clearInterval(timer);
      osc.stop();
      osc.disconnect();
      gain.disconnect();
    };
  }, [active, hz, ms]);
}

/** Mount once near the app root. Stays open (with sound) until someone acknowledges it. */
export function HazardAlertHost() {
  const [alerts, setAlerts] = useState<HazardAlert[]>([]);
  const [muted, setMuted] = useState(false);
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const ackButton = useRef<HTMLButtonElement>(null);

  useEffect(() => subscribeHazardAlert((alert) => {
    setMuted(false);
    setAlerts((previous) => (previous.some((a) => a.id === alert.id) ? previous : [alert, ...previous]));
  }), []);

  const open = alerts.length > 0;
  const look = looks[open ? hazardKind(alerts[0]) : 'other'];
  useAlarmSound(open && !muted, look.beep.hz, look.beep.ms);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    ackButton.current?.focus();
    return () => previous?.focus?.();
  }, [open]);

  if (!open) return null;
  const [latest, ...older] = alerts;
  const acknowledge = () => setAlerts([]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); acknowledge(); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...(panel.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? [])];
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  return (
    <>
      <div aria-hidden="true" className={`${look.edge} pointer-events-none fixed inset-0 z-[109]`} />
      <div className="fixed inset-0 z-[110] flex items-center justify-center bg-text/40 p-4 backdrop-blur-sm">
        <div
          ref={panel}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onKeyDown={onKeyDown}
          className={`w-full max-w-lg overflow-hidden rounded-3xl border-2 bg-surface text-text shadow-float ${look.border}`}
        >
          <div className={`flex items-start gap-4 p-6 ${look.header}`}>
            <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-surface ${look.icon}`}>
              <look.Icon size={30} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase tracking-wider text-text">{look.label}</p>
              <h2 id={titleId} className="mt-1 break-words text-2xl font-extrabold leading-tight text-text">{latest.title}</h2>
            </div>
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Bật lại chuông báo' : 'Tắt chuông báo'}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface/70 text-text hover:bg-surface focus:outline-none focus:ring-2 focus:ring-text"
            >
              {muted ? <VolumeX size={20} aria-hidden="true" /> : <Volume2 size={20} aria-hidden="true" />}
            </button>
          </div>

          <div className="p-6">
            <p className="text-base leading-relaxed text-text">{latest.message}</p>
            {older.length > 0 ? (
              <ul className={`mt-4 space-y-1 rounded-2xl p-3 text-sm text-text ${look.soft}`}>
                {older.map((alert) => <li key={alert.id}>{alert.title}</li>)}
              </ul>
            ) : null}

            <div className="mt-6 grid gap-2 sm:grid-cols-2">
              {latest.homeId ? (
                <a
                  href={`/homes/${latest.homeId}/security?tab=anomalies`}
                  onClick={acknowledge}
                  className="flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface px-4 text-sm font-semibold text-text hover:bg-sidebar-hover"
                >
                  Xem chi tiết
                </a>
              ) : null}
              <button
                ref={ackButton}
                type="button"
                onClick={acknowledge}
                className={`min-h-11 rounded-xl px-4 ${look.header} text-sm font-bold text-text hover:brightness-95 ${latest.homeId ? '' : 'sm:col-span-2'}`}
              >
                Tôi đã biết
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
