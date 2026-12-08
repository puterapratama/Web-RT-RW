import {
  Activity,
  Ban,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Layers,
  Plus,
  Power,
  RefreshCw,
  Search,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatDateId, formatIdr, getTodayIso } from '../lib/formatters';
import { authFetch, type MikrotikSyncResult } from '../lib/ispService';
import type {
  Customer,
  CustomerStatus,
  IntegrationConfig,
  MikrotikTelemetrySnapshot,
  ServicePlan,
} from '../lib/ispTypes';

interface CustomersViewProps {
  customers: Customer[];
  plans: ServicePlan[];
  config: IntegrationConfig | null;
  telemetry: MikrotikTelemetrySnapshot | null;
  isAdmin: boolean;
  onCreateCustomer: (
    payload: Omit<
      Customer,
      'id' | 'ownerId' | 'createdAt' | 'updatedAt' | 'terminatedDate' | 'terminationReason'
    > & {
      pppoePassword?: string;
      mikrotikProfile?: string;
      syncToMikrotik?: boolean;
    }
  ) => Promise<MikrotikSyncResult | undefined>;
  onUpdateCustomer: (
    customerId: string,
    payload: Partial<
      Pick<
        Customer,
        | 'fullName'
        | 'phone'
        | 'address'
        | 'odpCode'
        | 'pppoeUser'
        | 'ipAddress'
        | 'planId'
        | 'planName'
        | 'monthlyFee'
        | 'dueDay'
      >
    > & {
      pppoePassword?: string;
      syncToMikrotik?: boolean;
    }
  ) => Promise<MikrotikSyncResult | undefined>;
  onUpdateStatus: (
    customerId: string,
    status: CustomerStatus,
    reason?: string
  ) => Promise<void>;
  onDeleteCustomer: (customerId: string, deleteFromMikrotik?: boolean) => Promise<void>;
  onCreatePlan: (
    payload: Omit<ServicePlan, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'> & {
      syncToMikrotik?: boolean;
    }
  ) => Promise<MikrotikSyncResult | undefined>;
  onUpdatePlan: (
    planId: string,
    payload: Partial<Omit<ServicePlan, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>> & {
      syncToMikrotik?: boolean;
    }
  ) => Promise<MikrotikSyncResult | undefined>;
  onDeletePlan: (planId: string) => Promise<void>;
  onSyncFromMikrotik: () => Promise<{
    importedCount: number;
    updatedCount: number;
    createdPlansCount: number;
  }>;
}

export function CustomersView({
  customers,
  plans,
  config,
  telemetry,
  isAdmin,
  onCreateCustomer,
  onUpdateCustomer,
  onUpdateStatus,
  onDeleteCustomer,
  onCreatePlan,
  onUpdatePlan,
  onDeletePlan,
  onSyncFromMikrotik,
}: CustomersViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | CustomerStatus>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Add/Edit Customer Form State
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('628');
  const [address, setAddress] = useState('');
  const [odpCode, setOdpCode] = useState('ODP-RW01-01');
  const [pppoeUser, setPppoeUser] = useState('');
  const [pppoePassword, setPppoePassword] = useState('');
  const [autoPppoe, setAutoPppoe] = useState(true);
  const [showPppoePassword, setShowPppoePassword] = useState(false);
  const [ipAddress, setIpAddress] = useState('10.20.1.50');
  const [planId, setPlanId] = useState(plans[0]?.id || '');
  const [dueDay, setDueDay] = useState(10);
  const [syncCustToMikrotik, setSyncCustToMikrotik] = useState(true);

  // Termination dialog state
  const [terminatingCustomer, setTerminatingCustomer] = useState<Customer | null>(null);
  const [termReason, setTermReason] = useState('Pindah domisili / Berhenti berlangganan');

  // Plan Form State (Create / Edit)
  const [editingPlan, setEditingPlan] = useState<ServicePlan | null>(null);
  const [planName, setPlanName] = useState('');
  const [planDown, setPlanDown] = useState(20);
  const [planUp, setPlanUp] = useState(10);
  const [planPrice, setPlanPrice] = useState(200000);
  const [planProfile, setPlanProfile] = useState('prof-20m');
  const [syncPlanToMikrotik, setSyncPlanToMikrotik] = useState(true);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.pppoeUser.toLowerCase().includes(q) ||
        c.ipAddress.toLowerCase().includes(q) ||
        c.odpCode.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
      );
    });
  }, [customers, search, statusFilter]);

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) || null;

  const counts = useMemo(() => {
    const active = customers.filter((c) => c.status === 'active').length;
    const suspended = customers.filter((c) => c.status === 'suspended').length;
    const terminated = customers.filter((c) => c.status === 'terminated').length;
    const online = telemetry
      ? customers.filter(
          (c) => c.status === 'active' && telemetry.customerTraffic[c.id]?.online
        ).length
      : active;
    return { total: customers.length, active, suspended, terminated, online };
  }, [customers, telemetry]);

  function buildAutoPppoeUsername(name: string): string {
    const base = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 24);
    const stem = base || `pelanggan.${customers.length + 1}`;
    const taken = new Set(customers.map((c) => c.pppoeUser.toLowerCase()));
    if (!taken.has(stem)) return stem;
    let idx = 2;
    while (taken.has(`${stem}.${idx}`)) {
      idx += 1;
    }
    return `${stem}.${idx}`;
  }

  function buildAutoPppoePassword(): string {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = new Uint8Array(8);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => chars[b % chars.length]).join('');
  }

  function openNewCustomerModal() {
    if (!isAdmin) return;
    setEditingCustomer(null);
    setFullName('');
    setPhone('628');
    setAddress('');
    setOdpCode('ODP-RW01-01');
    setAutoPppoe(true);
    setShowPppoePassword(true);
    setPppoeUser('');
    setPppoePassword(buildAutoPppoePassword());
    setIpAddress(`10.20.1.${20 + customers.length}`);
    setPlanId(plans[0]?.id || '');
    setDueDay(10);
    setSyncCustToMikrotik(true);
    setShowAddModal(true);
  }

  function openEditCustomerModal(cust: Customer) {
    if (!isAdmin) return;
    setEditingCustomer(cust);
    setFullName(cust.fullName);
    setPhone(cust.phone);
    setAddress(cust.address);
    setOdpCode(cust.odpCode);
    setAutoPppoe(false);
    setShowPppoePassword(false);
    setPppoeUser(cust.pppoeUser);
    setPppoePassword('');
    setIpAddress(cust.ipAddress);
    setPlanId(cust.planId);
    setDueDay(cust.dueDay);
    setSyncCustToMikrotik(true);
    setShowAddModal(true);
  }

  async function handleSaveCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    const chosenPlan = plans.find((p) => p.id === planId) || plans[0];
    if (!chosenPlan) {
      setActionNotice('Buat minimal 1 paket internet terlebih dahulu.');
      return;
    }

    const finalPppoeUser =
      pppoeUser.trim() || buildAutoPppoeUsername(fullName);
    const finalPppoePassword =
      pppoePassword.trim() || (!editingCustomer ? buildAutoPppoePassword() : '');

    setBusyAction('save-customer');
    try {
      if (editingCustomer) {
        const sync = await onUpdateCustomer(editingCustomer.id, {
          fullName,
          phone,
          address,
          odpCode,
          pppoeUser: finalPppoeUser,
          ipAddress,
          planId: chosenPlan.id,
          planName: chosenPlan.name,
          monthlyFee: chosenPlan.priceIdr,
          dueDay,
          pppoePassword: finalPppoePassword || undefined,
          syncToMikrotik: syncCustToMikrotik,
        });
        setActionNotice(
          `Data pelanggan ${fullName} berhasil diperbarui.${sync ? ` (${sync.detail})` : ''}`
        );
      } else {
        const sync = await onCreateCustomer({
          fullName,
          phone,
          address,
          odpCode,
          pppoeUser: finalPppoeUser,
          ipAddress,
          planId: chosenPlan.id,
          planName: chosenPlan.name,
          monthlyFee: chosenPlan.priceIdr,
          dueDay,
          status: 'active',
          joinedDate: getTodayIso(),
          pppoePassword: finalPppoePassword,
          mikrotikProfile: chosenPlan.mikrotikProfile,
          syncToMikrotik: syncCustToMikrotik,
        });
        setActionNotice(
          `Pelanggan baru ${fullName} ditambahkan (PPPoE: ${finalPppoeUser} / Password: ${finalPppoePassword}).${sync ? ` ${sync.detail}` : ''}`
        );
      }
      setShowAddModal(false);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Gagal menyimpan pelanggan.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSyncMikrotikPull() {
    if (!isAdmin) return;
    setBusyAction('sync-mikrotik');
    try {
      const res = await onSyncFromMikrotik();
      setActionNotice(
        `Sinkronisasi MikroTik selesai: ${res.importedCount} pelanggan baru diimpor, ${res.updatedCount} diperbarui, ${res.createdPlansCount} paket dibuat otomatis.`
      );
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Gagal menarik pelanggan dari MikroTik.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleIsolate(cust: Customer) {
    if (!isAdmin) return;
    const nextIsolate = cust.status === 'active';
    setBusyAction(cust.id);
    try {
      const resp = await authFetch('/api/mikrotik/toggle-isolate', {
        method: 'POST',
        body: JSON.stringify({
          config,
          pppoeUser: cust.pppoeUser,
          ipAddress: cust.ipAddress,
          isolate: nextIsolate,
        }),
      });
      const data = (await resp.json()) as { detail?: string };
      await onUpdateStatus(cust.id, nextIsolate ? 'suspended' : 'active');
      setActionNotice(
        data.detail ||
          (nextIsolate
            ? `${cust.fullName} berhasil diisolir.`
            : `${cust.fullName} diaktifkan kembali.`)
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmTerminate(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin || !terminatingCustomer) return;
    setBusyAction(terminatingCustomer.id);
    try {
      await onUpdateStatus(terminatingCustomer.id, 'terminated', termReason);
      setActionNotice(
        `Langganan ${terminatingCustomer.fullName} telah dihentikan (terminated).`
      );
      setTerminatingCustomer(null);
      setSelectedCustomerId(null);
    } finally {
      setBusyAction(null);
    }
  }

  function startEditPlan(p: ServicePlan) {
    if (!isAdmin) return;
    setEditingPlan(p);
    setPlanName(p.name);
    setPlanDown(p.downloadMbps);
    setPlanUp(p.uploadMbps);
    setPlanPrice(p.priceIdr);
    setPlanProfile(p.mikrotikProfile);
    setSyncPlanToMikrotik(true);
  }

  function resetPlanForm() {
    setEditingPlan(null);
    setPlanName('');
    setPlanDown(20);
    setPlanUp(10);
    setPlanPrice(200000);
    setPlanProfile('prof-20m');
    setSyncPlanToMikrotik(true);
  }

  async function handleSavePlanSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setBusyAction('save-plan');
    try {
      if (editingPlan) {
        const sync = await onUpdatePlan(editingPlan.id, {
          name: planName,
          downloadMbps: planDown,
          uploadMbps: planUp,
          priceIdr: planPrice,
          mikrotikProfile: planProfile,
          syncToMikrotik: syncPlanToMikrotik,
        });
        setActionNotice(
          `Paket internet ${planName} diperbarui.${sync ? ` (${sync.detail})` : ''}`
        );
        resetPlanForm();
      } else {
        const sync = await onCreatePlan({
          name: planName,
          downloadMbps: planDown,
          uploadMbps: planUp,
          priceIdr: planPrice,
          mikrotikProfile: planProfile,
          isActive: true,
          syncToMikrotik: syncPlanToMikrotik,
        });
        setActionNotice(
          `Paket internet ${planName} berhasil ditambahkan.${sync ? ` (${sync.detail})` : ''}`
        );
        resetPlanForm();
      }
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Gagal menyimpan paket.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeletePlanItem(p: ServicePlan) {
    if (!isAdmin) return;
    setBusyAction(`del-plan-${p.id}`);
    try {
      await onDeletePlan(p.id);
      if (editingPlan?.id === p.id) resetPlanForm();
      setActionNotice(`Paket "${p.name}" berhasil dihapus.`);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Gagal menghapus paket.');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Stats Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <p className="text-xs text-slate-400">Total Database Pelanggan</p>
          <p className="mt-1.5 text-xl font-mono font-semibold text-white tabular-nums">
            {counts.total}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <p className="text-xs text-slate-400">Masih Berlangganan (Aktif)</p>
          <p className="mt-1.5 text-xl font-mono font-semibold text-emerald-400 tabular-nums">
            {counts.active}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <p className="text-xs text-slate-400">Online MikroTik PPPoE</p>
          <p className="mt-1.5 text-xl font-mono font-semibold text-cyan-400 tabular-nums">
            {counts.online}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <p className="text-xs text-slate-400">Status Isolir</p>
          <p className="mt-1.5 text-xl font-mono font-semibold text-amber-400 tabular-nums">
            {counts.suspended}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <p className="text-xs text-slate-400">Terminated (Berhenti)</p>
          <p className="mt-1.5 text-xl font-mono font-semibold text-red-400 tabular-nums">
            {counts.terminated}
          </p>
        </div>
      </div>

      {actionNotice && (
        <div className="px-4 py-3 rounded-lg bg-cyan-950/40 border border-cyan-500/40 text-xs text-cyan-200 flex items-center justify-between gap-3">
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="text-cyan-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, PPPoE, IP, ODP..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'active', label: 'Aktif' },
                { id: 'suspended', label: 'Isolir' },
                { id: 'terminated', label: 'Terminated' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowPlanModal(true)}
            className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            <span>{isAdmin ? `Kelola Paket (${plans.length})` : `Lihat Paket (${plans.length})`}</span>
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => void handleSyncMikrotikPull()}
                disabled={busyAction === 'sync-mikrotik'}
                className="px-3.5 py-2 rounded-lg border border-cyan-500/50 hover:bg-cyan-500/10 text-xs font-semibold text-cyan-300 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {busyAction === 'sync-mikrotik' ? 'Menarik Data...' : 'Sync dari MikroTik'}
                </span>
              </button>
              <button
                type="button"
                onClick={openNewCustomerModal}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Pelanggan</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Table + Detail Drawer Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div
          className={`${
            selectedCustomer ? 'xl:col-span-8' : 'xl:col-span-12'
          } rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden`}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">Pelanggan &amp; Area ODP</th>
                  <th className="py-3 px-4 font-medium">Paket &amp; Jatuh Tempo</th>
                  <th className="py-3 px-4 font-medium">PPPoE / IP MikroTik</th>
                  <th className="py-3 px-4 font-medium">Status Traffic Live</th>
                  <th className="py-3 px-4 font-medium text-right">Kuota Bulan</th>
                  <th className="py-3 px-4 font-medium text-right">Kontrol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-sm">
                {filteredCustomers.map((cust) => {
                  const live = telemetry?.customerTraffic[cust.id];
                  const isSelected = selectedCustomerId === cust.id;
                  return (
                    <tr
                      key={cust.id}
                      onClick={() => setSelectedCustomerId(cust.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-cyan-950/30'
                          : 'hover:bg-[#151E2E]/70'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-100">{cust.fullName}</p>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {cust.odpCode} · <span className="font-mono">{cust.phone}</span>
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-xs font-medium text-slate-200">{cust.planName}</p>
                        <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                          {formatIdr(cust.monthlyFee)} · Tgl {cust.dueDay}
                        </p>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs">
                        <p className="text-cyan-300">{cust.pppoeUser}</p>
                        <p className="text-slate-400 mt-0.5">{cust.ipAddress}</p>
                      </td>
                      <td className="py-3 px-4">
                        {cust.status === 'terminated' ? (
                          <span className="text-xs text-red-400 font-medium">
                            Terminated ({formatDateId(cust.terminatedDate)})
                          </span>
                        ) : cust.status === 'suspended' ? (
                          <span className="text-xs text-amber-400 font-medium inline-flex items-center gap-1.5">
                            <Ban className="w-3.5 h-3.5" />
                            <span>Terisolir (0 Mbps)</span>
                          </span>
                        ) : live?.online ? (
                          <div>
                            <div className="flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                              <Wifi className="w-3.5 h-3.5" />
                              <span>Online · {live.uptime}</span>
                            </div>
                            <p className="text-xs font-mono text-slate-200 tabular-nums mt-0.5">
                              ↓ {live.rxMbps.toFixed(1)}M · ↑ {live.txMbps.toFixed(1)}M ·{' '}
                              <span className="text-slate-400">{live.latencyMs}ms</span>
                            </p>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 inline-flex items-center gap-1.5">
                            <WifiOff className="w-3.5 h-3.5 text-slate-500" />
                            <span>Offline / Idle</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        <p className="text-slate-200">
                          {live ? `${(live.monthlyRxGb + live.monthlyTxGb).toFixed(1)} GB` : '-'}
                        </p>
                        <p className="text-slate-500 mt-0.5">
                          {live ? `↓${live.monthlyRxGb} ↑${live.monthlyTxGb}` : ''}
                        </p>
                      </td>
                      <td
                        className="py-3 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isAdmin ? (
                          <div className="inline-flex items-center gap-1.5">
                            {cust.status !== 'terminated' && (
                              <button
                                type="button"
                                onClick={() => handleToggleIsolate(cust)}
                                disabled={busyAction === cust.id}
                                title={
                                  cust.status === 'active'
                                    ? 'Isolir Queue / PPPoE'
                                    : 'Aktifkan Kembali'
                                }
                                className={`px-2.5 py-1.5 rounded-md border text-xs font-medium cursor-pointer transition-colors ${
                                  cust.status === 'active'
                                    ? 'border-amber-500/40 text-amber-300 hover:bg-amber-500/10'
                                    : 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                                }`}
                              >
                                {cust.status === 'active' ? 'Isolir' : 'Buka'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditCustomerModal(cust)}
                              title="Edit Pelanggan"
                              className="p-1.5 rounded-md border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-300 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSelectedCustomerId(cust.id)}
                            className="text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer"
                          >
                            Detail
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredCustomers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                      Tidak ada pelanggan yang cocok dengan filter pencarian.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Slide-in Detail Inspector Panel */}
        {selectedCustomer && (
          <div className="xl:col-span-4 p-5 rounded-xl bg-[#0F1623] border border-slate-800/90 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-cyan-400 font-mono">
                  {selectedCustomer.pppoeUser} · {selectedCustomer.ipAddress}
                </p>
                <h3 className="text-lg font-display font-semibold text-white mt-0.5">
                  {selectedCustomer.fullName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomerId(null)}
                className="p-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="pt-4 border-t border-slate-800/80 space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Alamat</span>
                <span className="text-slate-200 text-right">{selectedCustomer.address}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Titik ODP</span>
                <span className="text-slate-200 font-mono">{selectedCustomer.odpCode}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Nomor WhatsApp</span>
                <span className="text-slate-200 font-mono">{selectedCustomer.phone}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Paket Langganan</span>
                <span className="text-slate-200">
                  {selectedCustomer.planName} ({formatIdr(selectedCustomer.monthlyFee)})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Tanggal Bergabung</span>
                <span className="text-slate-200 font-mono">
                  {formatDateId(selectedCustomer.joinedDate)}
                </span>
              </div>
              {selectedCustomer.status === 'terminated' && (
                <div className="p-3 rounded-lg bg-red-950/30 border border-red-800/60 text-red-200">
                  <p className="font-semibold">
                    Berhenti pada {formatDateId(selectedCustomer.terminatedDate)}
                  </p>
                  <p className="mt-1 text-red-300/90">
                    Alasan: {selectedCustomer.terminationReason || '-'}
                  </p>
                </div>
              )}
            </div>

            {telemetry?.customerTraffic[selectedCustomer.id] && (
              <div className="pt-4 border-t border-slate-800/80">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 mb-3">
                  <Activity className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Telemetri Bandwidth MikroTik Saat Ini</span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs font-mono">
                  <div className="p-3 rounded-lg bg-[#070B12] border border-slate-800">
                    <span className="text-slate-400 block">Download (Rx)</span>
                    <span className="text-base font-semibold text-cyan-400 mt-1 block">
                      {telemetry.customerTraffic[selectedCustomer.id].rxMbps.toFixed(2)} Mbps
                    </span>
                  </div>
                  <div className="p-3 rounded-lg bg-[#070B12] border border-slate-800">
                    <span className="text-slate-400 block">Upload (Tx)</span>
                    <span className="text-base font-semibold text-indigo-400 mt-1 block">
                      {telemetry.customerTraffic[selectedCustomer.id].txMbps.toFixed(2)} Mbps
                    </span>
                  </div>
                </div>
              </div>
            )}

            {isAdmin && (
              <div className="pt-4 border-t border-slate-800/80 flex flex-wrap gap-2">
                {selectedCustomer.status !== 'terminated' && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleToggleIsolate(selectedCustomer)}
                      className="flex-1 py-2 px-3 rounded-lg border border-amber-500/40 text-amber-300 hover:bg-amber-500/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>
                        {selectedCustomer.status === 'active'
                          ? 'Isolir Router'
                          : 'Aktifkan Router'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTerminatingCustomer(selectedCustomer);
                        setTermReason('Pindah domisili / Berhenti berlangganan');
                      }}
                      className="py-2 px-3 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Terminate</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteCustomer(selectedCustomer.id);
                    setSelectedCustomerId(null);
                  }}
                  title="Hapus Permanen"
                  className="py-2 px-3 rounded-lg border border-slate-700 text-slate-400 hover:text-red-400 hover:border-red-500/50 text-xs inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add / Edit Customer Modal (Admin Only) */}
      {isAdmin && showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCustomer}
            className="w-full max-w-lg rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                {editingCustomer ? 'Edit Data Pelanggan' : 'Tambah Pelanggan Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block sm:col-span-2">
                <span className="text-slate-300">Nama Lengkap Pelanggan</span>
                <input
                  required
                  value={fullName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setFullName(nextName);
                    if (!editingCustomer && autoPppoe) {
                      setPppoeUser(nextName.trim() ? buildAutoPppoeUsername(nextName) : '');
                    }
                  }}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Nomor WhatsApp (628...)</span>
                <input
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono focus:border-cyan-500 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Kode ODP / Tiang</span>
                <input
                  required
                  value={odpCode}
                  onChange={(e) => setOdpCode(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono focus:border-cyan-500 focus:outline-none"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-slate-300">Alamat Pemasangan</span>
                <input
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </label>

              {!editingCustomer && (
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPppoe}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setAutoPppoe(checked);
                        if (checked) {
                          setPppoeUser(fullName.trim() ? buildAutoPppoeUsername(fullName) : '');
                          if (!pppoePassword) setPppoePassword(buildAutoPppoePassword());
                        }
                      }}
                      className="rounded border-slate-700 accent-cyan-500"
                    />
                    <span>Buat Username &amp; Password PPPoE otomatis</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAutoPppoe(true);
                      setPppoeUser(buildAutoPppoeUsername(fullName));
                      setPppoePassword(buildAutoPppoePassword());
                      setShowPppoePassword(true);
                    }}
                    className="px-2.5 py-1 rounded-md border border-slate-700 hover:border-cyan-500/60 text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Acak Ulang</span>
                  </button>
                </div>
              )}

              <label className="block">
                <span className="text-slate-300">Username PPPoE / Queue</span>
                <input
                  required
                  value={pppoeUser}
                  onChange={(e) => {
                    setPppoeUser(e.target.value);
                    if (!editingCustomer) setAutoPppoe(false);
                  }}
                  placeholder="misal: budi.santoso"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono focus:border-cyan-500 focus:outline-none"
                />
              </label>
              <div className="block">
                <span className="text-slate-300">
                  Password PPPoE {editingCustomer ? '(Opsional)' : '(Otomatis / Edit)'}
                </span>
                <div className="relative mt-1">
                  <input
                    type={showPppoePassword ? 'text' : 'password'}
                    value={pppoePassword}
                    onChange={(e) => setPppoePassword(e.target.value)}
                    placeholder="Otomatis dibuat"
                    className="w-full pl-3 pr-9 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPppoePassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                    title={showPppoePassword ? 'Sembunyikan password' : 'Lihat password'}
                  >
                    {showPppoePassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <label className="block">
                <span className="text-slate-300">IP Address Target</span>
                <input
                  value={ipAddress}
                  onChange={(e) => setIpAddress(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono focus:border-cyan-500 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Tanggal Jatuh Tempo (1-28)</span>
                <input
                  type="number"
                  min={1}
                  max={28}
                  required
                  value={dueDay}
                  onChange={(e) => setDueDay(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono focus:border-cyan-500 focus:outline-none"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-slate-300">Paket Internet</span>
                <select
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 focus:border-cyan-500 focus:outline-none"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatIdr(p.priceIdr)} (Profile: {p.mikrotikProfile})
                    </option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-2 inline-flex items-center gap-2 text-slate-300 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncCustToMikrotik}
                  onChange={(e) => setSyncCustToMikrotik(e.target.checked)}
                  className="rounded border-slate-700 accent-cyan-500"
                />
                <span>Sinkronkan otomatis ke PPPoE Secret MikroTik saat disimpan</span>
              </label>
            </div>

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyAction === 'save-customer'}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                {busyAction === 'save-customer' ? 'Menyimpan...' : 'Simpan Pelanggan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Termination Reason Modal (Admin Only) */}
      {isAdmin && terminatingCustomer && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmTerminate}
            className="w-full max-w-md rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4"
          >
            <h3 className="text-base font-display font-semibold text-white">
              Hentikan Langganan (Terminate)
            </h3>
            <p className="text-xs text-slate-400">
              Catat alasan penghentian layanan untuk{' '}
              <span className="text-slate-100 font-medium">
                {terminatingCustomer.fullName}
              </span>{' '}
              (PPPoE pada MikroTik akan otomatis dinonaktifkan).
            </p>
            <label className="block text-xs">
              <span className="text-slate-300">Alasan Berhenti</span>
              <input
                required
                value={termReason}
                onChange={(e) => setTermReason(e.target.value)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 focus:border-red-500 focus:outline-none"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTerminatingCustomer(null)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
              >
                Konfirmasi Terminate
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manage Internet Plans Modal (Admin CRUD / User Read-Only) */}
      {showPlanModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                Daftar Paket Langganan Internet
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowPlanModal(false);
                  resetPlanForm();
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden">
              {plans.map((p) => (
                <div
                  key={p.id}
                  className="p-3 bg-[#070B12] flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-100">{p.name}</p>
                    <p className="text-slate-400 font-mono mt-0.5">
                      ↓ {p.downloadMbps}M / ↑ {p.uploadMbps}M · Profile: {p.mikrotikProfile}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-semibold text-cyan-400">
                      {formatIdr(p.priceIdr)}/bln
                    </span>
                    {isAdmin && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEditPlan(p)}
                          title="Edit Paket"
                          className="p-1.5 rounded border border-slate-700 hover:border-cyan-500/60 text-slate-300 hover:text-cyan-300 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `del-plan-${p.id}`}
                          onClick={() => void handleDeletePlanItem(p)}
                          title="Hapus Paket"
                          className="p-1.5 rounded border border-slate-700 hover:border-red-500/60 text-slate-400 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {plans.length === 0 && (
                <p className="p-4 text-xs text-slate-500 bg-[#070B12]">
                  Belum ada paket layanan internet terdaftar.
                </p>
              )}
            </div>

            {isAdmin && (
              <form
                onSubmit={handleSavePlanSubmit}
                className="pt-4 border-t border-slate-800 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-slate-200">
                    {editingPlan ? `Edit Paket: ${editingPlan.name}` : 'Tambah Paket Baru'}
                  </p>
                  {editingPlan && (
                    <button
                      type="button"
                      onClick={resetPlanForm}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      Batal Edit
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <label className="col-span-2">
                    <span className="text-slate-400">Nama Paket</span>
                    <input
                      required
                      value={planName}
                      onChange={(e) => setPlanName(e.target.value)}
                      placeholder="Ultra 75 Mbps"
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                    />
                  </label>
                  <label>
                    <span className="text-slate-400">Down (Mbps)</span>
                    <input
                      type="number"
                      min={1}
                      required
                      value={planDown}
                      onChange={(e) => setPlanDown(Number(e.target.value))}
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                    />
                  </label>
                  <label>
                    <span className="text-slate-400">Up (Mbps)</span>
                    <input
                      type="number"
                      min={1}
                      required
                      value={planUp}
                      onChange={(e) => setPlanUp(Number(e.target.value))}
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                    />
                  </label>
                  <label className="col-span-2">
                    <span className="text-slate-400">Harga Bulanan (IDR)</span>
                    <input
                      type="number"
                      min={0}
                      required
                      value={planPrice}
                      onChange={(e) => setPlanPrice(Number(e.target.value))}
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                    />
                  </label>
                  <label className="col-span-2">
                    <span className="text-slate-400">Profile MikroTik</span>
                    <input
                      required
                      value={planProfile}
                      onChange={(e) => setPlanProfile(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncPlanToMikrotik}
                      onChange={(e) => setSyncPlanToMikrotik(e.target.checked)}
                      className="rounded border-slate-700 accent-cyan-500"
                    />
                    <span>Buat / Perbarui PPP Profile di MikroTik secara otomatis</span>
                  </label>
                  <button
                    type="submit"
                    disabled={busyAction === 'save-plan'}
                    className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
                  >
                    {busyAction === 'save-plan'
                      ? 'Menyimpan...'
                      : editingPlan
                      ? 'Perbarui Paket'
                      : 'Simpan Paket'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
