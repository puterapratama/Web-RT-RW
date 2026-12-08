import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Database,
  Download,
  Edit3,
  FileCheck2,
  FileDown,
  FileText,
  Package,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { formatFileSize, processEvidenceFile } from '../lib/evidenceUtils';
import {
  formatDateId,
  formatPeriodLabel,
  getCurrentPeriod,
  getTodayIso,
} from '../lib/formatters';
import { exportInventoryPdfReport } from '../lib/inventoryPdf';
import { INVENTORY_CATEGORIES, INVENTORY_UNITS } from '../lib/ispService';
import type {
  IntegrationConfig,
  InventoryDocKind,
  InventoryEvidence,
  InventoryItem,
  InventoryMovement,
  InventoryOwnership,
  TransactionEvidenceInput,
} from '../lib/ispTypes';

interface InventoryViewProps {
  items: InventoryItem[];
  movements: InventoryMovement[];
  config: IntegrationConfig | null;
  isAdmin: boolean;
  operatorEmail: string;
  onCreateItem: (payload: {
    sku: string;
    name: string;
    category: string;
    unit: string;
    minStock: number;
    location: string;
    ownershipType: InventoryOwnership;
    partnerCompany: string;
  }) => Promise<string>;
  onUpdateItem: (
    itemId: string,
    payload: {
      sku: string;
      name: string;
      category: string;
      unit: string;
      minStock: number;
      location: string;
      ownershipType: InventoryOwnership;
      partnerCompany: string;
    }
  ) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onRecordInbound: (
    item: InventoryItem,
    payload: {
      quantity: number;
      movementDate: string;
      referenceNumber: string;
      supplierOrDestination: string;
      notes: string;
      suratJalanEvidence: TransactionEvidenceInput;
      strukEvidence: TransactionEvidenceInput;
    }
  ) => Promise<string>;
  onRecordOutbound: (
    item: InventoryItem,
    payload: {
      quantity: number;
      movementDate: string;
      supplierOrDestination: string;
      issuedBy: string;
      takenBy: string;
      notes: string;
    }
  ) => Promise<InventoryMovement>;
  onFetchEvidence: (evidenceId: string) => Promise<InventoryEvidence | null>;
  onSeedSampleInventory: () => Promise<void>;
}

type InventoryTab = 'stock' | 'history' | 'reports';
type ReportMode = 'daily' | 'monthly' | 'annual';

function resolveItemOwnership(item: InventoryItem): InventoryOwnership {
  return item.ownershipType === 'consignment' ? 'consignment' : 'own';
}

export function InventoryView({
  items,
  movements,
  config,
  isAdmin,
  operatorEmail,
  onCreateItem,
  onUpdateItem,
  onDeleteItem,
  onRecordInbound,
  onRecordOutbound,
  onFetchEvidence,
  onSeedSampleInventory,
}: InventoryViewProps) {
  const todayIso = getTodayIso();
  const currentPeriod = getCurrentPeriod();
  const currentYear = currentPeriod.slice(0, 4);

  const [ownershipScope, setOwnershipScope] = useState<InventoryOwnership>('own');
  const [partnerFilter, setPartnerFilter] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<InventoryTab>('stock');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [movementFilter, setMovementFilter] = useState<'all' | 'in' | 'out'>('all');

  // Report controls
  const [reportMode, setReportMode] = useState<ReportMode>('monthly');
  const [reportDate, setReportDate] = useState<string>(todayIso);
  const [reportMonth, setReportMonth] = useState<string>(currentPeriod);
  const [reportYear, setReportYear] = useState<string>(currentYear);
  const [reportTypeFilter, setReportTypeFilter] = useState<'all' | 'in' | 'out'>('all');
  const [showPdfReportModal, setShowPdfReportModal] = useState(false);

  // Feedback & busy state
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Master Item Modal
  const [showItemModal, setShowItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [itemSku, setItemSku] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemCategory, setItemCategory] = useState<string>(INVENTORY_CATEGORIES[0]);
  const [itemUnit, setItemUnit] = useState<string>(INVENTORY_UNITS[0]);
  const [itemMinStock, setItemMinStock] = useState(2);
  const [itemLocation, setItemLocation] = useState('Gudang Utama');
  const [itemOwnershipType, setItemOwnershipType] = useState<InventoryOwnership>('own');
  const [itemPartnerCompany, setItemPartnerCompany] = useState('');

  // Inbound Modal (Barang Masuk — wajib Surat Jalan & Struk Pembelian)
  const [showInboundModal, setShowInboundModal] = useState(false);
  const [inItemId, setInItemId] = useState('');
  const [inQty, setInQty] = useState<number>(1);
  const [inDate, setInDate] = useState(todayIso);
  const [inRefNumber, setInRefNumber] = useState('');
  const [inSupplier, setInSupplier] = useState('');
  const [inNotes, setInNotes] = useState('');
  const [sjDraft, setSjDraft] = useState<TransactionEvidenceInput | null>(null);
  const [strukDraft, setStrukDraft] = useState<TransactionEvidenceInput | null>(null);
  const [sjLoading, setSjLoading] = useState(false);
  const [strukLoading, setStrukLoading] = useState(false);
  const [inboundFileError, setInboundFileError] = useState<string | null>(null);
  const sjInputRef = useRef<HTMLInputElement | null>(null);
  const strukInputRef = useRef<HTMLInputElement | null>(null);

  // Outbound Modal (Barang Keluar — otomatis Surat DO)
  const [showOutboundModal, setShowOutboundModal] = useState(false);
  const [outItemId, setOutItemId] = useState('');
  const [outQty, setOutQty] = useState<number>(1);
  const [outDate, setOutDate] = useState(todayIso);
  const [outIssuedBy, setOutIssuedBy] = useState('');
  const [outTakenBy, setOutTakenBy] = useState('');
  const [outDestination, setOutDestination] = useState('');
  const [outNotes, setOutNotes] = useState('');

  // DO Preview Modal & Evidence Lightbox Modal
  const [activeDoMovement, setActiveDoMovement] = useState<InventoryMovement | null>(null);
  const [evidenceCache, setEvidenceCache] = useState<Record<string, InventoryEvidence>>({});
  const [loadingEvidenceKey, setLoadingEvidenceKey] = useState<string | null>(null);
  const [previewEvidence, setPreviewEvidence] = useState<{
    movement: InventoryMovement;
    docKind: InventoryDocKind;
    evidence: InventoryEvidence;
  } | null>(null);

  // Strictly partitioned inventory: Own vs Consignment (PT Mitra)
  const itemLookup = useMemo(() => {
    const map = new Map<string, InventoryItem>();
    items.forEach((it) => map.set(it.id, it));
    return map;
  }, [items]);

  const ownItemsCount = useMemo(
    () => items.filter((it) => resolveItemOwnership(it) === 'own').length,
    [items]
  );
  const consignmentItemsCount = useMemo(
    () => items.filter((it) => resolveItemOwnership(it) === 'consignment').length,
    [items]
  );

  const availablePartners = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      if (resolveItemOwnership(it) === 'consignment' && it.partnerCompany?.trim()) {
        set.add(it.partnerCompany.trim());
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const scopedItems = useMemo(() => {
    return items.filter((it) => {
      if (resolveItemOwnership(it) !== ownershipScope) return false;
      if (ownershipScope === 'consignment' && partnerFilter !== 'all') {
        return (it.partnerCompany || '').trim() === partnerFilter;
      }
      return true;
    });
  }, [items, ownershipScope, partnerFilter]);

  const scopedMovements = useMemo(() => {
    return movements.filter((m) => {
      const linked = itemLookup.get(m.itemId);
      const mOwner: InventoryOwnership =
        m.ownershipType === 'consignment' || (linked && resolveItemOwnership(linked) === 'consignment')
          ? 'consignment'
          : 'own';
      if (mOwner !== ownershipScope) return false;
      if (ownershipScope === 'consignment' && partnerFilter !== 'all') {
        const partner = (m.partnerCompany || linked?.partnerCompany || '').trim();
        return partner === partnerFilter;
      }
      return true;
    });
  }, [movements, itemLookup, ownershipScope, partnerFilter]);

  // KPIs strictly scoped to active ownership category
  const totalSkuCount = scopedItems.length;
  const totalStockUnits = useMemo(
    () => scopedItems.reduce((sum, item) => sum + (item.currentStock || 0), 0),
    [scopedItems]
  );
  const lowStockItems = useMemo(
    () => scopedItems.filter((item) => item.currentStock <= item.minStock),
    [scopedItems]
  );
  const monthMovements = useMemo(
    () => scopedMovements.filter((m) => m.movementDate.startsWith(currentPeriod)),
    [scopedMovements, currentPeriod]
  );
  const monthInQty = useMemo(
    () =>
      monthMovements
        .filter((m) => m.movementType === 'in')
        .reduce((s, m) => s + m.quantity, 0),
    [monthMovements]
  );
  const monthOutQty = useMemo(
    () =>
      monthMovements
        .filter((m) => m.movementType === 'out')
        .reduce((s, m) => s + m.quantity, 0),
    [monthMovements]
  );

  // Filtered items for stock table
  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedItems.filter((it) => {
      if (categoryFilter !== 'all' && it.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.sku.toLowerCase().includes(q) ||
        it.location.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        (it.partnerCompany || '').toLowerCase().includes(q)
      );
    });
  }, [scopedItems, search, categoryFilter]);

  // Filtered movements for history tab
  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedMovements.filter((m) => {
      if (movementFilter !== 'all' && m.movementType !== movementFilter) return false;
      if (!q) return true;
      return (
        m.itemName.toLowerCase().includes(q) ||
        m.itemSku.toLowerCase().includes(q) ||
        m.referenceNumber.toLowerCase().includes(q) ||
        m.supplierOrDestination.toLowerCase().includes(q) ||
        m.issuedBy.toLowerCase().includes(q) ||
        m.takenBy.toLowerCase().includes(q) ||
        (m.partnerCompany || '').toLowerCase().includes(q) ||
        m.notes.toLowerCase().includes(q)
      );
    });
  }, [scopedMovements, movementFilter, search]);

  // Available months & years for reports
  const availableReportMonths = useMemo(() => {
    const set = new Set<string>([currentPeriod]);
    scopedMovements.forEach((m) => {
      if (m.movementDate && m.movementDate.length >= 7) {
        set.add(m.movementDate.slice(0, 7));
      }
    });
    return Array.from(set).sort().reverse();
  }, [scopedMovements, currentPeriod]);

  const availableReportYears = useMemo(() => {
    const set = new Set<string>([currentYear]);
    scopedMovements.forEach((m) => {
      if (m.movementDate && m.movementDate.length >= 4) {
        set.add(m.movementDate.slice(0, 4));
      }
    });
    return Array.from(set).sort().reverse();
  }, [scopedMovements, currentYear]);

  const reportPeriodPrefix =
    reportMode === 'daily'
      ? reportDate
      : reportMode === 'monthly'
      ? reportMonth
      : reportYear;

  const reportPeriodLabel =
    reportMode === 'daily'
      ? `Harian — ${formatDateId(reportDate)}`
      : reportMode === 'monthly'
      ? `Bulanan — ${formatPeriodLabel(reportMonth)}`
      : `Tahunan — Tahun ${reportYear}`;

  const reportMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedMovements.filter((m) => {
      if (!m.movementDate.startsWith(reportPeriodPrefix)) return false;
      if (reportTypeFilter !== 'all' && m.movementType !== reportTypeFilter) return false;
      if (!q) return true;
      return (
        m.itemName.toLowerCase().includes(q) ||
        m.itemSku.toLowerCase().includes(q) ||
        m.referenceNumber.toLowerCase().includes(q) ||
        m.issuedBy.toLowerCase().includes(q) ||
        m.takenBy.toLowerCase().includes(q) ||
        (m.partnerCompany || '').toLowerCase().includes(q) ||
        m.supplierOrDestination.toLowerCase().includes(q)
      );
    });
  }, [scopedMovements, reportPeriodPrefix, reportTypeFilter, search]);

  const reportSummary = useMemo(() => {
    let inTxCount = 0;
    let outTxCount = 0;
    let totalInUnits = 0;
    let totalOutUnits = 0;

    const perItemMap = new Map<
      string,
      {
        itemId: string;
        sku: string;
        name: string;
        unit: string;
        category: string;
        location: string;
        partnerCompany: string;
        inQty: number;
        outQty: number;
        totalInAllTime: number;
        totalOutAllTime: number;
        currentStock: number;
        minStock: number;
      }
    >();

    // Seed with scoped items so stok tersedia matches system 100% and never mixes own & consignment
    scopedItems.forEach((it) => {
      perItemMap.set(it.id, {
        itemId: it.id,
        sku: it.sku,
        name: it.name,
        unit: it.unit,
        category: it.category,
        location: it.location,
        partnerCompany: it.partnerCompany || '',
        inQty: 0,
        outQty: 0,
        totalInAllTime: it.totalIn || 0,
        totalOutAllTime: it.totalOut || 0,
        currentStock: it.currentStock,
        minStock: it.minStock,
      });
    });

    scopedMovements
      .filter((m) => m.movementDate.startsWith(reportPeriodPrefix))
      .forEach((m) => {
        if (m.movementType === 'in') {
          inTxCount += 1;
          totalInUnits += m.quantity;
        } else {
          outTxCount += 1;
          totalOutUnits += m.quantity;
        }

        const existing = perItemMap.get(m.itemId);
        if (existing) {
          if (m.movementType === 'in') existing.inQty += m.quantity;
          else existing.outQty += m.quantity;
        } else {
          perItemMap.set(m.itemId, {
            itemId: m.itemId,
            sku: m.itemSku,
            name: m.itemName,
            unit: m.unit,
            category: '-',
            location: '-',
            partnerCompany: m.partnerCompany || '',
            inQty: m.movementType === 'in' ? m.quantity : 0,
            outQty: m.movementType === 'out' ? m.quantity : 0,
            totalInAllTime: m.movementType === 'in' ? m.quantity : 0,
            totalOutAllTime: m.movementType === 'out' ? m.quantity : 0,
            currentStock: m.stockAfter,
            minStock: 0,
          });
        }
      });

    const perItemRows = Array.from(perItemMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );

    return {
      inTxCount,
      outTxCount,
      totalInUnits,
      totalOutUnits,
      netPeriodUnits: totalInUnits - totalOutUnits,
      perItemRows,
    };
  }, [scopedItems, scopedMovements, reportPeriodPrefix]);

  function openNewItemModal() {
    setEditingItem(null);
    const prefix = ownershipScope === 'consignment' ? 'PT' : 'BRG';
    setItemSku(`${prefix}-${String(scopedItems.length + 1).padStart(3, '0')}`);
    setItemName('');
    setItemCategory(INVENTORY_CATEGORIES[0]);
    setItemUnit(INVENTORY_UNITS[0]);
    setItemMinStock(2);
    setItemLocation(
      ownershipScope === 'consignment' ? 'Zona Inventory Mitra — Rak M-01' : 'Gudang Milik Sendiri'
    );
    setItemOwnershipType(ownershipScope);
    setItemPartnerCompany(
      ownershipScope === 'consignment' && partnerFilter !== 'all' ? partnerFilter : ''
    );
    setErrorMsg(null);
    setShowItemModal(true);
  }

  function openEditItemModal(item: InventoryItem) {
    setEditingItem(item);
    setItemSku(item.sku);
    setItemName(item.name);
    setItemCategory(item.category);
    setItemUnit(item.unit);
    setItemMinStock(item.minStock);
    setItemLocation(item.location);
    setItemOwnershipType(resolveItemOwnership(item));
    setItemPartnerCompany(item.partnerCompany || '');
    setErrorMsg(null);
    setShowItemModal(true);
  }

  function openInboundModal(preselectItemId?: string) {
    const firstId = preselectItemId || scopedItems[0]?.id || '';
    setInItemId(firstId);
    setInQty(1);
    setInDate(todayIso);
    const prefix = ownershipScope === 'consignment' ? 'SJ-PT' : 'SJ';
    setInRefNumber(
      `${prefix}-${todayIso.replace(/-/g, '')}-${String(scopedMovements.length + 1).padStart(3, '0')}`
    );
    const selected = scopedItems.find((i) => i.id === firstId);
    setInSupplier(selected?.partnerCompany || '');
    setInNotes('');
    setSjDraft(null);
    setStrukDraft(null);
    setInboundFileError(null);
    setErrorMsg(null);
    setShowInboundModal(true);
  }

  function openOutboundModal(preselectItemId?: string) {
    const candidate =
      (preselectItemId && scopedItems.find((i) => i.id === preselectItemId)) ||
      scopedItems.find((i) => i.currentStock > 0) ||
      scopedItems[0];
    setOutItemId(candidate?.id || '');
    setOutQty(1);
    setOutDate(todayIso);
    setOutIssuedBy('');
    setOutTakenBy('');
    setOutDestination('');
    setOutNotes('');
    setErrorMsg(null);
    setShowOutboundModal(true);
  }

  async function handleSaveItem(e: React.FormEvent) {
    e.preventDefault();
    if (itemSku.trim().length < 2 || itemName.trim().length < 2) {
      setErrorMsg('Kode SKU dan Nama Barang wajib diisi minimal 2 karakter.');
      return;
    }
    if (itemOwnershipType === 'consignment' && itemPartnerCompany.trim().length < 2) {
      setErrorMsg('Nama PT Mitra / Pemilik Barang wajib diisi untuk kategori Inventory Mitra.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const payload = {
        sku: itemSku,
        name: itemName,
        category: itemCategory,
        unit: itemUnit,
        minStock: itemMinStock,
        location: itemLocation,
        ownershipType: itemOwnershipType,
        partnerCompany: itemOwnershipType === 'consignment' ? itemPartnerCompany : '',
      };
      if (editingItem) {
        await onUpdateItem(editingItem.id, payload);
        setNotice(`Data barang "${itemName.trim()}" berhasil diperbarui.`);
      } else {
        await onCreateItem(payload);
        setOwnershipScope(itemOwnershipType);
        setNotice(
          `Barang baru "${itemName.trim()}" ditambahkan ke ${
            itemOwnershipType === 'consignment'
              ? `Inventory Mitra (${itemPartnerCompany.trim()})`
              : 'Barang Milik Sendiri'
          }.`
        );
      }
      setShowItemModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan data barang.');
    } finally {
      setBusy(false);
    }
  }

  async function handleInboundFileChange(
    kind: InventoryDocKind,
    file: File | undefined
  ) {
    if (!file) return;
    setInboundFileError(null);
    if (kind === 'surat_jalan') setSjLoading(true);
    else setStrukLoading(true);

    try {
      const processed = await processEvidenceFile(file);
      if (kind === 'surat_jalan') setSjDraft(processed);
      else setStrukDraft(processed);
    } catch (err) {
      setInboundFileError(
        err instanceof Error
          ? err.message
          : 'Gagal memproses file bukti dokumen.'
      );
    } finally {
      if (kind === 'surat_jalan') {
        setSjLoading(false);
        if (sjInputRef.current) sjInputRef.current.value = '';
      } else {
        setStrukLoading(false);
        if (strukInputRef.current) strukInputRef.current.value = '';
      }
    }
  }

  async function handleSubmitInbound(e: React.FormEvent) {
    e.preventDefault();
    const targetItem = scopedItems.find((i) => i.id === inItemId);
    if (!targetItem) {
      setInboundFileError('Pilih barang terlebih dahulu.');
      return;
    }
    if (inQty < 1) {
      setInboundFileError('Jumlah barang masuk minimal 1.');
      return;
    }
    if (!sjDraft) {
      setInboundFileError(
        'Foto / PDF Surat Jalan wajib dilampirkan untuk setiap barang masuk.'
      );
      return;
    }
    if (!strukDraft) {
      setInboundFileError(
        'Foto / PDF Struk Pembelian wajib dilampirkan untuk setiap barang masuk.'
      );
      return;
    }

    setBusy(true);
    setInboundFileError(null);
    try {
      await onRecordInbound(targetItem, {
        quantity: inQty,
        movementDate: inDate,
        referenceNumber: inRefNumber,
        supplierOrDestination: inSupplier,
        notes: inNotes,
        suratJalanEvidence: sjDraft,
        strukEvidence: strukDraft,
      });
      setShowInboundModal(false);
      setNotice(
        `Barang masuk +${inQty} ${targetItem.unit} "${targetItem.name}" tersimpan beserta bukti Surat Jalan & Struk Pembelian.`
      );
    } catch (err) {
      setInboundFileError(
        err instanceof Error ? err.message : 'Gagal menyimpan barang masuk.'
      );
    } finally {
      setBusy(false);
    }
  }

  const selectedOutboundItem = useMemo(
    () => scopedItems.find((i) => i.id === outItemId) || null,
    [scopedItems, outItemId]
  );

  async function handleSubmitOutbound(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOutboundItem) {
      setErrorMsg('Pilih barang yang akan dikeluarkan.');
      return;
    }
    if (outQty < 1 || outQty > selectedOutboundItem.currentStock) {
      setErrorMsg(
        `Jumlah keluar harus antara 1 sampai ${selectedOutboundItem.currentStock} ${selectedOutboundItem.unit}.`
      );
      return;
    }
    if (outIssuedBy.trim().length < 2 || outTakenBy.trim().length < 2) {
      setErrorMsg(
        'Nama yang mengeluarkan barang dan yang mengambil barang wajib diisi (minimal 2 karakter).'
      );
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const createdDo = await onRecordOutbound(selectedOutboundItem, {
        quantity: outQty,
        movementDate: outDate,
        supplierOrDestination: outDestination,
        issuedBy: outIssuedBy,
        takenBy: outTakenBy,
        notes: outNotes,
      });
      setShowOutboundModal(false);
      setActiveDoMovement(createdDo);
      setNotice(
        `Barang keluar -${outQty} ${selectedOutboundItem.unit} "${selectedOutboundItem.name}" tercatat. Surat DO ${createdDo.referenceNumber} otomatis diterbitkan.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal mencatat barang keluar.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenEvidence(
    movement: InventoryMovement,
    docKind: InventoryDocKind,
    evidenceId: string
  ) {
    if (!evidenceId) return;
    const key = `${movement.id}_${docKind}`;
    if (evidenceCache[evidenceId]) {
      setPreviewEvidence({
        movement,
        docKind,
        evidence: evidenceCache[evidenceId],
      });
      return;
    }
    setLoadingEvidenceKey(key);
    try {
      const fetched = await onFetchEvidence(evidenceId);
      if (!fetched) {
        setNotice('Dokumen bukti tidak ditemukan di penyimpanan.');
        return;
      }
      setEvidenceCache((prev) => ({ ...prev, [evidenceId]: fetched }));
      setPreviewEvidence({ movement, docKind, evidence: fetched });
    } finally {
      setLoadingEvidenceKey(null);
    }
  }

  function handleExportReportCsv() {
    const escapeCell = (val: string | number) =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;

    const headers = [
      'Kategori Gudang',
      'PT Mitra Pemilik',
      'Tanggal',
      'Jenis Mutasi',
      'No. Referensi / DO',
      'SKU',
      'Nama Barang',
      'Jumlah',
      'Satuan',
      'Stok Sebelum',
      'Stok Sesudah',
      'Supplier / Tujuan',
      'Yang Mengeluarkan',
      'Yang Mengambil',
      'Bukti Surat Jalan',
      'Bukti Struk Pembelian',
      'Catatan',
    ];

    const lines = [
      headers.map(escapeCell).join(','),
      ...reportMovements.map((m) => {
        const linked = itemLookup.get(m.itemId);
        const ownerType =
          m.ownershipType === 'consignment' || (linked && resolveItemOwnership(linked) === 'consignment')
            ? 'Inventory Mitra'
            : 'Barang Milik Sendiri';
        const partner = m.partnerCompany || linked?.partnerCompany || '-';
        return [
          ownerType,
          partner,
          m.movementDate,
          m.movementType === 'in' ? 'Barang Masuk' : 'Barang Keluar',
          m.referenceNumber,
          m.itemSku,
          m.itemName,
          m.quantity,
          m.unit,
          m.stockBefore,
          m.stockAfter,
          m.supplierOrDestination || '-',
          m.issuedBy || '-',
          m.takenBy || '-',
          m.suratJalanFileName || '-',
          m.strukFileName || '-',
          m.notes || '',
        ]
          .map(escapeCell)
          .join(',');
      }),
    ];

    const scopeSlug = ownershipScope === 'own' ? 'milik-sendiri' : 'inventory-mitra';
    const blob = new Blob([lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `laporan-inventory-${scopeSlug}-${reportMode}-${reportPeriodPrefix}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice(`CSV Laporan Inventory (${reportPeriodLabel}) berhasil diunduh.`);
  }

  function handleDownloadPdfReport() {
    const reportTypeLabel =
      reportTypeFilter === 'all'
        ? 'Masuk & Keluar'
        : reportTypeFilter === 'in'
        ? 'Hanya Barang Masuk'
        : 'Hanya Barang Keluar';

    const fileName = exportInventoryPdfReport({
      ownershipScope,
      partnerFilter,
      reportMode,
      reportPeriodPrefix,
      reportPeriodLabel,
      reportTypeLabel,
      operatorEmail,
      config,
      summary: {
        inTxCount: reportSummary.inTxCount,
        outTxCount: reportSummary.outTxCount,
        totalInUnits: reportSummary.totalInUnits,
        totalOutUnits: reportSummary.totalOutUnits,
        netPeriodUnits: reportSummary.netPeriodUnits,
        totalStockUnits,
        skuCount: scopedItems.length,
      },
      perItemRows: reportSummary.perItemRows,
      movements: reportMovements,
    });
    setNotice(`File PDF lengkap "${fileName}" berhasil diunduh.`);
  }

  return (
    <div className="space-y-6">
      {/* Strict Ownership Partition Switcher: Barang Milik Sendiri vs Inventory Mitra */}
      <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div>
          <p className="text-xs font-semibold text-white">
            Pemisahan Gudang Kepemilikan Barang
          </p>
          <p className="text-xs text-slate-400 mt-0.5">
            Stok Barang Milik Sendiri dan Inventory Mitra dipisahkan secara ketat agar tidak
            pernah tercampur dalam mutasi, Surat DO, maupun laporan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800">
            <button
              type="button"
              onClick={() => {
                setOwnershipScope('own');
                setPartnerFilter('all');
              }}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
                ownershipScope === 'own'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Boxes className="w-3.5 h-3.5" />
              <span>Barang Milik Sendiri ({ownItemsCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setOwnershipScope('consignment')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
                ownershipScope === 'consignment'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Inventory Mitra ({consignmentItemsCount})</span>
            </button>
          </div>

          {ownershipScope === 'consignment' && availablePartners.length > 0 && (
            <select
              value={partnerFilter}
              onChange={(e) => setPartnerFilter(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#070B12] border border-amber-500/40 text-xs text-amber-200 focus:border-amber-400 focus:outline-none"
            >
              <option value="all">Semua PT Mitra ({availablePartners.length})</option>
              {availablePartners.map((pt) => (
                <option key={pt} value={pt}>
                  {pt}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Top Toolbar & Actions */}
      <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col xl:flex-row xl:items-center justify-between gap-4 no-print">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[#070B12] border border-slate-800 w-fit">
          {(
            [
              { id: 'stock', label: 'Stok & Master Barang', icon: Boxes },
              { id: 'history', label: 'Riwayat Masuk / Keluar', icon: ClipboardList },
              { id: 'reports', label: 'Laporan (Hari / Bulan / Tahun)', icon: Calendar },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openNewItemModal()}
              className="px-3 py-2 rounded-lg border border-slate-700 hover:border-cyan-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-cyan-400" />
              <span>Master Barang</span>
            </button>
            <button
              type="button"
              disabled={scopedItems.length === 0}
              onClick={() => openInboundModal()}
              className="px-3.5 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 border border-emerald-500/40 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ArrowDownLeft className="w-3.5 h-3.5" />
              <span>Barang Masuk (Wajib SJ &amp; Struk)</span>
            </button>
            <button
              type="button"
              disabled={scopedItems.every((i) => i.currentStock <= 0)}
              onClick={() => openOutboundModal()}
              className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>Barang Keluar (Auto DO)</span>
            </button>
          </div>
        )}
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

      {items.length === 0 && (
        <div className="p-5 rounded-xl bg-[#0F1623] border border-cyan-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
          <div>
            <p className="text-sm font-semibold text-white">
              Gudang Inventory Belum Memiliki Data Barang
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Tambahkan master barang baru (Milik Sendiri maupun Inventory Mitra) untuk mulai
              mencatat barang masuk dengan Surat Jalan &amp; Struk serta barang keluar dengan DO.
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              disabled={seeding}
              onClick={async () => {
                setSeeding(true);
                try {
                  await onSeedSampleInventory();
                  setNotice(
                    'Contoh data inventory (Milik Sendiri & Inventory Mitra) beserta Surat Jalan, Struk & DO berhasil dimuat.'
                  );
                } finally {
                  setSeeding(false);
                }
              }}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Database className="w-4 h-4" />
              <span>{seeding ? 'Memuat...' : 'Muat Contoh Data Inventory'}</span>
            </button>
          )}
        </div>
      )}

      {/* 4 KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 no-print">
        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Jenis Barang (SKU)</span>
            <Package className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="mt-2 text-2xl font-mono font-semibold text-white tabular-nums">
            {totalSkuCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-400">
            {INVENTORY_CATEGORIES.length} kategori gudang NOC
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Stok Tersedia</span>
            <Boxes className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-mono font-semibold text-emerald-400 tabular-nums">
            {totalStockUnits}
          </p>
          <p className="mt-1.5 text-xs text-slate-400">
            Akumulasi unit siap pakai di sistem
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Mutasi Bulan {formatPeriodLabel(currentPeriod)}</span>
            <ClipboardList className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="mt-2 text-2xl font-mono font-semibold text-white tabular-nums">
            +{monthInQty} <span className="text-slate-600 text-lg">/</span> -{monthOutQty}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 font-mono tabular-nums">
            {monthMovements.length} transaksi tercatat bulan ini
          </p>
        </div>

        <div className="p-5 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Peringatan Stok Menipis</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                lowStockItems.length > 0 ? 'text-amber-400' : 'text-emerald-400'
              }`}
            />
          </div>
          <p
            className={`mt-2 text-2xl font-mono font-semibold tabular-nums ${
              lowStockItems.length > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {lowStockItems.length}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 truncate">
            {lowStockItems.length > 0
              ? `Perlu restock: ${lowStockItems.map((i) => i.sku).join(', ')}`
              : 'Semua stok di atas batas minimum'}
          </p>
        </div>
      </div>

      {/* TAB 1: STOK & MASTER BARANG */}
      {activeTab === 'stock' && (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden no-print">
          <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama barang, SKU, lokasi..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              >
                <option value="all">Semua Kategori</option>
                {INVENTORY_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {filteredItems.length} item master
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">SKU</th>
                  <th className="py-3 px-4 font-medium">Nama Barang &amp; Kategori</th>
                  <th className="py-3 px-4 font-medium">Lokasi Gudang</th>
                  <th className="py-3 px-4 font-medium text-right">Total Masuk</th>
                  <th className="py-3 px-4 font-medium text-right">Total Keluar</th>
                  <th className="py-3 px-4 font-medium text-right">Stok Tersedia</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Aksi Cepat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-sm">
                {filteredItems.map((item) => {
                  const isLow = item.currentStock <= item.minStock;
                  return (
                    <tr key={item.id} className="hover:bg-[#151E2E]/60 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-cyan-300 whitespace-nowrap">
                        {item.sku}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-sm font-medium text-slate-100">{item.name}</p>
                        <p className="text-xs text-slate-400 mt-0.5">
                          {item.category}
                          {ownershipScope === 'consignment' && item.partnerCompany && (
                            <span className="text-amber-300 ml-2">· PT: {item.partnerCompany}</span>
                          )}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-300">
                        {item.location || '-'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-emerald-400 tabular-nums whitespace-nowrap">
                        +{item.totalIn} {item.unit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-red-400 tabular-nums whitespace-nowrap">
                        -{item.totalOut} {item.unit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-white tabular-nums whitespace-nowrap">
                        {item.currentStock}{' '}
                        <span className="text-xs font-normal text-slate-400">{item.unit}</span>
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={
                            item.currentStock === 0
                              ? 'text-red-400 font-semibold'
                              : isLow
                              ? 'text-amber-400 font-semibold'
                              : 'text-emerald-400'
                          }
                        >
                          {item.currentStock === 0
                            ? 'Habis'
                            : isLow
                            ? `Menipis (Min ${item.minStock})`
                            : 'Tersedia'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {isAdmin ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openInboundModal(item.id)}
                              title="Catat Barang Masuk"
                              className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/35 hover:border-emerald-400 text-emerald-300 text-xs font-medium cursor-pointer"
                            >
                              + Masuk
                            </button>
                            <button
                              type="button"
                              disabled={item.currentStock <= 0}
                              onClick={() => openOutboundModal(item.id)}
                              title="Keluarkan Barang & Terbitkan Surat DO"
                              className="px-2.5 py-1 rounded-md bg-cyan-500/10 border border-cyan-500/35 hover:border-cyan-400 disabled:opacity-40 text-cyan-300 text-xs font-medium cursor-pointer"
                            >
                              - Keluar
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditItemModal(item)}
                              title="Edit Master Barang"
                              className="p-1.5 rounded-md border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-300 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteItem(item.id)}
                              title="Hapus Master Barang"
                              className="p-1.5 rounded-md border border-slate-700 hover:border-red-500 text-slate-400 hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">Lihat Saja</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-xs text-slate-500">
                      {scopedItems.length === 0
                        ? ownershipScope === 'own'
                          ? 'Belum ada master Barang Milik Sendiri. Klik "+ Master Barang" untuk menambahkan.'
                          : 'Belum ada master Inventory Mitra. Klik "+ Master Barang" untuk menambahkan.'
                        : 'Tidak ada barang yang cocok dengan pencarian Anda.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: RIWAYAT MASUK / KELUAR */}
      {activeTab === 'history' && (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden no-print">
          <div className="p-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari barang, DO, surat jalan, petugas..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800">
                {(
                  [
                    { id: 'all', label: 'Semua Mutasi' },
                    { id: 'in', label: 'Barang Masuk' },
                    { id: 'out', label: 'Barang Keluar (DO)' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setMovementFilter(f.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                      movementFilter === f.id
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {filteredMovements.length} riwayat mutasi
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">Tanggal &amp; No. Ref / DO</th>
                  <th className="py-3 px-4 font-medium">Jenis</th>
                  <th className="py-3 px-4 font-medium">Barang</th>
                  <th className="py-3 px-4 font-medium text-right">Qty &amp; Stok</th>
                  <th className="py-3 px-4 font-medium">Supplier / Petugas</th>
                  <th className="py-3 px-4 font-medium">Bukti Dokumen &amp; Surat DO</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-sm">
                {filteredMovements.map((m) => (
                  <tr key={m.id} className="hover:bg-[#151E2E]/60 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs text-slate-200">
                        {formatDateId(m.movementDate)}
                      </p>
                      <p className="font-mono text-[11px] text-cyan-300 mt-0.5">
                        {m.referenceNumber}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                      <span
                        className={
                          m.movementType === 'in' ? 'text-emerald-400' : 'text-red-400'
                        }
                      >
                        {m.movementType === 'in' ? 'Barang Masuk' : 'Barang Keluar'}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <p className="text-sm text-slate-100 font-medium">{m.itemName}</p>
                      <p className="text-xs font-mono text-slate-400 mt-0.5">{m.itemSku}</p>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <p
                        className={`font-mono font-semibold tabular-nums ${
                          m.movementType === 'in' ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {m.movementType === 'in' ? '+' : '-'}
                        {m.quantity} {m.unit}
                      </p>
                      <p className="font-mono text-[11px] text-slate-400 mt-0.5 tabular-nums">
                        {m.stockBefore} → {m.stockAfter} {m.unit}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs max-w-xs">
                      {m.movementType === 'in' ? (
                        <div>
                          <p className="text-slate-200">
                            Vendor: {m.supplierOrDestination || '-'}
                          </p>
                          {m.notes && (
                            <p className="text-slate-400 mt-0.5 truncate">{m.notes}</p>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <p className="text-slate-200">
                            Keluar oleh: <span className="text-cyan-300">{m.issuedBy}</span>
                          </p>
                          <p className="text-slate-300">
                            Diambil oleh: <span className="text-white font-medium">{m.takenBy}</span>
                          </p>
                          {m.supplierOrDestination && (
                            <p className="text-slate-400 truncate">
                              Tujuan: {m.supplierOrDestination}
                            </p>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {m.movementType === 'in' ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void handleOpenEvidence(m, 'surat_jalan', m.suratJalanEvidenceId)
                            }
                            disabled={loadingEvidenceKey === `${m.id}_surat_jalan`}
                            className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/35 hover:border-emerald-400 text-emerald-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileCheck2 className="w-3.5 h-3.5" />
                            <span>
                              {loadingEvidenceKey === `${m.id}_surat_jalan`
                                ? 'Memuat...'
                                : 'Surat Jalan'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleOpenEvidence(m, 'struk_pembelian', m.strukEvidenceId)
                            }
                            disabled={loadingEvidenceKey === `${m.id}_struk_pembelian`}
                            className="px-2.5 py-1 rounded-md bg-cyan-500/10 border border-cyan-500/35 hover:border-cyan-400 text-cyan-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>
                              {loadingEvidenceKey === `${m.id}_struk_pembelian`
                                ? 'Memuat...'
                                : 'Struk'}
                            </span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActiveDoMovement(m)}
                          className="px-2.5 py-1 rounded-md bg-cyan-500/15 border border-cyan-500/40 hover:border-cyan-300 text-cyan-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Surat DO</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredMovements.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                      Belum ada riwayat transaksi masuk/keluar barang.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: LAPORAN INVENTORY PER HARI / PER BULAN / PER TAHUN */}
      {activeTab === 'reports' && (
        <div className="space-y-6 no-print">
          {/* Period Controls */}
          <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800">
                {(
                  [
                    { id: 'daily', label: 'Per Hari' },
                    { id: 'monthly', label: 'Per Bulan' },
                    { id: 'annual', label: 'Per Tahun' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setReportMode(mode.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      reportMode === mode.id
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {reportMode === 'daily' && (
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              )}

              {reportMode === 'monthly' && (
                <select
                  value={reportMonth}
                  onChange={(e) => setReportMonth(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
                >
                  {availableReportMonths.map((m) => (
                    <option key={m} value={m}>
                      {formatPeriodLabel(m)} ({m})
                    </option>
                  ))}
                </select>
              )}

              {reportMode === 'annual' && (
                <select
                  value={reportYear}
                  onChange={(e) => setReportYear(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none"
                >
                  {availableReportYears.map((y) => (
                    <option key={y} value={y}>
                      Tahun {y}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={reportTypeFilter}
                onChange={(e) =>
                  setReportTypeFilter(e.target.value as 'all' | 'in' | 'out')
                }
                className="px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              >
                <option value="all">Masuk &amp; Keluar</option>
                <option value="in">Hanya Barang Masuk</option>
                <option value="out">Hanya Barang Keluar</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleExportReportCsv}
                className="px-3 py-2 rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                <span>Ekspor CSV</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPdfReport}
                className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Unduh PDF Lengkap</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPdfReportModal(true)}
                className="px-3 py-2 rounded-lg border border-slate-700 hover:border-cyan-500 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-cyan-400" />
                <span>Pratinjau Cetak</span>
              </button>
            </div>
          </div>

          {/* Summary Strip for Selected Period */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
              <p className="text-xs text-slate-400">Masuk ({reportPeriodLabel})</p>
              <p className="mt-1.5 text-xl font-mono font-semibold text-emerald-400 tabular-nums">
                +{reportSummary.totalInUnits} unit
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {reportSummary.inTxCount} transaksi masuk
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
              <p className="text-xs text-slate-400">Keluar ({reportPeriodLabel})</p>
              <p className="mt-1.5 text-xl font-mono font-semibold text-red-400 tabular-nums">
                -{reportSummary.totalOutUnits} unit
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {reportSummary.outTxCount} surat DO keluar
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
              <p className="text-xs text-slate-400">Selisih Mutasi Periode</p>
              <p
                className={`mt-1.5 text-xl font-mono font-semibold tabular-nums ${
                  reportSummary.netPeriodUnits >= 0 ? 'text-cyan-400' : 'text-amber-400'
                }`}
              >
                {reportSummary.netPeriodUnits >= 0 ? '+' : ''}
                {reportSummary.netPeriodUnits} unit
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                Masuk dikurangi Keluar
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
              <p className="text-xs text-slate-400">Stok Tersedia di Sistem</p>
              <p className="mt-1.5 text-xl font-mono font-semibold text-white tabular-nums">
                {totalStockUnits} unit
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-mono">
                {scopedItems.length} master SKU ({ownershipScope === 'own' ? 'Milik Sendiri' : 'Inventory Mitra'})
              </p>
            </div>
          </div>

          {/* Rekapitulasi Pergerakan Per Barang */}
          <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-display font-semibold text-white">
                  Rekapitulasi Stok &amp; Mutasi Per Barang ({reportPeriodLabel})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Menyelaraskan total masuk, keluar, dan stok tersedia aktual di sistem.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                    <th className="py-2.5 px-4 font-medium">SKU</th>
                    <th className="py-2.5 px-4 font-medium">Nama Barang</th>
                    <th className="py-2.5 px-4 font-medium">Lokasi</th>
                    <th className="py-2.5 px-4 font-medium text-right">Masuk Periode</th>
                    <th className="py-2.5 px-4 font-medium text-right">Keluar Periode</th>
                    <th className="py-2.5 px-4 font-medium text-right">Selisih Periode</th>
                    <th className="py-2.5 px-4 font-medium text-right">Stok Tersedia Saat Ini</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-xs">
                  {reportSummary.perItemRows.map((row) => {
                    const net = row.inQty - row.outQty;
                    return (
                      <tr key={row.itemId} className="hover:bg-[#151E2E]/60">
                        <td className="py-2.5 px-4 font-mono text-cyan-300 whitespace-nowrap">
                          {row.sku}
                        </td>
                        <td className="py-2.5 px-4 text-slate-100 font-medium">
                          {row.name}
                        </td>
                        <td className="py-2.5 px-4 text-slate-400">{row.location}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-emerald-400 tabular-nums">
                          +{row.inQty} {row.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-red-400 tabular-nums">
                          -{row.outQty} {row.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-300 tabular-nums">
                          {net >= 0 ? '+' : ''}
                          {net} {row.unit}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold text-white tabular-nums">
                          {row.currentStock} {row.unit}
                        </td>
                      </tr>
                    );
                  })}
                  {reportSummary.perItemRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Belum ada data barang di sistem.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detail Log Mutasi Periode Terpilih */}
          <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-display font-semibold text-white">
                Detail Mutasi Terperinci ({reportPeriodLabel})
              </h3>
              <span className="text-xs font-mono text-slate-400">
                {reportMovements.length} transaksi
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                    <th className="py-2.5 px-4 font-medium">Tanggal</th>
                    <th className="py-2.5 px-4 font-medium">No. Ref / DO</th>
                    <th className="py-2.5 px-4 font-medium">Jenis</th>
                    <th className="py-2.5 px-4 font-medium">Barang</th>
                    <th className="py-2.5 px-4 font-medium text-right">Qty</th>
                    <th className="py-2.5 px-4 font-medium">Penanggung Jawab / Vendor</th>
                    <th className="py-2.5 px-4 font-medium text-right">Dokumen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-xs">
                  {reportMovements.map((m) => (
                    <tr key={m.id} className="hover:bg-[#151E2E]/60">
                      <td className="py-2.5 px-4 font-mono text-slate-300 whitespace-nowrap">
                        {formatDateId(m.movementDate)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-cyan-300 whitespace-nowrap">
                        {m.referenceNumber}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap font-semibold">
                        <span
                          className={
                            m.movementType === 'in' ? 'text-emerald-400' : 'text-red-400'
                          }
                        >
                          {m.movementType === 'in' ? 'Masuk' : 'Keluar'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-100">
                        {m.itemName}{' '}
                        <span className="text-slate-500 font-mono">({m.itemSku})</span>
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono font-semibold whitespace-nowrap ${
                          m.movementType === 'in' ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {m.movementType === 'in' ? '+' : '-'}
                        {m.quantity} {m.unit}
                      </td>
                      <td className="py-2.5 px-4 text-slate-300">
                        {m.movementType === 'in'
                          ? m.supplierOrDestination || '-'
                          : `Keluar: ${m.issuedBy} · Ambil: ${m.takenBy}`}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {m.movementType === 'in' ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void handleOpenEvidence(m, 'surat_jalan', m.suratJalanEvidenceId)
                              }
                              className="text-emerald-300 hover:underline cursor-pointer"
                            >
                              SJ
                            </button>
                            <span className="text-slate-600">·</span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleOpenEvidence(m, 'struk_pembelian', m.strukEvidenceId)
                              }
                              className="text-cyan-300 hover:underline cursor-pointer"
                            >
                              Struk
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveDoMovement(m)}
                            className="text-cyan-300 hover:underline cursor-pointer"
                          >
                            Buka DO
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {reportMovements.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Tidak ada mutasi barang pada periode {reportPeriodLabel}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: TAMBAH / EDIT MASTER BARANG */}
      {showItemModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleSaveItem}
            className="w-full max-w-lg rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                {editingItem ? 'Edit Master Barang Inventory' : 'Tambah Master Barang Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setShowItemModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <p className="p-3 rounded-lg bg-red-950/40 border border-red-800 text-xs text-red-200">
                {errorMsg}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2 space-y-1.5">
                <span className="text-slate-300 block">Kategori Kepemilikan Barang *</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setItemOwnershipType('own')}
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                      itemOwnershipType === 'own'
                        ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200'
                        : 'bg-[#070B12] border-slate-800 text-slate-400'
                    }`}
                  >
                    Barang Milik Sendiri
                  </button>
                  <button
                    type="button"
                    onClick={() => setItemOwnershipType('consignment')}
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer ${
                      itemOwnershipType === 'consignment'
                        ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                        : 'bg-[#070B12] border-slate-800 text-slate-400'
                    }`}
                  >
                    Inventory Mitra
                  </button>
                </div>
              </div>

              {itemOwnershipType === 'consignment' && (
                <label className="sm:col-span-2">
                  <span className="text-amber-300 font-medium">
                    Nama PT Mitra / Pemilik Barang *
                  </span>
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    value={itemPartnerCompany}
                    onChange={(e) => setItemPartnerCompany(e.target.value)}
                    placeholder="misal: PT Fiberindo Nusantara"
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-amber-500/40 text-slate-100"
                  />
                </label>
              )}

              <label>
                <span className="text-slate-300">Kode SKU *</span>
                <input
                  required
                  minLength={2}
                  maxLength={40}
                  value={itemSku}
                  onChange={(e) => setItemSku(e.target.value.toUpperCase())}
                  placeholder="misal: ONT-ZTE-F609"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label>
                <span className="text-slate-300">Satuan Barang *</span>
                <select
                  value={itemUnit}
                  onChange={(e) => setItemUnit(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                >
                  {INVENTORY_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Nama Barang *</span>
                <input
                  required
                  minLength={2}
                  maxLength={120}
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="misal: ONT ZTE F609 Dual Band"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
              <label className="sm:col-span-2">
                <span className="text-slate-300">Kategori Barang</span>
                <select
                  value={itemCategory}
                  onChange={(e) => setItemCategory(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                >
                  {INVENTORY_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="text-slate-300">Batas Min. Stok</span>
                <input
                  type="number"
                  min={0}
                  required
                  value={itemMinStock}
                  onChange={(e) => setItemMinStock(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label>
                <span className="text-slate-300">Lokasi Rak / Gudang</span>
                <input
                  maxLength={100}
                  value={itemLocation}
                  onChange={(e) => setItemLocation(e.target.value)}
                  placeholder="Gudang Utama"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowItemModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                {busy ? 'Menyimpan...' : 'Simpan Barang'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 2: CATAT BARANG MASUK (WAJIB SURAT JALAN & STRUK PEMBELIAN) */}
      {showInboundModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleSubmitInbound}
            className="w-full max-w-xl rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-semibold text-white">
                  Catat Barang Masuk ({ownershipScope === 'own' ? 'Milik Sendiri' : 'Inventory Mitra'})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Wajib melampirkan bukti foto Surat Jalan dan Struk Pembelian.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInboundModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inboundFileError && (
              <div className="p-3 rounded-lg bg-red-950/40 border border-red-800 text-xs text-red-200">
                {inboundFileError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="sm:col-span-2">
                <span className="text-slate-300">Pilih Barang *</span>
                <select
                  required
                  value={inItemId}
                  onChange={(e) => setInItemId(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                >
                  {scopedItems.map((it) => (
                    <option key={it.id} value={it.id}>
                      [{it.sku}] {it.name}
                      {it.partnerCompany ? ` (${it.partnerCompany})` : ''} — Stok: {it.currentStock} {it.unit}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span className="text-slate-300">Jumlah Masuk *</span>
                <input
                  type="number"
                  min={1}
                  required
                  value={inQty}
                  onChange={(e) => setInQty(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>

              <label>
                <span className="text-slate-300">Tanggal Masuk *</span>
                <input
                  type="date"
                  required
                  value={inDate}
                  onChange={(e) => setInDate(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>

              <label>
                <span className="text-slate-300">No. Surat Jalan / Referensi</span>
                <input
                  maxLength={64}
                  value={inRefNumber}
                  onChange={(e) => setInRefNumber(e.target.value)}
                  placeholder="misal: SJ-2026-001"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>

              <label>
                <span className="text-slate-300">Supplier / Toko Pembelian</span>
                <input
                  maxLength={160}
                  value={inSupplier}
                  onChange={(e) => setInSupplier(e.target.value)}
                  placeholder="misal: PT Fiberindo Nusantara"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>

              <label className="sm:col-span-2">
                <span className="text-slate-300">Catatan Barang Masuk (Opsional)</span>
                <input
                  maxLength={300}
                  value={inNotes}
                  onChange={(e) => setInNotes(e.target.value)}
                  placeholder="Kondisi barang, serial number batch, dll..."
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>

              {/* WAJIB 1: FOTO SURAT JALAN */}
              <div className="sm:col-span-2 space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-slate-200 font-semibold">
                    1. Bukti Foto Surat Jalan{' '}
                    <span className="text-red-400">* (Wajib)</span>
                  </span>
                  <span className="text-[11px] text-slate-500">JPG, PNG, WebP, PDF</span>
                </div>
                <input
                  ref={sjInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(e) =>
                    void handleInboundFileChange('surat_jalan', e.target.files?.[0])
                  }
                  className="hidden"
                />
                {sjDraft ? (
                  <div className="p-3 rounded-lg bg-[#070B12] border border-emerald-500/45 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {sjDraft.mimeType === 'application/pdf' ? (
                        <div className="w-11 h-11 rounded bg-emerald-950/50 border border-emerald-500/40 flex items-center justify-center text-emerald-300 shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                      ) : (
                        <img
                          src={sjDraft.dataUrl}
                          alt={sjDraft.fileName}
                          className="w-11 h-11 rounded object-cover border border-slate-700 shrink-0 bg-white"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-emerald-300 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{sjDraft.fileName}</span>
                        </p>
                        <p className="text-[11px] text-slate-400 font-mono">
                          {formatFileSize(sjDraft.sizeBytes)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => sjInputRef.current?.click()}
                      className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:border-cyan-500 text-[11px] text-slate-200 shrink-0 cursor-pointer"
                    >
                      Ganti
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => sjInputRef.current?.click()}
                    className="w-full p-3.5 rounded-lg border border-dashed border-slate-700 hover:border-emerald-500/70 bg-[#070B12] text-slate-400 hover:text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-emerald-400" />
                    <span>
                      {sjLoading
                        ? 'Memproses Surat Jalan...'
                        : 'Unggah Foto / PDF Surat Jalan (Wajib)'}
                    </span>
                  </button>
                )}
              </div>

              {/* WAJIB 2: FOTO STRUK PEMBELIAN */}
              <div className="sm:col-span-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-200 font-semibold">
                    2. Bukti Foto Struk Pembelian{' '}
                    <span className="text-red-400">* (Wajib)</span>
                  </span>
                  <span className="text-[11px] text-slate-500">JPG, PNG, WebP, PDF</span>
                </div>
                <input
                  ref={strukInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(e) =>
                    void handleInboundFileChange('struk_pembelian', e.target.files?.[0])
                  }
                  className="hidden"
                />
                {strukDraft ? (
                  <div className="p-3 rounded-lg bg-[#070B12] border border-cyan-500/45 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {strukDraft.mimeType === 'application/pdf' ? (
                        <div className="w-11 h-11 rounded bg-cyan-950/50 border border-cyan-500/40 flex items-center justify-center text-cyan-300 shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                      ) : (
                        <img
                          src={strukDraft.dataUrl}
                          alt={strukDraft.fileName}
                          className="w-11 h-11 rounded object-cover border border-slate-700 shrink-0 bg-white"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-cyan-300 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{strukDraft.fileName}</span>
                        </p>
                        <p className="text-[11px] text-slate-400 font-mono">
                          {formatFileSize(strukDraft.sizeBytes)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => strukInputRef.current?.click()}
                      className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:border-cyan-500 text-[11px] text-slate-200 shrink-0 cursor-pointer"
                    >
                      Ganti
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => strukInputRef.current?.click()}
                    className="w-full p-3.5 rounded-lg border border-dashed border-slate-700 hover:border-cyan-500/70 bg-[#070B12] text-slate-400 hover:text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-cyan-400" />
                    <span>
                      {strukLoading
                        ? 'Memproses Struk Pembelian...'
                        : 'Unggah Foto / PDF Struk Pembelian (Wajib)'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowInboundModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy || sjLoading || strukLoading || !sjDraft || !strukDraft}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                {busy ? 'Menyimpan...' : 'Simpan Barang Masuk'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: CATAT BARANG KELUAR (OTOMATIS TERBITKAN SURAT DO) */}
      {showOutboundModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleSubmitOutbound}
            className="w-full max-w-lg rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-semibold text-white">
                  Keluarkan Barang &amp; Terbitkan Surat DO
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Surat DO (Drop Out) resmi akan otomatis dibuat setelah disimpan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOutboundModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-red-950/40 border border-red-800 text-xs text-red-200">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="sm:col-span-2">
                <span className="text-slate-300">
                  Pilih Barang ({ownershipScope === 'own' ? 'Milik Sendiri' : 'Inventory Mitra'}) *
                </span>
                <select
                  required
                  value={outItemId}
                  onChange={(e) => setOutItemId(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                >
                  {scopedItems.map((it) => (
                    <option key={it.id} value={it.id} disabled={it.currentStock <= 0}>
                      [{it.sku}] {it.name}
                      {it.partnerCompany ? ` (${it.partnerCompany})` : ''} — Stok Tersedia: {it.currentStock} {it.unit}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span className="text-slate-300">
                  Jumlah Keluar *{' '}
                  {selectedOutboundItem && (
                    <span className="text-cyan-400 font-mono">
                      (Maks {selectedOutboundItem.currentStock} {selectedOutboundItem.unit})
                    </span>
                  )}
                </span>
                <input
                  type="number"
                  min={1}
                  max={selectedOutboundItem?.currentStock || 1}
                  required
                  value={outQty}
                  onChange={(e) => setOutQty(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>

              <label>
                <span className="text-slate-300">Tanggal Keluar *</span>
                <input
                  type="date"
                  required
                  value={outDate}
                  onChange={(e) => setOutDate(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>

              <label>
                <span className="text-slate-300">
                  Yang Mengeluarkan Barang <span className="text-red-400">*</span>
                </span>
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  value={outIssuedBy}
                  onChange={(e) => setOutIssuedBy(e.target.value)}
                  placeholder="misal: Putera Pratama (Admin Gudang)"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>

              <label>
                <span className="text-slate-300">
                  Yang Mengambil Barang <span className="text-red-400">*</span>
                </span>
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  value={outTakenBy}
                  onChange={(e) => setOutTakenBy(e.target.value)}
                  placeholder="misal: Dimas (Teknisi Lapangan)"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>

              <label className="sm:col-span-2">
                <span className="text-slate-300">Tujuan Pemakaian / Proyek / ODP</span>
                <input
                  maxLength={160}
                  value={outDestination}
                  onChange={(e) => setOutDestination(e.target.value)}
                  placeholder="misal: Pemasangan Baru Blok A & ODP RW 05"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>

              <label className="sm:col-span-2">
                <span className="text-slate-300">Catatan Tambahan (Opsional)</span>
                <input
                  maxLength={300}
                  value={outNotes}
                  onChange={(e) => setOutNotes(e.target.value)}
                  placeholder="Keterangan serial number atau keperluan lapangan..."
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowOutboundModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy || !selectedOutboundItem || selectedOutboundItem.currentStock <= 0}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                {busy ? 'Menerbitkan DO...' : 'Keluarkan & Terbitkan Surat DO'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 4: SURAT DO (DROP OUT) OTOMATIS & PRINTABLE */}
      {activeDoMovement && (
        <div className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white text-slate-900 rounded-xl overflow-hidden shadow-2xl print-only-sheet my-auto">
            <div className="p-8 space-y-6">
              {/* Letterhead */}
              <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    {config?.ispName || 'NetPulse RT/RW Net'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    {config?.ispAddress || 'Gudang Operasional & Jaringan NOC'}
                  </p>
                  {config?.ispPhone && (
                    <p className="text-xs font-mono text-slate-600 mt-0.5">
                      Telp / WA: {config.ispPhone}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Surat Keluar Barang / Drop Out (DO)
                  </p>
                  <p className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                    {activeDoMovement.referenceNumber}
                  </p>
                  <p className="text-xs font-mono text-slate-600 mt-0.5">
                    Tanggal: {formatDateId(activeDoMovement.movementDate)}
                  </p>
                </div>
              </div>

              {/* Meta Information */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="space-y-1.5">
                  <p className="text-slate-500">Dikeluarkan Oleh (Admin / Gudang)</p>
                  <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-slate-700" />
                    <span>{activeDoMovement.issuedBy}</span>
                  </p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-slate-500">Diambil / Diterima Oleh</p>
                  <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-slate-700" />
                    <span>{activeDoMovement.takenBy}</span>
                  </p>
                </div>
                <div className="sm:col-span-2 pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-slate-500">Tujuan Pemakaian / Lokasi Proyek</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {activeDoMovement.supplierOrDestination || 'Keperluan Operasional Jaringan'}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-slate-500">Kepemilikan Barang</p>
                    <p className="font-semibold text-slate-900 mt-0.5">
                      {activeDoMovement.ownershipType === 'consignment'
                        ? `Inventory Mitra: ${activeDoMovement.partnerCompany || '-'}`
                        : 'Barang Milik Sendiri'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Item Detail Table */}
              <table className="w-full text-left border-collapse border border-slate-300 text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-800">
                    <th className="py-2.5 px-3 border-b border-slate-300">Kode SKU</th>
                    <th className="py-2.5 px-3 border-b border-slate-300">Nama Barang</th>
                    <th className="py-2.5 px-3 border-b border-slate-300 text-right">
                      Jumlah Keluar
                    </th>
                    <th className="py-2.5 px-3 border-b border-slate-300 text-right">
                      Stok Gudang
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="py-3 px-3 font-mono text-slate-800">
                      {activeDoMovement.itemSku}
                    </td>
                    <td className="py-3 px-3 font-semibold text-slate-900">
                      {activeDoMovement.itemName}
                      {activeDoMovement.notes && (
                        <p className="font-normal text-slate-600 mt-1">
                          Catatan: {activeDoMovement.notes}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {activeDoMovement.quantity} {activeDoMovement.unit}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-600 whitespace-nowrap">
                      {activeDoMovement.stockBefore} → {activeDoMovement.stockAfter}{' '}
                      {activeDoMovement.unit}
                    </td>
                  </tr>
                </tbody>
              </table>

              {/* Signatures */}
              <div className="grid grid-cols-2 gap-8 pt-6 text-xs text-center">
                <div>
                  <p className="text-slate-600">Yang Mengeluarkan Barang,</p>
                  <div className="h-16" />
                  <p className="font-bold text-slate-900 border-t border-slate-400 pt-1.5 mx-4">
                    {activeDoMovement.issuedBy}
                  </p>
                </div>
                <div>
                  <p className="text-slate-600">Yang Mengambil / Menerima Barang,</p>
                  <div className="h-16" />
                  <p className="font-bold text-slate-900 border-t border-slate-400 pt-1.5 mx-4">
                    {activeDoMovement.takenBy}
                  </p>
                </div>
              </div>
            </div>

            <div className="px-8 py-4 bg-slate-100 border-t border-slate-200 flex items-center justify-end gap-3 no-print">
              <button
                type="button"
                onClick={() => setActiveDoMovement(null)}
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
                <span>Cetak / Simpan PDF Surat DO</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: LIGHTBOX BUKTI SURAT JALAN / STRUK PEMBELIAN */}
      {previewEvidence && (
        <div className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-xl bg-[#0F1623] border border-slate-700 overflow-hidden shadow-2xl print-only-sheet my-auto">
            <div className="px-6 py-4 border-b border-slate-800 print:border-slate-200 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs font-mono text-cyan-400 print:text-slate-700">
                  {previewEvidence.docKind === 'surat_jalan'
                    ? 'BUKTI SURAT JALAN BARANG MASUK'
                    : 'BUKTI STRUK PEMBELIAN BARANG'}{' '}
                  · {formatDateId(previewEvidence.movement.movementDate)}
                </p>
                <h3 className="text-base font-display font-semibold text-white print:text-slate-900 truncate mt-0.5">
                  {previewEvidence.movement.itemName} (+{previewEvidence.movement.quantity}{' '}
                  {previewEvidence.movement.unit})
                </h3>
                <p className="text-xs text-slate-400 print:text-slate-600 mt-0.5">
                  Ref: {previewEvidence.movement.referenceNumber} · Vendor:{' '}
                  {previewEvidence.movement.supplierOrDestination || '-'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewEvidence(null)}
                className="text-slate-400 hover:text-white cursor-pointer no-print"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 bg-[#070B12] print:bg-white flex flex-col items-center justify-center">
              {previewEvidence.evidence.mimeType === 'application/pdf' ? (
                <iframe
                  title={previewEvidence.evidence.fileName}
                  src={previewEvidence.evidence.dataUrl}
                  className="w-full h-[65vh] rounded-lg border border-slate-800 bg-white"
                />
              ) : (
                <img
                  src={previewEvidence.evidence.dataUrl}
                  alt={previewEvidence.evidence.fileName}
                  className="max-h-[65vh] w-auto max-w-full rounded-lg border border-slate-800 print:border-slate-300 object-contain bg-white"
                />
              )}
              <div className="mt-3 w-full flex items-center justify-between text-xs text-slate-400 print:text-slate-600">
                <span className="truncate">{previewEvidence.evidence.fileName}</span>
                <span className="font-mono shrink-0">
                  {formatFileSize(previewEvidence.evidence.sizeBytes)}
                </span>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-800 flex flex-wrap items-center justify-end gap-2.5 no-print">
              <a
                href={previewEvidence.evidence.dataUrl}
                download={previewEvidence.evidence.fileName}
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
                <span>Cetak Dokumen</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewEvidence(null)}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: CETAK / PDF LAPORAN INVENTORY */}
      {showPdfReportModal && (
        <div className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl bg-white text-slate-900 rounded-xl overflow-hidden shadow-2xl print-only-sheet my-auto">
            <div className="p-8 space-y-6">
              <div className="flex items-start justify-between border-b border-slate-200 pb-5">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    {config?.ispName || 'NetPulse RT/RW Net'}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    {config?.ispAddress || 'Laporan Inventory & Stok Gudang'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs uppercase tracking-wider text-slate-500 font-semibold">
                    Laporan Pergerakan &amp; Stok Inventory (
                    {ownershipScope === 'own'
                      ? 'Barang Milik Sendiri'
                      : partnerFilter !== 'all'
                      ? `Inventory Mitra — ${partnerFilter}`
                      : 'Inventory Mitra'}
                    )
                  </p>
                  <p className="text-base font-bold text-slate-900 mt-0.5">
                    {reportPeriodLabel}
                  </p>
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    Dicetak: {formatDateId(todayIso)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-3 text-xs border border-slate-200 rounded-lg p-4 bg-slate-50">
                <div>
                  <p className="text-slate-500">Barang Masuk Periode</p>
                  <p className="text-base font-mono font-bold text-emerald-700 mt-1">
                    +{reportSummary.totalInUnits} unit
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Barang Keluar Periode</p>
                  <p className="text-base font-mono font-bold text-red-700 mt-1">
                    -{reportSummary.totalOutUnits} unit
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Selisih Mutasi</p>
                  <p className="text-base font-mono font-bold text-slate-900 mt-1">
                    {reportSummary.netPeriodUnits >= 0 ? '+' : ''}
                    {reportSummary.netPeriodUnits} unit
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Total Stok Sistem</p>
                  <p className="text-base font-mono font-bold text-slate-900 mt-1">
                    {totalStockUnits} unit
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Rekapitulasi Stok Per Barang
                </h3>
                <table className="w-full text-left border-collapse border border-slate-200 text-[11px]">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700">
                      <th className="py-2 px-2.5 border-b border-slate-200">SKU</th>
                      <th className="py-2 px-2.5 border-b border-slate-200">Nama Barang</th>
                      <th className="py-2 px-2.5 border-b border-slate-200 text-right">Masuk</th>
                      <th className="py-2 px-2.5 border-b border-slate-200 text-right">Keluar</th>
                      <th className="py-2 px-2.5 border-b border-slate-200 text-right">
                        Stok Tersedia
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportSummary.perItemRows.map((row) => (
                      <tr key={row.itemId} className="border-b border-slate-100">
                        <td className="py-1.5 px-2.5 font-mono text-slate-700">{row.sku}</td>
                        <td className="py-1.5 px-2.5 text-slate-900">{row.name}</td>
                        <td className="py-1.5 px-2.5 text-right font-mono text-emerald-700">
                          +{row.inQty} {row.unit}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono text-red-700">
                          -{row.outQty} {row.unit}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono font-bold text-slate-900">
                          {row.currentStock} {row.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Rincian Mutasi Periode ({reportMovements.length})
                </h3>
                <table className="w-full text-left border-collapse border border-slate-200 text-[11px]">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700">
                      <th className="py-2 px-2.5 border-b border-slate-200">Tanggal</th>
                      <th className="py-2 px-2.5 border-b border-slate-200">Ref / No. DO</th>
                      <th className="py-2 px-2.5 border-b border-slate-200">Barang</th>
                      <th className="py-2 px-2.5 border-b border-slate-200">
                        Pihak Terkait / Petugas
                      </th>
                      <th className="py-2 px-2.5 border-b border-slate-200 text-right">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportMovements.map((m) => (
                      <tr key={m.id} className="border-b border-slate-100">
                        <td className="py-1.5 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {m.movementDate}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono text-slate-700 whitespace-nowrap">
                          {m.referenceNumber}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-900">{m.itemName}</td>
                        <td className="py-1.5 px-2.5 text-slate-700">
                          {m.movementType === 'in'
                            ? `Vendor: ${m.supplierOrDestination || '-'} (SJ & Struk)`
                            : `Keluar: ${m.issuedBy} | Ambil: ${m.takenBy}`}
                        </td>
                        <td
                          className={`py-1.5 px-2.5 text-right font-mono font-semibold whitespace-nowrap ${
                            m.movementType === 'in' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {m.movementType === 'in' ? '+' : '-'}
                          {m.quantity} {m.unit}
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
                onClick={() => setShowPdfReportModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleDownloadPdfReport}
                className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Unduh File PDF</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Browser</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
