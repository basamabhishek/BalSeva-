import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Eye,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import type {
  ChildGender,
  ChildInput,
  Colony,
  DailyTokenRecord,
  DashboardStats,
  QueueStatus,
  StaffUser,
  VaccinationSession,
} from '../types.ts';
import { apiClient } from '../lib/apiClient.ts';
import { calculateChildAge, formatISTDate, formatISTDateTime } from '../lib/dateAge.ts';

interface AshaQueueDashboardProps {
  user: StaffUser;
}

const STATUS_META: Record<QueueStatus, { label: string; textClass: string }> = {
  waiting: { label: 'Waiting', textClass: 'text-amber-700' },
  called: { label: 'Called', textClass: 'text-sky-700' },
  queue_completed: { label: 'Queue Completed', textClass: 'text-emerald-700' },
  absent: { label: 'Absent', textClass: 'text-rose-700' },
  waitlisted: { label: 'Waitlist', textClass: 'text-slate-700' },
};

export function AshaQueueDashboard({ user }: AshaQueueDashboardProps) {
  const [selectedColonyId, setSelectedColonyId] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [effectiveToday, setEffectiveToday] = useState<string>('');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [tokens, setTokens] = useState<DailyTokenRecord[]>([]);
  const [sessions, setSessions] = useState<VaccinationSession[]>([]);
  const [colonies, setColonies] = useState<Colony[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | QueueStatus>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Modals
  const [viewingToken, setViewingToken] = useState<DailyTokenRecord | null>(null);
  const [editingToken, setEditingToken] = useState<DailyTokenRecord | null>(null);
  const [closingSessionId, setClosingSessionId] = useState<string | null>(null);
  const [reopeningSessionId, setReopeningSessionId] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [showWaitlistModal, setShowWaitlistModal] = useState(false);

  const isReadOnlySupervisor = user.role === 'supervisor';

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getStaffDashboard({
        colonyId: selectedColonyId,
        date: selectedDate || undefined,
      });
      setStats(data.stats);
      setTokens(data.tokens);
      setSessions(data.sessions);
      setColonies(data.colonies);
      setEffectiveToday(data.effectiveDate);
      if (!selectedDate) {
        setSelectedDate(data.effectiveDate);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load queue dashboard.');
    } finally {
      setLoading(false);
    }
  }, [selectedColonyId, selectedDate]);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  const filteredTokens = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tokens.filter((tok) => {
      if (statusFilter !== 'all' && tok.currentStatus !== statusFilter) return false;
      if (!q) return true;
      const tokenMatch = tok.tokenDisplay.toLowerCase().includes(q);
      const refMatch = tok.referenceCode.toLowerCase().includes(q);
      const fatherMatch = tok.parent?.fatherName.toLowerCase().includes(q);
      const motherMatch = tok.parent?.motherName.toLowerCase().includes(q);
      const mobileMatch = tok.parent?.mobile.includes(q);
      const childMatch = tok.children?.some((c) => c.fullName.toLowerCase().includes(q));
      return Boolean(tokenMatch || refMatch || fatherMatch || motherMatch || mobileMatch || childMatch);
    });
  }, [tokens, searchQuery, statusFilter]);

  const handleStatusChange = async (tokenId: string, newStatus: QueueStatus) => {
    setError(null);
    try {
      await apiClient.updateTokenStatus(tokenId, newStatus);
      showNotice(`Token status marked as ${STATUS_META[newStatus].label}.`);
      await fetchDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleConfirmCloseSession = async () => {
    if (!closingSessionId) return;
    try {
      await apiClient.closeSession(closingSessionId);
      setClosingSessionId(null);
      showNotice('Daily session closed and securely archived.');
      await fetchDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close session.');
    }
  };

  const handleConfirmReopenSession = async () => {
    if (!reopeningSessionId) return;
    try {
      await apiClient.reopenSession(reopeningSessionId, reopenReason);
      setReopeningSessionId(null);
      setReopenReason('');
      showNotice('Session reopened by Super Administrator.');
      await fetchDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reopen session.');
    }
  };

  const activeSessionToClose = stats?.colonyBreakdown.find((c) => c.sessionId === closingSessionId);
  const availableDates = useMemo(() => {
    const set = new Set<string>();
    if (effectiveToday) set.add(effectiveToday);
    for (const s of sessions) set.add(s.sessionDate);
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [sessions, effectiveToday]);

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 sm:text-2xl">
            Daily Vaccination Queue
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            IST Date: <strong className="font-mono-tabular text-slate-900">{formatISTDate(selectedDate || effectiveToday)}</strong>
            {' · '}
            Showing {colonies.length} assigned {colonies.length === 1 ? 'colony' : 'colonies'}
            {' · '}
            Queue completion tracks check-in order only (separate from vaccine administration)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by colony"
            value={selectedColonyId}
            onChange={(e) => setSelectedColonyId(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-emerald-700 focus:outline-none"
          >
            {colonies.length > 1 && <option value="all">All Assigned Colonies</option>}
            {colonies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>

          <select
            aria-label="Select session date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="font-mono-tabular min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-emerald-700 focus:outline-none"
          >
            {availableDates.map((d) => (
              <option key={d} value={d}>
                {d === effectiveToday ? `${d} (Today IST)` : `${d} (Archived)`}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={fetchDashboard}
            className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>

          {!isReadOnlySupervisor && (
            <button
              type="button"
              onClick={() => setShowWaitlistModal(true)}
              className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 text-xs font-semibold text-white hover:bg-emerald-900 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Assisted / Waitlist Entry</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Daily List</span>
          </button>
        </div>
      </div>

      {toast && (
        <div className="no-print flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{toast}</span>
        </div>
      )}

      {error && (
        <div className="no-print flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Metrics Row */}
      {stats && (
        <section aria-label="Daily queue metrics" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "Today's Families", value: String(stats.totalFamilies), emphasis: 'text-slate-900' },
            { label: 'Total Children', value: String(stats.totalChildren), emphasis: 'text-slate-900' },
            { label: 'Current Token', value: stats.currentTokenDisplay, emphasis: 'text-emerald-800' },
            { label: 'Pending / Called', value: String(stats.pendingFamilies), emphasis: 'text-amber-700' },
            { label: 'Queue Completed', value: String(stats.completedFamilies), emphasis: 'text-emerald-700' },
            {
              label: 'Remaining Capacity',
              value: `${stats.remainingCapacity}/${stats.totalDailyLimit}`,
              emphasis: 'text-slate-900',
            },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="rounded-2xl border border-slate-200 bg-white px-4 py-4"
            >
              <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
              <p className={`font-mono-tabular mt-1.5 text-2xl font-bold ${kpi.emphasis}`}>
                {kpi.value}
              </p>
            </div>
          ))}
        </section>
      )}

      {/* Colony-wise Sessions & End-of-Day Close Control */}
      {stats && stats.colonyBreakdown.length > 0 && (
        <section className="no-print rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-display text-sm font-bold text-slate-900">
            Colony-Wise Sessions ({formatISTDate(stats.sessionDate)})
          </h2>
          <div className="mt-3 divide-y divide-slate-100">
            {stats.colonyBreakdown.map((col) => (
              <div
                key={col.sessionId}
                className="flex flex-wrap items-center justify-between gap-4 py-3 first:pt-1 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">
                    {col.colonyName}{' '}
                    <span className="font-mono-tabular text-xs font-normal text-slate-500">
                      ({col.colonyCode})
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Tokens: <strong className="font-mono-tabular">{col.issuedCount}/{col.dailyLimit}</strong>
                    {' · '}Children: <strong className="font-mono-tabular">{col.totalChildren}</strong>
                    {' · '}Completed: <strong className="font-mono-tabular text-emerald-700">{col.completedCount}</strong>
                    {' · '}Waiting: <strong className="font-mono-tabular text-amber-700">{col.waitingCount + col.calledCount}</strong>
                    {' · '}Absent: <strong className="font-mono-tabular text-rose-700">{col.absentCount}</strong>
                    {' · '}Session:{' '}
                    <strong className={col.sessionStatus === 'open' ? 'text-emerald-700' : 'text-slate-700'}>
                      {col.sessionStatus === 'open' ? 'Open' : 'Closed & Archived'}
                    </strong>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {col.sessionStatus === 'open' && !isReadOnlySupervisor && (
                    <button
                      type="button"
                      onClick={() => setClosingSessionId(col.sessionId)}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Close Session</span>
                    </button>
                  )}

                  {col.sessionStatus === 'closed' && user.role === 'super_admin' && (
                    <button
                      type="button"
                      onClick={() => setReopeningSessionId(col.sessionId)}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Reopen (Admin)</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Search & Status Filter Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[240px] flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search token (001), parent name, child, or mobile..."
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(
            [
              { key: 'all', label: 'All' },
              { key: 'waiting', label: 'Waiting' },
              { key: 'called', label: 'Called' },
              { key: 'queue_completed', label: 'Queue Completed' },
              { key: 'absent', label: 'Absent' },
              { key: 'waitlisted', label: 'Waitlist' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === tab.key
                  ? 'bg-emerald-800 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Registration Table */}
      <section className="print-card overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="hidden print-only border-b border-slate-300 p-4">
          <h2 className="font-display text-lg font-bold">
            BalSeva – Daily Vaccination Queue List ({formatISTDate(selectedDate || effectiveToday)})
          </h2>
          <p className="text-xs text-slate-600">
            Total Families: {filteredTokens.length} · Total Children:{' '}
            {filteredTokens.reduce((s, r) => s + r.childrenCount, 0)}
          </p>
        </div>

        {filteredTokens.length === 0 ? (
          <div className="p-10 text-center">
            <p className="font-display text-base font-bold text-slate-900">
              No registrations match your filter
            </p>
            <p className="mt-1 text-sm text-slate-500">
              New parent QR registrations for {formatISTDate(selectedDate || effectiveToday)} will appear here immediately.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3.5">Token</th>
                  <th className="px-4 py-3.5">Parent Name</th>
                  <th className="px-4 py-3.5">Children</th>
                  <th className="px-4 py-3.5">Mobile</th>
                  <th className="px-4 py-3.5">Queue Status</th>
                  <th className="no-print px-4 py-3.5 text-right">Quick Queue Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTokens.map((tok) => {
                  const sessionObj = sessions.find((s) => s.id === tok.sessionId);
                  const isLocked = sessionObj?.status === 'closed' || isReadOnlySupervisor;
                  const meta = STATUS_META[tok.currentStatus];

                  return (
                    <tr key={tok.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3.5 align-top">
                        <div className="font-mono-tabular text-lg font-bold text-emerald-900">
                          {tok.tokenDisplay}
                        </div>
                        <div className="text-[11px] text-slate-500">{tok.colonyName}</div>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <div className="font-semibold text-slate-900">
                          {tok.parent?.fatherName}
                        </div>
                        <div className="text-xs text-slate-500">
                          Mother: {tok.parent?.motherName}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <div className="font-mono-tabular font-semibold text-slate-900">
                          {tok.childrenCount} {tok.childrenCount === 1 ? 'Child' : 'Children'}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600">
                          {tok.children?.map((c) => c.fullName).join(', ')}
                        </div>
                      </td>

                      <td className="font-mono-tabular px-4 py-3.5 align-top text-xs font-medium text-slate-800">
                        {tok.parent?.mobile}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <span className={`text-xs font-bold ${meta.textClass}`}>
                          {meta.label}
                        </span>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {formatISTDateTime(tok.registeredAt)}
                        </div>
                      </td>

                      <td className="no-print px-4 py-3.5 align-top">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewingToken(tok)}
                            title="View children details"
                            className="flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Details</span>
                          </button>

                          {!isLocked && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditingToken(tok)}
                                title="Correct registration with audit log"
                                className="flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                              >
                                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Edit</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleStatusChange(tok.id, 'waiting')}
                                className={`min-h-[38px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                                  tok.currentStatus === 'waiting'
                                    ? 'bg-amber-600 text-white'
                                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-amber-50'
                                }`}
                              >
                                Waiting
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStatusChange(tok.id, 'called')}
                                className={`min-h-[38px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                                  tok.currentStatus === 'called'
                                    ? 'bg-sky-700 text-white'
                                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-sky-50'
                                }`}
                              >
                                Called
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStatusChange(tok.id, 'queue_completed')}
                                className={`min-h-[38px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                                  tok.currentStatus === 'queue_completed'
                                    ? 'bg-emerald-800 text-white'
                                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50'
                                }`}
                              >
                                Complete
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStatusChange(tok.id, 'absent')}
                                className={`min-h-[38px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                                  tok.currentStatus === 'absent'
                                    ? 'bg-rose-700 text-white'
                                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-rose-50'
                                }`}
                              >
                                Absent
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* View Children & Status Timeline Modal */}
      {viewingToken && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between border-b border-slate-100 pb-4">
              <div>
                <p className="font-mono-tabular text-xs font-semibold text-emerald-800">
                  Token {viewingToken.tokenDisplay} · {viewingToken.referenceCode}
                </p>
                <h3 className="mt-0.5 font-display text-lg font-bold text-slate-900">
                  {viewingToken.parent?.fatherName} &amp; {viewingToken.parent?.motherName}
                </h3>
                <p className="font-mono-tabular text-xs text-slate-500">
                  Mobile: +91 {viewingToken.parent?.mobile} · {viewingToken.colonyName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingToken(null)}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <h4 className="text-xs font-bold text-slate-700">
                  Registered Children ({viewingToken.childrenCount})
                </h4>
                <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                  {viewingToken.children?.map((ch, idx) => (
                    <div key={ch.id} className="flex items-center justify-between px-4 py-3 text-sm">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {idx + 1}. {ch.fullName}
                        </p>
                        <p className="text-xs text-slate-500">
                          {ch.gender} · DOB: {formatISTDate(ch.dateOfBirth)}
                        </p>
                      </div>
                      <span className="font-semibold text-emerald-800">
                        {ch.ageLabelAtRegistration}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {viewingToken.statusHistory && viewingToken.statusHistory.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold text-slate-700">Queue Status Timeline</h4>
                  <div className="mt-2 space-y-2 text-xs">
                    {viewingToken.statusHistory.map((log) => (
                      <div key={log.id} className="rounded-lg bg-slate-50 px-3 py-2">
                        <span className="font-semibold text-slate-900">
                          {STATUS_META[log.newStatus]?.label || log.newStatus}
                        </span>
                        <span className="text-slate-500">
                          {' '}· by {log.changedByName} · {formatISTDateTime(log.changedAt)}
                        </span>
                        {log.note && <p className="mt-0.5 text-slate-600">{log.note}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit / Correct Registration Modal (With Mandatory Audit Reason) */}
      {editingToken && (
        <CorrectionModal
          token={editingToken}
          onClose={() => setEditingToken(null)}
          onSaved={async () => {
            setEditingToken(null);
            showNotice('Registration corrected and logged in the audit trail.');
            await fetchDashboard();
          }}
        />
      )}

      {/* Close Session Confirmation Modal */}
      {activeSessionToClose && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="font-display text-lg font-bold text-slate-900">
              Close &amp; Archive Today&apos;s Session?
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              {activeSessionToClose.colonyName} ({formatISTDate(stats?.sessionDate || '')})
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 text-sm">
              <div>
                <p className="text-xs text-slate-500">Registered Families</p>
                <p className="font-mono-tabular text-lg font-bold text-slate-900">
                  {activeSessionToClose.issuedCount + activeSessionToClose.waitlistedCount}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Registered Children</p>
                <p className="font-mono-tabular text-lg font-bold text-slate-900">
                  {activeSessionToClose.totalChildren}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Queue Completed</p>
                <p className="font-mono-tabular text-lg font-bold text-emerald-700">
                  {activeSessionToClose.completedCount}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Pending / Waiting</p>
                <p className="font-mono-tabular text-lg font-bold text-amber-700">
                  {activeSessionToClose.waitingCount + activeSessionToClose.calledCount}
                </p>
              </div>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-slate-600">
              Closing locks this session read-only and archives all records safely. No records are
              ever deleted. Only a Super Administrator can reopen a closed session.
            </p>

            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setClosingSessionId(null)}
                className="min-h-[46px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmCloseSession}
                className="min-h-[46px] rounded-xl bg-emerald-800 text-sm font-semibold text-white hover:bg-emerald-900"
              >
                Confirm &amp; Archive
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Super Admin Reopen Session Modal */}
      {reopeningSessionId && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="font-display text-lg font-bold text-slate-900">
              Reopen Archived Session (Super Admin)
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              Enter an audit reason for reopening this closed vaccination session.
            </p>
            <textarea
              rows={3}
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="e.g. Late afternoon family correction requested by Medical Officer"
              className="mt-4 w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none"
            />
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setReopeningSessionId(null);
                  setReopenReason('');
                }}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={reopenReason.trim().length < 4}
                onClick={handleConfirmReopenSession}
                className="min-h-[44px] rounded-xl bg-emerald-800 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                Reopen Session
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Worker Assisted / Waitlist Registration Modal */}
      {showWaitlistModal && colonies.length > 0 && (
        <WorkerWaitlistModal
          colonies={colonies}
          effectiveDate={effectiveToday}
          onClose={() => setShowWaitlistModal(false)}
          onCreated={async (tokenDisplay) => {
            setShowWaitlistModal(false);
            showNotice(`Family registered successfully with token ${tokenDisplay}.`);
            await fetchDashboard();
          }}
        />
      )}
    </div>
  );
}

function CorrectionModal({
  token,
  onClose,
  onSaved,
}: {
  token: DailyTokenRecord;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [fatherName, setFatherName] = useState(token.parent?.fatherName ?? '');
  const [motherName, setMotherName] = useState(token.parent?.motherName ?? '');
  const [mobile, setMobile] = useState(token.parent?.mobile ?? '');
  const [children, setChildren] = useState(
    (token.children ?? []).map((c) => ({
      id: c.id,
      fullName: c.fullName,
      dateOfBirth: c.dateOfBirth,
      gender: c.gender as ChildGender,
    })),
  );
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      await apiClient.correctRegistration(token.id, {
        fatherName,
        motherName,
        mobile,
        children,
        reason,
      });
      onSaved();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to save correction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <form
        onSubmit={handleSave}
        className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <p className="font-mono-tabular text-xs font-semibold text-emerald-800">
              Token {token.tokenDisplay}
            </p>
            <h3 className="font-display text-lg font-bold text-slate-900">
              Correct Registration (Audit Logged)
            </h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        {err && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
            {err}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Father&apos;s Name</label>
            <input
              type="text"
              required
              value={fatherName}
              onChange={(e) => setFatherName(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Mother&apos;s Name</label>
            <input
              type="text"
              required
              value={motherName}
              onChange={(e) => setMotherName(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">Mobile (10 digits)</label>
            <input
              type="tel"
              required
              maxLength={10}
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
              className="font-mono-tabular mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
        </div>

        <div className="space-y-3">
          <p className="text-xs font-bold text-slate-700">Children</p>
          {children.map((ch, idx) => (
            <div key={idx} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-3">
              <input
                type="text"
                required
                value={ch.fullName}
                onChange={(e) =>
                  setChildren((prev) =>
                    prev.map((c, i) => (i === idx ? { ...c, fullName: e.target.value } : c)),
                  )
                }
                placeholder="Child full name"
                className="min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-sm"
              />
              <input
                type="date"
                required
                max={token.sessionDate}
                value={ch.dateOfBirth}
                onChange={(e) =>
                  setChildren((prev) =>
                    prev.map((c, i) => (i === idx ? { ...c, dateOfBirth: e.target.value } : c)),
                  )
                }
                className="font-mono-tabular min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-sm"
              />
              <select
                value={ch.gender}
                onChange={(e) =>
                  setChildren((prev) =>
                    prev.map((c, i) =>
                      i === idx ? { ...c, gender: e.target.value as ChildGender } : c,
                    ),
                  )
                }
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>
          ))}
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Reason for Correction (Mandatory Audit Trail) <span className="text-rose-600">*</span>
          </label>
          <input
            type="text"
            required
            minLength={4}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Parent mistyped child date of birth"
            className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
          />
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] rounded-xl bg-emerald-800 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Correction'}
          </button>
        </div>
      </form>
    </div>
  );
}

function WorkerWaitlistModal({
  colonies,
  effectiveDate,
  onClose,
  onCreated,
}: {
  colonies: Colony[];
  effectiveDate: string;
  onClose: () => void;
  onCreated: (tokenDisplay: string) => void;
}) {
  const [colonyId, setColonyId] = useState(colonies[0]?.id ?? '');
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [mobile, setMobile] = useState('');
  const [children, setChildren] = useState<ChildInput[]>([
    { fullName: '', dateOfBirth: '', gender: 'Female' },
  ]);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setSaving(true);
    try {
      const res = await apiClient.registerWaitlistFamily({
        colonyId,
        fatherName,
        motherName,
        mobile,
        children,
        consentAccepted: true,
        consentText: 'Parent consent recorded during ASHA worker assisted / waitlist registration',
        locale: 'en',
      });
      onCreated(res.receipt.tokenDisplay);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to register family.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900">
              Worker Assisted / Waitlist Registration
            </h3>
            <p className="text-xs text-slate-500">
              Issues next sequential token, or Waitlist token (WL-01+) if the daily limit is full.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        {err && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
            {err}
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700">Assigned Colony</label>
          <select
            value={colonyId}
            onChange={(e) => setColonyId(e.target.value)}
            className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
          >
            {colonies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700">Father&apos;s Name</label>
            <input
              type="text"
              required
              value={fatherName}
              onChange={(e) => setFatherName(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Mother&apos;s Name</label>
            <input
              type="text"
              required
              value={motherName}
              onChange={(e) => setMotherName(e.target.value)}
              className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">Mobile (10 digits)</label>
            <input
              type="tel"
              required
              maxLength={10}
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
              className="font-mono-tabular mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-slate-700">Children ({children.length} / 5)</p>
            {children.length < 5 && (
              <button
                type="button"
                onClick={() =>
                  setChildren((prev) => [...prev, { fullName: '', dateOfBirth: '', gender: 'Male' }])
                }
                className="text-xs font-semibold text-emerald-800 hover:underline"
              >
                + Add Child
              </button>
            )}
          </div>
          {children.map((ch, idx) => {
            const age = calculateChildAge(ch.dateOfBirth, effectiveDate);
            return (
              <div key={idx} className="space-y-1.5 rounded-xl border border-slate-200 p-3">
                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    required
                    placeholder={`Child #${idx + 1} full name`}
                    value={ch.fullName}
                    onChange={(e) =>
                      setChildren((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, fullName: e.target.value } : c)),
                      )
                    }
                    className="min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-sm"
                  />
                  <input
                    type="date"
                    required
                    max={effectiveDate}
                    value={ch.dateOfBirth}
                    onChange={(e) =>
                      setChildren((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, dateOfBirth: e.target.value } : c)),
                      )
                    }
                    className="font-mono-tabular min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-sm"
                  />
                  <select
                    value={ch.gender}
                    onChange={(e) =>
                      setChildren((prev) =>
                        prev.map((c, i) =>
                          i === idx ? { ...c, gender: e.target.value as ChildGender } : c,
                        ),
                      )
                    }
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                {ch.dateOfBirth && (
                  <p className={`text-xs font-medium ${age.isFuture ? 'text-rose-600' : 'text-emerald-800'}`}>
                    {age.isFuture ? 'Future date not allowed' : `Age: ${age.labelEn}`}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] rounded-xl bg-emerald-800 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
          >
            {saving ? 'Registering...' : 'Issue Token'}
          </button>
        </div>
      </form>
    </div>
  );
}
