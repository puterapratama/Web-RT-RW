import {
  Calendar,
  CheckCircle2,
  MapPin,
  Plus,
  TrendingUp,
  UserCheck,
  UserMinus,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatCompactIdr,
  formatDateId,
  formatIdr,
  formatPeriodLabel,
  getCurrentPeriod,
  getTodayIso,
  shiftPeriod,
} from '../lib/formatters';
import type {
  Customer,
  Installation,
  InstallationStatus,
  Invoice,
  ServicePlan,
} from '../lib/ispTypes';

interface AnalyticsViewProps {
  customers: Customer[];
  invoices: Invoice[];
  installations: Installation[];
  plans: ServicePlan[];
  isAdmin: boolean;
  onCreateInstallation: (
    payload: Omit<
      Installation,
      'id' | 'ticketCode' | 'linkedCustomerId' | 'ownerId' | 'createdAt' | 'updatedAt'
    >
  ) => Promise<void>;
  onUpdateInstallationStatus: (
    installId: string,
    status: InstallationStatus,
    ontNotes?: string
  ) => Promise<void>;
  onCompleteInstallationAndActivate: (
    install: Installation,
    plan: ServicePlan,
    pppoeUser: string,
    ipAddress: string,
    dueDay: number
  ) => Promise<void>;
}

export function AnalyticsView({
  customers,
  invoices,
  installations,
  plans,
  isAdmin,
  onCreateInstallation,
  onUpdateInstallationStatus,
  onCompleteInstallationAndActivate,
}: AnalyticsViewProps) {
  const [monthRange, setMonthRange] = useState<6 | 12>(6);
  const currentPeriod = getCurrentPeriod();
  const [selectedPointPeriod, setSelectedPointPeriod] = useState<string>(currentPeriod);
  const [installFilter, setInstallFilter] = useState<'all' | InstallationStatus>('all');
  const [selectedInstallId, setSelectedInstallId] = useState<string | null>(
    installations[0]?.id || null
  );
  const [showAddInstall, setShowAddInstall] = useState(false);
  const [showActivateModal, setShowActivateModal] = useState<Installation | null>(null);

  // Add installation form state
  const [prospectName, setProspectName] = useState('');
  const [phone, setPhone] = useState('628');
  const [address, setAddress] = useState('');
  const [odpLocation, setOdpLocation] = useState('ODP-RW01-01');
  const [planId, setPlanId] = useState(plans[0]?.id || '');
  const [scheduledDate, setScheduledDate] = useState(getTodayIso());
  const [scheduledTime, setScheduledTime] = useState('10:00');
  const [technician, setTechnician] = useState('Dimas & Rian');
  const [ontNotes, setOntNotes] = useState('');

  // Activate into customer modal state
  const [actPppoe, setActPppoe] = useState('');
  const [actIp, setActIp] = useState('10.20.1.60');
  const [actDueDay, setActDueDay] = useState(10);
  const [busy, setBusy] = useState(false);

  const monthlySeries = useMemo(() => {
    const periods: string[] = [];
    for (let i = monthRange - 1; i >= 0; i--) {
      periods.push(shiftPeriod(currentPeriod, -i));
    }

    return periods.map((period) => {
      const monthInvs = invoices.filter((inv) => inv.period === period);
      const paidRevenue = monthInvs
        .filter((inv) => inv.status === 'paid')
        .reduce((s, i) => s + i.amount, 0);
      const unpaidRevenue = monthInvs
        .filter((inv) => inv.status !== 'paid')
        .reduce((s, i) => s + i.amount, 0);
      const totalBilled = paidRevenue + unpaidRevenue;

      const newCustomers = customers.filter(
        (c) => c.joinedDate && c.joinedDate.slice(0, 7) === period
      );
      const terminatedCustomers = customers.filter(
        (c) =>
          c.status === 'terminated' &&
          c.terminatedDate &&
          c.terminatedDate.slice(0, 7) === period
      );

      return {
        period,
        label: formatPeriodLabel(period),
        paidRevenue,
        unpaidRevenue,
        totalBilled,
        collectionPct: totalBilled > 0 ? Math.round((paidRevenue / totalBilled) * 100) : 0,
        invoices: monthInvs,
        newCustomers,
        terminatedCustomers,
      };
    });
  }, [monthRange, currentPeriod, invoices, customers]);

  const activePoint =
    monthlySeries.find((m) => m.period === selectedPointPeriod) ||
    monthlySeries[monthlySeries.length - 1];

  const maxRevenue = Math.max(
    500000,
    ...monthlySeries.map((m) => m.paidRevenue + m.unpaidRevenue)
  );
  const maxCustomerDelta = Math.max(
    3,
    ...monthlySeries.map((m) =>
      Math.max(m.newCustomers.length, m.terminatedCustomers.length)
    )
  );

  const filteredInstallations = useMemo(() => {
    return installations
      .filter((inst) => (installFilter === 'all' ? true : inst.status === installFilter))
      .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
  }, [installations, installFilter]);

  const selectedInstall =
    installations.find((i) => i.id === selectedInstallId) ||
    filteredInstallations[0] ||
    null;

  async function handleCreateInstallSubmit(e: React.FormEvent) {
    e.preventDefault();
    const chosenPlan = plans.find((p) => p.id === planId) || plans[0];
    if (!chosenPlan) return;
    setBusy(true);
    try {
      await onCreateInstallation({
        prospectName,
        phone,
        address,
        odpLocation,
        planId: chosenPlan.id,
        planName: chosenPlan.name,
        scheduledDate,
        scheduledTime,
        technician,
        ontNotes,
        status: 'scheduled',
      });
      setShowAddInstall(false);
      setProspectName('');
      setAddress('');
      setOntNotes('');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmActivate(e: React.FormEvent) {
    e.preventDefault();
    if (!showActivateModal) return;
    const chosenPlan =
      plans.find((p) => p.id === showActivateModal.planId) || plans[0];
    if (!chosenPlan) return;
    setBusy(true);
    try {
      await onCompleteInstallationAndActivate(
        showActivateModal,
        chosenPlan,
        actPppoe,
        actIp,
        actDueDay
      );
      setShowActivateModal(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Range Control */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-display font-semibold text-white">
            Analitik Pendapatan, Pertumbuhan Pelanggan &amp; Jadwal Pemasangan
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Klik titik bulan mana pun pada grafik untuk memeriksa rincian lengkap setiap
            point.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0F1623] border border-slate-800">
          <button
            type="button"
            onClick={() => setMonthRange(6)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              monthRange === 6
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            6 Bulan Terakhir
          </button>
          <button
            type="button"
            onClick={() => setMonthRange(12)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
              monthRange === 12
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            12 Bulan Terakhir
          </button>
        </div>
      </div>

      {/* Charts Grid: Revenue + New vs Terminated */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Chart 1: Revenue Chart */}
        <div className="xl:col-span-6 p-6 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-display font-semibold text-white">
                Chart Pendapatan Bulanan
              </h3>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-cyan-400 inline-block" />
                Lunas
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500/60 inline-block" />
                Belum Lunas
              </span>
            </div>
          </div>

          <div
            className={`grid ${
              monthRange === 12 ? 'grid-cols-6 sm:grid-cols-12' : 'grid-cols-6'
            } gap-2 items-end h-52 pt-4 pb-2 border-b border-slate-800`}
          >
            {monthlySeries.map((pt) => {
              const paidH = Math.round((pt.paidRevenue / maxRevenue) * 148);
              const unpaidH = Math.round((pt.unpaidRevenue / maxRevenue) * 148);
              const isSelected = pt.period === activePoint?.period;
              return (
                <button
                  key={pt.period}
                  type="button"
                  onClick={() => setSelectedPointPeriod(pt.period)}
                  className={`flex flex-col items-center justify-end h-full group cursor-pointer rounded-lg p-1.5 transition-colors ${
                    isSelected ? 'bg-cyan-500/10 ring-1 ring-cyan-500/40' : 'hover:bg-[#151E2E]'
                  }`}
                >
                  <span className="text-[10px] font-mono text-slate-300 mb-1.5 tabular-nums">
                    {formatCompactIdr(pt.paidRevenue)}
                  </span>
                  <div className="w-full max-w-[34px] flex flex-col justify-end rounded-t overflow-hidden">
                    {unpaidH > 0 && (
                      <div
                        style={{ height: `${Math.max(4, unpaidH)}px` }}
                        className="w-full bg-amber-500/60"
                      />
                    )}
                    <div
                      style={{ height: `${Math.max(4, paidH)}px` }}
                      className={`w-full transition-colors ${
                        isSelected ? 'bg-cyan-400' : 'bg-cyan-500/80 group-hover:bg-cyan-400'
                      }`}
                    />
                  </div>
                  <span className="mt-2 text-[11px] font-mono text-slate-400">
                    {pt.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Chart 2: Pelanggan Baru vs Terminated */}
        <div className="xl:col-span-6 p-6 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-display font-semibold text-white">
                Pelanggan Baru vs Terminated
              </h3>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-400 inline-block" />
                Pelanggan Baru
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-400 inline-block" />
                Terminated
              </span>
            </div>
          </div>

          <div
            className={`grid ${
              monthRange === 12 ? 'grid-cols-6 sm:grid-cols-12' : 'grid-cols-6'
            } gap-2 items-end h-52 pt-4 pb-2 border-b border-slate-800`}
          >
            {monthlySeries.map((pt) => {
              const newH = Math.round((pt.newCustomers.length / maxCustomerDelta) * 135);
              const termH = Math.round(
                (pt.terminatedCustomers.length / maxCustomerDelta) * 135
              );
              const isSelected = pt.period === activePoint?.period;
              return (
                <button
                  key={pt.period}
                  type="button"
                  onClick={() => setSelectedPointPeriod(pt.period)}
                  className={`flex flex-col items-center justify-end h-full group cursor-pointer rounded-lg p-1.5 transition-colors ${
                    isSelected ? 'bg-cyan-500/10 ring-1 ring-cyan-500/40' : 'hover:bg-[#151E2E]'
                  }`}
                >
                  <div className="flex items-end gap-1.5">
                    <div className="flex flex-col items-center">
                      <span className="text-[10px] font-mono text-emerald-400 mb-1">
                        +{pt.newCustomers.length}
                      </span>
                      <div
                        style={{ height: `${Math.max(4, newH)}px` }}
                        className="w-3.5 rounded-t bg-emerald-400/90"
                      />
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="text-[10px] font-mono text-red-400 mb-1">
                        -{pt.terminatedCustomers.length}
                      </span>
                      <div
                        style={{ height: `${Math.max(4, termH)}px` }}
                        className="w-3.5 rounded-t bg-red-400/85"
                      />
                    </div>
                  </div>
                  <span className="mt-2 text-[11px] font-mono text-slate-400">
                    {pt.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Point-by-Point Detailed Inspector for Selected Month */}
      {activePoint && (
        <div className="p-6 rounded-xl bg-[#0F1623] border border-cyan-500/35 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <p className="text-xs font-mono text-cyan-400">
                Detail Lengkap Point Bulan: {activePoint.label} ({activePoint.period})
              </p>
              <h3 className="text-base font-display font-semibold text-white mt-0.5">
                Rincian Pendapatan, Pelanggan Baru &amp; Terminated
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-emerald-400">
                Lunas: {formatIdr(activePoint.paidRevenue)} ({activePoint.collectionPct}%)
              </span>
              <span className="text-amber-400">
                Tunggakan: {formatIdr(activePoint.unpaidRevenue)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Point Detail 1: Pelanggan Baru */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
                <UserPlus className="w-4 h-4" />
                <span>Pelanggan Baru ({activePoint.newCustomers.length})</span>
              </div>
              <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-[#070B12]">
                {activePoint.newCustomers.map((c) => (
                  <div key={c.id} className="p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-100">{c.fullName}</span>
                      <span className="font-mono text-emerald-400">
                        {formatDateId(c.joinedDate)}
                      </span>
                    </div>
                    <p className="text-slate-400 mt-1">
                      {c.planName} · {c.odpCode} ·{' '}
                      <span className="font-mono">{formatIdr(c.monthlyFee)}</span>
                    </p>
                  </div>
                ))}
                {activePoint.newCustomers.length === 0 && (
                  <p className="p-4 text-xs text-slate-500">
                    Tidak ada pelanggan baru bergabung pada bulan ini.
                  </p>
                )}
              </div>
            </div>

            {/* Point Detail 2: Pelanggan Terminated */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-red-400">
                <UserMinus className="w-4 h-4" />
                <span>Pelanggan Terminated ({activePoint.terminatedCustomers.length})</span>
              </div>
              <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-[#070B12]">
                {activePoint.terminatedCustomers.map((c) => (
                  <div key={c.id} className="p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-100">{c.fullName}</span>
                      <span className="font-mono text-red-400">
                        {formatDateId(c.terminatedDate)}
                      </span>
                    </div>
                    <p className="text-slate-400 mt-1">
                      Paket terakhir: {c.planName} ({formatIdr(c.monthlyFee)})
                    </p>
                    <p className="text-red-300/90 mt-1">
                      Alasan: {c.terminationReason || 'Tidak tercatat'}
                    </p>
                  </div>
                ))}
                {activePoint.terminatedCustomers.length === 0 && (
                  <p className="p-4 text-xs text-slate-500">
                    Tidak ada pelanggan berhenti (0 churn) pada bulan ini.
                  </p>
                )}
              </div>
            </div>

            {/* Point Detail 3: Rincian Tagihan Bulan Ini */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-cyan-400">
                <TrendingUp className="w-4 h-4" />
                <span>Rincian Pendapatan ({activePoint.invoices.length} Invoice)</span>
              </div>
              <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-[#070B12] max-h-64 overflow-y-auto">
                {activePoint.invoices.map((inv) => (
                  <div
                    key={inv.id}
                    className="p-3 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-100 truncate">
                        {inv.customerName}
                      </p>
                      <p className="text-slate-400 font-mono mt-0.5">
                        {inv.invoiceNumber} · {inv.planName}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono font-semibold text-slate-100">
                        {formatIdr(inv.amount)}
                      </p>
                      <p
                        className={
                          inv.status === 'paid'
                            ? 'text-emerald-400'
                            : inv.status === 'overdue'
                            ? 'text-red-400'
                            : 'text-amber-400'
                        }
                      >
                        {inv.status === 'paid'
                          ? 'Lunas'
                          : inv.status === 'overdue'
                          ? 'Jatuh Tempo'
                          : 'Belum Bayar'}
                      </p>
                    </div>
                  </div>
                ))}
                {activePoint.invoices.length === 0 && (
                  <p className="p-4 text-xs text-slate-500">
                    Belum ada invoice tercatat pada bulan ini.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Feature 4 Part B: Detailed New Customer Installation Schedule */}
      <div className="p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-cyan-400 text-xs font-mono">
              <Wrench className="w-3.5 h-3.5" />
              <span>Penjadwalan Teknisi &amp; Progres Lapangan</span>
            </div>
            <h3 className="text-base font-display font-semibold text-white mt-0.5">
              Jadwal Pemasangan Pelanggan Baru (Detail Lengkap Per Titik)
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'scheduled', label: 'Terjadwal' },
                  { id: 'survey', label: 'Survey' },
                  { id: 'installing', label: 'Pasang' },
                  { id: 'completed', label: 'Selesai' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInstallFilter(tab.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                    installFilter === tab.id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAddInstall(true)}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Jadwalkan Pemasangan</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Installation Tickets List */}
          <div className="lg:col-span-7 divide-y divide-slate-800/80 border border-slate-800 rounded-xl bg-[#070B12] overflow-hidden">
            {filteredInstallations.map((inst) => {
              const active = selectedInstall?.id === inst.id;
              return (
                <button
                  key={inst.id}
                  type="button"
                  onClick={() => setSelectedInstallId(inst.id)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer flex items-start justify-between gap-4 ${
                    active ? 'bg-cyan-950/35' : 'hover:bg-[#0F1623]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-mono">
                      <span className="text-cyan-400 font-semibold">{inst.ticketCode}</span>
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-300">
                        {formatDateId(inst.scheduledDate)} {inst.scheduledTime}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-white mt-1">
                      {inst.prospectName}
                    </p>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {inst.address} · {inst.odpLocation}
                    </p>
                  </div>

                  <div className="text-right shrink-0 text-xs">
                    <span
                      className={`font-semibold ${
                        inst.status === 'completed'
                          ? 'text-emerald-400'
                          : inst.status === 'installing'
                          ? 'text-cyan-400'
                          : inst.status === 'survey'
                          ? 'text-amber-400'
                          : inst.status === 'cancelled'
                          ? 'text-red-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {inst.status === 'completed'
                        ? 'Selesai & Aktif'
                        : inst.status === 'installing'
                        ? 'Sedang Pasang'
                        : inst.status === 'survey'
                        ? 'Survey ODP'
                        : inst.status === 'cancelled'
                        ? 'Dibatalkan'
                        : 'Terjadwal'}
                    </span>
                    <p className="text-slate-400 mt-1">{inst.technician}</p>
                  </div>
                </button>
              );
            })}
            {filteredInstallations.length === 0 && (
              <div className="p-8 text-center text-xs text-slate-500">
                Belum ada jadwal pemasangan pada kategori ini.
              </div>
            )}
          </div>

          {/* Complete Point Detail Card for Selected Installation */}
          <div className="lg:col-span-5 p-5 rounded-xl bg-[#070B12] border border-slate-800 space-y-4">
            {selectedInstall ? (
              <>
                <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <p className="text-xs font-mono text-cyan-400">
                      Detail Titik Pemasangan · {selectedInstall.ticketCode}
                    </p>
                    <h4 className="text-base font-display font-semibold text-white mt-0.5">
                      {selectedInstall.prospectName}
                    </h4>
                  </div>
                  <span className="text-xs font-mono text-slate-300">
                    {selectedInstall.planName}
                  </span>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div className="flex items-start gap-2.5">
                    <Calendar className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-slate-400">Jadwal &amp; Teknisi Bertugas</p>
                      <p className="text-slate-100 font-medium mt-0.5">
                        {formatDateId(selectedInstall.scheduledDate)} pukul{' '}
                        {selectedInstall.scheduledTime} WIB — Teknisi:{' '}
                        {selectedInstall.technician}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <MapPin className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-slate-400">Alamat Lengkap &amp; Titik ODP</p>
                      <p className="text-slate-100 mt-0.5">{selectedInstall.address}</p>
                      <p className="text-cyan-300 font-mono mt-0.5">
                        {selectedInstall.odpLocation}
                      </p>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-800/80">
                    <p className="text-slate-400">Kontak WhatsApp Calon Pelanggan</p>
                    <p className="text-slate-100 font-mono mt-0.5">{selectedInstall.phone}</p>
                  </div>
                  <div>
                    <p className="text-slate-400">Catatan Perangkat ONT / Kabel Dropcore</p>
                    <p className="text-slate-200 mt-0.5 leading-relaxed">
                      {selectedInstall.ontNotes || 'Belum ada catatan lapangan.'}
                    </p>
                  </div>
                </div>

                {isAdmin &&
                  selectedInstall.status !== 'completed' &&
                  selectedInstall.status !== 'cancelled' && (
                    <div className="pt-4 border-t border-slate-800 space-y-2.5">
                      <p className="text-xs font-medium text-slate-300">
                        Perbarui Progres Pemasangan:
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateInstallationStatus(selectedInstall.id, 'survey')
                          }
                          className="py-1.5 px-3 rounded-lg border border-amber-500/40 text-amber-300 hover:bg-amber-500/10 text-xs cursor-pointer"
                        >
                          Tandai Survey ODP
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateInstallationStatus(selectedInstall.id, 'installing')
                          }
                          className="py-1.5 px-3 rounded-lg border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 text-xs cursor-pointer"
                        >
                          Proses Penarikan Kabel
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowActivateModal(selectedInstall);
                          setActPppoe(
                            selectedInstall.prospectName
                              .toLowerCase()
                              .replace(/[^a-z0-9]/g, '.')
                              .replace(/\.+/g, '.')
                              .slice(0, 24)
                          );
                          setActIp(`10.20.1.${30 + customers.length}`);
                        }}
                        className="w-full py-2 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <UserCheck className="w-4 h-4" />
                        <span>Selesaikan &amp; Aktifkan ke Pelanggan + Billing</span>
                      </button>
                    </div>
                  )}

                {selectedInstall.status === 'completed' && (
                  <div className="p-3 rounded-lg bg-emerald-950/30 border border-emerald-700/50 text-xs text-emerald-300 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Pemasangan selesai dan pelanggan telah aktif di billing.</span>
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-slate-500 py-8 text-center">
                Pilih jadwal pemasangan di sebelah kiri untuk melihat detail lengkapnya.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Add Installation Modal */}
      {showAddInstall && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateInstallSubmit}
            className="w-full max-w-lg rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                Jadwal Pemasangan Pelanggan Baru
              </h3>
              <button
                type="button"
                onClick={() => setShowAddInstall(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="sm:col-span-2">
                <span className="text-slate-300">Nama Calon Pelanggan</span>
                <input
                  required
                  value={prospectName}
                  onChange={(e) => setProspectName(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
              <label>
                <span className="text-slate-300">Nomor WhatsApp</span>
                <input
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label>
                <span className="text-slate-300">Paket Dipilih</span>
                <select
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatIdr(p.priceIdr)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Alamat Lengkap</span>
                <input
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Lokasi ODP / Tiang Terdekat</span>
                <input
                  required
                  value={odpLocation}
                  onChange={(e) => setOdpLocation(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label>
                <span className="text-slate-300">Tanggal Pemasangan</span>
                <input
                  type="date"
                  required
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label>
                <span className="text-slate-300">Jam Kunjungan</span>
                <input
                  required
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  placeholder="09:30"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Nama Teknisi Lapangan</span>
                <input
                  required
                  value={technician}
                  onChange={(e) => setTechnician(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Catatan Perangkat ONT &amp; Dropcore</span>
                <textarea
                  rows={2}
                  value={ontNotes}
                  onChange={(e) => setOntNotes(e.target.value)}
                  placeholder="Estimasi panjang kabel, tipe ONT, catatan jalur tiang..."
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddInstall(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                {busy ? 'Menyimpan...' : 'Simpan Jadwal'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Activate Installation -> Customer + Billing Modal */}
      {showActivateModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmActivate}
            className="w-full max-w-md rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4"
          >
            <h3 className="text-base font-display font-semibold text-white">
              Aktivasi Pelanggan ke MikroTik &amp; Billing
            </h3>
            <p className="text-xs text-slate-400">
              Menyelesaikan tiket{' '}
              <span className="text-cyan-400 font-mono">
                {showActivateModal.ticketCode}
              </span>{' '}
              akan otomatis menambahkan{' '}
              <span className="text-white font-medium">
                {showActivateModal.prospectName}
              </span>{' '}
              sebagai pelanggan aktif dan menerbitkan invoice perdana.
            </p>
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-slate-300">Username PPPoE MikroTik</span>
                <input
                  required
                  value={actPppoe}
                  onChange={(e) => setActPppoe(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">IP Address Target</span>
                <input
                  required
                  value={actIp}
                  onChange={(e) => setActIp(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Tanggal Jatuh Tempo Bulanan</span>
                <input
                  type="number"
                  min={1}
                  max={28}
                  required
                  value={actDueDay}
                  onChange={(e) => setActDueDay(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowActivateModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                {busy ? 'Memproses...' : 'Aktifkan Sekarang'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
