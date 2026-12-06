import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDateId } from './formatters';
import type {
  IntegrationConfig,
  InventoryMovement,
  InventoryOwnership,
} from './ispTypes';

export interface InventoryReportItemRow {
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

export interface ExportInventoryPdfParams {
  ownershipScope: InventoryOwnership;
  partnerFilter: string;
  reportMode: 'daily' | 'monthly' | 'annual';
  reportPeriodPrefix: string;
  reportPeriodLabel: string;
  reportTypeLabel: string;
  operatorEmail: string;
  config: IntegrationConfig | null;
  summary: {
    inTxCount: number;
    outTxCount: number;
    totalInUnits: number;
    totalOutUnits: number;
    netPeriodUnits: number;
    totalStockUnits: number;
    skuCount: number;
  };
  perItemRows: InventoryReportItemRow[];
  movements: InventoryMovement[];
}

type JsPdfWithAutoTable = jsPDF & {
  lastAutoTable?: {
    finalY: number;
  };
};

export function exportInventoryPdfReport(params: ExportInventoryPdfParams): string {
  const {
    ownershipScope,
    partnerFilter,
    reportMode,
    reportPeriodPrefix,
    reportPeriodLabel,
    reportTypeLabel,
    operatorEmail,
    config,
    summary,
    perItemRows,
    movements,
  } = params;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  }) as JsPdfWithAutoTable;

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;

  const ownershipTitle =
    ownershipScope === 'own'
      ? 'BARANG MILIK SENDIRI'
      : partnerFilter !== 'all'
      ? `INVENTORY MITRA (${partnerFilter})`
      : 'INVENTORY MITRA (SEMUA PT)';

  const ispName = config?.ispName || 'NetPulse RT/RW Net';
  const ispAddress = config?.ispAddress || 'Gudang Operasional & Jaringan NOC';
  const ispPhone = config?.ispPhone ? `Telp/WA: ${config.ispPhone}` : '';

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 28, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`${ispName} — LAPORAN INVENTORY GUDANG`, marginX, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`${ispAddress}${ispPhone ? ` · ${ispPhone}` : ''}`, marginX, 17);
  doc.text(`Kategori Gudang: ${ownershipTitle}`, marginX, 22.5);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`Periode: ${reportPeriodLabel}`, pageWidth - marginX, 11, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(`Filter Mutasi: ${reportTypeLabel}`, pageWidth - marginX, 17, { align: 'right' });
  doc.text(
    `Dicetak: ${new Date().toLocaleDateString('id-ID')} · Operator: ${operatorEmail || '-'}`,
    pageWidth - marginX,
    22.5,
    { align: 'right' }
  );

  // Executive KPI Summary Cards
  const cardTop = 33;
  const cardW = (pageWidth - marginX * 2 - 9) / 4;
  const kpis = [
    {
      label: 'Total Masuk (Periode)',
      value: `+${summary.totalInUnits} Unit`,
      sub: `${summary.inTxCount} transaksi masuk`,
    },
    {
      label: 'Total Keluar (Periode)',
      value: `-${summary.totalOutUnits} Unit`,
      sub: `${summary.outTxCount} surat DO keluar`,
    },
    {
      label: 'Selisih Mutasi Periode',
      value: `${summary.netPeriodUnits >= 0 ? '+' : ''}${summary.netPeriodUnits} Unit`,
      sub: 'Masuk dikurangi Keluar',
    },
    {
      label: 'Total Stok Tersedia Aktual',
      value: `${summary.totalStockUnits} Unit`,
      sub: `${summary.skuCount} jenis barang (SKU)`,
    },
  ];

  kpis.forEach((k, idx) => {
    const x = marginX + idx * (cardW + 3);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(x, cardTop, cardW, 18, 1.5, 1.5, 'FD');
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(k.label, x + 3.5, cardTop + 5.5);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(k.value, x + 3.5, cardTop + 11.5);

    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(k.sub, x + 3.5, cardTop + 16);
  });

  // Section 1: Rekapitulasi Stok & Mutasi Per Barang
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(
    `1. Rekapitulasi Stok & Pergerakan Per Barang (${ownershipTitle})`,
    marginX,
    cardTop + 26
  );

  const isConsignment = ownershipScope === 'consignment';
  const itemHead = isConsignment
    ? [
        [
          'SKU',
          'Nama Barang',
          'PT Mitra Pemilik',
          'Kategori',
          'Lokasi',
          'Masuk Periode',
          'Keluar Periode',
          'Selisih',
          'Stok Tersedia',
          'Status',
        ],
      ]
    : [
        [
          'SKU',
          'Nama Barang',
          'Kategori',
          'Lokasi',
          'Masuk Periode',
          'Keluar Periode',
          'Selisih',
          'Stok Tersedia',
          'Status',
        ],
      ];

  const itemBody =
    perItemRows.length > 0
      ? perItemRows.map((row) => {
          const net = row.inQty - row.outQty;
          const status =
            row.currentStock === 0
              ? 'Habis'
              : row.currentStock <= row.minStock
              ? `Menipis (Min ${row.minStock})`
              : 'Tersedia';
          const base = [
            row.sku,
            row.name,
            ...(isConsignment ? [row.partnerCompany || '-'] : []),
            row.category,
            row.location || '-',
            `+${row.inQty} ${row.unit}`,
            `-${row.outQty} ${row.unit}`,
            `${net >= 0 ? '+' : ''}${net} ${row.unit}`,
            `${row.currentStock} ${row.unit}`,
            status,
          ];
          return base;
        })
      : [
          [
            '-',
            'Tidak ada master barang pada kategori kepemilikan ini.',
            ...(isConsignment ? ['-'] : []),
            '-',
            '-',
            '0',
            '0',
            '0',
            '0',
            '-',
          ],
        ];

  autoTable(doc, {
    startY: cardTop + 29,
    head: itemHead,
    body: itemBody,
    theme: 'grid',
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: marginX, right: marginX },
  });

  // Section 2: Detail Log Mutasi Barang Masuk & Keluar
  const afterTable1Y = (doc.lastAutoTable?.finalY || cardTop + 60) + 9;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(
    `2. Detail Transaksi Masuk & Keluar (${reportPeriodLabel})`,
    marginX,
    afterTable1Y
  );

  const movHead = isConsignment
    ? [
        [
          'Tanggal',
          'No. Ref / Surat DO',
          'Jenis',
          'SKU & Barang',
          'PT Mitra',
          'Qty',
          'Stok Awal -> Akhir',
          'Vendor / Tujuan',
          'Petugas (Keluar / Ambil)',
          'Dokumen & Catatan',
        ],
      ]
    : [
        [
          'Tanggal',
          'No. Ref / Surat DO',
          'Jenis',
          'SKU & Barang',
          'Qty',
          'Stok Awal -> Akhir',
          'Vendor / Tujuan',
          'Petugas (Keluar / Ambil)',
          'Dokumen & Catatan',
        ],
      ];

  const movBody =
    movements.length > 0
      ? movements.map((m) => {
          const petugas =
            m.movementType === 'out'
              ? `Keluar: ${m.issuedBy || '-'}\nAmbil: ${m.takenBy || '-'}`
              : '-';
          const docInfo =
            m.movementType === 'in'
              ? `SJ: ${m.suratJalanFileName || 'Ada'}\nStruk: ${m.strukFileName || 'Ada'}${
                  m.notes ? `\n${m.notes}` : ''
                }`
              : `Surat DO Terbit${m.notes ? `\n${m.notes}` : ''}`;

          return [
            formatDateId(m.movementDate),
            m.referenceNumber,
            m.movementType === 'in' ? 'MASUK' : 'KELUAR',
            `${m.itemSku} - ${m.itemName}`,
            ...(isConsignment ? [m.partnerCompany || '-'] : []),
            `${m.movementType === 'in' ? '+' : '-'}${m.quantity} ${m.unit}`,
            `${m.stockBefore} -> ${m.stockAfter} ${m.unit}`,
            m.supplierOrDestination || '-',
            petugas,
            docInfo,
          ];
        })
      : [
          [
            '-',
            '-',
            '-',
            `Tidak ada mutasi barang pada periode ${reportPeriodLabel}.`,
            ...(isConsignment ? ['-'] : []),
            '0',
            '-',
            '-',
            '-',
            '-',
          ],
        ];

  autoTable(doc, {
    startY: afterTable1Y + 3,
    head: movHead,
    body: movBody,
    theme: 'grid',
    styles: {
      fontSize: 7.5,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [203, 213, 225],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: marginX, right: marginX },
  });

  // Signature block if space remains or on new page
  const afterTable2Y = (doc.lastAutoTable?.finalY || 120) + 10;
  if (afterTable2Y + 26 < pageHeight - 10) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Disiapkan Oleh (Admin Gudang),', marginX + 20, afterTable2Y);
    doc.text('Diketahui Oleh (Pimpinan / NOC),', pageWidth - marginX - 65, afterTable2Y);

    doc.line(marginX + 12, afterTable2Y + 18, marginX + 70, afterTable2Y + 18);
    doc.line(
      pageWidth - marginX - 73,
      afterTable2Y + 18,
      pageWidth - marginX - 15,
      afterTable2Y + 18
    );
    doc.setFontSize(8);
    doc.text(operatorEmail || 'Operator Gudang', marginX + 41, afterTable2Y + 22, {
      align: 'center',
    });
    doc.text(ispName, pageWidth - marginX - 44, afterTable2Y + 22, {
      align: 'center',
    });
  }

  // Page numbering footer on all pages
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${ispName} · Laporan Inventory (${ownershipTitle}) · ${reportPeriodLabel}`,
      marginX,
      pageHeight - 6
    );
    doc.text(
      `Halaman ${i} dari ${pageCount}`,
      pageWidth - marginX,
      pageHeight - 6,
      { align: 'right' }
    );
  }

  const scopeSlug = ownershipScope === 'own' ? 'milik-sendiri' : 'inventory-mitra';
  const fileName = `laporan-inventory-${scopeSlug}-${reportMode}-${reportPeriodPrefix}.pdf`;
  doc.save(fileName);
  return fileName;
}
