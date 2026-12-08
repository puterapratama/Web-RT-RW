import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Database,
  Pause,
  Play,
  RefreshCw,
  Router,
  Send,
  Users,
  Wallet,
} from 'lucide-react';
import { formatDateId, formatIdr, getCurrentPeriod } from '../lib/formatters';
import type {
  Customer,
  Installation,
  Invoice,
  MikrotikTelemetrySnapshot,
  NavSection,
  TrafficHistoryPoint,
} from '../lib/ispTypes';
import { TrafficSparkChart } from './TrafficSparkChart';

interface OverviewViewProps {
  customers: Customer[];
  invoices: Invoice[];
  installations: Installation[];
  telemetry: MikrotikTelemetrySnapshot | null;
  trafficHistory: TrafficHistoryPoint[];
  loadingData: boolean;
  seeding: boolean;
  isAdmin: boolean;
  canSeed?: boolean;
  pollingPaused?: boolean;
  onTogglePolling?: () => void;
  onRefresh?: () => void;
  onSeedData: () => void;
  onNavigate: (section: NavSection) => void;
  onQuickMarkPaid: (invoiceId: string) => void;
}

export function OverviewView({
  customers,
  invoices,
  installations,
  telemetry,
  trafficHistory,
  loadingData,
  seeding,
  isAdmin,
  canSeed = isAdmin,
  pollingPaused = false,
  onTogglePolling,
  onRefresh,
  onSeedData,
  onNavigate,
  onQuickMarkPaid,
}: OverviewViewProps) {
  const currentPeriod = getCurrentPeriod();
  const monthInvoices = invoices.filter((inv) => inv.period === currentPeriod);
  const paidThisMonth = monthInvoices
    .filter((inv) => inv.status === 'paid')
    .reduce((sum, inv) => sum + inv.amount, 0);
  const expectedThisMonth = monthInvoices.reduce((sum, inv) => sum + inv.amount, 0);
  const collectionPct =
    expectedThisMonth > 0 ? Math.round((paidThisMonth / expectedThisMonth) * 100) : 0;

  const overdueInvoices = invoices.filter(
    (inv) => inv.status === 'overdue' || inv.status === 'unpaid'
  );
  const overdueOnly = invoices.filter((inv) => inv.status === 'overdue');
  const overdueAmount = overdueOnly.reduce((sum, inv) => sum + inv.amount, 0);

  const activeCustomers = customers.filter((c) => c.status === 'active');
  const suspendedCustomers = customers.filter((c) => c.status === 'suspended');
  const onlineCount = telemetry
    ? Object.values(telemetry.customerTraffic).filter((t) => t.online).length
    : activeCustomers.length;

  const pendingInstallations = installations
    .filter((inst) => inst.status !== 'completed' && inst.status !== 'cancelled')
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));

  const isWorkspaceEmpty = !loadingData && customers.length === 0;

  return (
    <div className="space-y-6">
      {isWorkspaceEmpty && canSeed && (
        <div className="p-6 rounded-xl bg-[#0F1623] border border-cyan-500/40 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-display font-semibold text-white">
              Workspace ISP Anda Masih Kosong
            </h2>
            <p className="text-sm text-slate-400 mt-1 max-w-2xl">
              Muat data operasional awal (4 paket internet, 12 pelanggan, tagihan 6 bulan, dan
              jadwal pemasangan) untuk langsung menguji monitoring MikroTik dan otomasi
              invoice WhatsApp, atau tambahkan pelanggan secara manual.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onSeedData}
              disabled={seeding}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold text-xs flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Database className="w-4 h-4" />
              <span>{seeding ? 'Memuat Data...' : 'Muat Data Operasional Awal'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('customers')}
              className="px-4 py-2 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-200 font-medium text-xs whitespace-nowrap cursor-pointer"
            >
              Tambah Manual
            </button>
          </div>
        </div>
      )}

      {/* Top 4 KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Pendapatan Bulan Ini</span>
            <Wallet className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="mt-2.5 text-2xl font-mono font-semibold text-white tabular-nums">
            {formatIdr(paidThisMonth)}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono tabular-nums">
            {collectionPct}% dari target {formatIdr(expectedThisMonth)}
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Tagihan Jatuh Tempo</span>
            <AlertTriangle className="w-4 h-4 text-amber-400" />
          </div>
          <p className="mt-2.5 text-2xl font-mono font-semibold text-amber-400 tabular-nums">
            {formatIdr(overdueAmount)}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono tabular-nums">
            {overdueOnly.length} overdue · {overdueInvoices.length} total belum lunas
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Pelanggan Berlangganan</span>
            <Users className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2.5 text-2xl font-mono font-semibold text-white tabular-nums">
            {activeCustomers.length}{' '}
            <span className="text-sm font-normal text-slate-400">
              / {customers.filter((c) => c.status !== 'terminated').length}
            </span>
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono tabular-nums">
            <span className="text-emerald-400">{onlineCount} online PPPoE</span> ·{' '}
            <span className="text-red-400">{suspendedCustomers.length} terisolir</span>
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Uplink MikroTik ({telemetry?.interfaceName || 'ether1'})</span>
            <Activity className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="mt-2.5 text-2xl font-mono font-semibold text-cyan-400 tabular-nums">
            {telemetry ? `${telemetry.uplinkRxMbps.toFixed(1)} Mbps` : '0.0 Mbps'}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono tabular-nums">
            Tx {telemetry ? `${telemetry.uplinkTxMbps.toFixed(1)} Mbps` : '0.0 Mbps'} · CPU{' '}
            {telemetry ? `${telemetry.cpuLoad}%` : '0%'}
          </p>
        </div>
      </div>

      {/* Main Split: Live Traffic Chart + Overdue WA Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800/80">
              <div className="flex items-center gap-2 text-xs font-mono text-slate-300">
                <span
                  className={`w-2 h-2 rounded-full ${
                    pollingPaused
                      ? 'bg-slate-500'
                      : telemetry?.mode === 'live'
                      ? 'bg-emerald-400'
                      : 'bg-cyan-400'
                  }`}
                />
                <span>
                  {pollingPaused
                    ? 'Polling Dijeda'
                    : telemetry?.mode === 'live'
                    ? 'MikroTik Live'
                    : 'Simulator Traffic'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {onRefresh && (
                  <button
                    type="button"
                    onClick={onRefresh}
                    title="Sinkronkan Data Terbaru"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:border-cyan-500/60 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Refresh</span>
                  </button>
                )}
                {onTogglePolling && (
                  <button
                    type="button"
                    onClick={onTogglePolling}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:border-cyan-500/60 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {pollingPaused ? (
                      <>
                        <Play className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Lanjutkan</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5 text-slate-400" />
                        <span>Jeda Traffic</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
            <TrafficSparkChart
              points={trafficHistory}
              height={220}
              title={`Traffic Gateway MikroTik (${telemetry?.routerIdentity || 'Menghubungkan...'})`}
            />
          </div>
          <div className="mt-4 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <Router className="w-3.5 h-3.5 text-cyan-400" />
              <span>
                Mode: {telemetry?.mode === 'live' ? 'Live RouterOS v7 REST API' : 'Simulator Live Traffic'}
              </span>
              {telemetry?.fallbackReason && (
                <span className="text-amber-400">({telemetry.fallbackReason})</span>
              )}
            </div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => onNavigate('mikrotik')}
                className="text-emerald-400 hover:text-emerald-300 font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Console Remote MikroTik</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('customers')}
                className="text-cyan-400 hover:text-cyan-300 font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Pantau Bandwidth Pelanggan</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-display font-semibold text-white">
                Tagihan Jatuh Tempo &amp; Belum Bayar
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className="text-xs text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer"
              >
                Kirim Invoice WA
              </button>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Prioritas penagihan WhatsApp otomatis dan konfirmasi pelunasan.
            </p>

            <div className="mt-4 divide-y divide-slate-800/80">
              {overdueInvoices.slice(0, 5).map((inv) => (
                <div
                  key={inv.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100 truncate">
                      {inv.customerName}
                    </p>
                    <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                      {inv.invoiceNumber} · Tempo {formatDateId(inv.dueDate)} ·{' '}
                      <span
                        className={
                          inv.status === 'overdue' ? 'text-red-400' : 'text-amber-400'
                        }
                      >
                        {inv.status === 'overdue' ? 'Jatuh Tempo' : 'Belum Bayar'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="text-xs font-mono font-semibold text-slate-100 tabular-nums">
                      {formatIdr(inv.amount)}
                    </span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => onQuickMarkPaid(inv.id)}
                        title="Tandai Lunas"
                        className="p-1.5 rounded-md border border-slate-700 hover:border-emerald-500/60 hover:text-emerald-400 text-slate-300 transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {overdueInvoices.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500">
                  Seluruh tagihan periode aktif sudah lunas.
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('billing')}
            className="mt-4 w-full py-2 px-4 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Buka Panel Otomasi Invoice WhatsApp ({overdueOnly.length} Jatuh Tempo)</span>
          </button>
        </div>
      </div>

      {/* Upcoming Field Installations Table */}
      <div className="p-6 rounded-xl bg-[#0F1623] border border-slate-800/90">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-display font-semibold text-white">
              Jadwal Pemasangan Pelanggan Baru Mendatang
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('analytics')}
            className="text-xs text-cyan-400 hover:text-cyan-300 font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Lihat Analitik &amp; Detail Pemasangan</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs text-slate-400">
                <th className="py-2.5 pr-4 font-medium">Tiket</th>
                <th className="py-2.5 pr-4 font-medium">Calon Pelanggan</th>
                <th className="py-2.5 pr-4 font-medium">Lokasi &amp; ODP</th>
                <th className="py-2.5 pr-4 font-medium">Paket</th>
                <th className="py-2.5 pr-4 font-medium">Jadwal &amp; Teknisi</th>
                <th className="py-2.5 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-sm">
              {pendingInstallations.slice(0, 5).map((inst) => (
                <tr key={inst.id} className="hover:bg-[#151E2E]/60 transition-colors">
                  <td className="py-3 pr-4 font-mono text-xs text-cyan-400 whitespace-nowrap">
                    {inst.ticketCode}
                  </td>
                  <td className="py-3 pr-4">
                    <p className="font-medium text-slate-100">{inst.prospectName}</p>
                    <p className="text-xs text-slate-400 font-mono">{inst.phone}</p>
                  </td>
                  <td className="py-3 pr-4 text-xs text-slate-300 max-w-xs">
                    <p className="truncate">{inst.address}</p>
                    <p className="text-slate-400 truncate">{inst.odpLocation}</p>
                  </td>
                  <td className="py-3 pr-4 text-xs text-slate-200 whitespace-nowrap">
                    {inst.planName}
                  </td>
                  <td className="py-3 pr-4 text-xs font-mono text-slate-300 whitespace-nowrap">
                    {formatDateId(inst.scheduledDate)} · {inst.scheduledTime} ·{' '}
                    <span className="font-sans text-slate-400">{inst.technician}</span>
                  </td>
                  <td className="py-3 text-right text-xs font-medium whitespace-nowrap">
                    <span
                      className={
                        inst.status === 'installing'
                          ? 'text-cyan-400'
                          : inst.status === 'survey'
                          ? 'text-amber-400'
                          : 'text-slate-300'
                      }
                    >
                      {inst.status === 'installing'
                        ? 'Proses Pasang'
                        : inst.status === 'survey'
                        ? 'Survey ODP'
                        : 'Terjadwal'}
                    </span>
                  </td>
                </tr>
              ))}
              {pendingInstallations.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                    Tidak ada antrean pemasangan aktif saat ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
