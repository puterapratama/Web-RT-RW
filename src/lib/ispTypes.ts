export type TimestampValue = string | { toMillis?: () => number };

export type CustomerStatus = 'active' | 'suspended' | 'terminated';
export type InvoiceStatus = 'unpaid' | 'overdue' | 'paid';
export type WaDeliveryStatus = 'pending' | 'sent' | 'failed';
export type InstallationStatus = 'scheduled' | 'survey' | 'installing' | 'completed' | 'cancelled';
export type WaProvider = 'fonnte' | 'wablas' | 'custom_webhook' | 'wa_me_only';
export type NavSection =
  | 'overview'
  | 'customers'
  | 'billing'
  | 'operations'
  | 'inventory'
  | 'analytics'
  | 'settings';
export type CashTxType = 'inflow' | 'outflow';
export type PaymentMethod = 'transfer' | 'cash' | 'qris';

export interface ServicePlan {
  id: string;
  name: string;
  downloadMbps: number;
  uploadMbps: number;
  priceIdr: number;
  mikrotikProfile: string;
  isActive: boolean;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface Customer {
  id: string;
  fullName: string;
  phone: string;
  address: string;
  odpCode: string;
  pppoeUser: string;
  ipAddress: string;
  planId: string;
  planName: string;
  monthlyFee: number;
  dueDay: number;
  status: CustomerStatus;
  joinedDate: string; // YYYY-MM-DD
  terminatedDate: string; // YYYY-MM-DD or ""
  terminationReason: string;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  planName: string;
  period: string; // YYYY-MM
  amount: number;
  dueDate: string; // YYYY-MM-DD
  status: InvoiceStatus;
  paidDate: string;
  waStatus: WaDeliveryStatus;
  waLastSentAt: string;
  reminderCount: number;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface Installation {
  id: string;
  ticketCode: string;
  prospectName: string;
  phone: string;
  address: string;
  odpLocation: string;
  planId: string;
  planName: string;
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string;
  technician: string;
  ontNotes: string;
  status: InstallationStatus;
  linkedCustomerId: string;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface WaLog {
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
  createdAt?: TimestampValue;
}

export interface IntegrationConfig {
  id: string;
  ispName: string;
  ispAddress: string;
  ispPhone: string;
  mikrotikHost: string;
  mikrotikPort: number;
  mikrotikUser: string;
  mikrotikPassword: string;
  mikrotikUseTls: boolean;
  mikrotikInterface: string;
  simulatorEnabled: boolean;
  waProvider: WaProvider;
  waEndpoint: string;
  waApiKey: string;
  waTemplate: string;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface CustomerLiveTraffic {
  customerId: string;
  pppoeUser: string;
  online: boolean;
  rxMbps: number;
  txMbps: number;
  uptime: string;
  monthlyRxGb: number;
  monthlyTxGb: number;
  latencyMs: number;
}

export interface MikrotikTelemetrySnapshot {
  mode: 'live' | 'simulator';
  fallbackReason?: string;
  routerIdentity: string;
  interfaceName: string;
  uplinkRxMbps: number;
  uplinkTxMbps: number;
  cpuLoad: number;
  activeSessions: number;
  timestamp: string;
  customerTraffic: Record<string, CustomerLiveTraffic>;
}

export interface TrafficHistoryPoint {
  timeLabel: string;
  rxMbps: number;
  txMbps: number;
}

export type EvidenceMimeType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

export interface TransactionEvidenceInput {
  fileName: string;
  mimeType: EvidenceMimeType;
  sizeBytes: number;
  dataUrl: string;
}

export interface TransactionEvidence extends TransactionEvidenceInput {
  id: string;
  transactionId: string;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface OperationalTransaction {
  id: string;
  txType: CashTxType;
  category: string;
  description: string;
  amount: number;
  txDate: string; // YYYY-MM-DD
  paymentMethod: PaymentMethod;
  notes: string;
  evidenceId?: string;
  evidenceName?: string;
  personName?: string;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface CashCategory {
  id: string;
  name: string;
  txType: CashTxType;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export type WebsiteRole = 'admin' | 'user';

export interface AccessRole {
  id: string;
  email: string;
  displayName: string;
  role: WebsiteRole;
  isActive: boolean;
  createdBy: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export type InventoryOwnership = 'own' | 'consignment';
export type InventoryMovementType = 'in' | 'out';
export type InventoryDocKind = 'surat_jalan' | 'struk_pembelian';

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  minStock: number;
  totalIn: number;
  totalOut: number;
  location: string;
  lastMovementDate: string;
  ownershipType?: InventoryOwnership;
  partnerCompany?: string;
  lastMovementId?: string;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface InventoryMovement {
  id: string;
  movementType: InventoryMovementType;
  itemId: string;
  itemSku: string;
  itemName: string;
  unit: string;
  quantity: number;
  stockBefore: number;
  stockAfter: number;
  movementDate: string; // YYYY-MM-DD
  referenceNumber: string;
  supplierOrDestination: string;
  issuedBy: string;
  takenBy: string;
  suratJalanEvidenceId: string;
  suratJalanFileName: string;
  strukEvidenceId: string;
  strukFileName: string;
  notes: string;
  ownershipType?: InventoryOwnership;
  partnerCompany?: string;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

export interface InventoryEvidence extends TransactionEvidenceInput {
  id: string;
  movementId: string;
  docKind: InventoryDocKind;
  ownerId: string;
  createdAt?: TimestampValue;
  updatedAt?: TimestampValue;
}

