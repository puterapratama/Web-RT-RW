import {
  CheckCircle2,
  ExternalLink,
  Eye,
  FilePlus2,
  MessageSquare,
  Printer,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  buildWaInvoiceMessage,
  formatDateId,
  formatIdr,
  formatPeriodLabel,
  getCurrentPeriod,
  normalizeWaPhone,
} from '../lib/formatters';
import { authFetch, DEFAULT_WA_TEMPLATE } from '../lib/ispService';
import type {
  IntegrationConfig,
  Invoice,
  InvoiceStatus,
  WaLog,
} from '../lib/ispTypes';

interface BillingViewProps {
  invoices: Invoice[];
  waLogs: WaLog[];
  config: IntegrationConfig | null;
  isAdmin: boolean;
  onGenerateInvoices: (period: string) => Promise<number>;
  onMarkPaid: (invoiceId: string) => Promise<void>;
  onDeleteInvoice: (invoiceId: string) => Promise<void>;
  onRecordWaDispatch: (
    invoice: Invoice,
    params: {
      method: 'gateway_api' | 'wa_me' | 'pdf_print';
      logStatus: 'sent' | 'failed' | 'opened';
      waStatus: 'pending' | 'sent' | 'failed';
      messagePreview: string;
      responseDetail: string;
    }
  ) => Promise<void>;
}

export function BillingView({
  invoices,
  waLogs,
  config,
  isAdmin,
  onGenerateInvoices,
  onMarkPaid,
  onDeleteInvoice,
  onRecordWaDispatch,
}: BillingViewProps) {
  const [selectedPeriod, setSelectedPeriod] = useState(getCurrentPeriod());
  const [statusFilter, setStatusFilter] = useState<'all' | InvoiceStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [printInvoice, setPrintInvoice] = useState<Invoice | null>(null);
  const [previewWaInvoice, setPreviewWaInvoice] = useState<Invoice | null>(null);

  const availablePeriods = useMemo(() => {
    const set = new Set<string>([getCurrentPeriod()]);
    invoices.forEach((inv) => set.add(inv.period));
    return Array.from(set).sort().reverse();
  }, [invoices]);

  const periodInvoices = useMemo(
    () => invoices.filter((inv) => inv.period === selectedPeriod),
    [invoices, selectedPeriod]
  );

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return periodInvoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (!q) return true;
      return (
        inv.customerName.toLowerCase().includes(q) ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.customerPhone.toLowerCase().includes(q)
      );
    });
  }, [periodInvoices, statusFilter, search]);

  const summary = useMemo(() => {
    const totalAmount = periodInvoices.reduce((s, i) => s + i.amount, 0);
    const paidAmount = periodInvoices
      .filter((i) => i.status === 'paid')
      .reduce((s, i) => s + i.amount, 0);
    const overdueInvoices = periodInvoices.filter((i) => i.status === 'overdue');
    const overdueAmount = overdueInvoices.reduce((s, i) => s + i.amount, 0);
    const unpaidAmount = periodInvoices
      .filter((i) => i.status === 'unpaid')
      .reduce((s, i) => s + i.amount, 0);
    return {
      totalAmount,
      paidAmount,
      overdueAmount,
      unpaidAmount,
      overdueCount: overdueInvoices.length,
      collectionPct: totalAmount > 0 ? Math.round((paidAmount / totalAmount) * 100) : 0,
    };
  }, [periodInvoices]);

  function composeMessage(inv: Invoice): string {
    const template = config?.waTemplate || DEFAULT_WA_TEMPLATE;
    const statusLabel =
      inv.status === 'paid'
        ? 'LUNAS'
        : inv.status === 'overdue'
        ? 'JATUH TEMPO'
        : 'BELUM BAYAR';
    return buildWaInvoiceMessage(template, {
      ispName: config?.ispName || 'NetPulse RT/RW Net',
      customerName: inv.customerName,
      invoiceNumber: inv.invoiceNumber,
      period: inv.period,
      planName: inv.planName,
      amount: inv.amount,
      dueDate: inv.dueDate,
      statusLabel,
    });
  }

  async function handleGenerateMonth() {
    if (!isAdmin) return;
    setBatchBusy(true);
    try {
      const created = await onGenerateInvoices(selectedPeriod);
      setNotice(
        created > 0
          ? `${created} tagihan baru periode ${formatPeriodLabel(selectedPeriod)} berhasil diterbitkan.`
          : `Semua pelanggan aktif sudah memiliki tagihan untuk periode ${formatPeriodLabel(selectedPeriod)}.`
      );
    } finally {
      setBatchBusy(false);
    }
  }

  async function dispatchSingleWa(inv: Invoice, forceWaMe = false) {
    setBusyId(inv.id);
    const msg = composeMessage(inv);
    try {
      const useWaMeOnly =
        forceWaMe || !config || config.waProvider === 'wa_me_only' || !config.waEndpoint;
      const resp = await authFetch('/api/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({
          provider: useWaMeOnly ? 'wa_me_only' : config?.waProvider,
          endpoint: useWaMeOnly ? '' : config?.waEndpoint,
          apiKey: useWaMeOnly ? '' : config?.waApiKey,
          phone: inv.customerPhone,
          message: msg,
          invoiceNumber: inv.invoiceNumber,
        }),
      });
      const result = (await resp.json()) as {
        ok: boolean;
        method: 'gateway_api' | 'wa_me';
        waMeUrl?: string;
        detail?: string;
      };

      if (result.method === 'wa_me' && result.waMeUrl) {
        const a = document.createElement('a');
        a.href = result.waMeUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.click();
      }

      await onRecordWaDispatch(inv, {
        method: result.method,
        logStatus: result.ok ? (result.method === 'wa_me' ? 'opened' : 'sent') : 'failed',
        waStatus: result.ok ? 'sent' : 'failed',
        messagePreview: msg,
        responseDetail: result.detail || 'Diproses oleh operator',
      });

      setNotice(
        result.ok
          ? `Invoice ${inv.invoiceNumber} (${inv.customerName}) diproses via ${
              result.method === 'wa_me' ? 'tautan wa.me' : 'WhatsApp Gateway API'
            }.`
          : `Gagal mengirim ke ${inv.customerName}: ${result.detail}`
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleBatchOverdueWa() {
    const targets =
      selectedIds.length > 0
        ? periodInvoices.filter((i) => selectedIds.includes(i.id))
        : periodInvoices.filter((i) => i.status === 'overdue');

    if (targets.length === 0) {
      setNotice('Tidak ada invoice jatuh tempo atau yang dipilih untuk dikirim.');
      return;
    }

    setBatchBusy(true);
    let sentCount = 0;
    let failedCount = 0;

    try {
      for (const inv of targets) {
        const msg = composeMessage(inv);
        const useGateway =
          config && config.waProvider !== 'wa_me_only' && Boolean(config.waEndpoint);
        const resp = await authFetch('/api/whatsapp/send', {
          method: 'POST',
          body: JSON.stringify({
            provider: useGateway ? config.waProvider : 'wa_me_only',
            endpoint: useGateway ? config.waEndpoint : '',
            apiKey: useGateway ? config.waApiKey : '',
            phone: inv.customerPhone,
            message: msg,
            invoiceNumber: inv.invoiceNumber,
          }),
        });
        const resJson = (await resp.json()) as {
          ok: boolean;
          method: 'gateway_api' | 'wa_me';
          detail?: string;
        };

        if (resJson.ok) sentCount += 1;
        else failedCount += 1;

        await onRecordWaDispatch(inv, {
          method: resJson.method,
          logStatus: resJson.ok
            ? resJson.method === 'wa_me'
              ? 'opened'
              : 'sent'
            : 'failed',
          waStatus: resJson.ok ? 'sent' : 'failed',
          messagePreview: msg,
          responseDetail:
            resJson.detail || 'Batch otomatis tagihan jatuh tempo',
        });
      }

      setSelectedIds([]);
      setNotice(
        `Otomasi invoice jatuh tempo selesai: ${sentCount} berhasil diproses, ${failedCount} gagal.`
      );
    } finally {
      setBatchBusy(false);
    }
  }

  async function handlePrintInvoicePdf(inv: Invoice) {
    setPrintInvoice(inv);
    if (!isAdmin) return;
    await onRecordWaDispatch(inv, {
      method: 'pdf_print',
      logStatus: 'opened',
      waStatus: inv.waStatus,
      messagePreview: `Cetak PDF Invoice ${inv.invoiceNumber} — ${formatIdr(inv.amount)}`,
      responseDetail: 'Pratinjau cetak struk PDF dibuka',
    });
  }

  function toggleSelectAll() {
    if (selectedIds.length === filteredInvoices.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredInvoices.map((i) => i.id));
    }
  }

  return (
    <div className="space-y-6">
      {/* Real-time Financial Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <p className="text-xs text-slate-400">
            Kas Masuk ({formatPeriodLabel(selectedPeriod)})
          </p>
          <p className="mt-2 text-2xl font-mono font-semibold text-emerald-400 tabular-nums">
            {formatIdr(summary.paidAmount)}
          </p>
          <div className="mt-3 w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all"
              style={{ width: `${summary.collectionPct}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs text-slate-400 font-mono">
            Terkumpul {summary.collectionPct}% dari {formatIdr(summary.totalAmount)}
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <p className="text-xs text-slate-400">Tunggakan Jatuh Tempo</p>
          <p className="mt-2 text-2xl font-mono font-semibold text-red-400 tabular-nums">
            {formatIdr(summary.overdueAmount)}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono">
            {summary.overdueCount} pelanggan siap kirim WA otomatis
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <p className="text-xs text-slate-400">Tagihan Berjalan (Belum Tempo)</p>
          <p className="mt-2 text-2xl font-mono font-semibold text-amber-400 tabular-nums">
            {formatIdr(summary.unpaidAmount)}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono">
            {periodInvoices.filter((i) => i.status === 'unpaid').length} invoice menunggu bayar
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col justify-between">
          <div>
            <p className="text-xs text-slate-400">Mode Pengiriman WhatsApp</p>
            <p className="mt-2 text-sm font-semibold text-cyan-300">
              {config?.waProvider === 'fonnte'
                ? 'Fonnte Gateway API'
                : config?.waProvider === 'wablas'
                ? 'Wablas Gateway API'
                : config?.waProvider === 'custom_webhook'
                ? 'Custom Webhook API'
                : 'Generator Link wa.me + PDF'}
            </p>
          </div>
          {isAdmin ? (
            <button
              type="button"
              onClick={handleBatchOverdueWa}
              disabled={batchBusy}
              className="mt-3 w-full py-2 px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {batchBusy
                  ? 'Mengirim...'
                  : selectedIds.length > 0
                  ? `Kirim ${selectedIds.length} Terpilih via WA`
                  : `Kirim Semua Jatuh Tempo (${summary.overdueCount})`}
              </span>
            </button>
          ) : (
            <div className="mt-3 text-[11px] text-amber-300/90 flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span>Mode Lihat Saja (hanya Super Admin dapat kelola tagihan).</span>
            </div>
          )}
        </div>
      </div>

      {notice && (
        <div className="px-4 py-3 rounded-lg bg-cyan-950/40 border border-cyan-500/40 text-xs text-cyan-200 flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-cyan-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter & Generate Bar */}
      <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedPeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
          >
            {availablePeriods.map((per) => (
              <option key={per} value={per}>
                Periode: {formatPeriodLabel(per)}
              </option>
            ))}
          </select>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari invoice, nama, WA..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'overdue', label: 'Jatuh Tempo' },
                { id: 'unpaid', label: 'Belum Bayar' },
                { id: 'paid', label: 'Lunas' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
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

        {isAdmin && (
          <button
            type="button"
            onClick={handleGenerateMonth}
            disabled={batchBusy}
            className="px-4 py-2 rounded-lg border border-cyan-500/50 hover:bg-cyan-500/10 text-cyan-300 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <FilePlus2 className="w-4 h-4" />
            <span>Terbitkan Tagihan {formatPeriodLabel(selectedPeriod)}</span>
          </button>
        )}
      </div>

      {/* Invoices Table */}
      <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                {isAdmin && (
                  <th className="py-3 px-4 w-10">
                    <input
                      type="checkbox"
                      checked={
                        filteredInvoices.length > 0 &&
                        selectedIds.length === filteredInvoices.length
                      }
                      onChange={toggleSelectAll}
                      className="rounded border-slate-700 bg-[#070B12] accent-cyan-500"
                    />
                  </th>
                )}
                <th className="py-3 px-4 font-medium">No. Invoice &amp; Pelanggan</th>
                <th className="py-3 px-4 font-medium">Paket</th>
                <th className="py-3 px-4 font-medium text-right">Nominal</th>
                <th className="py-3 px-4 font-medium">Jatuh Tempo &amp; Status</th>
                <th className="py-3 px-4 font-medium">Status WhatsApp</th>
                <th className="py-3 px-4 font-medium text-right">Aksi Invoice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-sm">
              {filteredInvoices.map((inv) => {
                const isChecked = selectedIds.includes(inv.id);
                return (
                  <tr key={inv.id} className="hover:bg-[#151E2E]/60 transition-colors">
                    {isAdmin && (
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(inv.id)
                                ? prev.filter((id) => id !== inv.id)
                                : [...prev, inv.id]
                            )
                          }
                          className="rounded border-slate-700 bg-[#070B12] accent-cyan-500"
                        />
                      </td>
                    )}
                    <td className="py-3 px-4">
                      <p className="font-mono text-xs text-cyan-400">{inv.invoiceNumber}</p>
                      <p className="font-medium text-slate-100 mt-0.5">{inv.customerName}</p>
                      <p className="text-xs text-slate-400 font-mono">{inv.customerPhone}</p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-300">{inv.planName}</td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-100 tabular-nums">
                      {formatIdr(inv.amount)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <p className="font-mono text-slate-300">{formatDateId(inv.dueDate)}</p>
                      <p
                        className={`mt-0.5 font-semibold ${
                          inv.status === 'paid'
                            ? 'text-emerald-400'
                            : inv.status === 'overdue'
                            ? 'text-red-400'
                            : 'text-amber-400'
                        }`}
                      >
                        {inv.status === 'paid'
                          ? `Lunas (${formatDateId(inv.paidDate)})`
                          : inv.status === 'overdue'
                          ? 'Jatuh Tempo'
                          : 'Belum Bayar'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <p
                        className={
                          inv.waStatus === 'sent'
                            ? 'text-emerald-400 font-medium'
                            : inv.waStatus === 'failed'
                            ? 'text-red-400 font-medium'
                            : 'text-slate-400'
                        }
                      >
                        {inv.waStatus === 'sent'
                          ? `Terkirim (${inv.reminderCount}x)`
                          : inv.waStatus === 'failed'
                          ? 'Gagal Kirim'
                          : 'Belum Dikirim'}
                      </p>
                      {inv.waLastSentAt && (
                        <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {inv.waLastSentAt}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setPreviewWaInvoice(inv)}
                            title="Pratinjau & Kirim WA"
                            disabled={busyId === inv.id}
                            className="px-2.5 py-1.5 rounded-md border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>WA</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePrintInvoicePdf(inv)}
                          title="Lihat / Cetak PDF Invoice"
                          className="p-1.5 rounded-md border border-slate-700 hover:border-slate-500 text-slate-300 hover:text-white cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {isAdmin && inv.status !== 'paid' && (
                          <button
                            type="button"
                            onClick={() => onMarkPaid(inv.id)}
                            title="Konfirmasi Pembayaran Lunas"
                            className="px-2.5 py-1.5 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Lunas</span>
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={async () => {
                              setBusyId(inv.id);
                              try {
                                await onDeleteInvoice(inv.id);
                                setNotice(`Invoice ${inv.invoiceNumber} dihapus.`);
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            disabled={busyId === inv.id}
                            title="Hapus Invoice"
                            className="p-1.5 rounded-md border border-slate-700 hover:border-red-500/60 text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredInvoices.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-10 text-center text-xs text-slate-500">
                    Belum ada data invoice pada periode dan filter ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* WhatsApp Dispatch Audit Log */}
      <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
        <h3 className="text-sm font-display font-semibold text-white">
          Riwayat Pengiriman Invoice WhatsApp &amp; Cetak PDF
        </h3>
        <div className="mt-3 divide-y divide-slate-800/80 text-xs">
          {waLogs.slice(0, 6).map((log) => (
            <div
              key={log.id}
              className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <span className="font-medium text-slate-200">{log.customerName}</span>
                <span className="text-slate-500 mx-2">·</span>
                <span className="font-mono text-slate-400">{log.phone}</span>
                <span className="text-slate-500 mx-2">·</span>
                <span className="text-cyan-400">
                  {log.method === 'gateway_api'
                    ? 'Gateway API'
                    : log.method === 'wa_me'
                    ? 'Link wa.me'
                    : 'Cetak PDF'}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-slate-400 truncate max-w-xs">{log.responseDetail}</span>
                <span
                  className={
                    log.status === 'failed' ? 'text-red-400 font-medium' : 'text-emerald-400 font-medium'
                  }
                >
                  {log.status === 'failed' ? 'Gagal' : 'Sukses'}
                </span>
              </div>
            </div>
          ))}
          {waLogs.length === 0 && (
            <p className="py-4 text-slate-500">Belum ada aktivitas pengiriman invoice.</p>
          )}
        </div>
      </div>

      {/* WhatsApp Preview & Dispatch Modal */}
      {previewWaInvoice && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 no-print">
          <div className="w-full max-w-lg rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                Pratinjau Invoice WhatsApp
              </h3>
              <button
                type="button"
                onClick={() => setPreviewWaInvoice(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-400">
              Tujuan:{' '}
              <span className="text-slate-100 font-medium">
                {previewWaInvoice.customerName}
              </span>{' '}
              (<span className="font-mono">{normalizeWaPhone(previewWaInvoice.customerPhone)}</span>)
            </div>
            <pre className="p-4 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">
              {composeMessage(previewWaInvoice)}
            </pre>
            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <a
                href={`https://wa.me/${normalizeWaPhone(previewWaInvoice.customerPhone)}?text=${encodeURIComponent(
                  composeMessage(previewWaInvoice)
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  if (!isAdmin) return;
                  void onRecordWaDispatch(previewWaInvoice, {
                    method: 'wa_me',
                    logStatus: 'opened',
                    waStatus: 'sent',
                    messagePreview: composeMessage(previewWaInvoice),
                    responseDetail: 'Tautan wa.me dibuka manual',
                  });
                }}
                className="px-3.5 py-2 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Buka wa.me</span>
              </a>
              {isAdmin && (
                <button
                  type="button"
                  onClick={async () => {
                    await dispatchSingleWa(previewWaInvoice);
                    setPreviewWaInvoice(null);
                  }}
                  className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Kirim via Gateway / Otomatis</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Printable Official PDF Invoice Modal */}
      {printInvoice && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white text-slate-900 rounded-xl overflow-hidden shadow-2xl print-only-sheet">
            <div className="p-8 space-y-6">
              <div className="flex items-start justify-between border-b border-slate-200 pb-6">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    {config?.ispName || 'NetPulse RT/RW Net'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    {config?.ispAddress || 'Layanan Internet Fiber & Wireless RT/RW Net'}
                  </p>
                  <p className="text-xs text-slate-600 font-mono">
                    WA Admin: {config?.ispPhone || '-'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">
                    Invoice Tagihan
                  </p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                    {printInvoice.invoiceNumber}
                  </p>
                  <p
                    className={`text-xs font-bold mt-1 ${
                      printInvoice.status === 'paid'
                        ? 'text-emerald-700'
                        : printInvoice.status === 'overdue'
                        ? 'text-red-700'
                        : 'text-amber-700'
                    }`}
                  >
                    STATUS:{' '}
                    {printInvoice.status === 'paid'
                      ? 'LUNAS'
                      : printInvoice.status === 'overdue'
                      ? 'JATUH TEMPO'
                      : 'BELUM BAYAR'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-6 text-xs">
                <div>
                  <p className="text-slate-500 font-semibold">Ditagihkan Kepada:</p>
                  <p className="text-sm font-bold text-slate-900 mt-1">
                    {printInvoice.customerName}
                  </p>
                  <p className="font-mono text-slate-600 mt-0.5">
                    {printInvoice.customerPhone}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-slate-500 font-semibold">Rincian Periode:</p>
                  <p className="text-sm font-semibold text-slate-900 mt-1">
                    {formatPeriodLabel(printInvoice.period)}
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    Jatuh Tempo: {formatDateId(printInvoice.dueDate)}
                  </p>
                </div>
              </div>

              <table className="w-full text-left border-collapse border border-slate-200 text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-700">
                    <th className="py-2.5 px-4 border-b border-slate-200">Deskripsi Layanan</th>
                    <th className="py-2.5 px-4 border-b border-slate-200">Periode</th>
                    <th className="py-2.5 px-4 border-b border-slate-200 text-right">
                      Total Tagihan
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="py-3.5 px-4 font-medium text-slate-900">
                      Langganan Internet Bulanan — {printInvoice.planName}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-700">
                      {formatPeriodLabel(printInvoice.period)}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-right text-slate-900">
                      {formatIdr(printInvoice.amount)}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="flex items-center justify-between pt-4 border-t border-slate-200 text-xs text-slate-600">
                <p>
                  Terima kasih atas kepercayaan Anda menggunakan layanan{' '}
                  {config?.ispName || 'NetPulse RT/RW Net'}.
                </p>
                <p className="font-mono font-bold text-base text-slate-900">
                  Total: {formatIdr(printInvoice.amount)}
                </p>
              </div>
            </div>

            <div className="px-8 py-4 bg-slate-100 border-t border-slate-200 flex items-center justify-end gap-3 no-print">
              <button
                type="button"
                onClick={() => setPrintInvoice(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak / Simpan sebagai PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
