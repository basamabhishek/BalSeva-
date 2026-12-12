import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  History,
  Plus,
  Printer,
  QrCode,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type { AuditLogRecord, Colony, QrCodeRecord, StaffUser } from '../types.ts';
import { apiClient } from '../lib/apiClient.ts';
import { formatISTDateTime, getCurrentISTDateString } from '../lib/dateAge.ts';
import {
  buildColonyQrUrl,
  downloadQrPng,
  downloadQrPosterPdf,
  exportReportToExcel,
  exportReportToPdf,
  generateQrDataUrl,
} from '../lib/exportUtils.ts';

type AdminTab = 'colonies' | 'qr' | 'workers' | 'reports' | 'audit';

interface AdminModulesProps {
  user: StaffUser;
  onOpenQrLink: (qrToken: string) => void;
}

export function AdminModules({ user, onOpenQrLink }: AdminModulesProps) {
  const isSuperAdmin = user.role === 'super_admin';
  const [tab, setTab] = useState<AdminTab>(isSuperAdmin ? 'colonies' : 'reports');
  const [colonies, setColonies] = useState<Colony[]>([]);
  const [workers, setWorkers] = useState<StaffUser[]>([]);
  const [qrCodes, setQrCodes] = useState<
    Array<
      QrCodeRecord & {
        colonyName: string;
        colonyCode: string;
        vaccinationCentre: string;
        assignedWorkerName: string | null;
        totalRegistrations: number;
      }
    >
  >([]);
  const [qrPreviews, setQrPreviews] = useState<Record<string, string>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  const [reportType, setReportType] = useState<'daily' | 'colony' | 'monthly'>('daily');
  const [reportDate, setReportDate] = useState(getCurrentISTDateString());
  const [reportMonth, setReportMonth] = useState(getCurrentISTDateString().slice(0, 7));
  const [reportData, setReportData] = useState<Awaited<ReturnType<typeof apiClient.getReports>> | null>(
    null,
  );

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Forms
  const [newCol, setNewCol] = useState({
    code: '',
    name: '',
    nameTelugu: '',
    vaccinationCentre: '',
    wardNumber: '',
    district: 'Hyderabad',
    dailyLimit: 100,
  });
  const [colonySearch, setColonySearch] = useState('');
  const [editingColonyId, setEditingColonyId] = useState<string | null>(null);
  const [editColForm, setEditColForm] = useState({
    name: '',
    nameTelugu: '',
    vaccinationCentre: '',
    wardNumber: '',
    district: '',
    dailyLimit: 100,
  });
  const [confirmDeleteColonyId, setConfirmDeleteColonyId] = useState<string | null>(null);

  const [newWorker, setNewWorker] = useState({
    fullName: '',
    workerCode: '',
    email: '',
    mobile: '',
    password: '',
    role: 'asha_worker' as StaffUser['role'],
    assignedColonyIds: [] as string[],
  });
  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [editWorkerForm, setEditWorkerForm] = useState({
    fullName: '',
    mobile: '',
    newPassword: '',
  });

  const [newQr, setNewQr] = useState({
    colonyId: '',
    label: '',
    assignedWorkerId: '',
  });

  const notify = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3500);
  };

  const loadCoreData = useCallback(async () => {
    setError(null);
    try {
      const [dash, wRes, qrRes, logRes] = await Promise.all([
        apiClient.getStaffDashboard(),
        apiClient.listWorkers(),
        apiClient.listQrCodes(),
        apiClient.getAuditLogs(),
      ]);
      setColonies(dash.colonies);
      setWorkers(wRes.workers);
      setQrCodes(qrRes.qrCodes);
      setAuditLogs(logRes.logs);
      if (!newQr.colonyId && dash.colonies.length > 0) {
        setNewQr((prev) => ({ ...prev, colonyId: dash.colonies[0].id }));
      }
      const previews: Record<string, string> = {};
      for (const q of qrRes.qrCodes) {
        previews[q.id] = await generateQrDataUrl(buildColonyQrUrl(q.qrToken), 200);
      }
      setQrPreviews(previews);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load administration data.');
    }
  }, [newQr.colonyId]);

  const loadReport = useCallback(async () => {
    try {
      const data = await apiClient.getReports({
        type: reportType,
        date: reportDate,
        month: reportMonth,
      });
      setReportData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load report.');
    }
  }, [reportType, reportDate, reportMonth]);

  useEffect(() => {
    loadCoreData();
  }, [loadCoreData]);

  useEffect(() => {
    if (tab === 'reports') {
      loadReport();
    }
  }, [tab, loadReport]);

  const handleCreateColony = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createColony(newCol);
      setNewCol({
        code: '',
        name: '',
        nameTelugu: '',
        vaccinationCentre: '',
        wardNumber: '',
        district: 'Hyderabad',
        dailyLimit: 100,
      });
      notify('Colony and unique QR code created.');
      await loadCoreData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create colony.');
    }
  };

  const handleUpdateDailyLimit = async (colony: Colony, limit: number) => {
    try {
      await apiClient.updateColony(colony.id, { dailyLimit: limit });
      notify(`Updated ${colony.name} daily limit to ${limit}.`);
      await loadCoreData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update daily limit.');
    }
  };

  const startEditingColony = (colony: Colony) => {
    setConfirmDeleteColonyId(null);
    setEditingColonyId(colony.id);
    setEditColForm({
      name: colony.name,
      nameTelugu: colony.nameTelugu || '',
      vaccinationCentre: colony.vaccinationCentre,
      wardNumber: colony.wardNumber || '',
      district: colony.district || 'Hyderabad',
      dailyLimit: colony.dailyLimit,
    });
  };

  const handleSaveColonyEdit = async (e: React.FormEvent, colonyId: string) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.updateColony(colonyId, {
        name: editColForm.name,
        nameTelugu: editColForm.nameTelugu,
        vaccinationCentre: editColForm.vaccinationCentre,
        wardNumber: editColForm.wardNumber,
        district: editColForm.district,
        dailyLimit: editColForm.dailyLimit,
      });
      setEditingColonyId(null);
      notify('Colony details updated successfully.');
      await loadCoreData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update colony.');
    }
  };

  const handleDeleteColony = async (colony: Colony) => {
    setError(null);
    try {
      const res = await apiClient.deleteColony(colony.id);
      setConfirmDeleteColonyId(null);
      if (editingColonyId === colony.id) setEditingColonyId(null);
      if (res.archived) {
        notify(
          `${colony.name} has existing vaccination session records, so it was deactivated and archived.`,
        );
      } else {
        notify(`Colony "${colony.name}" deleted.`);
      }
      await loadCoreData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete colony.');
    }
  };

  const handleCreateWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createWorker({
        ...newWorker,
        workerCode: newWorker.workerCode.trim() || undefined,
      });
      setNewWorker({
        fullName: '',
        workerCode: '',
        email: '',
        mobile: '',
        password: '',
        role: 'asha_worker',
        assignedColonyIds: [],
      });
      notify('ASHA worker account created successfully.');
      await loadCoreData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create worker account.');
    }
  };

  const startEditingWorker = (worker: StaffUser) => {
    setEditingWorkerId(worker.id);
    setEditWorkerForm({
      fullName: worker.fullName,
      mobile: worker.mobile,
      newPassword: '',
    });
  };

  const handleSaveWorkerEdit = async (e: React.FormEvent, workerId: string) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.updateWorker(workerId, {
        fullName: editWorkerForm.fullName,
        mobile: editWorkerForm.mobile,
        newPassword: editWorkerForm.newPassword.trim() || undefined,
      });
      setEditingWorkerId(null);
      notify('ASHA worker details updated.');
      await loadCoreData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update worker details.');
    }
  };

  const handleToggleWorkerColony = async (worker: StaffUser, colonyId: string) => {
    const exists = worker.assignedColonyIds.includes(colonyId);
    const updated = exists
      ? worker.assignedColonyIds.filter((id) => id !== colonyId)
      : [...worker.assignedColonyIds, colonyId];
    try {
      await apiClient.updateWorker(worker.id, { assignedColonyIds: updated });
      notify(`Updated colony assignments for ${worker.fullName}.`);
      await loadCoreData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update assignment.');
    }
  };

  const handleCreateQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiClient.createQrCode({
        colonyId: newQr.colonyId,
        label: newQr.label,
        assignedWorkerId: newQr.assignedWorkerId || null,
      });
      setNewQr((prev) => ({ ...prev, label: '' }));
      notify('New unique colony QR code generated.');
      await loadCoreData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate QR code.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Admin Sub-Navigation */}
      <div className="no-print flex flex-wrap items-center gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5">
        {(
          [
            { id: 'colonies', label: 'Colonies & Limits', icon: Building2 },
            { id: 'qr', label: 'QR Code Management', icon: QrCode },
            { id: 'workers', label: 'ASHA Workers & Roles', icon: Users },
            { id: 'reports', label: 'Reports (Excel & PDF)', icon: FileSpreadsheet },
            { id: 'audit', label: 'Audit Logs', icon: History },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-emerald-800 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* TAB 1: COLONIES & LIMITS */}
      {tab === 'colonies' && (
        <div className="grid gap-6 lg:grid-cols-3">
          {isSuperAdmin && (
            <form
              onSubmit={handleCreateColony}
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6"
            >
              <h2 className="font-display text-lg font-bold text-slate-900">Add New Colony</h2>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Colony Code</label>
                <input
                  type="text"
                  required
                  value={newCol.code}
                  onChange={(e) => setNewCol({ ...newCol, code: e.target.value.toUpperCase() })}
                  placeholder="e.g. NEHRU-04"
                  className="font-mono-tabular mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Colony Name (English)</label>
                <input
                  type="text"
                  required
                  value={newCol.name}
                  onChange={(e) => setNewCol({ ...newCol, name: e.target.value })}
                  placeholder="e.g. Nehru Nagar East"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Colony Name (Telugu - Optional)</label>
                <input
                  type="text"
                  value={newCol.nameTelugu}
                  onChange={(e) => setNewCol({ ...newCol, nameTelugu: e.target.value })}
                  placeholder="నెహ్రూ నగర్"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">ASHA Vaccination Centre</label>
                <input
                  type="text"
                  required
                  value={newCol.vaccinationCentre}
                  onChange={(e) => setNewCol({ ...newCol, vaccinationCentre: e.target.value })}
                  placeholder="PHC / Anganwadi Centre Name"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Ward</label>
                  <input
                    type="text"
                    value={newCol.wardNumber}
                    onChange={(e) => setNewCol({ ...newCol, wardNumber: e.target.value })}
                    placeholder="Ward 15"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Daily Token Limit</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={newCol.dailyLimit}
                    onChange={(e) => setNewCol({ ...newCol, dailyLimit: Number(e.target.value) })}
                    className="font-mono-tabular mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 text-sm font-semibold text-white hover:bg-emerald-900"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create Colony &amp; QR</span>
              </button>
            </form>
          )}

          <div className={`space-y-4 ${isSuperAdmin ? 'lg:col-span-2' : 'lg:col-span-3'}`}>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Registered Colonies ({colonies.length})
                </h2>
                <div className="relative w-full sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={colonySearch}
                    onChange={(e) => setColonySearch(e.target.value)}
                    placeholder="Search colony name or code..."
                    className="min-h-[38px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {colonies
                  .filter((col) => {
                    const q = colonySearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      col.name.toLowerCase().includes(q) ||
                      col.nameTelugu.toLowerCase().includes(q) ||
                      col.code.toLowerCase().includes(q) ||
                      col.vaccinationCentre.toLowerCase().includes(q)
                    );
                  })
                  .map((col) => (
                    <div key={col.id} className="space-y-3 px-6 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <p className="font-display text-base font-bold text-slate-900">
                            {col.name}{' '}
                            {col.nameTelugu && (
                              <span className="text-sm font-medium text-slate-600">
                                ({col.nameTelugu})
                              </span>
                            )}{' '}
                            <span className="font-mono-tabular text-xs font-medium text-emerald-800">
                              {col.code}
                            </span>
                          </p>
                          <p className="text-xs text-slate-600">
                            {col.vaccinationCentre}
                            {col.wardNumber ? ` · ${col.wardNumber}` : ''}
                            {col.district ? ` · ${col.district}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                            <span>Limit:</span>
                            <input
                              type="number"
                              min={1}
                              max={500}
                              disabled={!isSuperAdmin}
                              key={`${col.id}-${col.dailyLimit}`}
                              defaultValue={col.dailyLimit}
                              onBlur={(e) => {
                                const val = Number(e.target.value);
                                if (val && val !== col.dailyLimit) handleUpdateDailyLimit(col, val);
                              }}
                              className="font-mono-tabular w-16 rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-900 disabled:bg-slate-50"
                            />
                          </label>
                          {isSuperAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  editingColonyId === col.id
                                    ? setEditingColonyId(null)
                                    : startEditingColony(col)
                                }
                                className="flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{editingColonyId === col.id ? 'Cancel' : 'Edit'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiClient.updateColony(col.id, { isActive: !col.isActive });
                                  await loadCoreData();
                                }}
                                className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold ${
                                  col.isActive
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                    : 'border-slate-300 bg-slate-100 text-slate-600'
                                }`}
                              >
                                {col.isActive ? 'Active' : 'Inactive'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingColonyId(null);
                                  setConfirmDeleteColonyId(
                                    confirmDeleteColonyId === col.id ? null : col.id,
                                  );
                                }}
                                className="flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Delete</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Inline Edit Colony Form */}
                      {isSuperAdmin && editingColonyId === col.id && (
                        <form
                          onSubmit={(e) => handleSaveColonyEdit(e, col.id)}
                          className="grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 sm:grid-cols-2"
                        >
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Colony Name (English) *
                            </label>
                            <input
                              type="text"
                              required
                              value={editColForm.name}
                              onChange={(e) =>
                                setEditColForm({ ...editColForm, name: e.target.value })
                              }
                              className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Colony Name (Telugu)
                            </label>
                            <input
                              type="text"
                              value={editColForm.nameTelugu}
                              onChange={(e) =>
                                setEditColForm({ ...editColForm, nameTelugu: e.target.value })
                              }
                              className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-700">
                              ASHA Vaccination Centre *
                            </label>
                            <input
                              type="text"
                              required
                              value={editColForm.vaccinationCentre}
                              onChange={(e) =>
                                setEditColForm({
                                  ...editColForm,
                                  vaccinationCentre: e.target.value,
                                })
                              }
                              className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                            />
                          </div>
                          <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Ward
                              </label>
                              <input
                                type="text"
                                value={editColForm.wardNumber}
                                onChange={(e) =>
                                  setEditColForm({ ...editColForm, wardNumber: e.target.value })
                                }
                                className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700">
                                District
                              </label>
                              <input
                                type="text"
                                value={editColForm.district}
                                onChange={(e) =>
                                  setEditColForm({ ...editColForm, district: e.target.value })
                                }
                                className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Daily Limit
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={500}
                                value={editColForm.dailyLimit}
                                onChange={(e) =>
                                  setEditColForm({
                                    ...editColForm,
                                    dailyLimit: Number(e.target.value),
                                  })
                                }
                                className="font-mono-tabular mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                              />
                            </div>
                          </div>
                          <div className="flex justify-end gap-2 sm:col-span-2">
                            <button
                              type="button"
                              onClick={() => setEditingColonyId(null)}
                              className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              className="min-h-[36px] rounded-lg bg-emerald-800 px-4 text-xs font-semibold text-white hover:bg-emerald-900"
                            >
                              Save Colony Changes
                            </button>
                          </div>
                        </form>
                      )}

                      {/* Inline Delete Confirmation */}
                      {isSuperAdmin && confirmDeleteColonyId === col.id && (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
                          <p>
                            Delete colony <strong>{col.name}</strong> ({col.code}) and its QR codes?
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteColonyId(null)}
                              className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteColony(col)}
                              className="min-h-[34px] rounded-lg bg-rose-700 px-3 font-semibold text-white hover:bg-rose-800"
                            >
                              Confirm Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                {colonies.length === 0 && (
                  <p className="p-6 text-sm text-slate-500">
                    No colonies added yet. Use the form on the left to add a colony.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: QR CODE MANAGEMENT */}
      {tab === 'qr' && (
        <div className="space-y-6">
          {isSuperAdmin && (
            <form
              onSubmit={handleCreateQr}
              className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-4 sm:items-end"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-700">Colony</label>
                <select
                  value={newQr.colonyId}
                  onChange={(e) => setNewQr({ ...newQr, colonyId: e.target.value })}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                >
                  {colonies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">QR Poster Label</label>
                <input
                  type="text"
                  required
                  value={newQr.label}
                  onChange={(e) => setNewQr({ ...newQr, label: e.target.value })}
                  placeholder="e.g. Gate 2 Notice Board QR"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Assign ASHA Worker</label>
                <select
                  value={newQr.assignedWorkerId}
                  onChange={(e) => setNewQr({ ...newQr, assignedWorkerId: e.target.value })}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="">Unassigned</option>
                  {workers
                    .filter((w) => w.role === 'asha_worker')
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.fullName} ({w.workerCode})
                      </option>
                    ))}
                </select>
              </div>
              <button
                type="submit"
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white hover:bg-emerald-900"
              >
                <QrCode className="h-4 w-4" aria-hidden="true" />
                <span>Generate Unique QR</span>
              </button>
            </form>
          )}

          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {qrCodes.map((qr) => (
              <article
                key={qr.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-mono-tabular text-xs font-semibold text-emerald-800">
                        {qr.colonyCode} · {qr.isActive ? 'Active' : 'Deactivated'}
                      </p>
                      <h3 className="mt-0.5 font-display text-base font-bold text-slate-900">
                        {qr.colonyName}
                      </h3>
                      <p className="text-xs text-slate-500">{qr.label}</p>
                    </div>
                  </div>

                  <div className="my-4 flex justify-center rounded-xl border border-slate-100 bg-slate-50 p-4">
                    {qrPreviews[qr.id] && (
                      <img
                        src={qrPreviews[qr.id]}
                        alt={`QR code for ${qr.colonyName}`}
                        className="h-40 w-40 rounded-lg bg-white p-1.5"
                      />
                    )}
                  </div>

                  <div className="space-y-1 text-xs text-slate-600">
                    <p>
                      Registrations:{' '}
                      <strong className="font-mono-tabular text-slate-900">
                        {qr.totalRegistrations}
                      </strong>
                      {' · '}Scans:{' '}
                      <strong className="font-mono-tabular text-slate-900">{qr.scanCount}</strong>
                    </p>
                    <p>
                      Assigned Worker:{' '}
                      <strong className="text-slate-900">
                        {qr.assignedWorkerName || 'Any colony worker'}
                      </strong>
                    </p>
                    <p className="font-mono-tabular truncate text-[11px] text-slate-500">
                      {buildColonyQrUrl(qr.qrToken)}
                    </p>
                  </div>
                </div>

                <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => downloadQrPng(qr.qrToken, qr.colonyCode)}
                      className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>PNG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadQrPosterPdf({
                          qrToken: qr.qrToken,
                          colonyName: qr.colonyName,
                          colonyCode: qr.colonyCode,
                          vaccinationCentre: qr.vaccinationCentre,
                          label: qr.label,
                        })
                      }
                      className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-800 text-xs font-semibold text-white hover:bg-emerald-900"
                    >
                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>PDF Poster</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenQrLink(qr.qrToken)}
                      className="min-h-[38px] rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      Test Scan Form
                    </button>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiClient.updateQrCode(qr.id, { isActive: !qr.isActive });
                          notify(qr.isActive ? 'QR code deactivated.' : 'QR code reactivated.');
                          await loadCoreData();
                        }}
                        className="min-h-[38px] rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {qr.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: ASHA WORKERS & ROLES */}
      {tab === 'workers' && (
        <div className="grid gap-6 lg:grid-cols-3">
          {isSuperAdmin && (
            <form
              onSubmit={handleCreateWorker}
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6"
            >
              <h2 className="font-display text-lg font-bold text-slate-900">
                Add ASHA Worker / Staff
              </h2>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  ASHA Worker / Staff Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={newWorker.fullName}
                  onChange={(e) => setNewWorker({ ...newWorker, fullName: e.target.value })}
                  placeholder="e.g. Padma Kumari"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Role</label>
                  <select
                    value={newWorker.role}
                    onChange={(e) =>
                      setNewWorker({ ...newWorker, role: e.target.value as StaffUser['role'] })
                    }
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="asha_worker">ASHA Worker</option>
                    <option value="supervisor">Supervisor</option>
                    <option value="super_admin">Super Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Worker ID (Optional)
                  </label>
                  <input
                    type="text"
                    value={newWorker.workerCode}
                    onChange={(e) =>
                      setNewWorker({ ...newWorker, workerCode: e.target.value.toUpperCase() })
                    }
                    placeholder="e.g. ASHA-101"
                    className="font-mono-tabular mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Email (Login ID) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={newWorker.email}
                  onChange={(e) => setNewWorker({ ...newWorker, email: e.target.value })}
                  placeholder="padma.asha@balseva.org"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Mobile <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={10}
                    value={newWorker.mobile}
                    onChange={(e) =>
                      setNewWorker({ ...newWorker, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })
                    }
                    placeholder="9876543210"
                    className="font-mono-tabular mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Password <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newWorker.password}
                    onChange={(e) => setNewWorker({ ...newWorker, password: e.target.value })}
                    placeholder="Min 6 chars"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              {newWorker.role === 'asha_worker' && (
                <div>
                  <p className="text-xs font-semibold text-slate-700">Assign Colonies (Strict Scope)</p>
                  <div className="mt-2 space-y-1.5">
                    {colonies.map((c) => (
                      <label key={c.id} className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={newWorker.assignedColonyIds.includes(c.id)}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setNewWorker((prev) => ({
                              ...prev,
                              assignedColonyIds: checked
                                ? [...prev.assignedColonyIds, c.id]
                                : prev.assignedColonyIds.filter((id) => id !== c.id),
                            }));
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-emerald-800"
                        />
                        <span>{c.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="submit"
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 text-sm font-semibold text-white hover:bg-emerald-900"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add ASHA Worker</span>
              </button>
            </form>
          )}

          <div className={isSuperAdmin ? 'lg:col-span-2' : 'lg:col-span-3'}>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-6 py-4">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  ASHA Workers &amp; Authorized Staff ({workers.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100">
                {workers.map((w) => (
                  <div key={w.id} className="space-y-3 px-6 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {w.fullName}{' '}
                          <span className="font-mono-tabular text-xs font-normal text-slate-500">
                            ({w.workerCode || w.role})
                          </span>
                        </p>
                        <p className="text-xs text-slate-600">
                          {w.email} · +91 {w.mobile} · Role:{' '}
                          <strong className="text-emerald-800">{w.role.replace('_', ' ')}</strong>
                        </p>
                      </div>
                      {isSuperAdmin && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              editingWorkerId === w.id
                                ? setEditingWorkerId(null)
                                : startEditingWorker(w)
                            }
                            className="flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{editingWorkerId === w.id ? 'Cancel' : 'Edit Name'}</span>
                          </button>
                          {w.id !== user.id && (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiClient.updateWorker(w.id, { isActive: !w.isActive });
                                await loadCoreData();
                              }}
                              className={`min-h-[36px] rounded-lg border px-3 text-xs font-semibold ${
                                w.isActive
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                                  : 'border-rose-200 bg-rose-50 text-rose-800'
                              }`}
                            >
                              {w.isActive ? 'Active' : 'Suspended'}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {isSuperAdmin && editingWorkerId === w.id && (
                      <form
                        onSubmit={(e) => handleSaveWorkerEdit(e, w.id)}
                        className="grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 sm:grid-cols-4 sm:items-end"
                      >
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Worker Full Name
                          </label>
                          <input
                            type="text"
                            required
                            value={editWorkerForm.fullName}
                            onChange={(e) =>
                              setEditWorkerForm({ ...editWorkerForm, fullName: e.target.value })
                            }
                            className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Mobile
                          </label>
                          <input
                            type="tel"
                            required
                            maxLength={10}
                            value={editWorkerForm.mobile}
                            onChange={(e) =>
                              setEditWorkerForm({
                                ...editWorkerForm,
                                mobile: e.target.value.replace(/\D/g, '').slice(0, 10),
                              })
                            }
                            className="font-mono-tabular mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Reset Password (Optional)
                          </label>
                          <input
                            type="password"
                            minLength={6}
                            value={editWorkerForm.newPassword}
                            onChange={(e) =>
                              setEditWorkerForm({ ...editWorkerForm, newPassword: e.target.value })
                            }
                            placeholder="Leave blank to keep"
                            className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                          />
                        </div>
                        <button
                          type="submit"
                          className="min-h-[38px] rounded-lg bg-emerald-800 px-3 text-xs font-semibold text-white hover:bg-emerald-900"
                        >
                          Save Changes
                        </button>
                      </form>
                    )}

                    {w.role === 'asha_worker' && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <span className="text-xs font-semibold text-slate-500">Assigned Colonies:</span>
                        {colonies.map((c) => {
                          const assigned = w.assignedColonyIds.includes(c.id);
                          return (
                            <label key={c.id} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                              <input
                                type="checkbox"
                                disabled={!isSuperAdmin}
                                checked={assigned}
                                onChange={() => handleToggleWorkerColony(w, c.id)}
                                className="h-4 w-4 rounded border-slate-300 text-emerald-800"
                              />
                              <span>{c.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: REPORTS & EXPORTS (EXCEL + PDF) */}
      {tab === 'reports' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'daily', label: 'Daily Attendance Report' },
                  { id: 'colony', label: 'Colony-Wise Report' },
                  { id: 'monthly', label: 'Monthly Report' },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setReportType(r.id)}
                  className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold transition-colors ${
                    reportType === r.id
                      ? 'bg-emerald-800 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {r.label}
                </button>
              ))}

              {reportType === 'monthly' ? (
                <input
                  type="month"
                  value={reportMonth}
                  onChange={(e) => setReportMonth(e.target.value)}
                  className="font-mono-tabular min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-semibold"
                />
              ) : (
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="font-mono-tabular min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-semibold"
                />
              )}
            </div>

            {reportData && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportReportToExcel(reportData)}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-800 px-4 text-xs font-semibold text-white hover:bg-emerald-900 whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  <span>Export Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportReportToPdf(reportData)}
                  className="flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Export PDF</span>
                </button>
              </div>
            )}
          </div>

          {reportData && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {[
                  { label: 'Families Registered', val: reportData.totals.totalFamilies },
                  { label: 'Children Registered', val: reportData.totals.totalChildren },
                  { label: 'Queue Completed', val: reportData.totals.completedFamilies },
                  { label: 'Pending / Waiting', val: reportData.totals.pendingFamilies },
                  { label: 'Absent Families', val: reportData.totals.absentFamilies },
                ].map((m) => (
                  <div key={m.label} className="rounded-2xl border border-slate-200 bg-white p-4">
                    <p className="text-xs text-slate-500">{m.label}</p>
                    <p className="font-mono-tabular mt-1 text-2xl font-bold text-slate-900">
                      {m.val}
                    </p>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="px-4 py-3">Colony</th>
                      <th className="px-4 py-3 text-right">Families</th>
                      <th className="px-4 py-3 text-right">Children</th>
                      <th className="px-4 py-3 text-right">Queue Completed</th>
                      <th className="px-4 py-3 text-right">Waiting</th>
                      <th className="px-4 py-3 text-right">Absent</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportData.colonySummary.map((row) => (
                      <tr key={row.colonyId}>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {row.colonyName}{' '}
                          <span className="font-mono-tabular text-xs font-normal text-slate-500">
                            ({row.colonyCode})
                          </span>
                        </td>
                        <td className="font-mono-tabular px-4 py-3 text-right">{row.totalFamilies}</td>
                        <td className="font-mono-tabular px-4 py-3 text-right">{row.totalChildren}</td>
                        <td className="font-mono-tabular px-4 py-3 text-right text-emerald-700 font-semibold">
                          {row.completedFamilies}
                        </td>
                        <td className="font-mono-tabular px-4 py-3 text-right text-amber-700">
                          {row.waitingFamilies}
                        </td>
                        <td className="font-mono-tabular px-4 py-3 text-right text-rose-700">
                          {row.absentFamilies}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 5: AUDIT LOGS */}
      {tab === 'audit' && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-6 py-4">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Immutable Activity &amp; Correction Audit Trail ({auditLogs.length})
            </h2>
          </div>
          {auditLogs.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No administrative or correction logs recorded yet.</p>
          ) : (
            <div className="max-h-[540px] divide-y divide-slate-100 overflow-y-auto">
              {auditLogs.map((log) => (
                <div key={log.id} className="px-6 py-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-tabular font-bold text-emerald-900">
                      {log.action}
                    </span>
                    <span className="font-mono-tabular text-slate-400">
                      {formatISTDateTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-700">
                    Actor: <strong>{log.actorName}</strong> ({log.actorRole}) · Entity: {log.entityType}
                  </p>
                  {log.reason && <p className="mt-0.5 text-slate-600">Reason: {log.reason}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
