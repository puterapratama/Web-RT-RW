import type {
  AccessRole,
  CashCategory,
  CashTxType,
  Customer,
  CustomerStatus,
  Installation,
  InstallationStatus,
  IntegrationConfig,
  InventoryEvidence,
  InventoryItem,
  InventoryMovement,
  InventoryOwnership,
  Invoice,
  OperationalTransaction,
  PaymentMethod,
  ServicePlan,
  TransactionEvidence,
  TransactionEvidenceInput,
  WaDeliveryStatus,
  WebsiteRole,
} from './ispTypes';

export const DEFAULT_WA_TEMPLATE =
  'Yth. {{nama_pelanggan}}, tagihan internet {{paket}} periode {{periode}} sebesar {{nominal}} jatuh tempo {{jatuh_tempo}}. No. Invoice: {{no_invoice}}. Mohon lakukan pembayaran tepat waktu. Terima kasih - {{nama_isp}}';

export const DEFAULT_OUTFLOW_CATEGORIES = [
  'Modal',
  'Alat Tulis Kantor',
  'Material Project',
  'Sisbro Biling',
  'Transport',
  'Gaji',
  'Listrik',
  'Sewa Kantor',
  'Material Instalasi',
  'Pembayaran Uplink POP',
] as const;

export const DEFAULT_INFLOW_CATEGORIES = [
  'Biaya Pasang Baru (PSB)',
  'Penjualan Perangkat / ONT',
  'Jasa Maintenance / Tarik Kabel',
  'Modal / Setoran Kas',
  'Pendapatan Lainnya',
] as const;

export const INVENTORY_CATEGORIES = [
  'ONT / Router / CPE',
  'Kabel & Fiber Optik',
  'ODP / Splitter / Closure',
  'Connector & Patchcord',
  'Tiang & Aksesoris Tiang',
  'Perangkat Mikrotik / Switch / OLT',
  'Tools & Alat Kerja Teknisi',
  'Lainnya',
] as const;

export const INVENTORY_UNITS = ['Unit', 'Pcs', 'Meter', 'Roll', 'Box', 'Set'] as const;

// In-memory session token (never persisted to localStorage/sessionStorage)
let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

async function apiJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const resp = await authFetch(url, init);
  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Respons server tidak valid (${resp.status}).`);
  }
  if (!resp.ok) {
    throw new Error(String(parsed.error || `Permintaan gagal (${resp.status}).`));
  }
  return parsed as T;
}

export interface AuthStatusResponse {
  supabaseConfigured: boolean;
  hasAdmin: boolean;
  passcodeConfigured: boolean;
  schemaReady: boolean;
  configError?: string;
}

export interface WorkspacePayload {
  plans: ServicePlan[];
  customers: Customer[];
  invoices: Invoice[];
  installations: Installation[];
  waLogs: Array<{
    id: string;
    invoiceId: string;
    customerId: string;
    customerName: string;
    phone: string;
    method: 'gateway_api' | 'wa_me' | 'pdf_print';
    status: 'sent' | 'failed' | 'opened';
    messagePreview: string;
    responseDetail: string;
    ownerId: string;
    createdAt?: string;
  }>;
  configs: IntegrationConfig[];
  operationalTx: OperationalTransaction[];
  cashCategories: CashCategory[];
  inventoryItems: InventoryItem[];
  inventoryMovements: InventoryMovement[];
}

export async function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return apiJson<AuthStatusResponse>('/api/auth/status');
}

export async function loginWithCredentials(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; member: AccessRole }> {
  const res = await apiJson<{ token: string; member: AccessRole }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  setAuthToken(res.token);
  return res;
}

export async function logoutSession(): Promise<void> {
  try {
    await authFetch('/api/auth/logout', { method: 'POST' });
  } finally {
    setAuthToken(null);
  }
}

export async function fetchWorkspace(): Promise<WorkspacePayload> {
  return apiJson<WorkspacePayload>('/api/workspace');
}

export async function fetchMembers(): Promise<AccessRole[]> {
  const res = await apiJson<{ members: AccessRole[] }>('/api/members');
  return res.members || [];
}

export async function upsertAccessRole(payload: {
  id?: string;
  email: string;
  displayName: string;
  role: WebsiteRole;
  isActive: boolean;
  password?: string;
}): Promise<AccessRole> {
  const res = await apiJson<{ member: AccessRole }>('/api/members', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.member;
}

export async function deleteAccessRole(roleId: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/members/${encodeURIComponent(roleId)}`, {
    method: 'DELETE',
  });
}

export async function createServicePlan(
  payload: Omit<ServicePlan, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const res = await apiJson<{ id: string }>('/api/plans', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.id;
}

export async function createCustomer(
  payload: Omit<
    Customer,
    'id' | 'ownerId' | 'createdAt' | 'updatedAt' | 'terminatedDate' | 'terminationReason'
  >
): Promise<string> {
  const res = await apiJson<{ id: string }>('/api/customers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.id;
}

export async function updateCustomerProfile(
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
  >
): Promise<void> {
  await apiJson(`/api/customers/${encodeURIComponent(customerId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function updateCustomerStatus(
  customerId: string,
  status: CustomerStatus,
  reason?: string
): Promise<void> {
  await apiJson(`/api/customers/${encodeURIComponent(customerId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, reason }),
  });
}

export async function deleteCustomerRecord(customerId: string): Promise<void> {
  await apiJson(`/api/customers/${encodeURIComponent(customerId)}`, {
    method: 'DELETE',
  });
}

export async function generateMonthlyInvoicesForActiveCustomers(period: string): Promise<number> {
  const res = await apiJson<{ createdCount: number }>('/api/invoices/generate', {
    method: 'POST',
    body: JSON.stringify({ period }),
  });
  return res.createdCount;
}

export async function markInvoicePaid(invoiceId: string): Promise<void> {
  await apiJson(`/api/invoices/${encodeURIComponent(invoiceId)}/pay`, {
    method: 'PATCH',
  });
}

export async function recordWaInvoiceDispatch(
  invoice: Invoice,
  params: {
    method: 'gateway_api' | 'wa_me' | 'pdf_print';
    logStatus: 'sent' | 'failed' | 'opened';
    waStatus: WaDeliveryStatus;
    messagePreview: string;
    responseDetail: string;
  }
): Promise<void> {
  await apiJson(`/api/invoices/${encodeURIComponent(invoice.id)}/wa-dispatch`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function createInstallationTicket(
  payload: Omit<
    Installation,
    'id' | 'ticketCode' | 'linkedCustomerId' | 'ownerId' | 'createdAt' | 'updatedAt'
  >
): Promise<string> {
  const res = await apiJson<{ id: string }>('/api/installations', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.id;
}

export async function updateInstallationStatus(
  installId: string,
  status: InstallationStatus,
  notes?: string
): Promise<void> {
  await apiJson(`/api/installations/${encodeURIComponent(installId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, notes }),
  });
}

export async function completeInstallationAndActivateCustomer(
  install: Installation,
  plan: ServicePlan,
  pppoeUser: string,
  ipAddress: string,
  dueDay: number
): Promise<string> {
  const res = await apiJson<{ customerId: string }>(
    `/api/installations/${encodeURIComponent(install.id)}/complete`,
    {
      method: 'POST',
      body: JSON.stringify({
        planId: plan.id,
        pppoeUser,
        ipAddress,
        dueDay,
      }),
    }
  );
  return res.customerId;
}

export async function saveIntegrationConfig(
  configId: string,
  values: Omit<IntegrationConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  await apiJson(`/api/config/${encodeURIComponent(configId || 'cfg_default')}`, {
    method: 'PUT',
    body: JSON.stringify(values),
  });
}

export interface OperationalTransactionPayload {
  txType: CashTxType;
  category: string;
  description: string;
  amount: number;
  txDate: string;
  paymentMethod: PaymentMethod;
  notes: string;
  personName?: string;
  evidence?: TransactionEvidenceInput | null;
  evidenceAction?: 'keep' | 'replace' | 'remove';
  removeEvidence?: boolean;
}

export async function createOperationalTransaction(
  payload: OperationalTransactionPayload
): Promise<string> {
  const res = await apiJson<{ id: string }>('/api/operations/transactions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.id;
}

export async function updateOperationalTransaction(
  existingTx: OperationalTransaction,
  payload: OperationalTransactionPayload
): Promise<void> {
  await apiJson(`/api/operations/transactions/${encodeURIComponent(existingTx.id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteOperationalTransaction(tx: OperationalTransaction): Promise<void> {
  await apiJson(`/api/operations/transactions/${encodeURIComponent(tx.id)}`, {
    method: 'DELETE',
  });
}

export async function getOperationalEvidence(
  evidenceId: string
): Promise<TransactionEvidence | null> {
  if (!evidenceId) return null;
  const res = await apiJson<{ evidence: TransactionEvidence | null }>(
    `/api/evidences/operational/${encodeURIComponent(evidenceId)}`
  );
  return res.evidence;
}

export async function createCashCategory(name: string, txType: CashTxType): Promise<string> {
  const res = await apiJson<{ id: string }>('/api/categories', {
    method: 'POST',
    body: JSON.stringify({ name, txType }),
  });
  return res.id;
}

export async function deleteCashCategory(categoryId: string): Promise<void> {
  await apiJson(`/api/categories/${encodeURIComponent(categoryId)}`, {
    method: 'DELETE',
  });
}

export async function createInventoryItem(payload: {
  sku: string;
  name: string;
  category: string;
  unit: string;
  minStock: number;
  location: string;
  ownershipType: InventoryOwnership;
  partnerCompany: string;
}): Promise<string> {
  const res = await apiJson<{ id: string }>('/api/inventory/items', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.id;
}

export async function updateInventoryItemProfile(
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
): Promise<void> {
  await apiJson(`/api/inventory/items/${encodeURIComponent(itemId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteInventoryItem(itemId: string): Promise<void> {
  await apiJson(`/api/inventory/items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE',
  });
}

export async function recordInventoryInbound(
  item: InventoryItem,
  payload: {
    quantity: number;
    movementDate: string;
    referenceNumber: string;
    supplier?: string;
    supplierOrDestination?: string;
    notes: string;
    suratJalanEvidence: TransactionEvidenceInput;
    strukEvidence: TransactionEvidenceInput;
  }
): Promise<string> {
  const res = await apiJson<{ movementId: string }>('/api/inventory/inbound', {
    method: 'POST',
    body: JSON.stringify({
      itemId: item.id,
      ...payload,
      supplier: payload.supplier ?? payload.supplierOrDestination ?? '',
    }),
  });
  return res.movementId;
}

export async function recordInventoryOutbound(
  item: InventoryItem,
  payload: {
    quantity: number;
    movementDate: string;
    destination?: string;
    supplierOrDestination?: string;
    issuedBy: string;
    takenBy: string;
    notes: string;
  }
): Promise<InventoryMovement> {
  const res = await apiJson<{ movement: InventoryMovement }>('/api/inventory/outbound', {
    method: 'POST',
    body: JSON.stringify({
      itemId: item.id,
      ...payload,
      destination: payload.destination ?? payload.supplierOrDestination ?? '',
    }),
  });
  return res.movement;
}

export async function getInventoryEvidence(
  evidenceId: string
): Promise<InventoryEvidence | null> {
  if (!evidenceId) return null;
  const res = await apiJson<{ evidence: InventoryEvidence | null }>(
    `/api/evidences/inventory/${encodeURIComponent(evidenceId)}`
  );
  return res.evidence;
}

export async function seedInitialIspData(): Promise<void> {
  await apiJson('/api/seed/isp', { method: 'POST' });
}

export async function seedOperationalSampleData(): Promise<void> {
  await apiJson('/api/seed/operations', { method: 'POST' });
}

export async function seedInventorySampleData(): Promise<void> {
  await apiJson('/api/seed/inventory', { method: 'POST' });
}
