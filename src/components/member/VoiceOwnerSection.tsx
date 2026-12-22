import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppSelector } from '../../store/hooks';
import {
  buildEnrollSteps,
  cancelEnrollment,
  captureVoiceSample,
  finishEnrollment,
  firstPendingStep,
  getEnrollSession,
  getVoiceOwnerStatus,
  removeVoiceOwner,
  setVoiceOwnerEnabled,
  testVoiceOwner,
  type FinishResult,
  type VoiceOwnerPerson,
  type VoiceOwnerStatus,
  type VoiceTestResult,
} from '../../services/voiceOwnerApi';
import { notify } from '../ui/notify';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Icon } from '../home/HomeIcons';
import { VoiceAccessPanel } from './VoiceAccessPanel';

interface Props {
  homeId: string;
  /** debug: bản thử trên trang Thành viên (hiện điểm, số câu). settings: bản gọn cho trang Cài đặt. */
  variant?: 'debug' | 'settings';
}

const btn = 'h-9 px-4 rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const btnPrimary = `${btn} bg-[var(--accent)] text-white hover:opacity-90 shadow-sm`;
const btnGhost = `${btn} border border-[var(--border)] text-[var(--text)] hover:bg-[var(--muted)]/50`;

export function VoiceOwnerSection({ homeId, variant = 'debug' }: Props) {
  const debug = variant === 'debug';
  const card = debug ? 'glass-g1 rounded-[24px] border border-[var(--border)] shadow-card' : '';
  const authUser = useAppSelector((state) => state.auth.user);
  const [status, setStatus] = useState<VoiceOwnerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [toRemove, setToRemove] = useState<VoiceOwnerPerson | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [accessFor, setAccessFor] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<VoiceTestResult | null>(null);

  const load = useCallback(async () => {
    if (!homeId) return;
    setError(null);
    try {
      setStatus(await getVoiceOwnerStatus(homeId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tải được cài đặt giọng chủ nhà');
    } finally {
      setLoading(false);
    }
  }, [homeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggle = async () => {
    if (!status) return;
    setToggling(true);
    try {
      const { enabled } = await setVoiceOwnerEnabled(homeId, !status.enabled);
      setStatus({ ...status, enabled });
      notify.success(enabled ? 'Đã bật xác thực giọng chủ nhà' : 'Đã tắt xác thực giọng chủ nhà');
    } catch (err) {
      notify.error('Không đổi được cài đặt', err instanceof Error ? err.message : undefined);
    } finally {
      setToggling(false);
    }
  };

  const handleRemove = async () => {
    if (!toRemove) return;
    setRemoving(true);
    try {
      await removeVoiceOwner(homeId, toRemove.name);
      notify.success(`Đã xóa giọng của ${toRemove.name}`);
      setToRemove(null);
      await load();
    } catch (err) {
      notify.error('Không xóa được', err instanceof Error ? err.message : undefined);
    } finally {
      setRemoving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await testVoiceOwner(homeId));
    } catch (err) {
      setTestResult({ ok: false, error: err instanceof Error ? err.message : 'Không thử được' });
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <section className={`${card} ${debug ? 'p-5' : ''} animate-pulse`} aria-busy="true">
        <div className="w-40 h-4 rounded bg-[var(--muted)]" />
        <div className="w-72 h-3 rounded bg-[var(--muted)] mt-3" />
      </section>
    );
  }

  if (error || !status) {
    return (
      <section className={`${card} ${debug ? 'p-5' : ''} space-y-3`} aria-label="Giọng chủ nhà">
        {debug && <SectionTitle />}
        <p className="text-xs text-rose-600">{error}</p>
        <button type="button" className={btnGhost} onClick={() => { setLoading(true); void load(); }}>
          <Icon name="refresh" size={14} />
          <span>Thử lại</span>
        </button>
      </section>
    );
  }

  const noPeople = status.people.length === 0;
  const maxPeople = status.maxPeople;
  const isFull = maxPeople != null && status.people.length >= maxPeople;

  return (
    <section className={`${card} ${debug ? 'p-4 sm:p-5' : ''} space-y-4`} aria-label="Giọng chủ nhà">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1 min-w-0">
          {debug ? <SectionTitle /> : <p className="text-sm font-semibold text-[var(--text)]">Chỉ nhận giọng đã đăng ký</p>}
          <p className="text-xs text-[var(--secondary)] max-w-xl">
            Khi bật, thiết bị nghe trong nhà chỉ phản hồi “Hét ta ơi” từ những giọng đã đăng ký bên dưới.
          </p>
          <p className="text-[11px] text-[var(--secondary)] flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${status.edgeOnline ? 'bg-emerald-500' : 'bg-rose-500'}`} aria-hidden />
            {status.edgeOnline ? 'Thiết bị nghe đang hoạt động' : 'Thiết bị nghe không phản hồi'}
          </p>
        </div>
        <Switch
          checked={status.enabled}
          disabled={!status.canManage || toggling}
          onChange={handleToggle}
          label="Chỉ nhận giọng đã đăng ký"
        />
      </div>

      {status.enabled && noPeople && (
        <p className="text-xs rounded-xl px-3 py-2 bg-amber-500/10 text-amber-700 border border-amber-500/20">
          Chưa có ai đăng ký giọng nên mọi người vẫn gọi được. Hãy thêm giọng của bạn.
        </p>
      )}

      {maxPeople != null && (
        <p className="text-[11px] text-[var(--secondary)]">
          Đã đăng ký {status.people.length}/{maxPeople} giọng
          {isFull && status.canManage ? '. Muốn thêm người mới, hãy xóa bớt một giọng (thu lại giọng đã có vẫn được).' : ''}
        </p>
      )}

      {!noPeople && (
        <ul className="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)]">
          {status.people.map((p) => (
            <li key={p.name} className="px-4 py-3 space-y-3">
              <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-[var(--muted)] flex items-center justify-center text-[var(--accent)] shrink-0">
                  <Icon name="mic" size={16} />
                </div>
                <div className="min-w-0">
                  <strong className="text-sm font-semibold text-[var(--text)] block truncate">{p.name}</strong>
                  <span className="text-[11px] text-[var(--secondary)]">
                    {debug
                      ? <>{p.clips} câu mẫu · {p.wakeClips} câu gọi{p.learnedClips ? ` · tự học ${p.learnedClips}` : ''}{p.updated ? ` · cập nhật ${p.updated}` : ''}</>
                      : p.updated ? `Đăng ký ${p.updated}` : 'Đã đăng ký'}
                    {' · '}
                    {p.accessScope === 'CUSTOM' ? 'Quyền tùy chỉnh' : 'Toàn quyền'}
                  </span>
                </div>
              </div>
              {status.canManage && (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-[var(--secondary)] hover:text-[var(--text)] hover:bg-[var(--muted)]/60 cursor-pointer"
                    aria-label={`Tùy chọn cho giọng của ${p.name}`}
                    aria-haspopup="menu"
                    aria-expanded={menuFor === p.name}
                    onClick={() => setMenuFor(menuFor === p.name ? null : p.name)}
                  >
                    <Icon name="more" size={16} />
                  </button>
                  {menuFor === p.name && (
                    <>
                      <div className="fixed inset-0 z-10" aria-hidden onClick={() => setMenuFor(null)} />
                      <div role="menu" className="absolute right-0 top-10 z-20 w-48 rounded-xl border border-[var(--border)] bg-[var(--solid)] shadow-lg py-1 text-xs">
                        <button
                          type="button"
                          role="menuitem"
                          className="w-full text-left px-3 py-2 hover:bg-[var(--muted)]/60 flex items-center gap-2 cursor-pointer text-[var(--text)]"
                          onClick={() => {
                            setMenuFor(null);
                            setAccessFor(p.name);
                          }}
                        >
                          <Icon name="lock" size={14} />
                          <span>Phân quyền thiết bị</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="w-full text-left px-3 py-2 hover:bg-rose-500/10 flex items-center gap-2 cursor-pointer text-rose-600"
                          onClick={() => {
                            setMenuFor(null);
                            setToRemove(p);
                          }}
                        >
                          <Icon name="trash" size={14} />
                          <span>Xóa giọng</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
              </div>
              {accessFor === p.name && (
                <VoiceAccessPanel
                  homeId={homeId}
                  name={p.name}
                  onClose={(changed) => {
                    setAccessFor(null);
                    if (changed) void load();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        {status.canManage && (
          <button type="button" className={btnPrimary} onClick={() => setWizardOpen(true)} disabled={!status.edgeOnline}>
            <Icon name="plus" size={14} />
            <span>Thêm giọng</span>
          </button>
        )}
        {!noPeople && (
          <button type="button" className={btnGhost} onClick={handleTest} disabled={testing || !status.edgeOnline}>
            <Icon name="test" size={14} />
            <span>{testing ? 'Đang nghe… hãy nói “Hét ta ơi”' : 'Thử giọng'}</span>
          </button>
        )}
      </div>

      {testResult && <TestResultNote result={testResult} showScore={debug} />}
      {!status.canManage && (
        <p className="text-[11px] text-[var(--secondary)]">Chỉ chủ nhà mới thay đổi được phần này.</p>
      )}

      {wizardOpen && (
        <EnrollWizard
          homeId={homeId}
          status={status}
          defaultName={authUser?.fullName?.trim() || ''}
          showScore={debug}
          onClose={(changed) => {
            setWizardOpen(false);
            if (changed) void load();
          }}
        />
      )}

      <ConfirmModal
        isOpen={Boolean(toRemove)}
        title={`Xóa giọng của ${toRemove?.name ?? ''}?`}
        description="Người này sẽ không gọi được thiết bị nghe khi xác thực giọng đang bật. Bạn có thể thu lại sau."
        confirmText="Xóa giọng"
        cancelText="Hủy bỏ"
        variant="danger"
        loading={removing}
        onConfirm={handleRemove}
        onCancel={() => setToRemove(null)}
      />
    </section>
  );
}

function SectionTitle() {
  return (
    <h2 className="text-sm font-semibold text-[var(--text)] flex items-center gap-2">
      <Icon name="mic" size={16} />
      <span>Giọng chủ nhà</span>
    </h2>
  );
}

function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative w-11 h-6 rounded-full shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 ${checked ? 'bg-[var(--accent)]' : 'bg-[var(--muted)] border border-[var(--border)]'}`}
    >
      <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  );
}

function TestResultNote({ result, showScore }: { result: VoiceTestResult; showScore: boolean }) {
  if (!result.ok) {
    return <p className="text-xs rounded-xl px-3 py-2 bg-rose-500/10 text-rose-700 border border-rose-500/20">{result.error}</p>;
  }
  const score = showScore ? ` (điểm ${result.score?.toFixed(2)}, ngưỡng ${result.threshold?.toFixed(2)})` : '';
  return result.accepted ? (
    <p className="text-xs rounded-xl px-3 py-2 bg-emerald-500/10 text-emerald-700 border border-emerald-500/20">
      Nhận ra giọng của <strong>{result.speaker}</strong>{score}.
    </p>
  ) : (
    <p className="text-xs rounded-xl px-3 py-2 bg-amber-500/10 text-amber-700 border border-amber-500/20">
      Không khớp giọng nào đã đăng ký{score}. Khi xác thực đang bật, câu gọi này sẽ bị bỏ qua.
    </p>
  );
}

type StepState = { ok: boolean; message: string } | null;

function EnrollWizard({ homeId, status, defaultName, showScore, onClose }: {
  homeId: string;
  status: VoiceOwnerStatus;
  defaultName: string;
  showScore: boolean;
  onClose: (changed: boolean) => void;
}) {
  const steps = useMemo(() => buildEnrollSteps(status.prompts), [status.prompts]);
  const [name, setName] = useState(defaultName);
  const [started, setStarted] = useState(false);
  const [done, setDone] = useState<{ enroll: number[]; wake: number[] }>({ enroll: [], wake: [] });
  const [current, setCurrent] = useState(0);
  const [recording, setRecording] = useState(false);
  const [stepState, setStepState] = useState<StepState>(null);
  const [finishing, setFinishing] = useState(false);
  const [finished, setFinished] = useState<FinishResult | null>(null);

  const exists = status.people.some((p) => p.name === name.trim());
  const blockedNew = !exists && status.maxPeople != null && status.people.length >= status.maxPeople;
  const enrollOk = done.enroll.length;
  const wakeOk = done.wake.length;
  const canFinish = enrollOk >= status.minEnroll && wakeOk >= status.minWake;
  const step = steps[current];

  const start = async () => {
    try {
      const session = await getEnrollSession(homeId, name.trim());
      setDone(session);
      const next = firstPendingStep(steps, session);
      setCurrent(next === -1 ? steps.length : next);
    } catch {
      setDone({ enroll: [], wake: [] });
      setCurrent(0);
    }
    setStarted(true);
  };

  const record = async () => {
    if (!step) return;
    setRecording(true);
    setStepState(null);
    try {
      const res = await captureVoiceSample(homeId, name.trim(), step.kind, step.index);
      if (res.ok) {
        if (res.session) setDone(res.session);
        setStepState({ ok: true, message: res.transcript ? `Nghe được: “${res.transcript}”` : 'Đã lưu' });
        setCurrent((c) => c + 1);
      } else {
        setStepState({ ok: false, message: res.error || 'Chưa đạt, thu lại nhé.' });
      }
    } catch (err) {
      setStepState({ ok: false, message: err instanceof Error ? err.message : 'Không thu được' });
    } finally {
      setRecording(false);
    }
  };

  const finish = async () => {
    setFinishing(true);
    try {
      setFinished(await finishEnrollment(homeId, name.trim()));
    } catch (err) {
      notify.error('Chưa tạo được mẫu giọng', err instanceof Error ? err.message : undefined);
    } finally {
      setFinishing(false);
    }
  };

  const cancel = async () => {
    if (started && !finished) {
      try {
        await cancelEnrollment(homeId, name.trim());
      } catch {
        /* phiên dở sẽ bị ghi đè lần sau */
      }
    }
    onClose(Boolean(finished));
  };

  return (
    <div className="rounded-2xl border border-[var(--accent)]/30 bg-[var(--muted)]/20 p-4 space-y-4" role="region" aria-label="Thu giọng mẫu">
      {!started ? (
        <div className="space-y-3">
          <p className="text-xs text-[var(--secondary)]">
            Bạn sẽ đọc 3 câu ngắn rồi nói “Hét ta ơi” 5 lần, ngay trước mic của thiết bị nghe, cách khoảng 10–15 cm.
            Mất chưa tới 1 phút.
          </p>
          <label className="block text-xs font-semibold text-[var(--text)]">
            Tên người đăng ký
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              className="mt-1 w-full max-w-xs h-9 px-3 rounded-xl border border-[var(--border)] bg-transparent text-sm font-normal"
              placeholder="VD: Bố, Mẹ, Đức"
            />
          </label>
          {exists && <p className="text-[11px] text-amber-700">Đã có giọng “{name.trim()}”. Thu xong sẽ thay mẫu cũ.</p>}
          {blockedNew && name.trim() && (
            <p className="text-[11px] text-rose-600">
              Đã đủ {status.maxPeople} giọng chủ nhà. Chỉ thu lại được giọng đã có, hoặc xóa bớt một giọng trước.
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" className={btnPrimary} disabled={!name.trim() || blockedNew} onClick={start}>Bắt đầu</button>
            <button type="button" className={btnGhost} onClick={() => onClose(false)}>Hủy</button>
          </div>
        </div>
      ) : finished ? (
        <div className="space-y-3">
          <p className="text-sm font-semibold text-emerald-700">Đã lưu giọng của {finished.name}.</p>
          <p className="text-xs text-[var(--secondary)]">
            {showScore && <>{finished.clips} câu mẫu, {finished.wakeClips} câu gọi. Điểm tự kiểm tra thấp nhất {finished.selfScoreMin.toFixed(2)}
            {' '}(ngưỡng {finished.threshold.toFixed(2)}).</>}
            {finished.selfScoreMin < finished.threshold
              ? ' Có câu gọi chưa rõ; nên thu lại ở chỗ yên tĩnh hơn.'
              : !showScore && ' Bấm “Thử giọng” để kiểm tra.'}
          </p>
          <button type="button" className={btnPrimary} onClick={() => onClose(true)}>Xong</button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-[11px] text-[var(--secondary)]">
            <span>Câu mẫu {enrollOk}/{status.prompts.enroll.length} · Câu gọi {wakeOk}/{status.prompts.wake.length}</span>
            <span>{Math.min(current + 1, steps.length)}/{steps.length}</span>
          </div>
          <div className="h-1.5 rounded-full bg-[var(--muted)] overflow-hidden">
            <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${((enrollOk + wakeOk) / steps.length) * 100}%` }} />
          </div>

          {step ? (
            <>
              <p className="text-[11px] uppercase tracking-wide text-[var(--secondary)]">
                {step.kind === 'enroll' ? 'Đọc câu sau' : 'Nói câu gọi'}
              </p>
              <p className="text-lg font-semibold text-[var(--text)]">“{step.text}”</p>
              <p className="text-[11px] text-[var(--secondary)]">Bấm “Thu câu này” rồi nói ngay, giọng tự nhiên như lúc dùng thật.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btnPrimary} onClick={record} disabled={recording}>
                  <Icon name="mic" size={14} />
                  <span>{recording ? 'Đang nghe… hãy nói' : 'Thu câu này'}</span>
                </button>
                <button type="button" className={btnGhost} onClick={() => { setStepState(null); setCurrent((c) => c + 1); }} disabled={recording}>
                  Bỏ qua
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-[var(--text)]">
              {canFinish ? 'Đã thu đủ. Bấm “Lưu giọng” để hoàn tất.' : `Cần ít nhất ${status.minEnroll} câu mẫu và ${status.minWake} câu gọi.`}
            </p>
          )}

          {stepState && (
            <p className={`text-xs ${stepState.ok ? 'text-emerald-700' : 'text-rose-600'}`} role="status">{stepState.message}</p>
          )}

          <div className="flex flex-wrap gap-2 pt-1 border-t border-[var(--border)]">
            <button type="button" className={btnPrimary} onClick={finish} disabled={!canFinish || finishing || recording}>
              <Icon name="check" size={14} />
              <span>{finishing ? 'Đang lưu…' : 'Lưu giọng'}</span>
            </button>
            {!step && !canFinish && (
              <button type="button" className={btnGhost} onClick={() => { setCurrent(Math.max(0, firstPendingStep(steps, done))); setStepState(null); }}>
                Thu lại câu còn thiếu
              </button>
            )}
            <button type="button" className={btnGhost} onClick={cancel} disabled={recording}>Hủy</button>
          </div>
        </div>
      )}
    </div>
  );
}
