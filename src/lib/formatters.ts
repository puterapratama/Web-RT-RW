export function formatIdr(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatCompactIdr(amount: number): string {
  if (amount >= 1_000_000) {
    return `Rp ${(amount / 1_000_000).toFixed(1).replace('.0', '')} Jt`;
  }
  if (amount >= 1_000) {
    return `Rp ${Math.round(amount / 1_000)} Rb`;
  }
  return formatIdr(amount);
}

export function normalizeWaPhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.startsWith('0')) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith('8')) {
    return `62${digits}`;
  }
  return digits;
}

export function sanitizePhoneInput(phone: string): string {
  const cleaned = phone.replace(/[^0-9+\-]/g, '');
  return cleaned.slice(0, 24);
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCurrentPeriod(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function shiftPeriod(period: string, deltaMonths: number): string {
  const [yStr, mStr] = period.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatPeriodLabel(period: string): string {
  const [yStr, mStr] = period.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1, 1);
  return d.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' });
}

export function formatDateId(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return '-';
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  return date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function buildWaInvoiceMessage(
  template: string,
  params: {
    ispName: string;
    customerName: string;
    invoiceNumber: string;
    period: string;
    planName: string;
    amount: number;
    dueDate: string;
    statusLabel: string;
  }
): string {
  return template
    .replace(/\{isp\}/g, params.ispName)
    .replace(/\{nama\}/g, params.customerName)
    .replace(/\{invoice\}/g, params.invoiceNumber)
    .replace(/\{periode\}/g, formatPeriodLabel(params.period))
    .replace(/\{paket\}/g, params.planName)
    .replace(/\{nominal\}/g, formatIdr(params.amount))
    .replace(/\{jatuh_tempo\}/g, formatDateId(params.dueDate))
    .replace(/\{status\}/g, params.statusLabel);
}

export function createSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '');
}
