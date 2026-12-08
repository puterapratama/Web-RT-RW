import { hasSectionAccess, makeSafeId, type AuthenticatedMember } from './_auth.ts';
import { getSupabaseAdmin } from './_supabase.ts';

export const DEFAULT_WA_TEMPLATE =
  'Yth. {{nama_pelanggan}}, tagihan internet {{paket}} periode {{periode}} sebesar {{nominal}} jatuh tempo {{jatuh_tempo}}. No. Invoice: {{no_invoice}}. Mohon lakukan pembayaran tepat waktu. Terima kasih - {{nama_isp}}';

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getTodayIso(): string {
  return toIsoDate(new Date());
}

function getCurrentPeriod(): string {
  return getTodayIso().slice(0, 7);
}

function shiftPeriod(period: string, deltaMonths: number): string {
  const [yStr, mStr] = period.split('-');
  const date = new Date(Number(yStr), Number(mStr) - 1 + deltaMonths, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function sanitizePhone(phone: string): string {
  const trimmed = String(phone || '').trim();
  const digits = trimmed.replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

function mapPlan(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    name: String(r.name || ''),
    downloadMbps: Number(r.download_mbps || 0),
    uploadMbps: Number(r.upload_mbps || 0),
    priceIdr: Number(r.price_idr || 0),
    mikrotikProfile: String(r.mikrotik_profile || ''),
    isActive: Boolean(r.is_active),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function mapCustomer(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    fullName: String(r.full_name || ''),
    phone: String(r.phone || ''),
    address: String(r.address || ''),
    odpCode: String(r.odp_code || ''),
    pppoeUser: String(r.pppoe_user || ''),
    ipAddress: String(r.ip_address || ''),
    planId: String(r.plan_id || ''),
    planName: String(r.plan_name || ''),
    monthlyFee: Number(r.monthly_fee || 0),
    dueDay: Number(r.due_day || 10),
    status: String(r.status || 'active'),
    joinedDate: String(r.joined_date || ''),
    terminatedDate: String(r.terminated_date || ''),
    terminationReason: String(r.termination_reason || ''),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function mapInvoice(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    invoiceNumber: String(r.invoice_number || ''),
    customerId: String(r.customer_id || ''),
    customerName: String(r.customer_name || ''),
    customerPhone: String(r.customer_phone || ''),
    planName: String(r.plan_name || ''),
    period: String(r.period || ''),
    amount: Number(r.amount || 0),
    dueDate: String(r.due_date || ''),
    status: String(r.status || 'unpaid'),
    paidDate: String(r.paid_date || ''),
    waStatus: String(r.wa_status || 'pending'),
    waLastSentAt: String(r.wa_last_sent_at || ''),
    reminderCount: Number(r.reminder_count || 0),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function mapInstallation(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    ticketCode: String(r.ticket_code || ''),
    prospectName: String(r.prospect_name || ''),
    phone: String(r.phone || ''),
    address: String(r.address || ''),
    odpLocation: String(r.odp_location || ''),
    planId: String(r.plan_id || ''),
    planName: String(r.plan_name || ''),
    scheduledDate: String(r.scheduled_date || ''),
    scheduledTime: String(r.scheduled_time || '09:00'),
    technician: String(r.technician || ''),
    ontNotes: String(r.ont_notes || ''),
    status: String(r.status || 'scheduled'),
    linkedCustomerId: String(r.linked_customer_id || ''),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function mapWaLog(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    invoiceId: String(r.invoice_id || ''),
    customerId: String(r.customer_id || ''),
    customerName: String(r.customer_name || ''),
    phone: String(r.phone || ''),
    method: String(r.method || 'wa_me'),
    status: String(r.status || 'opened'),
    messagePreview: String(r.message_preview || ''),
    responseDetail: String(r.response_detail || ''),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
  };
}

function mapConfig(r: Record<string, unknown>, isAdmin: boolean) {
  return {
    id: String(r.id),
    ispName: String(r.isp_name || 'NetPulse RT/RW Net'),
    ispAddress: String(r.isp_address || ''),
    ispPhone: String(r.isp_phone || ''),
    mikrotikHost: String(r.mikrotik_host || '192.168.88.1'),
    mikrotikPort: Number(r.mikrotik_port || 443),
    mikrotikUser: isAdmin ? String(r.mikrotik_user || '') : '',
    mikrotikPassword: isAdmin ? String(r.mikrotik_password || '') : '',
    mikrotikUseTls: Boolean(r.mikrotik_use_tls),
    mikrotikInterface: String(r.mikrotik_interface || 'ether1-ISP'),
    simulatorEnabled: Boolean(r.simulator_enabled),
    waProvider: String(r.wa_provider || 'wa_me_only'),
    waEndpoint: String(r.wa_endpoint || ''),
    waApiKey: isAdmin ? String(r.wa_api_key || '') : '',
    waTemplate: String(r.wa_template || DEFAULT_WA_TEMPLATE),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function mapOperationalTx(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    txType: String(r.tx_type || 'outflow'),
    category: String(r.category || ''),
    description: String(r.description || ''),
    amount: Number(r.amount || 0),
    txDate: String(r.tx_date || ''),
    paymentMethod: String(r.payment_method || 'transfer'),
    notes: String(r.notes || ''),
    evidenceId: String(r.evidence_id || ''),
    evidenceName: String(r.evidence_name || ''),
    personName: String(r.person_name || ''),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function mapCategory(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    name: String(r.name || ''),
    txType: String(r.tx_type || 'outflow'),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function mapInventoryItem(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    sku: String(r.sku || ''),
    name: String(r.name || ''),
    category: String(r.category || ''),
    unit: String(r.unit || 'Unit'),
    currentStock: Number(r.current_stock || 0),
    minStock: Number(r.min_stock || 0),
    totalIn: Number(r.total_in || 0),
    totalOut: Number(r.total_out || 0),
    location: String(r.location || 'Gudang Utama'),
    lastMovementDate: String(r.last_movement_date || ''),
    ownershipType: String(r.ownership_type || 'own'),
    partnerCompany: String(r.partner_company || ''),
    lastMovementId: String(r.last_movement_id || ''),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function mapInventoryMovement(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    movementType: String(r.movement_type || 'in'),
    itemId: String(r.item_id || ''),
    itemSku: String(r.item_sku || ''),
    itemName: String(r.item_name || ''),
    unit: String(r.unit || 'Unit'),
    quantity: Number(r.quantity || 0),
    stockBefore: Number(r.stock_before || 0),
    stockAfter: Number(r.stock_after || 0),
    movementDate: String(r.movement_date || ''),
    referenceNumber: String(r.reference_number || ''),
    supplierOrDestination: String(r.supplier_or_destination || ''),
    issuedBy: String(r.issued_by || ''),
    takenBy: String(r.taken_by || ''),
    suratJalanEvidenceId: String(r.surat_jalan_evidence_id || ''),
    suratJalanFileName: String(r.surat_jalan_file_name || ''),
    strukEvidenceId: String(r.struk_evidence_id || ''),
    strukFileName: String(r.struk_file_name || ''),
    notes: String(r.notes || ''),
    ownershipType: String(r.ownership_type || 'own'),
    partnerCompany: String(r.partner_company || ''),
    ownerId: String(r.owner_id || ''),
    createdAt: r.created_at ? String(r.created_at) : undefined,
    updatedAt: r.updated_at ? String(r.updated_at) : undefined,
  };
}

function assertNoError(error: { message: string } | null, context: string): void {
  if (error) {
    console.error(`Supabase error (${context}):`, error);
    throw new Error('Operasi database gagal diproses. Silakan coba lagi.');
  }
}

export async function fetchWorkspaceData(member: AuthenticatedMember) {
  const supabase = getSupabaseAdmin();
  const isSuperAdmin = member.isSuperAdmin;
  const canSeeSecrets = isSuperAdmin || hasSectionAccess(member, 'settings', 'crud');
  const canReadPlans = hasSectionAccess(member, ['overview', 'customers', 'billing', 'analytics'], 'view');
  const canReadCustomers = hasSectionAccess(member, ['overview', 'mikrotik', 'customers', 'analytics'], 'view');
  const canReadInvoices = hasSectionAccess(member, ['overview', 'billing', 'operations', 'analytics'], 'view');
  const canReadInstalls = hasSectionAccess(member, ['overview', 'analytics'], 'view');
  const canReadWaLogs = hasSectionAccess(member, ['billing'], 'view');
  const canReadOperations = hasSectionAccess(member, ['operations'], 'view');
  const canReadInventory = hasSectionAccess(member, ['inventory'], 'view');

  const emptyResult = { data: [] as Record<string, unknown>[], error: null };

  const [
    plansRes,
    customersRes,
    invoicesRes,
    installsRes,
    logsRes,
    configsRes,
    opTxRes,
    catsRes,
    invItemsRes,
    invMovesRes,
  ] = await Promise.all([
    canReadPlans
      ? supabase.from('service_plans').select('*').order('price_idr', { ascending: true })
      : Promise.resolve(emptyResult),
    canReadCustomers
      ? supabase.from('customers').select('*').order('full_name', { ascending: true })
      : Promise.resolve(emptyResult),
    canReadInvoices
      ? supabase.from('invoices').select('*').order('due_date', { ascending: false })
      : Promise.resolve(emptyResult),
    canReadInstalls
      ? supabase.from('installations').select('*').order('scheduled_date', { ascending: false })
      : Promise.resolve(emptyResult),
    canReadWaLogs
      ? supabase.from('wa_logs').select('*').order('created_at', { ascending: false }).limit(200)
      : Promise.resolve(emptyResult),
    supabase.from('integration_config').select('*').neq('id', 'cfg_rbac_meta').limit(5),
    canReadOperations
      ? supabase.from('operational_transactions').select('*').order('tx_date', { ascending: false })
      : Promise.resolve(emptyResult),
    canReadOperations
      ? supabase.from('cash_categories').select('*').order('name', { ascending: true })
      : Promise.resolve(emptyResult),
    canReadInventory
      ? supabase.from('inventory_items').select('*').order('name', { ascending: true })
      : Promise.resolve(emptyResult),
    canReadInventory
      ? supabase
          .from('inventory_movements')
          .select('*')
          .order('movement_date', { ascending: false })
          .order('created_at', { ascending: false })
      : Promise.resolve(emptyResult),
  ]);

  assertNoError(plansRes.error, 'fetch_plans');
  assertNoError(customersRes.error, 'fetch_customers');
  assertNoError(invoicesRes.error, 'fetch_invoices');
  assertNoError(installsRes.error, 'fetch_installations');
  assertNoError(logsRes.error, 'fetch_wa_logs');
  assertNoError(configsRes.error, 'fetch_configs');
  assertNoError(opTxRes.error, 'fetch_operational_transactions');
  assertNoError(catsRes.error, 'fetch_cash_categories');
  assertNoError(invItemsRes.error, 'fetch_inventory_items');
  assertNoError(invMovesRes.error, 'fetch_inventory_movements');

  let configRows = configsRes.data || [];
  if (configRows.length === 0 && isSuperAdmin) {
    const defaultCfg = {
      id: 'cfg_default',
      isp_name: 'NetPulse RT/RW Net',
      isp_address: 'Jl. Telekomunikasi No. 12, Jakarta',
      isp_phone: '6281234567890',
      mikrotik_host: '192.168.88.1',
      mikrotik_port: 443,
      mikrotik_user: 'noc-api',
      mikrotik_password: '',
      mikrotik_use_tls: true,
      mikrotik_interface: 'ether1-ISP',
      simulator_enabled: true,
      wa_provider: 'wa_me_only',
      wa_endpoint: '',
      wa_api_key: '',
      wa_template: DEFAULT_WA_TEMPLATE,
      owner_id: member.id,
    };
    const { data: insertedCfg } = await supabase
      .from('integration_config')
      .upsert(defaultCfg, { onConflict: 'id' })
      .select();
    if (insertedCfg) configRows = insertedCfg;
  }

  return {
    plans: (plansRes.data || []).map((r) => mapPlan(r as Record<string, unknown>)),
    customers: (customersRes.data || []).map((r) => mapCustomer(r as Record<string, unknown>)),
    invoices: (invoicesRes.data || []).map((r) => mapInvoice(r as Record<string, unknown>)),
    installations: (installsRes.data || []).map((r) => mapInstallation(r as Record<string, unknown>)),
    waLogs: (logsRes.data || []).map((r) => mapWaLog(r as Record<string, unknown>)),
    configs: configRows.map((r) => mapConfig(r as Record<string, unknown>, canSeeSecrets)),
    operationalTx: (opTxRes.data || []).map((r) => mapOperationalTx(r as Record<string, unknown>)),
    cashCategories: (catsRes.data || []).map((r) => mapCategory(r as Record<string, unknown>)),
    inventoryItems: (invItemsRes.data || []).map((r) => mapInventoryItem(r as Record<string, unknown>)),
    inventoryMovements: (invMovesRes.data || []).map((r) =>
      mapInventoryMovement(r as Record<string, unknown>)
    ),
  };
}

export async function createServicePlanRow(
  member: AuthenticatedMember,
  payload: Record<string, unknown>
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const id = makeSafeId('plan');
  const { error } = await supabase.from('service_plans').insert({
    id,
    name: String(payload.name || '').trim().slice(0, 80),
    download_mbps: Math.max(1, Number(payload.downloadMbps) || 20),
    upload_mbps: Math.max(1, Number(payload.uploadMbps) || 10),
    price_idr: Math.max(0, Number(payload.priceIdr) || 0),
    mikrotik_profile: String(payload.mikrotikProfile || '').trim().slice(0, 80),
    is_active: Boolean(payload.isActive ?? true),
    owner_id: member.id,
  });
  assertNoError(error, 'create_plan');
  return id;
}

export async function updateServicePlanRow(
  planId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (payload.name !== undefined) updates.name = String(payload.name).trim().slice(0, 80);
  if (payload.downloadMbps !== undefined)
    updates.download_mbps = Math.max(1, Number(payload.downloadMbps) || 20);
  if (payload.uploadMbps !== undefined)
    updates.upload_mbps = Math.max(1, Number(payload.uploadMbps) || 10);
  if (payload.priceIdr !== undefined)
    updates.price_idr = Math.max(0, Number(payload.priceIdr) || 0);
  if (payload.mikrotikProfile !== undefined)
    updates.mikrotik_profile = String(payload.mikrotikProfile).trim().slice(0, 80);
  if (payload.isActive !== undefined) updates.is_active = Boolean(payload.isActive);

  const { error } = await supabase.from('service_plans').update(updates).eq('id', planId);
  assertNoError(error, 'update_plan');
}

export async function deleteServicePlanRow(planId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('service_plans').delete().eq('id', planId);
  assertNoError(error, 'delete_plan');
}

export async function createCustomerRow(
  member: AuthenticatedMember,
  payload: Record<string, unknown>
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const id = makeSafeId('cust');
  const { error } = await supabase.from('customers').insert({
    id,
    full_name: String(payload.fullName || '').trim().slice(0, 100),
    phone: sanitizePhone(String(payload.phone || '')).slice(0, 20),
    address: String(payload.address || '').trim().slice(0, 200),
    odp_code: String(payload.odpCode || '').trim().slice(0, 40),
    pppoe_user: String(payload.pppoeUser || '').trim().slice(0, 60),
    ip_address: String(payload.ipAddress || '').trim().slice(0, 45),
    plan_id: String(payload.planId || '').slice(0, 80),
    plan_name: String(payload.planName || '').slice(0, 80),
    monthly_fee: Math.max(0, Number(payload.monthlyFee) || 0),
    due_day: Math.min(28, Math.max(1, Number(payload.dueDay) || 10)),
    status: String(payload.status || 'active'),
    joined_date: String(payload.joinedDate || getTodayIso()).slice(0, 10),
    terminated_date: '',
    termination_reason: '',
    owner_id: member.id,
  });
  assertNoError(error, 'create_customer');
  return id;
}

export async function updateCustomerRow(
  customerId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (payload.fullName !== undefined) updates.full_name = String(payload.fullName).trim().slice(0, 100);
  if (payload.phone !== undefined) updates.phone = sanitizePhone(String(payload.phone)).slice(0, 20);
  if (payload.address !== undefined) updates.address = String(payload.address).trim().slice(0, 200);
  if (payload.odpCode !== undefined) updates.odp_code = String(payload.odpCode).trim().slice(0, 40);
  if (payload.pppoeUser !== undefined) updates.pppoe_user = String(payload.pppoeUser).trim().slice(0, 60);
  if (payload.ipAddress !== undefined) updates.ip_address = String(payload.ipAddress).trim().slice(0, 45);
  if (payload.planId !== undefined) updates.plan_id = String(payload.planId).slice(0, 80);
  if (payload.planName !== undefined) updates.plan_name = String(payload.planName).slice(0, 80);
  if (payload.monthlyFee !== undefined) updates.monthly_fee = Math.max(0, Number(payload.monthlyFee) || 0);
  if (payload.dueDay !== undefined) updates.due_day = Math.min(28, Math.max(1, Number(payload.dueDay) || 10));

  const { error } = await supabase.from('customers').update(updates).eq('id', customerId);
  assertNoError(error, 'update_customer');
}

export async function updateCustomerStatusRow(
  customerId: string,
  status: 'active' | 'suspended' | 'terminated',
  reason?: string
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('customers')
    .update({
      status,
      terminated_date: status === 'terminated' ? getTodayIso() : '',
      termination_reason: status === 'terminated' ? String(reason || 'Berhenti berlangganan').slice(0, 160) : '',
      updated_at: new Date().toISOString(),
    })
    .eq('id', customerId);
  assertNoError(error, 'update_customer_status');
}

export async function deleteCustomerRow(customerId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('customers').delete().eq('id', customerId);
  assertNoError(error, 'delete_customer');
}

function parseRateMbps(rateLimit?: string): { uploadMbps: number; downloadMbps: number } {
  const raw = String(rateLimit || '').trim();
  const firstToken = raw.split(/\s+/)[0] || '';
  if (!firstToken.includes('/')) {
    return { uploadMbps: 10, downloadMbps: 20 };
  }
  const parsePart = (part: string) => {
    const clean = part.trim().toLowerCase();
    const num = parseFloat(clean.replace(/[^0-9.]/g, '')) || 0;
    if (clean.endsWith('k')) return Math.max(1, Math.round(num / 1000));
    if (clean.endsWith('g')) return Math.max(1, Math.round(num * 1000));
    return Math.max(1, Math.round(num || 10));
  };
  const [upPart, downPart] = firstToken.split('/');
  return {
    uploadMbps: parsePart(upPart),
    downloadMbps: parsePart(downPart),
  };
}

export async function syncMikrotikCustomersRows(
  member: AuthenticatedMember,
  secrets: Array<{
    name: string;
    profile?: string;
    remoteAddress?: string;
    disabled?: boolean;
    comment?: string;
  }>,
  profiles: Array<{
    name: string;
    rateLimit?: string;
  }>
): Promise<{ importedCount: number; updatedCount: number; createdPlansCount: number }> {
  const supabase = getSupabaseAdmin();
  const [plansRes, custRes] = await Promise.all([
    supabase.from('service_plans').select('*'),
    supabase.from('customers').select('*'),
  ]);
  assertNoError(plansRes.error, 'sync_fetch_plans');
  assertNoError(custRes.error, 'sync_fetch_customers');

  const planList = (plansRes.data || []) as Record<string, unknown>[];
  const planByProfile = new Map<string, Record<string, unknown>>();
  for (const p of planList) {
    const prof = String(p.mikrotik_profile || '').trim().toLowerCase();
    if (prof) planByProfile.set(prof, p);
    const nm = String(p.name || '').trim().toLowerCase();
    if (nm && !planByProfile.has(nm)) planByProfile.set(nm, p);
  }

  const profileMeta = new Map<string, { name: string; rateLimit?: string }>();
  for (const pr of profiles) {
    if (pr.name) profileMeta.set(pr.name.trim().toLowerCase(), pr);
  }

  let createdPlansCount = 0;
  const newPlansToInsert: Record<string, unknown>[] = [];

  for (const sec of secrets) {
    const profKey = String(sec.profile || 'default').trim().toLowerCase();
    if (!profKey || planByProfile.has(profKey)) continue;
    const meta = profileMeta.get(profKey);
    const { uploadMbps, downloadMbps } = parseRateMbps(meta?.rateLimit);
    const planId = makeSafeId('plan');
    const profOriginal = String(sec.profile || 'default').trim().slice(0, 80);
    const planRow = {
      id: planId,
      name: `${profOriginal} (${downloadMbps} Mbps)`.slice(0, 80),
      download_mbps: downloadMbps,
      upload_mbps: uploadMbps,
      price_idr: Math.max(100000, downloadMbps * 10000),
      mikrotik_profile: profOriginal,
      is_active: true,
      owner_id: member.id,
    };
    newPlansToInsert.push(planRow);
    planByProfile.set(profKey, planRow);
    createdPlansCount += 1;
  }

  if (newPlansToInsert.length > 0) {
    const { error: planErr } = await supabase.from('service_plans').insert(newPlansToInsert);
    assertNoError(planErr, 'sync_insert_plans');
  }

  const existingByPppoe = new Map<string, Record<string, unknown>>();
  for (const c of (custRes.data || []) as Record<string, unknown>[]) {
    const u = String(c.pppoe_user || '').trim().toLowerCase();
    if (u) existingByPppoe.set(u, c);
  }

  let importedCount = 0;
  let updatedCount = 0;
  const toInsert: Record<string, unknown>[] = [];
  const today = getTodayIso();

  for (const sec of secrets) {
    const pppoeUser = String(sec.name || '').trim().slice(0, 60);
    if (!pppoeUser) continue;

    const profName = String(sec.profile || 'default').trim();
    const matchedPlan = planByProfile.get(profName.toLowerCase()) || planList[0] || newPlansToInsert[0];
    const nextStatus = sec.disabled ? 'suspended' : 'active';
    const existing = existingByPppoe.get(pppoeUser.toLowerCase());

    if (!existing) {
      toInsert.push({
        id: makeSafeId('cust'),
        full_name: String(sec.comment || pppoeUser).trim().slice(0, 100),
        phone: '',
        address: 'Sinkronisasi MikroTik',
        odp_code: 'MIKROTIK-SYNC',
        pppoe_user: pppoeUser,
        ip_address: String(sec.remoteAddress || '').trim().slice(0, 45),
        plan_id: matchedPlan ? String(matchedPlan.id) : '',
        plan_name: matchedPlan ? String(matchedPlan.name) : profName,
        monthly_fee: matchedPlan ? Number(matchedPlan.price_idr || 0) : 150000,
        due_day: 10,
        status: nextStatus,
        joined_date: today,
        terminated_date: '',
        termination_reason: '',
        owner_id: member.id,
      });
      importedCount += 1;
    } else {
      const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (sec.remoteAddress && sec.remoteAddress.trim()) {
        updates.ip_address = sec.remoteAddress.trim().slice(0, 45);
      }
      if (matchedPlan && String(existing.plan_id || '') !== String(matchedPlan.id)) {
        updates.plan_id = String(matchedPlan.id);
        updates.plan_name = String(matchedPlan.name);
        updates.monthly_fee = Number(matchedPlan.price_idr || 0);
      }
      if (String(existing.status || '') !== 'terminated') {
        updates.status = nextStatus;
      }
      const { error: updErr } = await supabase
        .from('customers')
        .update(updates)
        .eq('id', String(existing.id));
      assertNoError(updErr, 'sync_update_customer');
      updatedCount += 1;
    }
  }

  if (toInsert.length > 0) {
    const { error: insErr } = await supabase.from('customers').insert(toInsert);
    assertNoError(insErr, 'sync_insert_customers');
  }

  return { importedCount, updatedCount, createdPlansCount };
}

export async function generateMonthlyInvoicesRows(
  member: AuthenticatedMember,
  period: string
): Promise<number> {
  const supabase = getSupabaseAdmin();
  const [custRes, invRes] = await Promise.all([
    supabase.from('customers').select('*').neq('status', 'terminated'),
    supabase.from('invoices').select('customer_id, period').eq('period', period),
  ]);
  assertNoError(custRes.error, 'gen_invoices_cust');
  assertNoError(invRes.error, 'gen_invoices_existing');

  const existingSet = new Set(
    (invRes.data || []).map((r) => `${r.customer_id}::${r.period}`)
  );

  const today = getTodayIso();
  const [yStr, mStr] = period.split('-');
  const toInsert: Record<string, unknown>[] = [];

  for (const cust of custRes.data || []) {
    const key = `${cust.id}::${period}`;
    if (existingSet.has(key)) continue;

    const dueDate = `${yStr}-${mStr}-${String(Math.min(28, Number(cust.due_day) || 10)).padStart(2, '0')}`;
    const invStatus = dueDate < today ? 'overdue' : 'unpaid';
    const shortSuffix = String(cust.id).slice(-4).toUpperCase();

    toInsert.push({
      id: makeSafeId('inv'),
      invoice_number: `INV-${period.replace('-', '')}-${shortSuffix}`,
      customer_id: cust.id,
      customer_name: cust.full_name,
      customer_phone: cust.phone,
      plan_name: cust.plan_name,
      period,
      amount: cust.monthly_fee,
      due_date: dueDate,
      status: invStatus,
      paid_date: '',
      wa_status: 'pending',
      wa_last_sent_at: '',
      reminder_count: 0,
      owner_id: member.id,
    });
  }

  if (toInsert.length === 0) return 0;
  const { error } = await supabase.from('invoices').insert(toInsert);
  assertNoError(error, 'insert_generated_invoices');
  return toInsert.length;
}

export async function markInvoicePaidRow(invoiceId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('invoices')
    .update({
      status: 'paid',
      paid_date: getTodayIso(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', invoiceId);
  assertNoError(error, 'mark_invoice_paid');
}

export async function deleteInvoiceRow(invoiceId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('invoices').delete().eq('id', invoiceId);
  assertNoError(error, 'delete_invoice');
}

export async function recordWaDispatchRows(
  member: AuthenticatedMember,
  invoiceId: string,
  params: {
    method: 'gateway_api' | 'wa_me' | 'pdf_print';
    logStatus: 'sent' | 'failed' | 'opened';
    waStatus: 'pending' | 'sent' | 'failed';
    messagePreview: string;
    responseDetail: string;
  }
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: inv, error: invErr } = await supabase
    .from('invoices')
    .select('*')
    .eq('id', invoiceId)
    .maybeSingle();
  assertNoError(invErr, 'find_invoice_wa');
  if (!inv) throw new Error('Invoice tidak ditemukan.');

  const { error: logErr } = await supabase.from('wa_logs').insert({
    id: makeSafeId('wlog'),
    invoice_id: inv.id,
    customer_id: inv.customer_id,
    customer_name: inv.customer_name,
    phone: inv.customer_phone,
    method: params.method,
    status: params.logStatus,
    message_preview: String(params.messagePreview || '').slice(0, 300),
    response_detail: String(params.responseDetail || '').slice(0, 200),
    owner_id: member.id,
  });
  assertNoError(logErr, 'insert_wa_log');

  if (params.method !== 'pdf_print') {
    const { error: updErr } = await supabase
      .from('invoices')
      .update({
        wa_status: params.waStatus,
        wa_last_sent_at: new Date().toISOString(),
        reminder_count: Number(inv.reminder_count || 0) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', invoiceId);
    assertNoError(updErr, 'update_invoice_wa');
  }
}

export async function createInstallationRow(
  member: AuthenticatedMember,
  payload: Record<string, unknown>
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const id = makeSafeId('inst');
  const ticketCode = `PSB-${getCurrentPeriod().replace('-', '')}-${id.slice(-4).toUpperCase()}`;
  const { error } = await supabase.from('installations').insert({
    id,
    ticket_code: ticketCode,
    prospect_name: String(payload.prospectName || '').trim().slice(0, 100),
    phone: sanitizePhone(String(payload.phone || '')).slice(0, 20),
    address: String(payload.address || '').trim().slice(0, 200),
    odp_location: String(payload.odpLocation || '').trim().slice(0, 60),
    plan_id: String(payload.planId || '').slice(0, 80),
    plan_name: String(payload.planName || '').slice(0, 80),
    scheduled_date: String(payload.scheduledDate || getTodayIso()).slice(0, 10),
    scheduled_time: String(payload.scheduledTime || '09:00').slice(0, 10),
    technician: String(payload.technician || '').trim().slice(0, 80),
    ont_notes: String(payload.ontNotes || '').trim().slice(0, 200),
    status: String(payload.status || 'scheduled'),
    linked_customer_id: '',
    owner_id: member.id,
  });
  assertNoError(error, 'create_installation');
  return id;
}

export async function updateInstallationStatusRow(
  installId: string,
  status: string,
  notes?: string
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const updates: Record<string, unknown> = {
    status,
    updated_at: new Date().toISOString(),
  };
  if (notes !== undefined) updates.ont_notes = String(notes).trim().slice(0, 200);
  const { error } = await supabase.from('installations').update(updates).eq('id', installId);
  assertNoError(error, 'update_installation_status');
}

export async function completeInstallationRow(
  member: AuthenticatedMember,
  installId: string,
  params: { planId: string; pppoeUser: string; ipAddress: string; dueDay: number }
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const { data: install, error: instErr } = await supabase
    .from('installations')
    .select('*')
    .eq('id', installId)
    .maybeSingle();
  assertNoError(instErr, 'find_install');
  if (!install) throw new Error('Tiket pemasangan tidak ditemukan.');

  const { data: plan, error: planErr } = await supabase
    .from('service_plans')
    .select('*')
    .eq('id', params.planId || install.plan_id)
    .maybeSingle();
  assertNoError(planErr, 'find_plan_install');
  if (!plan) throw new Error('Paket layanan tidak ditemukan.');

  const custId = makeSafeId('cust');
  const today = getTodayIso();
  const { error: custErr } = await supabase.from('customers').insert({
    id: custId,
    full_name: install.prospect_name,
    phone: install.phone,
    address: install.address,
    odp_code: install.odp_location,
    pppoe_user: params.pppoeUser.trim().slice(0, 60),
    ip_address: params.ipAddress.trim().slice(0, 45),
    plan_id: plan.id,
    plan_name: plan.name,
    monthly_fee: plan.price_idr,
    due_day: Math.min(28, Math.max(1, Number(params.dueDay) || 10)),
    status: 'active',
    joined_date: today,
    terminated_date: '',
    termination_reason: '',
    owner_id: member.id,
  });
  assertNoError(custErr, 'activate_customer_from_install');

  const { error: updErr } = await supabase
    .from('installations')
    .update({
      status: 'completed',
      linked_customer_id: custId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', installId);
  assertNoError(updErr, 'complete_install_ticket');

  return custId;
}

export async function saveIntegrationConfigRow(
  member: AuthenticatedMember,
  configId: string,
  values: Record<string, unknown>
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const safeId = configId || 'cfg_default';
  const { error } = await supabase.from('integration_config').upsert(
    {
      id: safeId,
      isp_name: String(values.ispName || 'NetPulse RT/RW Net').trim().slice(0, 100),
      isp_address: String(values.ispAddress || '').trim().slice(0, 200),
      isp_phone: sanitizePhone(String(values.ispPhone || '')).slice(0, 20),
      mikrotik_host: String(values.mikrotikHost || '').trim().slice(0, 120),
      mikrotik_port: Math.min(65535, Math.max(1, Number(values.mikrotikPort) || 443)),
      mikrotik_user: String(values.mikrotikUser || '').trim().slice(0, 60),
      mikrotik_password: String(values.mikrotikPassword || '').slice(0, 120),
      mikrotik_use_tls: Boolean(values.mikrotikUseTls),
      mikrotik_interface: String(values.mikrotikInterface || 'ether1-ISP').trim().slice(0, 40),
      simulator_enabled: Boolean(values.simulatorEnabled),
      wa_provider: String(values.waProvider || 'wa_me_only'),
      wa_endpoint: String(values.waEndpoint || '').trim().slice(0, 250),
      wa_api_key: String(values.waApiKey || '').trim().slice(0, 160),
      wa_template: String(values.waTemplate || DEFAULT_WA_TEMPLATE).trim().slice(0, 600),
      owner_id: member.id,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  assertNoError(error, 'save_config');
}

export async function createOperationalTxRow(
  member: AuthenticatedMember,
  payload: Record<string, unknown>
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const txId = makeSafeId('optx');
  const evidence = payload.evidence as
    | { fileName: string; mimeType: string; sizeBytes: number; dataUrl: string }
    | null
    | undefined;
  let evidenceId = '';
  let evidenceName = '';

  if (evidence && evidence.dataUrl) {
    evidenceId = makeSafeId('evd');
    evidenceName = String(evidence.fileName || 'bukti').slice(0, 140);
    const { error: evErr } = await supabase.from('operational_evidences').insert({
      id: evidenceId,
      transaction_id: txId,
      file_name: evidenceName,
      mime_type: String(evidence.mimeType || 'image/jpeg'),
      size_bytes: Math.max(0, Number(evidence.sizeBytes) || 0),
      data_url: String(evidence.dataUrl),
      owner_id: member.id,
    });
    assertNoError(evErr, 'insert_op_evidence');
  }

  const { error } = await supabase.from('operational_transactions').insert({
    id: txId,
    tx_type: String(payload.txType || 'outflow'),
    category: String(payload.category || '').trim().slice(0, 80),
    description: String(payload.description || '').trim().slice(0, 180),
    amount: Math.max(0, Number(payload.amount) || 0),
    tx_date: String(payload.txDate || getTodayIso()).slice(0, 10),
    payment_method: String(payload.paymentMethod || 'transfer'),
    notes: String(payload.notes || '').trim().slice(0, 300),
    evidence_id: evidenceId,
    evidence_name: evidenceName,
    person_name: String(payload.personName || '').trim().slice(0, 100),
    owner_id: member.id,
  });
  assertNoError(error, 'insert_op_tx');
  return txId;
}

export async function updateOperationalTxRow(
  member: AuthenticatedMember,
  txId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: existing, error: findErr } = await supabase
    .from('operational_transactions')
    .select('*')
    .eq('id', txId)
    .maybeSingle();
  assertNoError(findErr, 'find_op_tx');
  if (!existing) throw new Error('Transaksi operasional tidak ditemukan.');

  let evidenceId = String(existing.evidence_id || '');
  let evidenceName = String(existing.evidence_name || '');

  const evidence = payload.evidence as
    | { fileName: string; mimeType: string; sizeBytes: number; dataUrl: string }
    | null
    | undefined;
  const evidenceAction = String(payload.evidenceAction || '');
  const removeEvidence = Boolean(payload.removeEvidence) || evidenceAction === 'remove';

  if (evidence && evidence.dataUrl && evidenceAction !== 'remove') {
    if (evidenceId) {
      await supabase.from('operational_evidences').delete().eq('id', evidenceId);
    }
    evidenceId = makeSafeId('evd');
    evidenceName = String(evidence.fileName || 'bukti').slice(0, 140);
    const { error: evErr } = await supabase.from('operational_evidences').insert({
      id: evidenceId,
      transaction_id: txId,
      file_name: evidenceName,
      mime_type: String(evidence.mimeType || 'image/jpeg'),
      size_bytes: Math.max(0, Number(evidence.sizeBytes) || 0),
      data_url: String(evidence.dataUrl),
      owner_id: member.id,
    });
    assertNoError(evErr, 'replace_op_evidence');
  } else if (removeEvidence && evidenceId) {
    await supabase.from('operational_evidences').delete().eq('id', evidenceId);
    evidenceId = '';
    evidenceName = '';
  }

  const { error } = await supabase
    .from('operational_transactions')
    .update({
      tx_type: String(payload.txType || existing.tx_type),
      category: String(payload.category || existing.category).trim().slice(0, 80),
      description: String(payload.description || existing.description).trim().slice(0, 180),
      amount: Math.max(0, Number(payload.amount ?? existing.amount) || 0),
      tx_date: String(payload.txDate || existing.tx_date).slice(0, 10),
      payment_method: String(payload.paymentMethod || existing.payment_method),
      notes: String(payload.notes ?? existing.notes).trim().slice(0, 300),
      evidence_id: evidenceId,
      evidence_name: evidenceName,
      person_name: String(payload.personName ?? existing.person_name).trim().slice(0, 100),
      updated_at: new Date().toISOString(),
    })
    .eq('id', txId);
  assertNoError(error, 'update_op_tx');
}

export async function deleteOperationalTxRow(txId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: existing } = await supabase
    .from('operational_transactions')
    .select('evidence_id')
    .eq('id', txId)
    .maybeSingle();

  if (existing?.evidence_id) {
    await supabase.from('operational_evidences').delete().eq('id', existing.evidence_id);
  }
  const { error } = await supabase.from('operational_transactions').delete().eq('id', txId);
  assertNoError(error, 'delete_op_tx');
}

export async function fetchEvidenceRow(kind: 'operational' | 'inventory', evidenceId: string) {
  const supabase = getSupabaseAdmin();
  const table = kind === 'operational' ? 'operational_evidences' : 'inventory_evidences';
  const { data, error } = await supabase.from(table).select('*').eq('id', evidenceId).maybeSingle();
  assertNoError(error, `fetch_evidence_${kind}`);
  if (!data) return null;

  return {
    id: String(data.id),
    transactionId: data.transaction_id ? String(data.transaction_id) : undefined,
    movementId: data.movement_id ? String(data.movement_id) : undefined,
    docKind: data.doc_kind ? String(data.doc_kind) : undefined,
    fileName: String(data.file_name || ''),
    mimeType: String(data.mime_type || 'image/jpeg'),
    sizeBytes: Number(data.size_bytes || 0),
    dataUrl: String(data.data_url || ''),
    ownerId: String(data.owner_id || ''),
    createdAt: data.created_at ? String(data.created_at) : undefined,
  };
}

export async function createCashCategoryRow(
  member: AuthenticatedMember,
  name: string,
  txType: 'inflow' | 'outflow'
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const id = makeSafeId('cat');
  const { error } = await supabase.from('cash_categories').insert({
    id,
    name: name.trim().slice(0, 60),
    tx_type: txType,
    owner_id: member.id,
  });
  assertNoError(error, 'create_cash_category');
  return id;
}

export async function deleteCashCategoryRow(categoryId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('cash_categories').delete().eq('id', categoryId);
  assertNoError(error, 'delete_cash_category');
}

export async function createInventoryItemRow(
  member: AuthenticatedMember,
  payload: Record<string, unknown>
): Promise<string> {
  const ownershipType = payload.ownershipType === 'consignment' ? 'consignment' : 'own';
  const cleanPartner =
    ownershipType === 'consignment' ? String(payload.partnerCompany || '').trim().slice(0, 120) : '';
  if (ownershipType === 'consignment' && cleanPartner.length < 2) {
    throw new Error(
      'Nama PT Mitra / Pemilik Barang wajib diisi minimal 2 karakter untuk kategori Inventory Mitra.'
    );
  }

  const supabase = getSupabaseAdmin();
  const id = makeSafeId('invt');
  const { error } = await supabase.from('inventory_items').insert({
    id,
    sku: String(payload.sku || '').trim().slice(0, 40).toUpperCase(),
    name: String(payload.name || '').trim().slice(0, 120),
    category: String(payload.category || '').trim().slice(0, 60),
    unit: String(payload.unit || 'Unit').trim().slice(0, 24) || 'Unit',
    current_stock: 0,
    min_stock: Math.max(0, Number(payload.minStock) || 0),
    total_in: 0,
    total_out: 0,
    location: String(payload.location || 'Gudang Utama').trim().slice(0, 100) || 'Gudang Utama',
    last_movement_date: '',
    ownership_type: ownershipType,
    partner_company: cleanPartner,
    last_movement_id: '',
    owner_id: member.id,
  });
  assertNoError(error, 'create_inventory_item');
  return id;
}

export async function updateInventoryItemRow(
  itemId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const ownershipType = payload.ownershipType === 'consignment' ? 'consignment' : 'own';
  const cleanPartner =
    ownershipType === 'consignment' ? String(payload.partnerCompany || '').trim().slice(0, 120) : '';
  if (ownershipType === 'consignment' && cleanPartner.length < 2) {
    throw new Error(
      'Nama PT Mitra / Pemilik Barang wajib diisi minimal 2 karakter untuk kategori Inventory Mitra.'
    );
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('inventory_items')
    .update({
      sku: String(payload.sku || '').trim().slice(0, 40).toUpperCase(),
      name: String(payload.name || '').trim().slice(0, 120),
      category: String(payload.category || '').trim().slice(0, 60),
      unit: String(payload.unit || 'Unit').trim().slice(0, 24) || 'Unit',
      min_stock: Math.max(0, Number(payload.minStock) || 0),
      location: String(payload.location || 'Gudang Utama').trim().slice(0, 100) || 'Gudang Utama',
      ownership_type: ownershipType,
      partner_company: cleanPartner,
      updated_at: new Date().toISOString(),
    })
    .eq('id', itemId);
  assertNoError(error, 'update_inventory_item');
}

export async function deleteInventoryItemRow(itemId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('inventory_items').delete().eq('id', itemId);
  assertNoError(error, 'delete_inventory_item');
}

export async function recordInventoryInboundRow(
  member: AuthenticatedMember,
  payload: Record<string, unknown>
): Promise<string> {
  const itemId = String(payload.itemId || '');
  const qty = Math.max(1, Math.floor(Number(payload.quantity) || 0));
  const suratJalan = payload.suratJalanEvidence as
    | { fileName: string; mimeType: string; sizeBytes: number; dataUrl: string }
    | undefined;
  const struk = payload.strukEvidence as
    | { fileName: string; mimeType: string; sizeBytes: number; dataUrl: string }
    | undefined;

  if (!suratJalan?.dataUrl) {
    throw new Error('Bukti foto Surat Jalan wajib diunggah untuk setiap barang masuk.');
  }
  if (!struk?.dataUrl) {
    throw new Error('Bukti foto Struk Pembelian wajib diunggah untuk setiap barang masuk.');
  }

  const supabase = getSupabaseAdmin();
  const { data: item, error: itemErr } = await supabase
    .from('inventory_items')
    .select('*')
    .eq('id', itemId)
    .maybeSingle();
  assertNoError(itemErr, 'find_item_inbound');
  if (!item) throw new Error('Barang inventory tidak ditemukan.');

  const movementId = makeSafeId('invm');
  const sjId = makeSafeId('inve');
  const strukId = makeSafeId('inve');
  const movementDate = String(payload.movementDate || getTodayIso()).slice(0, 10);
  const stockBefore = Number(item.current_stock || 0);
  const stockAfter = stockBefore + qty;
  const totalInAfter = Number(item.total_in || 0) + qty;
  const ownershipType = item.ownership_type === 'consignment' ? 'consignment' : 'own';
  const partnerCompany = ownershipType === 'consignment' ? String(item.partner_company || '') : '';

  const { error: evErr } = await supabase.from('inventory_evidences').insert([
    {
      id: sjId,
      movement_id: movementId,
      doc_kind: 'surat_jalan',
      file_name: String(suratJalan.fileName || 'surat-jalan').slice(0, 140),
      mime_type: String(suratJalan.mimeType || 'image/jpeg'),
      size_bytes: Math.max(0, Number(suratJalan.sizeBytes) || 0),
      data_url: String(suratJalan.dataUrl),
      owner_id: member.id,
    },
    {
      id: strukId,
      movement_id: movementId,
      doc_kind: 'struk_pembelian',
      file_name: String(struk.fileName || 'struk').slice(0, 140),
      mime_type: String(struk.mimeType || 'image/jpeg'),
      size_bytes: Math.max(0, Number(struk.sizeBytes) || 0),
      data_url: String(struk.dataUrl),
      owner_id: member.id,
    },
  ]);
  assertNoError(evErr, 'insert_inbound_evidences');

  const { error: moveErr } = await supabase.from('inventory_movements').insert({
    id: movementId,
    movement_type: 'in',
    item_id: item.id,
    item_sku: item.sku,
    item_name: item.name,
    unit: item.unit,
    quantity: qty,
    stock_before: stockBefore,
    stock_after: stockAfter,
    movement_date: movementDate,
    reference_number:
      String(payload.referenceNumber || '').trim().slice(0, 80) ||
      `SJ-${movementDate.replace(/-/g, '')}`,
    supplier_or_destination:
      String(payload.supplier || '').trim().slice(0, 140) || partnerCompany || 'Supplier',
    issued_by: '',
    taken_by: '',
    surat_jalan_evidence_id: sjId,
    surat_jalan_file_name: String(suratJalan.fileName || 'surat-jalan').slice(0, 140),
    struk_evidence_id: strukId,
    struk_file_name: String(struk.fileName || 'struk').slice(0, 140),
    notes: String(payload.notes || '').trim().slice(0, 300),
    ownership_type: ownershipType,
    partner_company: partnerCompany,
    owner_id: member.id,
  });
  assertNoError(moveErr, 'insert_inbound_movement');

  const { error: updErr } = await supabase
    .from('inventory_items')
    .update({
      current_stock: stockAfter,
      total_in: totalInAfter,
      last_movement_date: movementDate,
      last_movement_id: movementId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', item.id);
  assertNoError(updErr, 'update_item_inbound');

  return movementId;
}

export async function recordInventoryOutboundRow(
  member: AuthenticatedMember,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const itemId = String(payload.itemId || '');
  const qty = Math.max(1, Math.floor(Number(payload.quantity) || 0));
  const issuedBy = String(payload.issuedBy || '').trim().slice(0, 100);
  const takenBy = String(payload.takenBy || '').trim().slice(0, 100);

  if (issuedBy.length < 2) {
    throw new Error('Nama petugas yang mengeluarkan barang wajib diisi.');
  }
  if (takenBy.length < 2) {
    throw new Error('Nama teknisi / pihak yang mengambil barang wajib diisi.');
  }

  const supabase = getSupabaseAdmin();
  const { data: item, error: itemErr } = await supabase
    .from('inventory_items')
    .select('*')
    .eq('id', itemId)
    .maybeSingle();
  assertNoError(itemErr, 'find_item_outbound');
  if (!item) throw new Error('Barang inventory tidak ditemukan.');

  const stockBefore = Number(item.current_stock || 0);
  if (qty > stockBefore) {
    throw new Error(
      `Stok "${item.name}" tidak mencukupi (tersedia ${stockBefore} ${item.unit}, diminta ${qty} ${item.unit}).`
    );
  }

  const movementDate = String(payload.movementDate || getTodayIso()).slice(0, 10);
  const ym = movementDate.slice(0, 7).replace('-', '');
  const { count } = await supabase
    .from('inventory_movements')
    .select('id', { count: 'exact' })
    .eq('movement_type', 'out')
    .limit(1);

  const seq = String((count || 0) + 1).padStart(3, '0');
  const suffix = String(Date.now()).slice(-3);
  const ownershipType = item.ownership_type === 'consignment' ? 'consignment' : 'own';
  const partnerCompany = ownershipType === 'consignment' ? String(item.partner_company || '') : '';
  const doPrefix = ownershipType === 'consignment' ? 'DO-PT' : 'DO';
  const doNumber = `${doPrefix}-${ym}-${seq}-${suffix}`;

  const movementId = makeSafeId('invm');
  const stockAfter = stockBefore - qty;
  const totalOutAfter = Number(item.total_out || 0) + qty;

  const { data: insertedMove, error: moveErr } = await supabase
    .from('inventory_movements')
    .insert({
      id: movementId,
      movement_type: 'out',
      item_id: item.id,
      item_sku: item.sku,
      item_name: item.name,
      unit: item.unit,
      quantity: qty,
      stock_before: stockBefore,
      stock_after: stockAfter,
      movement_date: movementDate,
      reference_number: doNumber,
      supplier_or_destination:
        String(payload.destination || '').trim().slice(0, 160) || 'Operasional Lapangan',
      issued_by: issuedBy,
      taken_by: takenBy,
      surat_jalan_evidence_id: '',
      surat_jalan_file_name: '',
      struk_evidence_id: '',
      struk_file_name: '',
      notes: String(payload.notes || '').trim().slice(0, 300),
      ownership_type: ownershipType,
      partner_company: partnerCompany,
      owner_id: member.id,
    })
    .select()
    .single();
  assertNoError(moveErr, 'insert_outbound_movement');

  const { error: updErr } = await supabase
    .from('inventory_items')
    .update({
      current_stock: stockAfter,
      total_out: totalOutAfter,
      last_movement_date: movementDate,
      last_movement_id: movementId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', item.id);
  assertNoError(updErr, 'update_item_outbound');

  return mapInventoryMovement((insertedMove || {}) as Record<string, unknown>);
}

export async function seedInitialIspRows(member: AuthenticatedMember): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: existingCustomers } = await supabase
    .from('customers')
    .select('id')
    .limit(1);
  if (existingCustomers && existingCustomers.length > 0) return;

  const p1 = makeSafeId('plan');
  const p2 = makeSafeId('plan');
  const p3 = makeSafeId('plan');

  await supabase.from('service_plans').insert([
    {
      id: p1,
      name: 'Home Lite 20 Mbps',
      download_mbps: 20,
      upload_mbps: 10,
      price_idr: 165000,
      mikrotik_profile: 'pppoe-20M',
      is_active: true,
      owner_id: member.id,
    },
    {
      id: p2,
      name: 'Family Stream 35 Mbps',
      download_mbps: 35,
      upload_mbps: 15,
      price_idr: 250000,
      mikrotik_profile: 'pppoe-35M',
      is_active: true,
      owner_id: member.id,
    },
    {
      id: p3,
      name: 'SOHO Pro 50 Mbps',
      download_mbps: 50,
      upload_mbps: 25,
      price_idr: 375000,
      mikrotik_profile: 'pppoe-50M',
      is_active: true,
      owner_id: member.id,
    },
  ]);

  const currentPeriod = getCurrentPeriod();
  const prevPeriod = shiftPeriod(currentPeriod, -1);
  const c1 = makeSafeId('cust');
  const c2 = makeSafeId('cust');
  const c3 = makeSafeId('cust');

  await supabase.from('customers').insert([
    {
      id: c1,
      full_name: 'Ahmad Fauzi',
      phone: '6281290001101',
      address: 'Jl. Melati Blok A2 No. 14',
      odp_code: 'ODP-RW05-01',
      pppoe_user: 'ahmad_fauzi',
      ip_address: '10.10.20.11',
      plan_id: p2,
      plan_name: 'Family Stream 35 Mbps',
      monthly_fee: 250000,
      due_day: 10,
      status: 'active',
      joined_date: `${prevPeriod}-03`,
      terminated_date: '',
      termination_reason: '',
      owner_id: member.id,
    },
    {
      id: c2,
      full_name: 'Rina Marlina',
      phone: '6281390002202',
      address: 'Perum Taman Indah B4/08',
      odp_code: 'ODP-RW05-02',
      pppoe_user: 'rina_marlina',
      ip_address: '10.10.20.12',
      plan_id: p1,
      plan_name: 'Home Lite 20 Mbps',
      monthly_fee: 165000,
      due_day: 5,
      status: 'active',
      joined_date: `${currentPeriod}-02`,
      terminated_date: '',
      termination_reason: '',
      owner_id: member.id,
    },
    {
      id: c3,
      full_name: 'Warung Kopi Nusantara',
      phone: '6285790003303',
      address: 'Ruko Pasar Baru Kav. 9',
      odp_code: 'ODP-PASAR-01',
      pppoe_user: 'kopi_nusantara',
      ip_address: '10.10.20.13',
      plan_id: p3,
      plan_name: 'SOHO Pro 50 Mbps',
      monthly_fee: 375000,
      due_day: 15,
      status: 'suspended',
      joined_date: `${prevPeriod}-08`,
      terminated_date: '',
      termination_reason: '',
      owner_id: member.id,
    },
  ]);

  await supabase.from('invoices').insert([
    {
      id: makeSafeId('inv'),
      invoice_number: `INV-${currentPeriod.replace('-', '')}-1101`,
      customer_id: c1,
      customer_name: 'Ahmad Fauzi',
      customer_phone: '6281290001101',
      plan_name: 'Family Stream 35 Mbps',
      period: currentPeriod,
      amount: 250000,
      due_date: `${currentPeriod}-10`,
      status: 'paid',
      paid_date: `${currentPeriod}-09`,
      wa_status: 'sent',
      wa_last_sent_at: new Date().toISOString(),
      reminder_count: 1,
      owner_id: member.id,
    },
    {
      id: makeSafeId('inv'),
      invoice_number: `INV-${currentPeriod.replace('-', '')}-2202`,
      customer_id: c2,
      customer_name: 'Rina Marlina',
      customer_phone: '6281390002202',
      plan_name: 'Home Lite 20 Mbps',
      period: currentPeriod,
      amount: 165000,
      due_date: `${currentPeriod}-05`,
      status: 'overdue',
      paid_date: '',
      wa_status: 'pending',
      wa_last_sent_at: '',
      reminder_count: 0,
      owner_id: member.id,
    },
  ]);

  await supabase.from('installations').insert([
    {
      id: makeSafeId('inst'),
      ticket_code: `PSB-${currentPeriod.replace('-', '')}-001`,
      prospect_name: 'Budi Santoso',
      phone: '6281211223344',
      address: 'Jl. Anggrek Blok C No. 19',
      odp_location: 'ODP-RW06-03',
      plan_id: p2,
      plan_name: 'Family Stream 35 Mbps',
      scheduled_date: getTodayIso(),
      scheduled_time: '10:30',
      technician: 'Dimas Teknisi',
      ont_notes: 'Tarik dropcore 120m + ONT ZTE F609',
      status: 'installing',
      linked_customer_id: '',
      owner_id: member.id,
    },
  ]);
}

export async function seedOperationalSampleRows(member: AuthenticatedMember): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: existingTx } = await supabase
    .from('operational_transactions')
    .select('id')
    .limit(1);
  if (existingTx && existingTx.length > 0) return;

  const today = getTodayIso();
  await supabase.from('operational_transactions').insert([
    {
      id: makeSafeId('optx'),
      tx_type: 'outflow',
      category: 'Pembayaran Uplink POP',
      description: 'Tagihan Bandwidth Uplink Metro-E 200 Mbps',
      amount: 2250000,
      tx_date: today,
      payment_method: 'transfer',
      notes: 'Invoice bulanan vendor uplink POP',
      person_name: member.displayName,
      owner_id: member.id,
    },
    {
      id: makeSafeId('optx'),
      tx_type: 'outflow',
      category: 'Material Instalasi',
      description: 'Pembelian Kabel Dropcore 1000m + 10x ODP 8 Port',
      amount: 1450000,
      tx_date: today,
      payment_method: 'transfer',
      notes: 'Stok material instalasi pelanggan baru',
      person_name: member.displayName,
      owner_id: member.id,
    },
    {
      id: makeSafeId('optx'),
      tx_type: 'inflow',
      category: 'Biaya Pasang Baru (PSB)',
      description: 'Biaya Registrasi & PSB 2 Pelanggan Baru',
      amount: 500000,
      tx_date: today,
      payment_method: 'cash',
      notes: 'Dibayar tunai saat aktivasi teknisi',
      person_name: member.displayName,
      owner_id: member.id,
    },
  ]);
}

export async function seedInventorySampleRows(member: AuthenticatedMember): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data: existingItems } = await supabase
    .from('inventory_items')
    .select('id')
    .limit(1);
  if (existingItems && existingItems.length > 0) return;

  const today = getTodayIso();
  const ym = getCurrentPeriod().replace('-', '');
  const idOwn1 = makeSafeId('invt');
  const idOwn2 = makeSafeId('invt');
  const idMitra1 = makeSafeId('invt');

  await supabase.from('inventory_items').insert([
    {
      id: idOwn1,
      sku: 'ONT-ZTE-F609',
      name: 'ONT ZTE F609 Dual Band',
      category: 'ONT / Router / CPE',
      unit: 'Unit',
      current_stock: 14,
      min_stock: 5,
      total_in: 20,
      total_out: 6,
      location: 'Rak A-02 (Gudang Milik Sendiri)',
      last_movement_date: today,
      ownership_type: 'own',
      partner_company: '',
      owner_id: member.id,
    },
    {
      id: idOwn2,
      sku: 'KBL-DC-1C',
      name: 'Kabel Fiber Dropcore 1 Core 1000m',
      category: 'Kabel & Fiber Optik',
      unit: 'Roll',
      current_stock: 4,
      min_stock: 2,
      total_in: 6,
      total_out: 2,
      location: 'Rak A-01 (Gudang Milik Sendiri)',
      last_movement_date: today,
      ownership_type: 'own',
      partner_company: '',
      owner_id: member.id,
    },
    {
      id: idMitra1,
      sku: 'PT-ONT-HUAWEI',
      name: 'ONT Huawei HG8245H5 (Inventory Mitra)',
      category: 'ONT / Router / CPE',
      unit: 'Unit',
      current_stock: 10,
      min_stock: 4,
      total_in: 12,
      total_out: 2,
      location: 'Zona Inventory Mitra — Rak M-01',
      last_movement_date: today,
      ownership_type: 'consignment',
      partner_company: 'PT Fiberindo Nusantara',
      owner_id: member.id,
    },
  ]);

  await supabase.from('inventory_movements').insert([
    {
      id: makeSafeId('invm'),
      movement_type: 'out',
      item_id: idOwn1,
      item_sku: 'ONT-ZTE-F609',
      item_name: 'ONT ZTE F609 Dual Band',
      unit: 'Unit',
      quantity: 6,
      stock_before: 20,
      stock_after: 14,
      movement_date: today,
      reference_number: `DO-${ym}-001-12`,
      supplier_or_destination: 'Pemasangan Baru Blok A',
      issued_by: member.displayName,
      taken_by: 'Dimas Teknisi',
      notes: 'Pengambilan ONT untuk aktivasi pelanggan',
      ownership_type: 'own',
      partner_company: '',
      owner_id: member.id,
    },
    {
      id: makeSafeId('invm'),
      movement_type: 'out',
      item_id: idMitra1,
      item_sku: 'PT-ONT-HUAWEI',
      item_name: 'ONT Huawei HG8245H5 (Inventory Mitra)',
      unit: 'Unit',
      quantity: 2,
      stock_before: 12,
      stock_after: 10,
      movement_date: today,
      reference_number: `DO-PT-${ym}-001-33`,
      supplier_or_destination: 'Proyek PT Fiberindo Cluster B',
      issued_by: member.displayName,
      taken_by: 'Dimas Teknisi',
      notes: 'Pengambilan unit Inventory Mitra PT Fiberindo',
      ownership_type: 'consignment',
      partner_company: 'PT Fiberindo Nusantara',
      owner_id: member.id,
    },
  ]);
}
