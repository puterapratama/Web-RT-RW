import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import {
  createSafeId,
  getCurrentPeriod,
  getTodayIso,
  sanitizePhoneInput,
  shiftPeriod,
} from './formatters';
import type {
  AccessRole,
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
  InvoiceStatus,
  OperationalTransaction,
  PaymentMethod,
  ServicePlan,
  TransactionEvidence,
  TransactionEvidenceInput,
  WaDeliveryStatus,
  WebsiteRole,
} from './ispTypes';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'puterapratama11@gmail.com';

export function emailToAccessKey(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .slice(0, 128);
}

export async function resolveUserWebsiteRole(
  uid: string,
  email: string | null | undefined,
  emailVerified: boolean
): Promise<{ role: WebsiteRole | null; displayName: string }> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail || !emailVerified) {
    return { role: null, displayName: cleanEmail || 'Akun' };
  }
  if (cleanEmail === BOOTSTRAPPED_ADMIN_EMAIL) {
    return { role: 'admin', displayName: 'Super Admin' };
  }

  try {
    const adminSnap = await getDoc(doc(db, 'admins', uid));
    if (adminSnap.exists()) {
      const data = adminSnap.data() as { displayName?: string };
      return { role: 'admin', displayName: data.displayName || cleanEmail };
    }
  } catch {
    // Continue to access_roles lookup
  }

  try {
    const roleKey = emailToAccessKey(cleanEmail);
    const roleSnap = await getDoc(doc(db, 'access_roles', roleKey));
    if (roleSnap.exists()) {
      const data = roleSnap.data() as Partial<AccessRole>;
      if (data.isActive && (data.role === 'admin' || data.role === 'user')) {
        return {
          role: data.role,
          displayName: data.displayName || cleanEmail,
        };
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `access_roles/${emailToAccessKey(cleanEmail)}`);
  }

  return { role: null, displayName: cleanEmail };
}

export async function upsertAccessRole(
  adminUid: string,
  payload: {
    email: string;
    displayName: string;
    role: WebsiteRole;
    isActive: boolean;
  }
): Promise<string> {
  const cleanEmail = payload.email.trim().toLowerCase().slice(0, 160);
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Masukkan alamat email Google yang valid.');
  }
  const roleId = emailToAccessKey(cleanEmail);
  const path = `access_roles/${roleId}`;
  const ref = doc(db, 'access_roles', roleId);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        email: cleanEmail,
        displayName: payload.displayName.trim().slice(0, 100) || cleanEmail,
        role: payload.role,
        isActive: Boolean(payload.isActive),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        email: cleanEmail,
        displayName: payload.displayName.trim().slice(0, 100) || cleanEmail,
        role: payload.role,
        isActive: Boolean(payload.isActive),
        createdBy: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return roleId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteAccessRole(roleId: string): Promise<void> {
  const path = `access_roles/${roleId}`;
  try {
    await deleteDoc(doc(db, 'access_roles', roleId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export const DEFAULT_WA_TEMPLATE =
  'Halo Bapak/Ibu *{nama}*,\n\nBerikut tagihan internet *{isp}*:\nNo. Invoice: {invoice}\nPeriode: {periode}\nPaket: {paket}\nTotal Tagihan: *{nominal}*\nJatuh Tempo: {jatuh_tempo}\nStatus: {status}\n\nMohon lakukan pembayaran sebelum jatuh tempo agar layanan tetap aktif. Terima kasih.';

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
];

export const DEFAULT_INFLOW_CATEGORIES = [
  'Biaya Pasang Baru (PSB)',
  'Penjualan Perangkat / Router',
  'Penambahan Modal / Kas',
  'Pemasukan Lainnya',
];

export async function ensureDefaultConfig(uid: string): Promise<void> {
  const configId = `cfg_${uid}`.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128);
  const path = `integration_config/${configId}`;
  try {
    await setDoc(doc(db, 'integration_config', configId), {
      ispName: 'NetPulse RT/RW Net',
      ispAddress: 'Jl. Melati Raya No. 14, Kec. Sukmajaya',
      ispPhone: '6281234567890',
      mikrotikHost: '192.168.88.1',
      mikrotikPort: 443,
      mikrotikUser: 'noc-api',
      mikrotikPassword: '',
      mikrotikUseTls: true,
      mikrotikInterface: 'ether1-ISP',
      simulatorEnabled: true,
      waProvider: 'wa_me_only',
      waEndpoint: '',
      waApiKey: '',
      waTemplate: DEFAULT_WA_TEMPLATE,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveIntegrationConfig(
  uid: string,
  configId: string,
  values: Omit<IntegrationConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `integration_config/${configId}`;
  try {
    await updateDoc(doc(db, 'integration_config', configId), {
      ispName: values.ispName.trim().slice(0, 100) || 'NetPulse RT/RW Net',
      ispAddress: values.ispAddress.trim().slice(0, 200),
      ispPhone: sanitizePhoneInput(values.ispPhone).slice(0, 30),
      mikrotikHost: values.mikrotikHost.trim().slice(0, 120),
      mikrotikPort: Math.min(65535, Math.max(1, Number(values.mikrotikPort) || 443)),
      mikrotikUser: values.mikrotikUser.trim().slice(0, 64),
      mikrotikPassword: values.mikrotikPassword.slice(0, 128),
      mikrotikUseTls: Boolean(values.mikrotikUseTls),
      mikrotikInterface: values.mikrotikInterface.trim().slice(0, 64) || 'ether1-ISP',
      simulatorEnabled: Boolean(values.simulatorEnabled),
      waProvider: values.waProvider,
      waEndpoint: values.waEndpoint.trim().slice(0, 240),
      waApiKey: values.waApiKey.trim().slice(0, 200),
      waTemplate: values.waTemplate.trim().slice(0, 1000) || DEFAULT_WA_TEMPLATE,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    // If doc didn't exist yet
    try {
      await setDoc(doc(db, 'integration_config', configId), {
        ispName: values.ispName.trim().slice(0, 100) || 'NetPulse RT/RW Net',
        ispAddress: values.ispAddress.trim().slice(0, 200),
        ispPhone: sanitizePhoneInput(values.ispPhone).slice(0, 30),
        mikrotikHost: values.mikrotikHost.trim().slice(0, 120),
        mikrotikPort: Math.min(65535, Math.max(1, Number(values.mikrotikPort) || 443)),
        mikrotikUser: values.mikrotikUser.trim().slice(0, 64),
        mikrotikPassword: values.mikrotikPassword.slice(0, 128),
        mikrotikUseTls: Boolean(values.mikrotikUseTls),
        mikrotikInterface: values.mikrotikInterface.trim().slice(0, 64) || 'ether1-ISP',
        simulatorEnabled: Boolean(values.simulatorEnabled),
        waProvider: values.waProvider,
        waEndpoint: values.waEndpoint.trim().slice(0, 240),
        waApiKey: values.waApiKey.trim().slice(0, 200),
        waTemplate: values.waTemplate.trim().slice(0, 1000) || DEFAULT_WA_TEMPLATE,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (innerErr) {
      handleFirestoreError(innerErr, OperationType.WRITE, path);
    }
  }
}

export async function createServicePlan(
  uid: string,
  payload: Omit<ServicePlan, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = createSafeId('plan');
  const path = `service_plans/${id}`;
  try {
    await setDoc(doc(db, 'service_plans', id), {
      name: payload.name.trim().slice(0, 80),
      downloadMbps: Math.max(1, Number(payload.downloadMbps) || 10),
      uploadMbps: Math.max(1, Number(payload.uploadMbps) || 5),
      priceIdr: Math.max(0, Number(payload.priceIdr) || 0),
      mikrotikProfile: payload.mikrotikProfile.trim().slice(0, 64) || 'default',
      isActive: Boolean(payload.isActive),
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createCustomer(
  uid: string,
  payload: Omit<
    Customer,
    'id' | 'ownerId' | 'createdAt' | 'updatedAt' | 'terminatedDate' | 'terminationReason'
  >
): Promise<string> {
  const id = createSafeId('cust');
  const path = `customers/${id}`;
  try {
    await setDoc(doc(db, 'customers', id), {
      fullName: payload.fullName.trim().slice(0, 120),
      phone: sanitizePhoneInput(payload.phone) || '62800000000',
      address: payload.address.trim().slice(0, 240),
      odpCode: payload.odpCode.trim().slice(0, 60) || 'ODP-01',
      pppoeUser: payload.pppoeUser.trim().slice(0, 64),
      ipAddress: payload.ipAddress.trim().slice(0, 45) || '10.10.10.2',
      planId: payload.planId,
      planName: payload.planName.trim().slice(0, 80),
      monthlyFee: Math.max(0, Number(payload.monthlyFee) || 0),
      dueDay: Math.min(31, Math.max(1, Number(payload.dueDay) || 10)),
      status: payload.status,
      joinedDate: payload.joinedDate || getTodayIso(),
      terminatedDate: '',
      terminationReason: '',
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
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
  const path = `customers/${customerId}`;
  try {
    await updateDoc(doc(db, 'customers', customerId), {
      ...(payload.fullName !== undefined ? { fullName: payload.fullName.trim().slice(0, 120) } : {}),
      ...(payload.phone !== undefined ? { phone: sanitizePhoneInput(payload.phone) } : {}),
      ...(payload.address !== undefined ? { address: payload.address.trim().slice(0, 240) } : {}),
      ...(payload.odpCode !== undefined ? { odpCode: payload.odpCode.trim().slice(0, 60) } : {}),
      ...(payload.pppoeUser !== undefined ? { pppoeUser: payload.pppoeUser.trim().slice(0, 64) } : {}),
      ...(payload.ipAddress !== undefined ? { ipAddress: payload.ipAddress.trim().slice(0, 45) } : {}),
      ...(payload.planId !== undefined ? { planId: payload.planId } : {}),
      ...(payload.planName !== undefined ? { planName: payload.planName.trim().slice(0, 80) } : {}),
      ...(payload.monthlyFee !== undefined ? { monthlyFee: Math.max(0, Number(payload.monthlyFee)) } : {}),
      ...(payload.dueDay !== undefined
        ? { dueDay: Math.min(31, Math.max(1, Number(payload.dueDay))) }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCustomerStatus(
  customerId: string,
  status: CustomerStatus,
  terminationReason = ''
): Promise<void> {
  const path = `customers/${customerId}`;
  try {
    await updateDoc(doc(db, 'customers', customerId), {
      status,
      terminatedDate: status === 'terminated' ? getTodayIso() : '',
      terminationReason: status === 'terminated' ? terminationReason.trim().slice(0, 200) : '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCustomerRecord(customerId: string): Promise<void> {
  const path = `customers/${customerId}`;
  try {
    await deleteDoc(doc(db, 'customers', customerId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function generateMonthlyInvoicesForActiveCustomers(
  uid: string,
  customers: Customer[],
  existingInvoices: Invoice[],
  targetPeriod: string
): Promise<number> {
  const existingPair = new Set(
    existingInvoices.filter((inv) => inv.period === targetPeriod).map((inv) => inv.customerId)
  );

  const candidates = customers.filter(
    (c) => c.status !== 'terminated' && !existingPair.has(c.id)
  );
  if (candidates.length === 0) return 0;

  const today = getTodayIso();
  const batch = writeBatch(db);
  const [yr, mo] = targetPeriod.split('-');

  candidates.forEach((cust, idx) => {
    const invId = createSafeId('inv');
    const dueDayPadded = String(Math.min(28, Math.max(1, cust.dueDay || 10))).padStart(2, '0');
    const dueDate = `${yr}-${mo}-${dueDayPadded}`;
    const status: InvoiceStatus = dueDate < today ? 'overdue' : 'unpaid';
    const invNum = `INV-${yr}${mo}-${String(existingInvoices.length + idx + 1).padStart(3, '0')}`;

    batch.set(doc(db, 'invoices', invId), {
      invoiceNumber: invNum,
      customerId: cust.id,
      customerName: cust.fullName.slice(0, 120),
      customerPhone: cust.phone.slice(0, 24),
      planName: cust.planName.slice(0, 80),
      period: targetPeriod,
      amount: cust.monthlyFee,
      dueDate,
      status,
      paidDate: '',
      waStatus: 'pending',
      waLastSentAt: '',
      reminderCount: 0,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
    return candidates.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'invoices');
  }
}

export async function markInvoicePaid(invoiceId: string): Promise<void> {
  const path = `invoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      status: 'paid',
      paidDate: getTodayIso(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function recordWaInvoiceDispatch(
  uid: string,
  invoice: Invoice,
  params: {
    method: 'gateway_api' | 'wa_me' | 'pdf_print';
    logStatus: 'sent' | 'failed' | 'opened';
    waStatus: WaDeliveryStatus;
    messagePreview: string;
    responseDetail: string;
  }
): Promise<void> {
  const batch = writeBatch(db);
  const logId = createSafeId('walog');
  const nowStr = new Date().toISOString().slice(0, 19).replace('T', ' ');

  batch.update(doc(db, 'invoices', invoice.id), {
    waStatus: params.waStatus,
    waLastSentAt: nowStr,
    reminderCount: (invoice.reminderCount || 0) + (params.logStatus !== 'failed' ? 1 : 0),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'wa_logs', logId), {
    invoiceId: invoice.id,
    customerId: invoice.customerId,
    customerName: invoice.customerName.slice(0, 120),
    phone: invoice.customerPhone.slice(0, 24),
    method: params.method,
    status: params.logStatus,
    messagePreview: params.messagePreview.slice(0, 800),
    responseDetail: params.responseDetail.slice(0, 300),
    ownerId: uid,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `invoices/${invoice.id}`);
  }
}

export async function createInstallationTicket(
  uid: string,
  payload: Omit<
    Installation,
    'id' | 'ticketCode' | 'linkedCustomerId' | 'ownerId' | 'createdAt' | 'updatedAt'
  >
): Promise<string> {
  const id = createSafeId('inst');
  const path = `installations/${id}`;
  const ticketCode = `PAS-${String(Math.floor(1000 + Math.random() * 9000))}`;
  try {
    await setDoc(doc(db, 'installations', id), {
      ticketCode,
      prospectName: payload.prospectName.trim().slice(0, 120),
      phone: sanitizePhoneInput(payload.phone) || '62800000000',
      address: payload.address.trim().slice(0, 240),
      odpLocation: payload.odpLocation.trim().slice(0, 100),
      planId: payload.planId,
      planName: payload.planName.trim().slice(0, 80),
      scheduledDate: payload.scheduledDate || getTodayIso(),
      scheduledTime: payload.scheduledTime || '09:00',
      technician: payload.technician.trim().slice(0, 80),
      ontNotes: payload.ontNotes.trim().slice(0, 300),
      status: payload.status,
      linkedCustomerId: '',
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateInstallationStatus(
  installId: string,
  status: InstallationStatus,
  ontNotes?: string
): Promise<void> {
  const path = `installations/${installId}`;
  try {
    await updateDoc(doc(db, 'installations', installId), {
      status,
      ...(ontNotes !== undefined ? { ontNotes: ontNotes.trim().slice(0, 300) } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function completeInstallationAndActivateCustomer(
  uid: string,
  install: Installation,
  plan: ServicePlan,
  pppoeUser: string,
  ipAddress: string,
  dueDay: number
): Promise<void> {
  const batch = writeBatch(db);
  const customerId = createSafeId('cust');
  const invoiceId = createSafeId('inv');
  const today = getTodayIso();
  const period = getCurrentPeriod();
  const [yr, mo] = period.split('-');
  const dueDate = `${yr}-${mo}-${String(Math.min(28, Math.max(1, dueDay))).padStart(2, '0')}`;

  batch.set(doc(db, 'customers', customerId), {
    fullName: install.prospectName.slice(0, 120),
    phone: sanitizePhoneInput(install.phone) || '62800000000',
    address: install.address.slice(0, 240),
    odpCode: install.odpLocation.slice(0, 60),
    pppoeUser: pppoeUser.trim().slice(0, 64),
    ipAddress: ipAddress.trim().slice(0, 45),
    planId: plan.id,
    planName: plan.name.slice(0, 80),
    monthlyFee: plan.priceIdr,
    dueDay,
    status: 'active',
    joinedDate: today,
    terminatedDate: '',
    terminationReason: '',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'invoices', invoiceId), {
    invoiceNumber: `INV-${yr}${mo}-${String(Math.floor(100 + Math.random() * 899))}`,
    customerId,
    customerName: install.prospectName.slice(0, 120),
    customerPhone: sanitizePhoneInput(install.phone) || '62800000000',
    planName: plan.name.slice(0, 80),
    period,
    amount: plan.priceIdr,
    dueDate,
    status: dueDate < today ? 'overdue' : 'unpaid',
    paidDate: '',
    waStatus: 'pending',
    waLastSentAt: '',
    reminderCount: 0,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'installations', install.id), {
    status: 'completed',
    linkedCustomerId: customerId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `installations/${install.id}`);
  }
}

export async function seedInitialIspData(uid: string): Promise<void> {
  const batch = writeBatch(db);
  const currentPeriod = getCurrentPeriod();
  const today = getTodayIso();
  const [curY, curM] = currentPeriod.split('-');

  const plans = [
    {
      id: createSafeId('plan'),
      name: 'Home 10 Mbps',
      downloadMbps: 10,
      uploadMbps: 5,
      priceIdr: 150000,
      mikrotikProfile: 'prof-home-10m',
    },
    {
      id: createSafeId('plan'),
      name: 'Family 20 Mbps',
      downloadMbps: 20,
      uploadMbps: 10,
      priceIdr: 220000,
      mikrotikProfile: 'prof-family-20m',
    },
    {
      id: createSafeId('plan'),
      name: 'Stream 35 Mbps',
      downloadMbps: 35,
      uploadMbps: 15,
      priceIdr: 300000,
      mikrotikProfile: 'prof-stream-35m',
    },
    {
      id: createSafeId('plan'),
      name: 'Business 50 Mbps',
      downloadMbps: 50,
      uploadMbps: 25,
      priceIdr: 450000,
      mikrotikProfile: 'prof-biz-50m',
    },
  ];

  plans.forEach((p) => {
    batch.set(doc(db, 'service_plans', p.id), {
      name: p.name,
      downloadMbps: p.downloadMbps,
      uploadMbps: p.uploadMbps,
      priceIdr: p.priceIdr,
      mikrotikProfile: p.mikrotikProfile,
      isActive: true,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  const p0 = shiftPeriod(currentPeriod, -5);
  const p1 = shiftPeriod(currentPeriod, -4);
  const p2 = shiftPeriod(currentPeriod, -3);
  const p3 = shiftPeriod(currentPeriod, -2);
  const p4 = shiftPeriod(currentPeriod, -1);

  const sampleCustomers = [
    {
      name: 'Budi Santoso',
      phone: '6281298112201',
      address: 'Blok A2 No. 04, RT 02 / RW 05',
      odp: 'ODP-RW05-01',
      pppoe: 'budi.blokA2',
      ip: '10.20.1.11',
      planIdx: 1,
      dueDay: 5,
      status: 'active' as CustomerStatus,
      joinedDate: `${p0}-04`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Siti Aminah',
      phone: '6281377228810',
      address: 'Jl. Kenanga No. 18, RT 01 / RW 03',
      odp: 'ODP-RW03-02',
      pppoe: 'siti.kenanga18',
      ip: '10.20.1.12',
      planIdx: 0,
      dueDay: 10,
      status: 'active' as CustomerStatus,
      joinedDate: `${p0}-12`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Hendra Wijaya',
      phone: '6285691003344',
      address: 'Perum Griya Asri C3 No. 9',
      odp: 'ODP-ASRI-04',
      pppoe: 'hendra.griyaC3',
      ip: '10.20.1.13',
      planIdx: 2,
      dueDay: 8,
      status: 'active' as CustomerStatus,
      joinedDate: `${p1}-07`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Warung Kopi Mas Roni',
      phone: '6281908823312',
      address: 'Jl. Utama Pasar Baru No. 22',
      odp: 'ODP-PASAR-01',
      pppoe: 'warkop.roni',
      ip: '10.20.1.14',
      planIdx: 3,
      dueDay: 5,
      status: 'active' as CustomerStatus,
      joinedDate: `${p1}-15`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Dewi Lestari',
      phone: '6282144559901',
      address: 'Blok B4 No. 12, RT 04 / RW 05',
      odp: 'ODP-RW05-03',
      pppoe: 'dewi.blokB4',
      ip: '10.20.1.15',
      planIdx: 1,
      dueDay: 12,
      status: 'suspended' as CustomerStatus,
      joinedDate: `${p2}-03`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Agus Setiawan',
      phone: '6281288337721',
      address: 'Gang Mawar II No. 07, RT 03',
      odp: 'ODP-RW03-01',
      pppoe: 'agus.mawar07',
      ip: '10.20.1.16',
      planIdx: 0,
      dueDay: 6,
      status: 'suspended' as CustomerStatus,
      joinedDate: `${p2}-19`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Rizky Ramadhan',
      phone: '6287712349980',
      address: 'Jl. Anggrek Raya No. 31',
      odp: 'ODP-ANGGREK-02',
      pppoe: 'rizky.anggrek31',
      ip: '10.20.1.17',
      planIdx: 2,
      dueDay: 15,
      status: 'active' as CustomerStatus,
      joinedDate: `${p3}-11`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Nadia Putri',
      phone: '6285299110023',
      address: 'Perum Taman Indah D1 No. 5',
      odp: 'ODP-TAMAN-01',
      pppoe: 'nadia.tamanD1',
      ip: '10.20.1.18',
      planIdx: 1,
      dueDay: 20,
      status: 'active' as CustomerStatus,
      joinedDate: `${p4}-06`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Klinik Sehat Mandiri',
      phone: '6281188224490',
      address: 'Jl. Raya Cikampak No. 88',
      odp: 'ODP-RAYA-02',
      pppoe: 'klinik.mandiri',
      ip: '10.20.1.19',
      planIdx: 3,
      dueDay: 10,
      status: 'active' as CustomerStatus,
      joinedDate: `${currentPeriod}-02`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Fajar Nugroho',
      phone: '6281355442290',
      address: 'Blok C1 No. 16, RT 05',
      odp: 'ODP-RW05-02',
      pppoe: 'fajar.blokC1',
      ip: '10.20.1.20',
      planIdx: 1,
      dueDay: 18,
      status: 'active' as CustomerStatus,
      joinedDate: `${currentPeriod}-05`,
      termDate: '',
      termReason: '',
    },
    {
      name: 'Darmawan Kusuma',
      phone: '6281577889922',
      address: 'Jl. Cempaka No. 09',
      odp: 'ODP-RW03-02',
      pppoe: 'darmawan.cempaka',
      ip: '10.20.1.21',
      planIdx: 0,
      dueDay: 10,
      status: 'terminated' as CustomerStatus,
      joinedDate: `${p0}-09`,
      termDate: `${p3}-25`,
      termReason: 'Pindah domisili ke luar kota',
    },
    {
      name: 'Yulianto Pratama',
      phone: '6281899001122',
      address: 'Griya Asri Blok E2 No. 03',
      odp: 'ODP-ASRI-04',
      pppoe: 'yulianto.griyaE2',
      ip: '10.20.1.22',
      planIdx: 1,
      dueDay: 15,
      status: 'terminated' as CustomerStatus,
      joinedDate: `${p1}-14`,
      termDate: `${p4}-20`,
      termReason: 'Tunggakan lebih dari 2 bulan / Nonaktif',
    },
  ];

  const customerDocs = sampleCustomers.map((c) => {
    const id = createSafeId('cust');
    const plan = plans[c.planIdx];
    batch.set(doc(db, 'customers', id), {
      fullName: c.name,
      phone: c.phone,
      address: c.address,
      odpCode: c.odp,
      pppoeUser: c.pppoe,
      ipAddress: c.ip,
      planId: plan.id,
      planName: plan.name,
      monthlyFee: plan.priceIdr,
      dueDay: c.dueDay,
      status: c.status,
      joinedDate: c.joinedDate,
      terminatedDate: c.termDate,
      terminationReason: c.termReason,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ...c, id, plan };
  });

  // Generate 6 months of invoices across customers so charts & billing have complete data
  const periods = [p0, p1, p2, p3, p4, currentPeriod];
  let invSeq = 1;
  let sampleLogInv: { id: string; customerId: string; name: string; phone: string } | null = null;

  periods.forEach((per) => {
    const [yr, mo] = per.split('-');
    customerDocs.forEach((cust) => {
      const joinedPeriod = cust.joinedDate.slice(0, 7);
      if (per < joinedPeriod) return;
      if (cust.termDate && per > cust.termDate.slice(0, 7)) return;

      const invId = createSafeId('inv');
      const dueStr = `${yr}-${mo}-${String(cust.dueDay).padStart(2, '0')}`;
      let status: InvoiceStatus = 'paid';
      let paidDate = `${yr}-${mo}-${String(Math.min(28, cust.dueDay)).padStart(2, '0')}`;
      let waStatus: WaDeliveryStatus = 'sent';
      let waLastSentAt = `${paidDate} 09:15:00`;
      let reminderCount = 1;

      if (per === currentPeriod) {
        if (cust.status === 'suspended' || cust.dueDay <= 10) {
          status = cust.name === 'Budi Santoso' ? 'paid' : 'overdue';
          if (status !== 'paid') {
            paidDate = '';
            waStatus = cust.dueDay <= 6 ? 'sent' : 'pending';
            waLastSentAt = waStatus === 'sent' ? `${curY}-${curM}-08 10:05:00` : '';
            reminderCount = waStatus === 'sent' ? 1 : 0;
            if (!sampleLogInv && waStatus === 'sent') {
              sampleLogInv = {
                id: invId,
                customerId: cust.id,
                name: cust.name,
                phone: cust.phone,
              };
            }
          }
        } else if (cust.dueDay >= 15) {
          status = 'unpaid';
          paidDate = '';
          waStatus = 'pending';
          waLastSentAt = '';
          reminderCount = 0;
        }
      }

      batch.set(doc(db, 'invoices', invId), {
        invoiceNumber: `INV-${yr}${mo}-${String(invSeq++).padStart(3, '0')}`,
        customerId: cust.id,
        customerName: cust.name,
        customerPhone: cust.phone,
        planName: cust.plan.name,
        period: per,
        amount: cust.plan.priceIdr,
        dueDate: dueStr,
        status,
        paidDate,
        waStatus,
        waLastSentAt,
        reminderCount,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  });

  if (sampleLogInv) {
    const target = sampleLogInv as { id: string; customerId: string; name: string; phone: string };
    batch.set(doc(db, 'wa_logs', createSafeId('walog')), {
      invoiceId: target.id,
      customerId: target.customerId,
      customerName: target.name,
      phone: target.phone,
      method: 'gateway_api',
      status: 'sent',
      messagePreview: `Pengingat tagihan otomatis untuk ${target.name} berhasil dikirim.`,
      responseDetail: 'Dispatched on initial billing cycle',
      ownerId: uid,
      createdAt: serverTimestamp(),
    });
  }

  // Detailed installation schedules
  const installations: Array<{
    ticket: string;
    name: string;
    phone: string;
    address: string;
    odp: string;
    planIdx: number;
    date: string;
    time: string;
    tech: string;
    notes: string;
    status: InstallationStatus;
  }> = [
    {
      ticket: 'PAS-2041',
      name: 'Andi Kurniawan',
      phone: '6281233445566',
      address: 'Perum Taman Indah Blok F3 No. 11',
      odp: 'ODP-TAMAN-02 (Port 4 kosong, redaman -18dBm)',
      planIdx: 1,
      date: today,
      time: '09:30',
      tech: 'Dimas & Rian',
      notes: 'Bawa kabel dropcore 120m + ONT ZTE F609 v3',
      status: 'installing',
    },
    {
      ticket: 'PAS-2042',
      name: 'Ibu Kartini',
      phone: '6285711229933',
      address: 'Jl. Melati Barat No. 05, RT 04',
      odp: 'ODP-RW05-03 (Port 6 tersedia)',
      planIdx: 0,
      date: today,
      time: '13:30',
      tech: 'Ahmad Fauzi',
      notes: 'Tiang crossing jalan utama, siapkan klem S & spiral',
      status: 'scheduled',
    },
    {
      ticket: 'PAS-2043',
      name: 'Toko Elektronik Jaya',
      phone: '6281199882211',
      address: 'Ruko Pasar Baru Blok B No. 08',
      odp: 'ODP-PASAR-01 (Splitter 1:8)',
      planIdx: 3,
      date: `${curY}-${curM}-${String(Math.min(28, Number(today.slice(8, 10)) + 1)).padStart(2, '0')}`,
      time: '10:00',
      tech: 'Dimas & Rian',
      notes: 'Butuh IP Static lokal + setting bridge mode router kasir',
      status: 'survey',
    },
    {
      ticket: 'PAS-2044',
      name: 'Rahmat Hidayat',
      phone: '6282266778899',
      address: 'Gang Kenari No. 19, RT 02 / RW 03',
      odp: 'ODP-RW03-01 (Port 2)',
      planIdx: 2,
      date: `${curY}-${curM}-${String(Math.min(28, Number(today.slice(8, 10)) + 2)).padStart(2, '0')}`,
      time: '15:00',
      tech: 'Ahmad Fauzi',
      notes: 'Pelanggan minta titik WiFi di ruang tengah lantai 2',
      status: 'scheduled',
    },
    {
      ticket: 'PAS-2039',
      name: 'Klinik Sehat Mandiri',
      phone: '6281188224490',
      address: 'Jl. Raya Cikampak No. 88',
      odp: 'ODP-RAYA-02 (Port 1)',
      planIdx: 3,
      date: `${curY}-${curM}-02`,
      time: '09:00',
      tech: 'Dimas & Rian',
      notes: 'Terpasang rapi, redaman rx -19.2 dBm, aktif di PPPoE',
      status: 'completed',
    },
    {
      ticket: 'PAS-2038',
      name: 'Bapak Slamet',
      phone: '6281399887700',
      address: 'Blok D5 No. 21',
      odp: 'ODP-ASRI-04 (Penuh / butuh ekspansi)',
      planIdx: 0,
      date: `${p4}-26`,
      time: '11:00',
      tech: 'Ahmad Fauzi',
      notes: 'Dibatalkan calon pelanggan karena port ODP penuh sementara',
      status: 'cancelled',
    },
  ];

  installations.forEach((inst) => {
    const plan = plans[inst.planIdx];
    batch.set(doc(db, 'installations', createSafeId('inst')), {
      ticketCode: inst.ticket,
      prospectName: inst.name,
      phone: inst.phone,
      address: inst.address,
      odpLocation: inst.odp,
      planId: plan.id,
      planName: plan.name,
      scheduledDate: inst.date,
      scheduledTime: inst.time,
      technician: inst.tech,
      ontNotes: inst.notes,
      status: inst.status,
      linkedCustomerId: '',
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  // Also seed sample operational transactions across the last 3 months
  const sampleOps = buildSampleOperationalRows(currentPeriod, p4, p3);
  sampleOps.forEach((op) => {
    batch.set(doc(db, 'operational_transactions', createSafeId('opx')), {
      ...op,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'seedInitialIspData');
  }
}

function buildSampleOperationalRows(currentPeriod: string, p4: string, p3: string) {
  return [
    {
      txType: 'outflow' as CashTxType,
      category: 'Pembayaran Uplink POP',
      description: 'Pembayaran Bandwidth Dedicated 200 Mbps Upstream',
      amount: 950000,
      txDate: `${currentPeriod}-02`,
      paymentMethod: 'transfer' as PaymentMethod,
      personName: 'Putera Pratama',
      notes: 'Tagihan rutin upstream fiber bulanan',
    },
    {
      txType: 'outflow' as CashTxType,
      category: 'Listrik',
      description: 'Token Listrik Rak POP Utama & OLT RW 05',
      amount: 215000,
      txDate: `${currentPeriod}-05`,
      paymentMethod: 'qris' as PaymentMethod,
      personName: 'Dimas Teknisi',
      notes: 'Pembelian token 200rb + admin',
    },
    {
      txType: 'outflow' as CashTxType,
      category: 'Material Instalasi',
      description: 'Belanja 2 Unit ONT Dual Band & 1 Roll Dropcore 1000m',
      amount: 680000,
      txDate: `${currentPeriod}-07`,
      paymentMethod: 'transfer' as PaymentMethod,
      personName: 'Rian Saputra',
      notes: 'Stok gudang untuk jadwal pemasangan minggu ini',
    },
    {
      txType: 'inflow' as CashTxType,
      category: 'Biaya Pasang Baru (PSB)',
      description: 'Biaya Instalasi PSB Klinik Sehat Mandiri & Fajar Nugroho',
      amount: 350000,
      txDate: `${currentPeriod}-05`,
      paymentMethod: 'cash' as PaymentMethod,
      personName: 'Ahmad Fauzi',
      notes: '2 titik pemasangan baru @ Rp 175.000',
    },
    {
      txType: 'outflow' as CashTxType,
      category: 'Gaji',
      description: 'Insentif Tarik Kabel & Aktivasi Teknisi (Dimas & Rian)',
      amount: 300000,
      txDate: `${p4}-28`,
      paymentMethod: 'transfer' as PaymentMethod,
      personName: 'Dimas & Rian',
      notes: 'Komisi instalasi + perbaikan ODP RW03',
    },
    {
      txType: 'outflow' as CashTxType,
      category: 'Pembayaran Uplink POP',
      description: 'Pembayaran Bandwidth Dedicated 200 Mbps Upstream',
      amount: 950000,
      txDate: `${p4}-02`,
      paymentMethod: 'transfer' as PaymentMethod,
      personName: 'Putera Pratama',
      notes: 'Periode bulan sebelumnya',
    },
    {
      txType: 'outflow' as CashTxType,
      category: 'Listrik',
      description: 'Listrik POP Utama & Backup Aki UPS',
      amount: 210000,
      txDate: `${p4}-06`,
      paymentMethod: 'qris' as PaymentMethod,
      personName: 'Putera Pratama',
      notes: 'Rutin bulanan',
    },
    {
      txType: 'inflow' as CashTxType,
      category: 'Penjualan Perangkat / Router',
      description: 'Penjualan Router Tambahan TP-Link Archer Pelanggan C3',
      amount: 275000,
      txDate: `${p4}-14`,
      paymentMethod: 'transfer' as PaymentMethod,
      personName: 'Hendra Wijaya',
      notes: 'Upgrade jangkauan WiFi lantai 2',
    },
    {
      txType: 'outflow' as CashTxType,
      category: 'Pembayaran Uplink POP',
      description: 'Pembayaran Bandwidth Dedicated 200 Mbps Upstream',
      amount: 950000,
      txDate: `${p3}-02`,
      paymentMethod: 'transfer' as PaymentMethod,
      personName: 'Putera Pratama',
      notes: 'Tagihan upstream bulanan',
    },
    {
      txType: 'outflow' as CashTxType,
      category: 'Material Project',
      description: 'Perbaikan Kabel Putus Tersambar Truk Jl. Utama',
      amount: 320000,
      txDate: `${p3}-18`,
      paymentMethod: 'cash' as PaymentMethod,
      personName: 'Ahmad Fauzi',
      notes: 'Splicing ulang 4 core + klem tiang',
    },
  ];
}

export async function seedOperationalSampleData(uid: string): Promise<void> {
  const currentPeriod = getCurrentPeriod();
  const p4 = shiftPeriod(currentPeriod, -1);
  const p3 = shiftPeriod(currentPeriod, -2);
  const rows = buildSampleOperationalRows(currentPeriod, p4, p3);

  const batch = writeBatch(db);
  rows.forEach((op) => {
    batch.set(doc(db, 'operational_transactions', createSafeId('opx')), {
      ...op,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'seedOperationalSampleData');
  }
}

export interface OperationalTransactionPayload {
  txType: CashTxType;
  category: string;
  description: string;
  amount: number;
  txDate: string;
  paymentMethod: PaymentMethod;
  notes: string;
  personName: string;
  evidenceAction?: 'keep' | 'replace' | 'remove';
  evidence?: TransactionEvidenceInput | null;
}

export async function createOperationalTransaction(
  uid: string,
  payload: OperationalTransactionPayload
): Promise<string> {
  const id = createSafeId('opx');
  const path = `operational_transactions/${id}`;
  const ev = payload.evidence || null;
  const evidenceId = ev ? createSafeId('evd') : '';
  const evidenceName = ev ? ev.fileName.trim().slice(0, 160) : '';

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'operational_transactions', id), {
      txType: payload.txType,
      category: payload.category.trim().slice(0, 80),
      description: payload.description.trim().slice(0, 240),
      amount: Math.max(0, Number(payload.amount) || 0),
      txDate: payload.txDate || getTodayIso(),
      paymentMethod: payload.paymentMethod,
      notes: payload.notes.trim().slice(0, 300),
      personName: payload.personName.trim().slice(0, 100),
      evidenceId,
      evidenceName,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (ev && evidenceId) {
      batch.set(doc(db, 'transaction_evidences', evidenceId), {
        transactionId: id,
        fileName: evidenceName || 'bukti-transaksi',
        mimeType: ev.mimeType,
        sizeBytes: Math.min(750000, Math.max(1, Number(ev.sizeBytes) || ev.dataUrl.length)),
        dataUrl: ev.dataUrl,
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateOperationalTransaction(
  uid: string,
  existingTx: OperationalTransaction,
  payload: OperationalTransactionPayload
): Promise<void> {
  const path = `operational_transactions/${existingTx.id}`;
  const action = payload.evidenceAction || 'keep';

  try {
    const batch = writeBatch(db);
    const baseUpdate: Record<string, unknown> = {
      txType: payload.txType,
      category: payload.category.trim().slice(0, 80),
      description: payload.description.trim().slice(0, 240),
      amount: Math.max(0, Number(payload.amount) || 0),
      txDate: payload.txDate || getTodayIso(),
      paymentMethod: payload.paymentMethod,
      notes: payload.notes.trim().slice(0, 300),
      personName: payload.personName.trim().slice(0, 100),
      updatedAt: serverTimestamp(),
    };

    if (action === 'replace' && payload.evidence) {
      const ev = payload.evidence;
      const cleanName = ev.fileName.trim().slice(0, 160) || 'bukti-transaksi';
      const targetEvId = existingTx.evidenceId || createSafeId('evd');
      baseUpdate.evidenceId = targetEvId;
      baseUpdate.evidenceName = cleanName;

      if (existingTx.evidenceId) {
        batch.update(doc(db, 'transaction_evidences', targetEvId), {
          fileName: cleanName,
          mimeType: ev.mimeType,
          sizeBytes: Math.min(750000, Math.max(1, Number(ev.sizeBytes) || ev.dataUrl.length)),
          dataUrl: ev.dataUrl,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'transaction_evidences', targetEvId), {
          transactionId: existingTx.id,
          fileName: cleanName,
          mimeType: ev.mimeType,
          sizeBytes: Math.min(750000, Math.max(1, Number(ev.sizeBytes) || ev.dataUrl.length)),
          dataUrl: ev.dataUrl,
          ownerId: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else if (action === 'remove') {
      baseUpdate.evidenceId = '';
      baseUpdate.evidenceName = '';
      if (existingTx.evidenceId) {
        batch.delete(doc(db, 'transaction_evidences', existingTx.evidenceId));
      }
    }

    batch.update(doc(db, 'operational_transactions', existingTx.id), baseUpdate);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteOperationalTransaction(tx: OperationalTransaction): Promise<void> {
  const path = `operational_transactions/${tx.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'operational_transactions', tx.id));
    if (tx.evidenceId) {
      batch.delete(doc(db, 'transaction_evidences', tx.evidenceId));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function getOperationalEvidence(
  evidenceId: string
): Promise<TransactionEvidence | null> {
  const path = `transaction_evidences/${evidenceId}`;
  try {
    const snap = await getDoc(doc(db, 'transaction_evidences', evidenceId));
    if (!snap.exists()) return null;
    return {
      id: snap.id,
      ...(snap.data() as Omit<TransactionEvidence, 'id'>),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createCashCategory(
  uid: string,
  name: string,
  txType: CashTxType
): Promise<string> {
  const id = createSafeId('cat');
  const path = `cash_categories/${id}`;
  try {
    await setDoc(doc(db, 'cash_categories', id), {
      name: name.trim().slice(0, 60),
      txType,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteCashCategory(categoryId: string): Promise<void> {
  const path = `cash_categories/${categoryId}`;
  try {
    await deleteDoc(doc(db, 'cash_categories', categoryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// =========================================================================
// Inventory & Warehouse Management
// =========================================================================

export const INVENTORY_CATEGORIES = [
  'Kabel & Fiber Optik',
  'ONT / Router / CPE',
  'ODP, Splitter & Box',
  'Tiang & Aksesoris Pasang',
  'Tools & Splicing',
  'ATK & Operasional Gudang',
];

export const INVENTORY_UNITS = ['Unit', 'Pcs', 'Roll', 'Meter', 'Box', 'Set', 'Pack'];

export async function createInventoryItem(
  uid: string,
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
): Promise<string> {
  const isConsignment = payload.ownershipType === 'consignment';
  const cleanPartner = isConsignment ? payload.partnerCompany.trim().slice(0, 120) : '';
  if (isConsignment && cleanPartner.length < 2) {
    throw new Error('Nama PT Mitra / Pemilik Barang wajib diisi minimal 2 karakter untuk kategori Inventory Mitra.');
  }

  const id = createSafeId('invt');
  const path = `inventory_items/${id}`;
  try {
    await setDoc(doc(db, 'inventory_items', id), {
      sku: payload.sku.trim().slice(0, 40).toUpperCase(),
      name: payload.name.trim().slice(0, 120),
      category: payload.category.trim().slice(0, 60),
      unit: payload.unit.trim().slice(0, 24) || 'Unit',
      currentStock: 0,
      minStock: Math.max(0, Number(payload.minStock) || 0),
      totalIn: 0,
      totalOut: 0,
      location: payload.location.trim().slice(0, 100) || 'Gudang Utama',
      lastMovementDate: '',
      ownershipType: payload.ownershipType,
      partnerCompany: cleanPartner,
      lastMovementId: '',
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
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
  const isConsignment = payload.ownershipType === 'consignment';
  const cleanPartner = isConsignment ? payload.partnerCompany.trim().slice(0, 120) : '';
  if (isConsignment && cleanPartner.length < 2) {
    throw new Error('Nama PT Mitra / Pemilik Barang wajib diisi minimal 2 karakter untuk kategori Inventory Mitra.');
  }

  const path = `inventory_items/${itemId}`;
  try {
    await updateDoc(doc(db, 'inventory_items', itemId), {
      sku: payload.sku.trim().slice(0, 40).toUpperCase(),
      name: payload.name.trim().slice(0, 120),
      category: payload.category.trim().slice(0, 60),
      unit: payload.unit.trim().slice(0, 24) || 'Unit',
      minStock: Math.max(0, Number(payload.minStock) || 0),
      location: payload.location.trim().slice(0, 100) || 'Gudang Utama',
      ownershipType: payload.ownershipType,
      partnerCompany: cleanPartner,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteInventoryItem(itemId: string): Promise<void> {
  const path = `inventory_items/${itemId}`;
  try {
    await deleteDoc(doc(db, 'inventory_items', itemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function recordInventoryInbound(
  uid: string,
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
): Promise<string> {
  const qty = Math.max(1, Number(payload.quantity) || 0);
  const movementId = createSafeId('invm');
  const sjEvId = createSafeId('inve');
  const strukEvId = createSafeId('inve');
  const path = `inventory_movements/${movementId}`;

  const stockBefore = item.currentStock || 0;
  const stockAfter = stockBefore + qty;
  const moveDate = payload.movementDate || getTodayIso();
  const sjName = payload.suratJalanEvidence.fileName.trim().slice(0, 160) || 'surat-jalan.jpg';
  const strukName = payload.strukEvidence.fileName.trim().slice(0, 160) || 'struk-pembelian.jpg';
  const ownershipType: InventoryOwnership = item.ownershipType === 'consignment' ? 'consignment' : 'own';
  const partnerCompany = ownershipType === 'consignment' ? (item.partnerCompany || '') : '';

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'inventory_movements', movementId), {
      movementType: 'in',
      itemId: item.id,
      itemSku: item.sku,
      itemName: item.name,
      unit: item.unit,
      quantity: qty,
      stockBefore,
      stockAfter,
      movementDate: moveDate,
      referenceNumber: payload.referenceNumber.trim().slice(0, 64) || `IN-${moveDate.replace(/-/g, '')}`,
      supplierOrDestination: payload.supplierOrDestination.trim().slice(0, 160),
      issuedBy: '',
      takenBy: '',
      suratJalanEvidenceId: sjEvId,
      suratJalanFileName: sjName,
      strukEvidenceId: strukEvId,
      strukFileName: strukName,
      notes: payload.notes.trim().slice(0, 300),
      ownershipType,
      partnerCompany,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'inventory_evidences', sjEvId), {
      movementId,
      docKind: 'surat_jalan',
      fileName: sjName,
      mimeType: payload.suratJalanEvidence.mimeType,
      sizeBytes: Math.min(
        750000,
        Math.max(1, Number(payload.suratJalanEvidence.sizeBytes) || payload.suratJalanEvidence.dataUrl.length)
      ),
      dataUrl: payload.suratJalanEvidence.dataUrl,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'inventory_evidences', strukEvId), {
      movementId,
      docKind: 'struk_pembelian',
      fileName: strukName,
      mimeType: payload.strukEvidence.mimeType,
      sizeBytes: Math.min(
        750000,
        Math.max(1, Number(payload.strukEvidence.sizeBytes) || payload.strukEvidence.dataUrl.length)
      ),
      dataUrl: payload.strukEvidence.dataUrl,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'inventory_items', item.id), {
      currentStock: stockAfter,
      totalIn: (item.totalIn || 0) + qty,
      totalOut: item.totalOut || 0,
      lastMovementDate: moveDate,
      lastMovementId: movementId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return movementId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function recordInventoryOutbound(
  uid: string,
  item: InventoryItem,
  existingMovements: InventoryMovement[],
  payload: {
    quantity: number;
    movementDate: string;
    supplierOrDestination: string;
    issuedBy: string;
    takenBy: string;
    notes: string;
  }
): Promise<InventoryMovement> {
  const qty = Math.max(1, Number(payload.quantity) || 0);
  if (qty > item.currentStock) {
    throw new Error(
      `Jumlah keluar (${qty} ${item.unit}) melebihi stok tersedia (${item.currentStock} ${item.unit}).`
    );
  }

  const movementId = createSafeId('invm');
  const path = `inventory_movements/${movementId}`;
  const moveDate = payload.movementDate || getTodayIso();
  const ym = moveDate.slice(0, 7).replace('-', '');
  const outCountThisMonth =
    existingMovements.filter(
      (m) => m.movementType === 'out' && m.movementDate.startsWith(moveDate.slice(0, 7))
    ).length + 1;
  const randSuffix = String(Math.floor(10 + Math.random() * 89));
  const ownershipType: InventoryOwnership = item.ownershipType === 'consignment' ? 'consignment' : 'own';
  const partnerCompany = ownershipType === 'consignment' ? (item.partnerCompany || '') : '';
  const prefix = ownershipType === 'consignment' ? 'DO-PT' : 'DO';
  const doNumber = `${prefix}-${ym}-${String(outCountThisMonth).padStart(3, '0')}-${randSuffix}`;

  const stockBefore = item.currentStock;
  const stockAfter = stockBefore - qty;

  const docData = {
    movementType: 'out' as const,
    itemId: item.id,
    itemSku: item.sku,
    itemName: item.name,
    unit: item.unit,
    quantity: qty,
    stockBefore,
    stockAfter,
    movementDate: moveDate,
    referenceNumber: doNumber,
    supplierOrDestination: payload.supplierOrDestination.trim().slice(0, 160),
    issuedBy: payload.issuedBy.trim().slice(0, 100),
    takenBy: payload.takenBy.trim().slice(0, 100),
    suratJalanEvidenceId: '',
    suratJalanFileName: '',
    strukEvidenceId: '',
    strukFileName: '',
    notes: payload.notes.trim().slice(0, 300),
    ownershipType,
    partnerCompany,
    ownerId: uid,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'inventory_movements', movementId), {
      ...docData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'inventory_items', item.id), {
      currentStock: stockAfter,
      totalIn: item.totalIn || 0,
      totalOut: (item.totalOut || 0) + qty,
      lastMovementDate: moveDate,
      lastMovementId: movementId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      id: movementId,
      ...docData,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function getInventoryEvidence(
  evidenceId: string
): Promise<InventoryEvidence | null> {
  const path = `inventory_evidences/${evidenceId}`;
  try {
    const snap = await getDoc(doc(db, 'inventory_evidences', evidenceId));
    if (!snap.exists()) return null;
    return {
      id: snap.id,
      ...(snap.data() as Omit<InventoryEvidence, 'id'>),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

function buildSampleDocImage(title: string, subtitle: string, lines: string[]): TransactionEvidenceInput {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 420;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 640, 420);
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, 600, 380);
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(title, 44, 72);
    ctx.fillStyle = '#475569';
    ctx.font = '16px monospace';
    ctx.fillText(subtitle, 44, 102);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(44, 122);
    ctx.lineTo(596, 122);
    ctx.stroke();
    ctx.fillStyle = '#1E293B';
    ctx.font = '16px monospace';
    lines.forEach((line, idx) => {
      ctx.fillText(line, 44, 165 + idx * 36);
    });
  }
  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  const comma = dataUrl.indexOf(',');
  const sizeBytes = comma !== -1 ? Math.round(((dataUrl.length - comma - 1) * 3) / 4) : 12000;
  return {
    fileName: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`,
    mimeType: 'image/jpeg',
    sizeBytes,
    dataUrl,
  };
}

export async function seedInventorySampleData(uid: string): Promise<void> {
  const today = getTodayIso();
  const ym = today.slice(0, 7).replace('-', '');
  const batch = writeBatch(db);

  const items: Array<{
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
    ownershipType: InventoryOwnership;
    partnerCompany: string;
  }> = [
    {
      id: createSafeId('invt'),
      sku: 'KBL-DC-1C',
      name: 'Kabel Dropcore 1 Core (1000m/Roll)',
      category: 'Kabel & Fiber Optik',
      unit: 'Roll',
      currentStock: 4,
      minStock: 2,
      totalIn: 6,
      totalOut: 2,
      location: 'Rak A-01 (Gudang Milik Sendiri)',
      ownershipType: 'own',
      partnerCompany: '',
    },
    {
      id: createSafeId('invt'),
      sku: 'ONT-ZTE-F609',
      name: 'ONT ZTE F609 Dual Band',
      category: 'ONT / Router / CPE',
      unit: 'Unit',
      currentStock: 14,
      minStock: 5,
      totalIn: 20,
      totalOut: 6,
      location: 'Lemari B-02 (Gudang Milik Sendiri)',
      ownershipType: 'own',
      partnerCompany: '',
    },
    {
      id: createSafeId('invt'),
      sku: 'ODP-8P-SC',
      name: 'Box ODP 8 Port SC/UPC + Splitter',
      category: 'ODP, Splitter & Box',
      unit: 'Pcs',
      currentStock: 7,
      minStock: 3,
      totalIn: 10,
      totalOut: 3,
      location: 'Rak B-04 (Gudang Milik Sendiri)',
      ownershipType: 'own',
      partnerCompany: '',
    },
    {
      id: createSafeId('invt'),
      sku: 'PT-ONT-HUAWEI',
      name: 'ONT Huawei HG8245H5 (Inventory Mitra)',
      category: 'ONT / Router / CPE',
      unit: 'Unit',
      currentStock: 10,
      minStock: 4,
      totalIn: 12,
      totalOut: 2,
      location: 'Zona Inventory Mitra — Rak M-01',
      ownershipType: 'consignment',
      partnerCompany: 'PT Fiberindo Nusantara',
    },
    {
      id: createSafeId('invt'),
      sku: 'PT-ADSS-24C',
      name: 'Kabel ADSS 24 Core (Project Mitra)',
      category: 'Kabel & Fiber Optik',
      unit: 'Roll',
      currentStock: 3,
      minStock: 1,
      totalIn: 3,
      totalOut: 0,
      location: 'Zona Inventory Mitra — Rak M-02',
      ownershipType: 'consignment',
      partnerCompany: 'PT Telkom Akses Mitra',
    },
  ];

  const outMove1 = createSafeId('invm');
  const outMove2 = createSafeId('invm');
  const outMoveConsign = createSafeId('invm');

  items.forEach((it, idx) => {
    const lastId = idx === 0 ? outMove2 : idx === 1 ? outMove1 : idx === 3 ? outMoveConsign : '';
    batch.set(doc(db, 'inventory_items', it.id), {
      sku: it.sku,
      name: it.name,
      category: it.category,
      unit: it.unit,
      currentStock: it.currentStock,
      minStock: it.minStock,
      totalIn: it.totalIn,
      totalOut: it.totalOut,
      location: it.location,
      lastMovementDate: today,
      ownershipType: it.ownershipType,
      partnerCompany: it.partnerCompany,
      lastMovementId: lastId,
      ownerId: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  // Sample inbound movement for Own item with mandatory Surat Jalan & Struk
  const inMoveId = createSafeId('invm');
  const sjId = createSafeId('inve');
  const strukId = createSafeId('inve');
  const sjImg = buildSampleDocImage('SURAT JALAN MASUK', `Ref: SJ-${ym}-001 · ${today}`, [
    'Vendor   : Distributor Jaringan Jaya',
    'Barang   : ONT ZTE F609 Dual Band (Milik Sendiri)',
    'Jumlah   : 20 Unit',
    'Penerima : Gudang NetPulse NOC',
  ]);
  const strukImg = buildSampleDocImage('STRUK PEMBELIAN', `Inv: INV-SUP-${ym}-88`, [
    'Vendor   : Distributor Jaringan Jaya',
    'Item     : 20x ONT ZTE F609 Dual Band',
    'Metode   : Transfer Bank',
    'Status   : LUNAS',
  ]);

  batch.set(doc(db, 'inventory_movements', inMoveId), {
    movementType: 'in',
    itemId: items[1].id,
    itemSku: items[1].sku,
    itemName: items[1].name,
    unit: items[1].unit,
    quantity: 20,
    stockBefore: 0,
    stockAfter: 20,
    movementDate: today,
    referenceNumber: `SJ-${ym}-001`,
    supplierOrDestination: 'Distributor Jaringan Jaya',
    issuedBy: '',
    takenBy: '',
    suratJalanEvidenceId: sjId,
    suratJalanFileName: sjImg.fileName,
    strukEvidenceId: strukId,
    strukFileName: strukImg.fileName,
    notes: 'Restock ONT milik sendiri untuk pemasangan baru',
    ownershipType: 'own',
    partnerCompany: '',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'inventory_evidences', sjId), {
    movementId: inMoveId,
    docKind: 'surat_jalan',
    fileName: sjImg.fileName,
    mimeType: sjImg.mimeType,
    sizeBytes: sjImg.sizeBytes,
    dataUrl: sjImg.dataUrl,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'inventory_evidences', strukId), {
    movementId: inMoveId,
    docKind: 'struk_pembelian',
    fileName: strukImg.fileName,
    mimeType: strukImg.mimeType,
    sizeBytes: strukImg.sizeBytes,
    dataUrl: strukImg.dataUrl,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Sample inbound movement for Consignment PT item with mandatory Surat Jalan & BAST/Struk
  const inMovePtId = createSafeId('invm');
  const sjPtId = createSafeId('inve');
  const strukPtId = createSafeId('inve');
  const sjPtImg = buildSampleDocImage('SURAT JALAN INVENTORY MITRA', `Ref: SJ-PT-${ym}-001 · ${today}`, [
    'PT Mitra : PT Fiberindo Nusantara',
    'Barang   : ONT Huawei HG8245H5 (Inventory Mitra)',
    'Jumlah   : 12 Unit',
    'Zona     : Rak M-01 (Terpisah dari Barang Sendiri)',
  ]);
  const strukPtImg = buildSampleDocImage('NOTA SERAH TERIMA MITRA', `Doc: BAST-FN-${ym}-09`, [
    'PT Mitra : PT Fiberindo Nusantara',
    'Item     : 12x ONT Huawei HG8245H5',
    'Status   : INVENTORY MITRA KERJASAMA',
  ]);

  batch.set(doc(db, 'inventory_movements', inMovePtId), {
    movementType: 'in',
    itemId: items[3].id,
    itemSku: items[3].sku,
    itemName: items[3].name,
    unit: items[3].unit,
    quantity: 12,
    stockBefore: 0,
    stockAfter: 12,
    movementDate: today,
    referenceNumber: `SJ-PT-${ym}-001`,
    supplierOrDestination: 'PT Fiberindo Nusantara',
    issuedBy: '',
    takenBy: '',
    suratJalanEvidenceId: sjPtId,
    suratJalanFileName: sjPtImg.fileName,
    strukEvidenceId: strukPtId,
    strukFileName: strukPtImg.fileName,
    notes: 'Inventory Mitra proyek kerjasama FTTH PT Fiberindo',
    ownershipType: 'consignment',
    partnerCompany: 'PT Fiberindo Nusantara',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'inventory_evidences', sjPtId), {
    movementId: inMovePtId,
    docKind: 'surat_jalan',
    fileName: sjPtImg.fileName,
    mimeType: sjPtImg.mimeType,
    sizeBytes: sjPtImg.sizeBytes,
    dataUrl: sjPtImg.dataUrl,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'inventory_evidences', strukPtId), {
    movementId: inMovePtId,
    docKind: 'struk_pembelian',
    fileName: strukPtImg.fileName,
    mimeType: strukPtImg.mimeType,
    sizeBytes: strukPtImg.sizeBytes,
    dataUrl: strukPtImg.dataUrl,
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Sample outbound DO movements
  batch.set(doc(db, 'inventory_movements', outMove1), {
    movementType: 'out',
    itemId: items[1].id,
    itemSku: items[1].sku,
    itemName: items[1].name,
    unit: items[1].unit,
    quantity: 6,
    stockBefore: 20,
    stockAfter: 14,
    movementDate: today,
    referenceNumber: `DO-${ym}-001-12`,
    supplierOrDestination: 'Pemasangan Baru Blok A & Taman Indah',
    issuedBy: 'Putera Pratama (Admin Gudang)',
    takenBy: 'Dimas & Rian (Teknisi)',
    suratJalanEvidenceId: '',
    suratJalanFileName: '',
    strukEvidenceId: '',
    strukFileName: '',
    notes: 'Pengambilan ONT untuk 6 titik aktivasi minggu ini',
    ownershipType: 'own',
    partnerCompany: '',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'inventory_movements', outMove2), {
    movementType: 'out',
    itemId: items[0].id,
    itemSku: items[0].sku,
    itemName: items[0].name,
    unit: items[0].unit,
    quantity: 2,
    stockBefore: 6,
    stockAfter: 4,
    movementDate: today,
    referenceNumber: `DO-${ym}-002-45`,
    supplierOrDestination: 'Penarikan Jalur ODP RW 05 & Pasar Baru',
    issuedBy: 'Putera Pratama (Admin Gudang)',
    takenBy: 'Ahmad Fauzi (Teknisi)',
    suratJalanEvidenceId: '',
    suratJalanFileName: '',
    strukEvidenceId: '',
    strukFileName: '',
    notes: '2 Roll kabel dropcore untuk ekspansi ODP',
    ownershipType: 'own',
    partnerCompany: '',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'inventory_movements', outMoveConsign), {
    movementType: 'out',
    itemId: items[3].id,
    itemSku: items[3].sku,
    itemName: items[3].name,
    unit: items[3].unit,
    quantity: 2,
    stockBefore: 12,
    stockAfter: 10,
    movementDate: today,
    referenceNumber: `DO-PT-${ym}-001-33`,
    supplierOrDestination: 'Aktivasi Proyek PT Fiberindo Cluster B',
    issuedBy: 'Putera Pratama (Admin Gudang)',
    takenBy: 'Dimas Teknisi',
    suratJalanEvidenceId: '',
    suratJalanFileName: '',
    strukEvidenceId: '',
    strukFileName: '',
    notes: 'Pengambilan unit Inventory Mitra PT Fiberindo',
    ownershipType: 'consignment',
    partnerCompany: 'PT Fiberindo Nusantara',
    ownerId: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'seedInventorySampleData');
  }
}


