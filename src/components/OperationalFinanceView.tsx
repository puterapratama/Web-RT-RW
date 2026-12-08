import {
  ArrowDownLeft,
  ArrowUpRight,
  Database,
  Download,
  Edit3,
  Eye,
  FileText,
  FolderPlus,
  Paperclip,
  Plus,
  Printer,
  Search,
  Trash2,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { formatFileSize, processEvidenceFile } from '../lib/evidenceUtils';
import {
  formatCompactIdr,
  formatDateId,
  formatIdr,
  formatPeriodLabel,
  getCurrentPeriod,
  getTodayIso,
} from '../lib/formatters';
import {
  DEFAULT_INFLOW_CATEGORIES,
  DEFAULT_OUTFLOW_CATEGORIES,
  type OperationalTransactionPayload,
} from '../lib/ispService';
import type {
  CashCategory,
  CashTxType,
  IntegrationConfig,
  Invoice,
  OperationalTransaction,
  PaymentMethod,
  TransactionEvidence,
  TransactionEvidenceInput,
} from '../lib/ispTypes';

interface OperationalFinanceViewProps {
  invoices: Invoice[];
  transactions: OperationalTransaction[];
  categories: CashCategory[];
  config: IntegrationConfig | null;
  isAdmin: boolean;
  onCreateTransaction: (payload: OperationalTransactionPayload) => Promise<void>;
  onUpdateTransaction: (
    existingTx: OperationalTransaction,
    payload: OperationalTransactionPayload
  ) => Promise<void>;
  onDeleteTransaction: (tx: OperationalTransaction) => Promise<void>;
  onFetchEvidence: (evidenceId: string) => Promise<TransactionEvidence | null>;
  onCreateCategory: (name: string, txType: CashTxType) => Promise<void>;
  onDeleteCategory: (categoryId: string) => Promise<void>;
  onSeedOperationalSample: () => Promise<void>;
}

interface UnifiedLedgerRow {
  id: string;
  source: 'auto_billing' | 'manual';
  txType: CashTxType;
  category: string;
  description: string;
  amount: number;
  txDate: string;
  paymentMethod: PaymentMethod;
  personName: string;
  notes: string;
  evidenceId?: string;
  evidenceName?: string;
  rawManual?: OperationalTransaction;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export function OperationalFinanceView({
  invoices,
  transactions,
  categories,
  config,
  isAdmin,
  onCreateTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  onFetchEvidence,
  onCreateCategory,
  onDeleteCategory,
  onSeedOperationalSample,
}: OperationalFinanceViewProps) {
  const currentPeriod = getCurrentPeriod();
  const currentYear = currentPeriod.slice(0, 4);

  const [periodMode, setPeriodMode] = useState<'monthly' | 'annual'>('monthly');
  const [selectedMonth, setSelectedMonth] = useState<string>(currentPeriod);
  const [selectedYear, setSelectedYear] = useState<string>(currentYear);

  // Filters for ledger table
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | CashTxType>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'auto_billing' | 'manual'>('all');

  // Modals
  const [showTxModal, setShowTxModal] = useState(false);
  const [editingTx, setEditingTx] = useState<OperationalTransaction | null>(null);
  const [showCatModal, setShowCatModal] = useState(false);
  const [showPdfReport, setShowPdfReport] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seedingOps, setSeedingOps] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Form state
  const [txType, setTxType] = useState<CashTxType>('outflow');
  const [category, setCategory] = useState<string>(DEFAULT_OUTFLOW_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState<number>(0);
  const [txDate, setTxDate] = useState(getTodayIso());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('transfer');
  const [personName, setPersonName] = useState('');
  const [notes, setNotes] = useState('');

  // Evidence upload & preview state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [evidenceDraft, setEvidenceDraft] = useState<TransactionEvidenceInput | null>(null);
  const [evidenceAction, setEvidenceAction] = useState<'keep' | 'replace' | 'remove'>('keep');
  const [evidenceUploading, setEvidenceUploading] = useState(false);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [existingEditEvidence, setExistingEditEvidence] = useState<TransactionEvidence | null>(null);
  const [loadingEditEvidence, setLoadingEditEvidence] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [evidenceCache, setEvidenceCache] = useState<Record<string, TransactionEvidence>>({});
  const [previewTarget, setPreviewTarget] = useState<{
    row: UnifiedLedgerRow;
    evidence: TransactionEvidence;
  } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);

  // Custom category inline / modal state
  const [newCatName, setNewCatName] = useState('');
  const [newCatType, setNewCatType] = useState<CashTxType>('outflow');

  const outflowCategoryOptions = useMemo(() => {
    const custom = categories
      .filter((c) => c.txType === 'outflow')
      .map((c) => c.name);
    return Array.from(new Set([...DEFAULT_OUTFLOW_CATEGORIES, ...custom]));
  }, [categories]);

  const inflowCategoryOptions = useMemo(() => {
    const custom = categories
      .filter((c) => c.txType === 'inflow')
      .map((c) => c.name);
    return Array.from(new Set([...DEFAULT_INFLOW_CATEGORIES, ...custom]));
  }, [categories]);

  // Build unified ledger combining paid invoices + manual operational transactions
  const allUnifiedRows = useMemo<UnifiedLedgerRow[]>(() => {
    const paidInvoiceRows: UnifiedLedgerRow[] = invoices
      .filter((inv) => inv.status === 'paid')
      .map((inv) => {
        const effectiveDate =
          inv.paidDate && inv.paidDate.length === 10 ? inv.paidDate : inv.dueDate;
        return {
          id: `inv_${inv.id}`,
          source: 'auto_billing',
          txType: 'inflow',
          category: 'Tagihan Langganan Pelanggan',
          description: `${inv.invoiceNumber} — ${inv.customerName} (${inv.planName})`,
          amount: inv.amount,
          txDate: effectiveDate,
          paymentMethod: 'transfer',
          personName: inv.customerName || '-',
          notes: `Periode tagihan ${formatPeriodLabel(inv.period)}`,
        };
      });

    const manualRows: UnifiedLedgerRow[] = transactions.map((t) => ({
      id: t.id,
      source: 'manual',
      txType: t.txType,
      category: t.category,
      description: t.description,
      amount: t.amount,
      txDate: t.txDate,
      paymentMethod: t.paymentMethod,
      personName: t.personName || '',
      notes: t.notes,
      evidenceId: t.evidenceId || '',
      evidenceName: t.evidenceName || '',
      rawManual: t,
    }));

    return [...paidInvoiceRows, ...manualRows].sort((a, b) =>
      b.txDate.localeCompare(a.txDate)
    );
  }, [invoices, transactions]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentPeriod]);
    allUnifiedRows.forEach((r) => {
      if (r.txDate && r.txDate.length >= 7) set.add(r.txDate.slice(0, 7));
    });
    return Array.from(set).sort().reverse();
  }, [allUnifiedRows, currentPeriod]);

  const availableYears = useMemo(() => {
    const set = new Set<string>([currentYear]);
    allUnifiedRows.forEach((r) => {
      if (r.txDate && r.txDate.length >= 4) set.add(r.txDate.slice(0, 4));
    });
    return Array.from(set).sort().reverse();
  }, [allUnifiedRows, currentYear]);

  const periodRows = useMemo(() => {
    const prefix = periodMode === 'monthly' ? selectedMonth : selectedYear;
    return allUnifiedRows.filter((r) => r.txDate.startsWith(prefix));
  }, [allUnifiedRows, periodMode, selectedMonth, selectedYear]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return periodRows.filter((r) => {
      if (typeFilter !== 'all' && r.txType !== typeFilter) return false;
      if (sourceFilter !== 'all' && r.source !== sourceFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.description.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.personName.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
      );
    });
  }, [periodRows, typeFilter, sourceFilter, categoryFilter, search]);

  const summary = useMemo(() => {
    let billingInflow = 0;
    let manualInflow = 0;
    let totalOutflow = 0;
    let outflowCount = 0;

    const expenseByCat = new Map<string, number>();

    periodRows.forEach((r) => {
      if (r.txType === 'inflow') {
        if (r.source === 'auto_billing') billingInflow += r.amount;
        else manualInflow += r.amount;
      } else {
        totalOutflow += r.amount;
        outflowCount += 1;
        expenseByCat.set(r.category, (expenseByCat.get(r.category) || 0) + r.amount);
      }
    });

    const totalRevenue = billingInflow + manualInflow;
    const netCashflow = totalRevenue - totalOutflow;
    const expenseRatioPct =
      totalRevenue > 0 ? Math.round((totalOutflow / totalRevenue) * 100) : 0;
    const profitMarginPct =
      totalRevenue > 0 ? Math.round((netCashflow / totalRevenue) * 100) : 0;

    const categoryBreakdown = Array.from(expenseByCat.entries())
      .map(([name, total]) => ({
        name,
        total,
        pct: totalOutflow > 0 ? Math.round((total / totalOutflow) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    return {
      billingInflow,
      manualInflow,
      totalRevenue,
      totalOutflow,
      outflowCount,
      netCashflow,
      expenseRatioPct,
      profitMarginPct,
      categoryBreakdown,
    };
  }, [periodRows]);

  // 12-Month series for Annual Mode OR Active-Day bars for Monthly Mode
  const chartBuckets = useMemo(() => {
    if (periodMode === 'annual') {
      return MONTH_SHORT.map((label, idx) => {
        const monthKey = `${selectedYear}-${String(idx + 1).padStart(2, '0')}`;
        const rows = allUnifiedRows.filter((r) => r.txDate.startsWith(monthKey));
        const inflow = rows
          .filter((r) => r.txType === 'inflow')
          .reduce((s, r) => s + r.amount, 0);
        const outflow = rows
          .filter((r) => r.txType === 'outflow')
          .reduce((s, r) => s + r.amount, 0);
        return {
          key: monthKey,
          label,
          inflow,
          outflow,
          net: inflow - outflow,
        };
      });
    }

    // Monthly mode: group into 4 week buckets (Tgl 1-7, 8-14, 15-21, 22-31)
    const weekDefs = [
      { key: 'w1', label: 'Minggu 1 (1-7)', min: 1, max: 7 },
      { key: 'w2', label: 'Minggu 2 (8-14)', min: 8, max: 14 },
      { key: 'w3', label: 'Minggu 3 (15-21)', min: 15, max: 21 },
      { key: 'w4', label: 'Minggu 4 (22-31)', min: 22, max: 31 },
    ];
    return weekDefs.map((w) => {
      const rows = periodRows.filter((r) => {
        const day = Number(r.txDate.slice(8, 10)) || 1;
        return day >= w.min && day <= w.max;
      });
      const inflow = rows
        .filter((r) => r.txType === 'inflow')
        .reduce((s, r) => s + r.amount, 0);
      const outflow = rows
        .filter((r) => r.txType === 'outflow')
        .reduce((s, r) => s + r.amount, 0);
      return {
        key: w.key,
        label: w.label,
        inflow,
        outflow,
        net: inflow - outflow,
      };
    });
  }, [periodMode, selectedYear, allUnifiedRows, periodRows]);

  const maxChartVal = Math.max(
    500000,
    ...chartBuckets.map((b) => Math.max(b.inflow, b.outflow))
  );

  const periodTitle =
    periodMode === 'monthly'
      ? `Bulan ${formatPeriodLabel(selectedMonth)}`
      : `Tahun ${selectedYear}`;

  const allCategoryNamesInPeriod = useMemo(() => {
    const set = new Set<string>();
    periodRows.forEach((r) => set.add(r.category));
    return Array.from(set).sort();
  }, [periodRows]);

  function openNewTxModal(defaultType: CashTxType = 'outflow') {
    setEditingTx(null);
    setTxType(defaultType);
    setCategory(
      defaultType === 'outflow'
        ? outflowCategoryOptions[0]
        : inflowCategoryOptions[0]
    );
    setDescription('');
    setAmount(0);
    setTxDate(getTodayIso());
    setPaymentMethod('transfer');
    setPersonName('');
    setNotes('');
    setEvidenceDraft(null);
    setEvidenceAction('keep');
    setEvidenceError(null);
    setExistingEditEvidence(null);
    setLoadingEditEvidence(false);
    setShowTxModal(true);
  }

  async function loadEvidenceCached(evidenceId: string): Promise<TransactionEvidence | null> {
    if (evidenceCache[evidenceId]) return evidenceCache[evidenceId];
    const fetched = await onFetchEvidence(evidenceId);
    if (fetched) {
      setEvidenceCache((prev) => ({ ...prev, [evidenceId]: fetched }));
    }
    return fetched;
  }

  function openEditTxModal(tx: OperationalTransaction) {
    setEditingTx(tx);
    setTxType(tx.txType);
    setCategory(tx.category);
    setDescription(tx.description);
    setAmount(tx.amount);
    setTxDate(tx.txDate);
    setPaymentMethod(tx.paymentMethod);
    setPersonName(tx.personName || '');
    setNotes(tx.notes);
    setEvidenceDraft(null);
    setEvidenceAction('keep');
    setEvidenceError(null);
    setExistingEditEvidence(null);
    setShowTxModal(true);

    if (tx.evidenceId) {
      setLoadingEditEvidence(true);
      void loadEvidenceCached(tx.evidenceId)
        .then((ev) => {
          setExistingEditEvidence(ev);
        })
        .finally(() => {
          setLoadingEditEvidence(false);
        });
    } else {
      setLoadingEditEvidence(false);
    }
  }

  async function handleSelectEvidenceFile(file: File | undefined) {
    if (!file) return;
    setEvidenceError(null);
    setEvidenceUploading(true);
    try {
      const processed = await processEvidenceFile(file);
      setEvidenceDraft(processed);
      setEvidenceAction('replace');
    } catch (err) {
      setEvidenceError(
        err instanceof Error ? err.message : 'Gagal memproses file bukti struk/nota.'
      );
    } finally {
      setEvidenceUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleOpenEvidencePreview(row: UnifiedLedgerRow) {
    if (!row.evidenceId) return;
    setLoadingPreviewId(row.id);
    try {
      const ev = await loadEvidenceCached(row.evidenceId);
      if (!ev) {
        setNotice('File bukti struk/nota tidak ditemukan atau sudah dihapus.');
        return;
      }
      setPreviewTarget({ row, evidence: ev });
    } finally {
      setLoadingPreviewId(null);
    }
  }

  async function handleSaveTx(e: React.FormEvent) {
    e.preventDefault();
    const cleanDesc = description.trim();
    const cleanPerson = personName.trim();
    if (cleanDesc.length < 2) {
      setNotice('Deskripsi transaksi minimal 2 karakter.');
      return;
    }
    if (txType === 'outflow' && cleanPerson.length < 2) {
      setNotice(
        'Nama orang yang melakukan transaksi wajib diisi untuk Flow Uang Keluar (minimal 2 karakter).'
      );
      return;
    }
    setBusy(true);
    try {
      if (editingTx) {
        await onUpdateTransaction(editingTx, {
          txType,
          category,
          description: cleanDesc,
          amount,
          txDate,
          paymentMethod,
          personName: cleanPerson,
          notes,
          evidenceAction,
          evidence: evidenceDraft,
        });
        if (editingTx.evidenceId && (evidenceAction === 'replace' || evidenceAction === 'remove')) {
          setEvidenceCache((prev) => {
            const next = { ...prev };
            delete next[editingTx.evidenceId!];
            return next;
          });
        }
        setNotice(`Catatan "${cleanDesc}" berhasil diperbarui.`);
      } else {
        await onCreateTransaction({
          txType,
          category,
          description: cleanDesc,
          amount,
          txDate,
          paymentMethod,
          personName: cleanPerson,
          notes,
          evidence: evidenceDraft,
        });
        setNotice(
          `${txType === 'inflow' ? 'Flow uang masuk' : 'Flow uang keluar'} "${cleanDesc}" tersimpan.`
        );
      }
      setShowTxModal(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCustomCategory(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = newCatName.trim();
    if (cleanName.length < 2) {
      setNotice('Nama kategori minimal 2 karakter.');
      return;
    }
    setBusy(true);
    try {
      await onCreateCategory(cleanName, newCatType);
      if (showTxModal && txType === newCatType) {
        setCategory(cleanName);
      }
      setNewCatName('');
      setNotice(`Kategori "${cleanName}" ditambahkan.`);
    } finally {
      setBusy(false);
    }
  }

  function handleExportCsv() {
    const headers = [
      'Tanggal',
      'Sumber',
      'Jenis',
      'Kategori',
      'Pelaku Transaksi',
      'Deskripsi',
      'Metode Pembayaran',
      'Nominal (IDR)',
      'Catatan',
      'Bukti Struk / Nota',
    ];
    const escapeCell = (val: string | number) =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;

    const lines = [
      headers.map(escapeCell).join(','),
      ...filteredRows.map((r) =>
        [
          r.txDate,
          r.source === 'auto_billing' ? 'Auto-Billing Invoice' : 'Input Manual',
          r.txType === 'inflow' ? 'Uang Masuk' : 'Uang Keluar',
          r.category,
          r.personName || '-',
          r.description,
          r.paymentMethod.toUpperCase(),
          r.amount,
          r.notes,
          r.evidenceName || '-',
        ]
          .map(escapeCell)
          .join(',')
      ),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `keuangan-operasional-${
      periodMode === 'monthly' ? selectedMonth : selectedYear
    }.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice(`File CSV laporan ${periodTitle} berhasil diunduh.`);
  }

  return (
    <div className="space-y-6">
      {/* Period Selector & Top Actions */}
      <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800">
            <button
              type="button"
              onClick={() => setPeriodMode('monthly')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                periodMode === 'monthly'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Periode Bulanan
            </button>
            <button
              type="button"
              onClick={() => setPeriodMode('annual')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                periodMode === 'annual'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Periode Tahunan
            </button>
          </div>

          {periodMode === 'monthly' ? (
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {formatPeriodLabel(m)} ({m})
                </option>
              ))}
            </select>
          ) : (
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  Tahun {y}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowCatModal(true)}
              className="px-3 py-2 rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5 text-cyan-400" />
              <span>Kategori</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-cyan-400" />
            <span>Ekspor CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPdfReport(true)}
            className="px-3 py-2 rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-cyan-400" />
            <span>Cetak / PDF</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => openNewTxModal('outflow')}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Catat Transaksi</span>
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="px-4 py-3 rounded-lg bg-cyan-950/40 border border-cyan-500/40 text-xs text-cyan-200 flex items-center justify-between gap-3 no-print">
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

      {transactions.length === 0 && isAdmin && (
        <div className="p-5 rounded-xl bg-[#0F1623] border border-cyan-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
          <div>
            <p className="text-sm font-semibold text-white">
              Belum Ada Catatan Pengeluaran / Pemasukan Operasional Manual
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Saat ini buku kas hanya menampilkan revenue otomatis dari tagihan pelanggan
              yang lunas. Muat contoh transaksi operasional ISP (bandwidth, listrik POP,
              teknisi, kabel) atau mulai catat manual.
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              setSeedingOps(true);
              try {
                await onSeedOperationalSample();
                setNotice('Contoh transaksi operasional ISP berhasil dimuat.');
              } finally {
                setSeedingOps(false);
              }
            }}
            disabled={seedingOps}
            className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="w-4 h-4" />
            <span>{seedingOps ? 'Memuat...' : 'Muat Contoh Catatan Operasional'}</span>
          </button>
        </div>
      )}

      {/* 4 KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 no-print">
        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Revenue ({periodTitle})</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-mono font-semibold text-emerald-400 tabular-nums">
            {formatIdr(summary.totalRevenue)}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono tabular-nums">
            Billing: {formatCompactIdr(summary.billingInflow)} · Manual:{' '}
            {formatCompactIdr(summary.manualInflow)}
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Flow Uang Keluar ({periodTitle})</span>
            <ArrowUpRight className="w-4 h-4 text-red-400" />
          </div>
          <p className="mt-2 text-2xl font-mono font-semibold text-red-400 tabular-nums">
            {formatIdr(summary.totalOutflow)}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono tabular-nums">
            {summary.outflowCount} transaksi · {summary.categoryBreakdown.length} pos biaya
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Kas Bersih / Profit Operasional</span>
            <Wallet className="w-4 h-4 text-cyan-400" />
          </div>
          <p
            className={`mt-2 text-2xl font-mono font-semibold tabular-nums ${
              summary.netCashflow >= 0 ? 'text-cyan-400' : 'text-red-400'
            }`}
          >
            {formatIdr(summary.netCashflow)}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono tabular-nums">
            Margin operasional: {summary.profitMarginPct}%
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Rasio Beban terhadap Revenue</span>
            <TrendingUp className="w-4 h-4 text-amber-400" />
          </div>
          <p className="mt-2 text-2xl font-mono font-semibold text-white tabular-nums">
            {summary.expenseRatioPct}%
          </p>
          <p className="mt-1.5 text-xs text-slate-400 truncate">
            Pos terbesar: {summary.categoryBreakdown[0]?.name || 'Belum ada pengeluaran'}
          </p>
        </div>
      </div>

      {/* Charts & Category Allocation Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch no-print">
        {/* Cashflow Chart (Annual 12 Months OR Monthly Weekly Breakdown) */}
        <div className="xl:col-span-7 p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-display font-semibold text-white">
                {periodMode === 'annual'
                  ? `Arus Kas Tahunan ${selectedYear} (Uang Masuk vs Uang Keluar)`
                  : `Distribusi Arus Kas ${formatPeriodLabel(selectedMonth)}`}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {periodMode === 'annual'
                  ? 'Klik salah satu bulan untuk membuka rincian bulanan.'
                  : 'Perbandingan flow uang masuk dan keluar per minggu.'}
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-400 inline-block" />
                Uang Masuk
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-red-400 inline-block" />
                Uang Keluar
              </span>
            </div>
          </div>

          <div
            className={`grid ${
              periodMode === 'annual' ? 'grid-cols-6 sm:grid-cols-12' : 'grid-cols-4'
            } gap-2 items-end h-56 pt-4 pb-2 border-b border-slate-800`}
          >
            {chartBuckets.map((b) => {
              const inH = Math.round((b.inflow / maxChartVal) * 145);
              const outH = Math.round((b.outflow / maxChartVal) * 145);
              const clickable = periodMode === 'annual';
              return (
                <button
                  key={b.key}
                  type="button"
                  disabled={!clickable}
                  onClick={() => {
                    if (clickable) {
                      setSelectedMonth(b.key);
                      setPeriodMode('monthly');
                    }
                  }}
                  title={`${b.label}: Masuk ${formatIdr(b.inflow)} · Keluar ${formatIdr(
                    b.outflow
                  )}`}
                  className={`flex flex-col items-center justify-end h-full rounded-lg p-1 transition-colors ${
                    clickable ? 'cursor-pointer hover:bg-[#151E2E]' : 'cursor-default'
                  }`}
                >
                  <span className="text-[10px] font-mono text-slate-400 mb-1 tabular-nums truncate max-w-full">
                    {b.net !== 0 ? formatCompactIdr(b.net) : '-'}
                  </span>
                  <div className="flex items-end gap-1">
                    <div
                      style={{ height: `${b.inflow > 0 ? Math.max(4, inH) : 2}px` }}
                      className={`w-2.5 sm:w-3 rounded-t ${
                        b.inflow > 0 ? 'bg-emerald-400/90' : 'bg-slate-800'
                      }`}
                    />
                    <div
                      style={{ height: `${b.outflow > 0 ? Math.max(4, outH) : 2}px` }}
                      className={`w-2.5 sm:w-3 rounded-t ${
                        b.outflow > 0 ? 'bg-red-400/85' : 'bg-slate-800'
                      }`}
                    />
                  </div>
                  <span className="mt-2 text-[10px] font-mono text-slate-400 text-center">
                    {b.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Expense Breakdown by ISP Usage Category */}
        <div className="xl:col-span-5 p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-display font-semibold text-white">
                Penggunaan Flow Uang Keluar
              </h2>
              {categoryFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className="text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer"
                >
                  Reset Filter
                </button>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Klik pos penggunaan untuk memfilter rincian transaksi di bawah.
            </p>

            <div className="mt-4 space-y-3">
              {summary.categoryBreakdown.map((cat) => {
                const isSelected = categoryFilter === cat.name;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() =>
                      setCategoryFilter((prev) =>
                        prev === cat.name ? 'all' : cat.name
                      )
                    }
                    className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-cyan-950/35 border-cyan-500/50'
                        : 'bg-[#070B12] border-slate-800/80 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-200 truncate">
                        {cat.name}
                      </span>
                      <span className="font-mono text-slate-100 shrink-0 tabular-nums">
                        {formatIdr(cat.total)} ({cat.pct}%)
                      </span>
                    </div>
                    <div className="mt-2 w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-red-400"
                        style={{ width: `${cat.pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}

              {summary.categoryBreakdown.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-500">
                  Belum ada pengeluaran operasional pada periode {periodTitle}.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Unified Cash Ledger Table */}
      <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden no-print">
        <div className="p-4 border-b border-slate-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari deskripsi, kategori, nama..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800">
              {(
                [
                  { id: 'all', label: 'Semua' },
                  { id: 'inflow', label: 'Uang Masuk' },
                  { id: 'outflow', label: 'Uang Keluar' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTypeFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                    typeFilter === tab.id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="all">Semua Kategori</option>
              {allCategoryNamesInPeriod.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <select
              value={sourceFilter}
              onChange={(e) =>
                setSourceFilter(e.target.value as 'all' | 'auto_billing' | 'manual')
              }
              className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="all">Semua Sumber</option>
              <option value="auto_billing">Sinkron Billing Lunas</option>
              <option value="manual">Catatan Manual</option>
            </select>
          </div>

          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {filteredRows.length} baris transaksi
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                <th className="py-3 px-4 font-medium">Tanggal</th>
                <th className="py-3 px-4 font-medium">Jenis &amp; Kategori Penggunaan</th>
                <th className="py-3 px-4 font-medium">Deskripsi &amp; Catatan</th>
                <th className="py-3 px-4 font-medium">Sumber / Metode</th>
                <th className="py-3 px-4 font-medium">Bukti Nota</th>
                <th className="py-3 px-4 font-medium text-right">Nominal</th>
                <th className="py-3 px-4 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80 text-sm">
              {filteredRows.map((row) => (
                <tr key={row.id} className="hover:bg-[#151E2E]/60 transition-colors">
                  <td className="py-3 px-4 font-mono text-xs text-slate-300 whitespace-nowrap">
                    {formatDateId(row.txDate)}
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`text-xs font-semibold ${
                        row.txType === 'inflow' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {row.txType === 'inflow' ? 'Uang Masuk' : 'Uang Keluar'}
                    </span>
                    <p className="text-xs text-slate-200 mt-0.5">{row.category}</p>
                  </td>
                  <td className="py-3 px-4 max-w-md">
                    <p className="text-sm text-slate-100">{row.description}</p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 mt-0.5">
                      {row.personName && (
                        <span className="text-cyan-300/90 font-medium">
                          Oleh: {row.personName}
                        </span>
                      )}
                      {row.personName && row.notes && (
                        <span className="text-slate-600">·</span>
                      )}
                      {row.notes && <span className="truncate">{row.notes}</span>}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs whitespace-nowrap">
                    <span
                      className={
                        row.source === 'auto_billing'
                          ? 'text-cyan-400 font-medium'
                          : 'text-slate-300'
                      }
                    >
                      {row.source === 'auto_billing' ? 'Auto-Billing' : 'Manual'}
                    </span>
                    <p className="text-slate-500 font-mono uppercase mt-0.5">
                      {row.paymentMethod}
                    </p>
                  </td>
                  <td className="py-3 px-4 text-xs whitespace-nowrap">
                    {row.source === 'manual' && row.rawManual ? (
                      row.evidenceId ? (
                        <button
                          type="button"
                          onClick={() => void handleOpenEvidencePreview(row)}
                          disabled={loadingPreviewId === row.id}
                          title={row.evidenceName || 'Lihat Bukti Struk / Nota'}
                          className="px-2.5 py-1 rounded-md bg-cyan-500/10 border border-cyan-500/35 hover:border-cyan-400 text-cyan-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Paperclip className="w-3.5 h-3.5" />
                          <span>
                            {loadingPreviewId === row.id ? 'Memuat...' : 'Lihat Struk'}
                          </span>
                        </button>
                      ) : isAdmin ? (
                        <button
                          type="button"
                          onClick={() => openEditTxModal(row.rawManual!)}
                          className="px-2 py-1 rounded-md border border-dashed border-slate-700 hover:border-slate-500 text-slate-400 hover:text-slate-200 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Upload className="w-3 h-3" />
                          <span>+ Struk</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-500">Tanpa Struk</span>
                      )
                    ) : (
                      <span className="text-[11px] text-slate-500">Invoice Billing</span>
                    )}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                      row.txType === 'inflow' ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {row.txType === 'inflow' ? '+' : '-'} {formatIdr(row.amount)}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {row.source === 'manual' && row.rawManual ? (
                      isAdmin ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditTxModal(row.rawManual!)}
                            title="Edit Catatan"
                            className="p-1.5 rounded-md border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-300 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteTransaction(row.rawManual!);
                            }}
                            title="Hapus Catatan"
                            className="p-1.5 rounded-md border border-slate-700 hover:border-red-500 text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500">Tercatat</span>
                      )
                    ) : (
                      <span className="text-[11px] text-slate-500">Sinkron Invoice</span>
                    )}
                  </td>
                </tr>
              ))}
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                    Tidak ada transaksi keuangan operasional pada periode dan filter ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Transaction Modal */}
      {showTxModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleSaveTx}
            className="w-full max-w-lg rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                {editingTx
                  ? 'Edit Catatan Keuangan Operasional'
                  : 'Catat Arus Kas Operasional'}
              </h3>
              <button
                type="button"
                onClick={() => setShowTxModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-[#070B12] border border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => {
                  setTxType('outflow');
                  setCategory(outflowCategoryOptions[0]);
                }}
                className={`py-2 rounded-md font-semibold cursor-pointer ${
                  txType === 'outflow'
                    ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Flow Uang Keluar (Biaya)
              </button>
              <button
                type="button"
                onClick={() => {
                  setTxType('inflow');
                  setCategory(inflowCategoryOptions[0]);
                }}
                className={`py-2 rounded-md font-semibold cursor-pointer ${
                  txType === 'inflow'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Flow Uang Masuk (Non-Tagihan)
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label>
                <span className="text-slate-300">Tanggal Transaksi</span>
                <input
                  type="date"
                  required
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label>
                <span className="text-slate-300">Metode Pembayaran</span>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                >
                  <option value="transfer">Transfer Bank</option>
                  <option value="cash">Tunai / Kas</option>
                  <option value="qris">QRIS</option>
                </select>
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Kategori Penggunaan</span>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                >
                  {Array.from(
                    new Set([
                      ...(txType === 'outflow'
                        ? outflowCategoryOptions
                        : inflowCategoryOptions),
                      ...(category ? [category] : []),
                    ])
                  ).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Deskripsi Penggunaan / Sumber</span>
                <input
                  required
                  minLength={2}
                  maxLength={240}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={
                    txType === 'outflow'
                      ? 'misal: Pembelian Kabel Dropcore 1000m + ODP 8 Port'
                      : 'misal: Biaya Pasang Baru ODP Blok C'
                  }
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">
                  Nama Orang yang Transaksi{' '}
                  {txType === 'outflow' ? (
                    <span className="text-red-400 font-semibold">* (Wajib untuk Uang Keluar)</span>
                  ) : (
                    <span className="text-slate-500">(Opsional)</span>
                  )}
                </span>
                <input
                  required={txType === 'outflow'}
                  minLength={txType === 'outflow' ? 2 : undefined}
                  maxLength={100}
                  value={personName}
                  onChange={(e) => setPersonName(e.target.value)}
                  placeholder={
                    txType === 'outflow'
                      ? 'misal: Dimas Teknisi / Putera Pratama'
                      : 'misal: Nama penyetor atau pelanggan'
                  }
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Nominal (IDR)</span>
                <input
                  type="number"
                  min={0}
                  required
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono text-sm"
                />
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Catatan Tambahan (Opsional)</span>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="No. kwitansi, nama vendor, atau rincian penggunaan..."
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>

              {/* Evidence Struk / Nota Upload Section */}
              <div className="sm:col-span-2 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300">
                    Evidence Struk / Nota Pembayaran (Opsional)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    JPG, PNG, WebP, atau PDF (maks. 550 KB)
                  </span>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(e) => {
                    void handleSelectEvidenceFile(e.target.files?.[0]);
                  }}
                  className="hidden"
                />

                {loadingEditEvidence && (
                  <div className="p-3 rounded-lg bg-[#070B12] border border-slate-800 text-slate-400 text-xs">
                    Memuat bukti struk/nota tersimpan...
                  </div>
                )}

                {/* Show active draft OR saved existing evidence (if not marked removed) */}
                {!loadingEditEvidence &&
                  (evidenceDraft || (evidenceAction === 'keep' && editingTx?.evidenceId)) && (() => {
                    const activePreview = evidenceDraft || existingEditEvidence;
                    const displayName =
                      evidenceDraft?.fileName ||
                      existingEditEvidence?.fileName ||
                      editingTx?.evidenceName ||
                      'Bukti Struk / Nota';
                    const displaySize = activePreview?.sizeBytes;
                    const isPdf = activePreview?.mimeType === 'application/pdf';

                    return (
                      <div className="p-3 rounded-lg bg-[#070B12] border border-slate-700 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {activePreview && !isPdf ? (
                            <img
                              src={activePreview.dataUrl}
                              alt={displayName}
                              className="w-12 h-12 rounded-md object-cover border border-slate-700 shrink-0 bg-slate-900"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-md bg-cyan-950/40 border border-cyan-500/35 flex items-center justify-center text-cyan-400 shrink-0">
                              <FileText className="w-5 h-5" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-100 truncate">
                              {displayName}
                            </p>
                            <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                              {evidenceDraft
                                ? `Siap disimpan (${formatFileSize(displaySize || 0)})`
                                : displaySize
                                ? `Tersimpan (${formatFileSize(displaySize)})`
                                : 'Tersimpan di database'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {activePreview && editingTx && (
                            <button
                              type="button"
                              onClick={() => {
                                setPreviewTarget({
                                  row: {
                                    id: editingTx.id,
                                    source: 'manual',
                                    txType,
                                    category,
                                    description: description || editingTx.description,
                                    amount,
                                    txDate,
                                    paymentMethod,
                                    personName,
                                    notes,
                                    evidenceId: editingTx.evidenceId,
                                    evidenceName: displayName,
                                    rawManual: editingTx,
                                  },
                                  evidence: {
                                    id: editingTx.evidenceId || 'draft',
                                    transactionId: editingTx.id,
                                    ownerId: editingTx.ownerId,
                                    fileName: displayName,
                                    mimeType: activePreview.mimeType,
                                    sizeBytes: activePreview.sizeBytes,
                                    dataUrl: activePreview.dataUrl,
                                  },
                                });
                              }}
                              title="Pratinjau Penuh"
                              className="p-1.5 rounded-md border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-300 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:border-cyan-500 text-[11px] text-slate-200 cursor-pointer"
                          >
                            Ganti
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEvidenceDraft(null);
                              setExistingEditEvidence(null);
                              setEvidenceAction(editingTx?.evidenceId ? 'remove' : 'keep');
                            }}
                            title="Hapus Bukti"
                            className="p-1.5 rounded-md border border-slate-700 hover:border-red-500 text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                {!loadingEditEvidence &&
                  !evidenceDraft &&
                  (evidenceAction === 'remove' || !editingTx?.evidenceId) && (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={() => setDragActive(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        void handleSelectEvidenceFile(e.dataTransfer.files?.[0]);
                      }}
                      onClick={() => fileInputRef.current?.click()}
                      className={`p-4 rounded-lg border border-dashed transition-colors cursor-pointer flex items-center justify-center gap-3 text-center ${
                        dragActive
                          ? 'bg-cyan-950/30 border-cyan-400 text-cyan-200'
                          : 'bg-[#070B12] border-slate-700 hover:border-cyan-500/70 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Upload className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span className="text-xs">
                        {evidenceUploading
                          ? 'Mengompresi & memproses file bukti...'
                          : 'Klik untuk unggah foto struk / nota, atau seret file ke sini'}
                      </span>
                    </div>
                  )}

                {evidenceError && (
                  <p className="text-[11px] text-red-400">{evidenceError}</p>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowTxModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy || evidenceUploading}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                {busy ? 'Menyimpan...' : 'Simpan Transaksi'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manage Custom Categories Modal */}
      {showCatModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 no-print">
          <div className="w-full max-w-lg rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                Kelola Kategori Operasional ISP
              </h3>
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleAddCustomCategory}
              className="p-4 rounded-lg bg-[#070B12] border border-slate-800 space-y-3 text-xs"
            >
              <p className="font-semibold text-slate-200">Tambah Kategori Kustom Baru</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <select
                  value={newCatType}
                  onChange={(e) => setNewCatType(e.target.value as CashTxType)}
                  className="px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                >
                  <option value="outflow">Uang Keluar</option>
                  <option value="inflow">Uang Masuk</option>
                </select>
                <input
                  required
                  minLength={2}
                  maxLength={60}
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Nama kategori kustom..."
                  className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
                >
                  Tambah Kategori
                </button>
              </div>
            </form>

            <div className="space-y-3 text-xs">
              <div>
                <p className="font-semibold text-slate-300 mb-2">Kategori Kustom Anda</p>
                <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg bg-[#070B12]">
                  {categories.map((cat) => (
                    <div
                      key={cat.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div>
                        <span className="text-slate-100 font-medium">{cat.name}</span>
                        <span className="text-slate-500 mx-2">·</span>
                        <span
                          className={
                            cat.txType === 'inflow' ? 'text-emerald-400' : 'text-red-400'
                          }
                        >
                          {cat.txType === 'inflow' ? 'Uang Masuk' : 'Uang Keluar'}
                        </span>
                      </div>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => onDeleteCategory(cat.id)}
                          className="text-slate-400 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {categories.length === 0 && (
                    <p className="p-3 text-slate-500">
                      Belum ada kategori kustom ditambahkan.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <p className="font-semibold text-slate-400 mb-1.5">
                  Kategori Bawaan RT/RW Net
                </p>
                <p className="text-slate-500 leading-relaxed">
                  {DEFAULT_OUTFLOW_CATEGORIES.join(' · ')}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Printable PDF Operational Finance Report Modal */}
      {showPdfReport && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-3xl bg-white text-slate-900 rounded-xl overflow-hidden shadow-2xl print-only-sheet my-auto">
            <div className="p-8 space-y-6">
              <div className="flex items-start justify-between border-b border-slate-200 pb-5">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    {config?.ispName || 'NetPulse RT/RW Net'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    {config?.ispAddress || 'Laporan Keuangan Operasional'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">
                    Laporan Keuangan Operasional
                  </p>
                  <p className="text-base font-bold text-slate-900 mt-0.5">
                    {periodTitle}
                  </p>
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    Dicetak: {formatDateId(getTodayIso())}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4 text-xs border border-slate-200 rounded-lg p-4 bg-slate-50">
                <div>
                  <p className="text-slate-500">Total Revenue (Uang Masuk)</p>
                  <p className="text-base font-mono font-bold text-emerald-700 mt-1">
                    {formatIdr(summary.totalRevenue)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Total Flow Uang Keluar</p>
                  <p className="text-base font-mono font-bold text-red-700 mt-1">
                    {formatIdr(summary.totalOutflow)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Kas Bersih / Profit</p>
                  <p className="text-base font-mono font-bold text-slate-900 mt-1">
                    {formatIdr(summary.netCashflow)}
                  </p>
                </div>
              </div>

              {summary.categoryBreakdown.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Rekapitulasi Penggunaan Uang Keluar
                  </h3>
                  <table className="w-full text-left border-collapse border border-slate-200 text-xs">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700">
                        <th className="py-2 px-3 border-b border-slate-200">Kategori</th>
                        <th className="py-2 px-3 border-b border-slate-200 text-right">
                          Porsi
                        </th>
                        <th className="py-2 px-3 border-b border-slate-200 text-right">
                          Total Keluar
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.categoryBreakdown.map((c) => (
                        <tr key={c.name} className="border-b border-slate-100">
                          <td className="py-2 px-3 text-slate-800">{c.name}</td>
                          <td className="py-2 px-3 text-right font-mono text-slate-600">
                            {c.pct}%
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-semibold text-slate-900">
                            {formatIdr(c.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Rincian Transaksi ({filteredRows.length})
                </h3>
                <table className="w-full text-left border-collapse border border-slate-200 text-[11px]">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700">
                      <th className="py-2 px-2.5 border-b border-slate-200">Tanggal</th>
                      <th className="py-2 px-2.5 border-b border-slate-200">Kategori</th>
                      <th className="py-2 px-2.5 border-b border-slate-200">Pelaku Transaksi</th>
                      <th className="py-2 px-2.5 border-b border-slate-200">Deskripsi</th>
                      <th className="py-2 px-2.5 border-b border-slate-200 text-right">
                        Masuk / Keluar
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((r) => (
                      <tr key={r.id} className="border-b border-slate-100">
                        <td className="py-1.5 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {r.txDate}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-700">{r.category}</td>
                        <td className="py-1.5 px-2.5 text-slate-700">{r.personName || '-'}</td>
                        <td className="py-1.5 px-2.5 text-slate-900">{r.description}</td>
                        <td
                          className={`py-1.5 px-2.5 text-right font-mono font-semibold whitespace-nowrap ${
                            r.txType === 'inflow' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {r.txType === 'inflow' ? '+' : '-'} {formatIdr(r.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-8 py-4 bg-slate-100 border-t border-slate-200 flex items-center justify-end gap-3 no-print">
              <button
                type="button"
                onClick={() => setShowPdfReport(false)}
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

      {/* Evidence Struk / Nota Preview Lightbox Modal */}
      {previewTarget && (
        <div className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-xl bg-[#0F1623] border border-slate-700 overflow-hidden shadow-2xl print-only-sheet my-auto">
            <div className="px-6 py-4 border-b border-slate-800 print:border-slate-200 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs font-mono text-cyan-400 print:text-slate-700">
                  {previewTarget.row.txType === 'inflow' ? 'BUKTI UANG MASUK' : 'BUKTI UANG KELUAR'}{' '}
                  · {formatDateId(previewTarget.row.txDate)}
                </p>
                <h3 className="text-base font-display font-semibold text-white print:text-slate-900 truncate mt-0.5">
                  {previewTarget.row.description}
                </h3>
                <p className="text-xs text-slate-400 print:text-slate-600 mt-0.5">
                  {previewTarget.row.category} ·{' '}
                  <span className="font-mono text-slate-200 print:text-slate-900">
                    {formatIdr(previewTarget.row.amount)}
                  </span>{' '}
                  ({previewTarget.row.paymentMethod.toUpperCase()})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer no-print"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 bg-[#070B12] print:bg-white flex flex-col items-center justify-center">
              {previewTarget.evidence.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewTarget.evidence.fileName}
                  src={previewTarget.evidence.dataUrl}
                  className="w-full h-[65vh] rounded-lg border border-slate-800 bg-white"
                />
              ) : (
                <img
                  src={previewTarget.evidence.dataUrl}
                  alt={previewTarget.evidence.fileName}
                  className="max-h-[65vh] w-auto max-w-full rounded-lg border border-slate-800 print:border-slate-300 object-contain bg-white"
                />
              )}
              <div className="mt-3 w-full flex items-center justify-between text-xs text-slate-400 print:text-slate-600">
                <span className="truncate">{previewTarget.evidence.fileName}</span>
                <span className="font-mono shrink-0">
                  {formatFileSize(previewTarget.evidence.sizeBytes)}
                </span>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-800 flex flex-wrap items-center justify-end gap-2.5 no-print">
              <a
                href={previewTarget.evidence.dataUrl}
                download={previewTarget.evidence.fileName}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-cyan-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                <span>Unduh File</span>
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-2 rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-cyan-400" />
                <span>Cetak Struk</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewTarget(null)}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
