import { useState, useEffect, useMemo, useCallback } from 'react';
import { getHomeDeviceGroups } from '../../services/deviceGroupApi';
import type { DeviceGroupResponse } from '../../types/deviceGroup';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { currentHomeChanged, currentHomeCleared } from '../../store/homeSlice';
import {
  getAutomationRules,
  toggleAutomationRule,
  deleteAutomationRule,
  createAutomationRule,
} from '../../services/automationApi';
import { getDevices, getScenes } from '../../services/sceneApi';
import { getSchedules } from '../../services/scheduleApi';
import { getRecommendations } from '../../services/recommendationApi';
import type { Recommendation } from '../../types/recommendation';
import type {
  AutomationRule,
  AutomationRuleInput,
  DeviceSummary,
} from '../../types/automation';
import type { SceneResponse } from '../../types/scene';
import { DashboardNavRail } from '../home/DashboardNavRail';
import { DashboardBottomNav } from '../home/DashboardBottomNav';
import { Icon } from '../ui/LucideIcon';
import { AutomationTopBar } from './AutomationTopBar';
import { AutomationEmpty } from './AutomationEmpty';
import { RuleCard } from './RuleCard';
import { RuleEditorPanel } from './RuleEditorPanel';
import { RuleHistoryPanel } from './RuleHistoryPanel';
import { ConfirmModal } from '../ui/ConfirmModal';
import { notify } from '../ui/notify';
import { useRealtimeRefetch } from '../../realtime/useRealtimeRefetch';

// Last list per home: revisiting the page paints it at once while a fresh copy loads.
const rulesCache = new Map<string, AutomationRule[]>();

/**
 * Whether a rule watches or controls the picked device or group. A device counts through any group it is in,
 * and a group counts through any of its devices.
 */
function ruleTouches(rule: AutomationRule, target: string, groups: DeviceGroupResponse[]): boolean {
  const [kind, id] = [target.slice(0, 1), target.slice(2)];
  const refs = [...rule.conditions, ...rule.actions];
  if (kind === 'g') {
    const members = groups.find((g) => g.id === id)?.deviceIds ?? [];
    return refs.some((r) => r.groupId === id || (r.deviceId !== undefined && members.includes(r.deviceId)));
  }
  const groupsOfDevice = groups.filter((g) => g.deviceIds.includes(id)).map((g) => g.id);
  return refs.some((r) => r.deviceId === id || (r.groupId !== undefined && groupsOfDevice.includes(r.groupId)));
}

const AUTOMATION_REFRESH_EVENTS = ['AUTOMATION_RULE_CHANGED', 'SCENE_CHANGED'] as const;

const TRIGGER_GROUPS = [
  { id: 'SENSOR' as const, label: 'Cảm biến', hint: 'Chạy khi giá trị cảm biến khớp điều kiện' },
  { id: 'EVENT' as const, label: 'Sự kiện', hint: 'Chạy khi thiết bị báo một sự kiện' },
  { id: 'SCHEDULE' as const, label: 'Lịch', hint: 'Chạy vào giờ đã hẹn' },
];

const PAGE_SIZE = 8;

export function AutomationRulePage() {
  const { homeId = '' } = useParams();
  const navigate = useNavigate();
  const authUser = useAppSelector((state) => state.auth.user);
  const dispatch = useAppDispatch();
  // Subscribe the realtime socket to this home even when the page is opened directly.
  useEffect(() => {
    dispatch(currentHomeChanged(homeId || null));
    return () => {
      dispatch(currentHomeCleared());
    };
  }, [dispatch, homeId]);
  // Given name (last word) like the nav rail and Scene page: "Việt Đức" → "Đ".
  const userInitial = (authUser?.fullName?.trim().split(' ').pop() || authUser?.email || 'U').charAt(0).toUpperCase();

  const [rules, setRules] = useState<AutomationRule[]>(() => rulesCache.get(homeId) ?? []);
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [scenes, setScenes] = useState<SceneResponse[]>([]);
  const [loading, setLoading] = useState(() => !rulesCache.has(homeId));
  const [error, setError] = useState<string | null>(null);

  // Filters and search
  const [statusFilter, setStatusFilter] = useState<'Tất cả' | 'Đang bật' | 'Đang tắt'>('Tất cả');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'SENSOR' | 'EVENT' | 'SCHEDULE'>('ALL');
  const [query, setQuery] = useState('');
  // "d:<deviceId>" or "g:<groupId>": rules that watch or control that device / group.
  const [targetFilter, setTargetFilter] = useState('');
  const [deviceGroups, setDeviceGroups] = useState<DeviceGroupResponse[]>([]);
  // The page belongs to one filter combination; changing any filter starts back at page 1.
  const filterKey = [statusFilter, typeFilter, query, targetFilter].join('|');
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = (next: number) => setPageState({ key: filterKey, page: next });

  // Modals & Panels
  const [editorRule, setEditorRule] = useState<AutomationRule | null | undefined>(undefined); // undefined = closed
  const [editorRecommendation, setEditorRecommendation] = useState<Recommendation | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const recommendationId = searchParams.get('recommendation');

  // "Chi tiết" on the home banner links here: open a new rule pre-filled from that pending recommendation.
  useEffect(() => {
    if (!homeId || !recommendationId) return;
    let active = true;
    getRecommendations(homeId)
      .then((list) => {
        if (!active) return;
        const found = (list || []).find((r) => r.id === recommendationId && r.status === 'PENDING');
        if (!found) {
          notify.info('Gợi ý này đã được xử lý hoặc không còn nữa.');
          return;
        }
        setEditorRecommendation(found);
        setEditorRule(null);
      })
      .catch(() => notify.error('Không thể tải gợi ý'))
      .finally(() => active && setSearchParams({}, { replace: true }));
    return () => {
      active = false;
    };
  }, [homeId, recommendationId, setSearchParams]);
  const [scrollToTrigger, setScrollToTrigger] = useState(false);
  const [ruleToDelete, setRuleToDelete] = useState<AutomationRule | null>(null);
  const [historyModalRule, setHistoryModalRule] = useState<AutomationRule | null>(null);

  // Load data
  const loadData = useCallback(async () => {
    if (!homeId) return;
    setError(null);
    // Rules carry device/scene names, so the list renders from them alone; devices and scenes only feed the editor.
    void getHomeDeviceGroups(homeId).then((list) => setDeviceGroups(list || [])).catch(() => undefined);
    void Promise.all([getDevices(homeId), getScenes(homeId)])
      .then(([fetchedDevices, fetchedScenes]) => {
        setDevices(fetchedDevices || []);
        setScenes(fetchedScenes || []);
      })
      .catch((err) => console.warn('Load devices/scenes warning:', err));
    try {
      const fetched = (await getAutomationRules(homeId)) || [];
      rulesCache.set(homeId, fetched);
      setRules(fetched);
    } catch (err: unknown) {
      console.warn('Load automation rules warning:', err);
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách quy tắc tự động.');
    } finally {
      setLoading(false);
    }
  }, [homeId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Rules list scenes by name, so a scene edit refreshes this page too.
  useRealtimeRefetch(AUTOMATION_REFRESH_EVENTS, homeId, () => void loadData());

  // Counts and statistics
  const activeCount = useMemo(() => rules.filter((r) => r.enabled).length, [rules]);

  // Filtered and searched rules
  const visibleRules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rules.filter((rule) => {
      // Status filter
      if (statusFilter === 'Đang bật' && !rule.enabled) return false;
      if (statusFilter === 'Đang tắt' && rule.enabled) return false;

      // Type filter
      if (typeFilter !== 'ALL' && rule.triggerType !== typeFilter) return false;

      if (targetFilter && !ruleTouches(rule, targetFilter, deviceGroups)) return false;

      // Search query
      if (q) {
        const haystack = [
          rule.name,
          rule.description,
          ...rule.conditions.map((c) => c.deviceName),
          ...rule.actions.map((a) => a.deviceName ?? a.sceneName),
        ];
        if (!haystack.some((text) => text?.toLowerCase().includes(q))) return false;
      }
      return true;
    }).sort((a, b) => Number(b.enabled) - Number(a.enabled)); // enabled first, same as the app
  }, [rules, statusFilter, typeFilter, query, targetFilter, deviceGroups]);

  // Optimistic Toggle
  const handleToggleRule = async (ruleId: string, nextEnabled: boolean) => {
    setRules((prev) =>
      prev.map((r) => (r.id === ruleId ? { ...r, enabled: nextEnabled } : r)),
    );
    try {
      await toggleAutomationRule(homeId, ruleId, nextEnabled);
      notify.success(nextEnabled ? 'Đã bật quy tắc' : 'Đã tắt quy tắc');
    } catch (err) {
      // Revert on error
      setRules((prev) =>
        prev.map((r) => (r.id === ruleId ? { ...r, enabled: !nextEnabled } : r)),
      );
      notify.error(err instanceof Error ? err.message : 'Không thể đổi trạng thái quy tắc');
    }
  };

  // Duplicate Rule
  const handleDuplicateRule = async (rule: AutomationRule) => {
    try {
      const input: AutomationRuleInput = {
        name: `${rule.name} (bản sao)`,
        description: rule.description,
        triggerType: rule.triggerType,
        enabled: false,
        holdSeconds: rule.holdSeconds || 0,
        conditions: (rule.conditions || []).map((c, i) => ({
          deviceId: c.deviceId,
          groupId: c.groupId ?? undefined,
          attribute: c.attribute,
          operator: c.operator,
          expectedValue: c.expectedValue,
          logicalOperator: c.logicalOperator || 'AND',
          order: i,
        })),
        actions: (rule.actions || []).map((a, i) => ({
          deviceId: a.deviceId,
          sceneId: a.sceneId,
          groupId: a.groupId ?? undefined,
          action: a.action,
          parameters: a.parameters || {},
          order: i,
        })),
      };
      if (rule.triggerType === 'SCHEDULE') {
        // The copy is created disabled, but its times go with it: a SCHEDULE rule cannot exist without one.
        const times = await getSchedules(homeId, 'automation-rules', rule.id);
        input.schedules = (times || []).map((t) => ({
          scheduledTime: t.scheduledTime,
          repeatDays: t.repeatDays || [],
          active: t.active,
        }));
      }
      await createAutomationRule(homeId, input);

      notify.success('Đã nhân bản quy tắc', `Đã tạo bản sao cho “${rule.name}”`);
      await loadData();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Không thể nhân bản quy tắc');
    }
  };

  // Delete Rule
  const handleConfirmDelete = async () => {
    if (!ruleToDelete) return;
    try {
      await deleteAutomationRule(homeId, ruleToDelete.id);
      notify.success('Đã xóa quy tắc', `Quy tắc “${ruleToDelete.name}” đã được xóa.`);
      setRuleToDelete(null);
      await loadData();
    } catch {
      notify.error('Không thể xóa quy tắc');
    }
  };

  const ruleRow = (rule: AutomationRule) => (
    <RuleCard
      key={rule.id}
      rule={rule}
      devices={devices}
      scenes={scenes}
      onToggle={(nextEnabled) => handleToggleRule(rule.id, nextEnabled)}
      onEdit={() => {
        setScrollToTrigger(false);
        setEditorRule(rule);
      }}
      onHistory={() => setHistoryModalRule(rule)}
      onSchedule={() => {
        setScrollToTrigger(true);
        setEditorRule(rule);
      }}
      onDuplicate={() => handleDuplicateRule(rule)}
      onDelete={() => setRuleToDelete(rule)}
    />
  );

  // Paginate in group order so each page reads Cảm biến → Sự kiện → Lịch.
  const orderedRules = TRIGGER_GROUPS.flatMap((group) =>
    visibleRules.filter((rule) => rule.triggerType === group.id),
  );
  const pageCount = Math.max(1, Math.ceil(orderedRules.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount); // a delete or filter can shrink the list under us
  const pageRules = orderedRules.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  // Rules grouped by what starts them; empty groups are hidden.
  const groups = TRIGGER_GROUPS.map((group) => ({
    ...group,
    total: visibleRules.filter((rule) => rule.triggerType === group.id).length,
    rules: pageRules.filter((rule) => rule.triggerType === group.id),
  })).filter((group) => group.rules.length > 0);

  return (
    <div className="app-shell scenes-page studio st-theme st-pro">
      <div className="mesh mesh-one" />
      <div className="mesh mesh-two" />
      <div className="mesh mesh-three" />
      <DashboardNavRail
        homeId={homeId}
        activeItem="automations"
        user={authUser ?? undefined}
        onSelectOverview={() => navigate('/home')}
      />

      <main>
        <AutomationTopBar
          caption={loading && rules.length === 0 ? 'Đang tải quy tắc...' : `${rules.length} quy tắc · ${activeCount} đang bật`}
          title={<>Tự động hóa <span className="sr-only">Quy tắc tự động</span></>}
          subtitle="Để ngôi nhà tự phản ứng với cảm biến, sự kiện của thiết bị hoặc giờ hẹn."
          userInitial={userInitial}
        />

        <div className="st-toolbar">
          <div className="st-seg" role="tablist" aria-label="Lọc theo trạng thái">
            {(['Tất cả', 'Đang bật', 'Đang tắt'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={statusFilter === item}
                className={statusFilter === item ? 'active' : ''}
                onClick={() => setStatusFilter(item)}
              >
                {item}
              </button>
            ))}
          </div>

          <div className="st-seg" role="tablist" aria-label="Lọc theo loại kích hoạt">
            {[{ id: 'ALL' as const, label: 'Mọi loại' }, ...TRIGGER_GROUPS.filter((g) => g.id !== 'EVENT')].map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={typeFilter === t.id}
                className={typeFilter === t.id ? 'active' : ''}
                onClick={() => setTypeFilter(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <select
            className="st-target-filter"
            value={targetFilter}
            onChange={(e) => setTargetFilter(e.target.value)}
            aria-label="Lọc theo thiết bị hoặc nhóm"
          >
            <option value="">Mọi thiết bị</option>
            {deviceGroups.length > 0 && (
              <optgroup label="Nhóm thiết bị">
                {deviceGroups.map((g) => (
                  <option key={g.id} value={`g:${g.id}`}>{g.name}</option>
                ))}
              </optgroup>
            )}
            <optgroup label="Thiết bị">
              {devices.map((d) => (
                <option key={d.id} value={`d:${d.id}`}>{d.name}</option>
              ))}
            </optgroup>
          </select>

          <label className="st-search st-search-slim">
            <Icon name="search" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm quy tắc, thiết bị, kịch bản…"
              aria-label="Tìm quy tắc"
            />
            {query && (
              <button type="button" className="st-icon-btn" onClick={() => setQuery('')} aria-label="Xóa tìm kiếm">
                <Icon name="x" size={16} />
              </button>
            )}
          </label>

          <div className="st-toolbar-end">
            <button
              type="button"
              className="st-link"
              onClick={() => navigate(homeId ? `/homes/${homeId}/scenes` : '/home')}
            >
              <Icon name="sparkles" />
              <span>Kịch bản</span>
            </button>
            <button
              type="button"
              className="st-link"
              onClick={() => navigate(homeId ? `/homes/${homeId}/guardian` : '/home')}
            >
              <Icon name="shield" />
              <span>Giám hộ</span>
            </button>
            <button type="button" className="st-btn st-btn-primary" onClick={() => setEditorRule(null)}>
              <Icon name="plus" size={18} />
              Tạo quy tắc
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="st-alert error">
            <span>{error}</span>
            <button type="button" className="st-btn st-btn-sm" onClick={() => void loadData()}>
              Thử lại
            </button>
          </div>
        )}

        {loading ? (
          <div className="st-circuits" aria-busy="true">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="st-skeleton st-circuit-skeleton" />
            ))}
          </div>
        ) : rules.length === 0 ? (
          <AutomationEmpty
            mode="empty"
            onCreate={() => setEditorRule(null)}
            onSelectTemplateName={(tmplName) => {
              setEditorRule(null);
              notify.info(`Đã chọn mẫu: ${tmplName}`);
            }}
          />
        ) : visibleRules.length === 0 ? (
          <AutomationEmpty
            mode={query ? 'search' : 'filter'}
            onResetSearch={() => {
              setQuery('');
              setStatusFilter('Tất cả');
              setTypeFilter('ALL');
              setTargetFilter('');
            }}
          />
        ) : (
          groups.map((group) => (
            <section className="st-group" key={group.id} aria-label={group.label}>
              <header className="st-group-head">
                <h3>{group.label}</h3>
                <small>{group.total}</small>
                <p>{group.hint}</p>
              </header>
              <div className="st-circuits">{group.rules.map(ruleRow)}</div>
            </section>
          ))
        )}

        {!loading && pageCount > 1 && (
          <nav className="st-pager" aria-label="Phân trang quy tắc">
            <button
              type="button"
              className="st-icon-btn"
              disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
              aria-label="Trang trước"
            >
              <Icon name="chevron" size={18} className="icon st-flip" />
            </button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                className={n === currentPage ? 'active' : ''}
                aria-current={n === currentPage ? 'page' : undefined}
                onClick={() => setPage(n)}
              >
                {n}
              </button>
            ))}
            <button
              type="button"
              className="st-icon-btn"
              disabled={currentPage === pageCount}
              onClick={() => setPage(currentPage + 1)}
              aria-label="Trang sau"
            >
              <Icon name="chevron" size={18} />
            </button>
            <small>
              {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, orderedRules.length)} / {orderedRules.length}
            </small>
          </nav>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <DashboardBottomNav activeItem="more" homeId={homeId} />

      {/* ── Rule Editor Panel (Phase 3 & 4) ── */}
      <RuleEditorPanel
        rule={editorRule}
        isOpen={editorRule !== undefined}
        onClose={() => {
          setEditorRule(undefined);
          setEditorRecommendation(null);
          setScrollToTrigger(false);
        }}
        onSaved={loadData}
        devices={devices}
        scenes={scenes}
        homeId={homeId}
        onDuplicate={handleDuplicateRule}
        initialScrollToTrigger={scrollToTrigger}
        recommendation={editorRecommendation}
      />

      {/* ── Delete Confirmation Dialog ── */}
      {ruleToDelete && (
        <ConfirmModal
          isOpen={true}
          title="Xóa quy tắc tự động"
          description={`Bạn có chắc chắn muốn xóa quy tắc “${ruleToDelete.name}”? Thao tác này không thể hoàn tác.`}
          confirmText="Xóa quy tắc"
          cancelText="Hủy"
          variant="danger"
          onConfirm={handleConfirmDelete}
          onCancel={() => setRuleToDelete(null)}
        />
      )}

      {/* ── Rule Execution History Panel ── */}
      {historyModalRule && (
        <RuleHistoryPanel
          homeId={homeId}
          rule={historyModalRule}
          devices={devices}
          scenes={scenes}
          onClose={() => setHistoryModalRule(null)}
        />
      )}
    </div>
  );
}
