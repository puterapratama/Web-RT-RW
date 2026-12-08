import crypto from 'node:crypto';
import express from 'express';
import type { Express, Request, Response } from 'express';
import {
  createOrUpdateMemberByAdmin,
  deleteMemberByAdmin,
  deleteRoleTemplate,
  deleteSessionToken,
  getAuthStatus,
  hasSectionAccess,
  listMembers,
  listRoleTemplates,
  loginMember,
  requireMemberAuth,
  requireSectionAccess,
  requireSuperAdminAuth,
  upsertRoleTemplate,
  verifyBearerMember,
} from './_auth.ts';
import {
  fetchMikrotikRemoteSnapshot,
  getServerMikrotikConfig,
  isBlockedInternalTarget,
  kickActivePppSession,
  mikrotikHttpCall,
  syncCustomerToMikrotikSecret,
  syncPlanToMikrotikProfile,
  type CustomerSyncInput,
  type PlanSyncInput,
} from './_mikrotik.ts';
import {
  completeInstallationRow,
  createCashCategoryRow,
  createCustomerRow,
  createInstallationRow,
  createInventoryItemRow,
  createOperationalTxRow,
  createServicePlanRow,
  deleteCashCategoryRow,
  deleteCustomerRow,
  deleteInventoryItemRow,
  deleteInvoiceRow,
  deleteOperationalTxRow,
  deleteServicePlanRow,
  fetchEvidenceRow,
  fetchWorkspaceData,
  generateMonthlyInvoicesRows,
  markInvoicePaidRow,
  recordInventoryInboundRow,
  recordInventoryOutboundRow,
  recordWaDispatchRows,
  saveIntegrationConfigRow,
  seedInitialIspRows,
  seedInventorySampleRows,
  seedOperationalSampleRows,
  syncMikrotikCustomersRows,
  updateCustomerRow,
  updateCustomerStatusRow,
  updateInstallationStatusRow,
  updateInventoryItemRow,
  updateOperationalTxRow,
  updateServicePlanRow,
} from './_repo.ts';
import { getSupabaseAdmin } from './_supabase.ts';

export interface MikrotikConfigPayload {
  mikrotikHost?: string;
  mikrotikPort?: number;
  mikrotikUser?: string;
  mikrotikPassword?: string;
  mikrotikUseTls?: boolean;
  mikrotikInterface?: string;
  simulatorEnabled?: boolean;
}

export interface CustomerTrafficInput {
  id: string;
  pppoeUser: string;
  ipAddress: string;
  status: 'active' | 'suspended' | 'terminated';
  downloadMbps?: number;
  uploadMbps?: number;
}

export interface SimulatedTrafficRow {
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

function isPrivateNetworkHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (host.startsWith('10.') || host.startsWith('192.168.')) return true;
  const match172 = /^172\.(\d{1,3})\./.exec(host);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:');
}

function validateGatewayEndpoint(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (isBlockedInternalTarget(parsed.hostname) || isPrivateNetworkHost(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const simAccumulator = new Map<
  string,
  { rxMb: number; txMb: number; seed: number; phase: number; offlineTicks: number }
>();

function generateSimulatedTelemetry(
  customers: CustomerTrafficInput[],
  ifaceName: string,
  fallbackReason?: string
) {
  const nowSec = Math.floor(Date.now() / 1000);
  const customerTraffic: Record<string, SimulatedTrafficRow> = {};
  let totalRxMbps = 0;
  let totalTxMbps = 0;
  let activeSessions = 0;

  customers.forEach((cust, idx) => {
    if (!simAccumulator.has(cust.id)) {
      let hash = 0;
      for (let i = 0; i < cust.id.length; i++) {
        hash = (hash * 31 + cust.id.charCodeAt(i)) % 10000;
      }
      simAccumulator.set(cust.id, {
        rxMb: 18000 + (hash % 65000),
        txMb: 2400 + (hash % 12000),
        seed: (hash % 97) + 1,
        phase: (idx * 1.15) % (Math.PI * 2),
        offlineTicks: 0,
      });
    }

    const acc = simAccumulator.get(cust.id)!;
    if (cust.status !== 'active') {
      customerTraffic[cust.id] = {
        customerId: cust.id,
        pppoeUser: cust.pppoeUser,
        online: false,
        rxMbps: 0,
        txMbps: 0,
        uptime: cust.status === 'suspended' ? 'Isolir' : 'Nonaktif',
        monthlyRxGb: Number((acc.rxMb / 1024).toFixed(1)),
        monthlyTxGb: Number((acc.txMb / 1024).toFixed(1)),
        latencyMs: 0,
      };
      return;
    }

    const isTemporarilyOffline = (acc.seed + Math.floor(nowSec / 45)) % 29 === 0;
    if (isTemporarilyOffline) {
      customerTraffic[cust.id] = {
        customerId: cust.id,
        pppoeUser: cust.pppoeUser,
        online: false,
        rxMbps: 0,
        txMbps: 0,
        uptime: '0s',
        monthlyRxGb: Number((acc.rxMb / 1024).toFixed(1)),
        monthlyTxGb: Number((acc.txMb / 1024).toFixed(1)),
        latencyMs: 0,
      };
      return;
    }

    activeSessions += 1;
    const maxDown = cust.downloadMbps || 20;
    const maxUp = cust.uploadMbps || Math.max(4, Math.round(maxDown * 0.4));

    const wave =
      0.42 +
      0.32 * Math.sin(nowSec * 0.35 + acc.phase) +
      0.18 * Math.cos(nowSec * 0.8 + acc.seed);
    const utilization = Math.min(0.94, Math.max(0.08, wave));

    const rxMbps = Number((maxDown * utilization).toFixed(2));
    const txMbps = Number((maxUp * (utilization * 0.65)).toFixed(2));

    acc.rxMb += (rxMbps * 3) / 8;
    acc.txMb += (txMbps * 3) / 8;

    const uptimeHours = 12 + (acc.seed % 180) + Math.floor((nowSec % 3600) / 600);
    const uptimeMins = (nowSec + acc.seed) % 60;
    const latencyMs = Math.max(4, Math.round(7 + utilization * 14 + (acc.seed % 5)));

    totalRxMbps += rxMbps;
    totalTxMbps += txMbps;

    customerTraffic[cust.id] = {
      customerId: cust.id,
      pppoeUser: cust.pppoeUser,
      online: true,
      rxMbps,
      txMbps,
      uptime: `${uptimeHours}j ${uptimeMins}m`,
      monthlyRxGb: Number((acc.rxMb / 1024).toFixed(1)),
      monthlyTxGb: Number((acc.txMb / 1024).toFixed(1)),
      latencyMs,
    };
  });

  return {
    mode: 'simulator' as const,
    fallbackReason,
    routerIdentity: 'RB4011-Core-RTRW (Sim)',
    interfaceName: ifaceName || 'ether1-ISP',
    uplinkRxMbps: Number((totalRxMbps * 1.04).toFixed(2)),
    uplinkTxMbps: Number((totalTxMbps * 1.04).toFixed(2)),
    cpuLoad: Math.min(82, Math.max(8, Math.round(12 + totalRxMbps * 0.28))),
    activeSessions,
    timestamp: new Date().toISOString(),
    customerTraffic,
  };
}

function normalizePhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

function sendError(res: Response, err: unknown, fallback = 'Terjadi kesalahan pada server.') {
  const message = err instanceof Error ? err.message : fallback;
  res.status(400).json({ error: message });
}

function generateAutoPppoeUsername(fullName: string): string {
  const slug = fullName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 28);
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${slug || 'pelanggan'}.${suffix}`;
}

function generateAutoPppoePassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function createApiApp(): Express {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  // ==================== AUTHENTICATION & MEMBER ACCESS ====================

  app.get('/api/auth/status', async (_req: Request, res: Response) => {
    try {
      const status = await getAuthStatus();
      res.json(status);
    } catch (err) {
      sendError(res, err, 'Gagal memeriksa status database.');
    }
  });

  app.get('/api/auth/me', async (req: Request, res: Response) => {
    const member = await verifyBearerMember(req);
    if (!member) {
      res.status(401).json({ error: 'Tidak terautentikasi.' });
      return;
    }
    res.json({ member });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const result = await loginMember({
        email: String(req.body?.email || ''),
        password: String(req.body?.password || ''),
      });
      res.json(result);
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Gagal masuk.',
      });
    }
  });

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    await deleteSessionToken(token);
    res.json({ ok: true });
  });

  // Member & Custom Role management (Super Admin only)
  app.get('/api/members', async (req: Request, res: Response) => {
    const admin = await requireSuperAdminAuth(req, res);
    if (!admin) return;
    try {
      const members = await listMembers();
      res.json({ members });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/members', async (req: Request, res: Response) => {
    const admin = await requireSuperAdminAuth(req, res);
    if (!admin) return;
    try {
      const member = await createOrUpdateMemberByAdmin(admin, {
        id: req.body?.id ? String(req.body.id) : undefined,
        email: String(req.body?.email || ''),
        displayName: String(req.body?.displayName || ''),
        role: req.body?.role === 'admin' ? 'admin' : 'user',
        isSuperAdmin: Boolean(req.body?.isSuperAdmin),
        roleId: req.body?.roleId ? String(req.body.roleId) : undefined,
        roleName: req.body?.roleName ? String(req.body.roleName) : undefined,
        permissions:
          req.body?.permissions && typeof req.body.permissions === 'object'
            ? (req.body.permissions as Record<string, 'none' | 'view' | 'crud'>)
            : undefined,
        isActive: req.body?.isActive !== false,
        password: req.body?.password ? String(req.body.password) : undefined,
      });
      res.json({ member });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/members/:id', async (req: Request, res: Response) => {
    const admin = await requireSuperAdminAuth(req, res);
    if (!admin) return;
    try {
      await deleteMemberByAdmin(admin, String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/roles', async (req: Request, res: Response) => {
    const admin = await requireSuperAdminAuth(req, res);
    if (!admin) return;
    try {
      const roles = await listRoleTemplates();
      res.json({ roles });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/roles', async (req: Request, res: Response) => {
    const admin = await requireSuperAdminAuth(req, res);
    if (!admin) return;
    try {
      const role = await upsertRoleTemplate({
        id: req.body?.id ? String(req.body.id) : undefined,
        name: String(req.body?.name || ''),
        description: req.body?.description ? String(req.body.description) : '',
        permissions:
          req.body?.permissions && typeof req.body.permissions === 'object'
            ? (req.body.permissions as Record<string, 'none' | 'view' | 'crud'>)
            : {},
      });
      res.json({ role });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/roles/:id', async (req: Request, res: Response) => {
    const admin = await requireSuperAdminAuth(req, res);
    if (!admin) return;
    try {
      await deleteRoleTemplate(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // ==================== WORKSPACE DATA & CRUD ====================

  app.get('/api/workspace', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const data = await fetchWorkspaceData(member);
      res.json(data);
    } catch (err) {
      sendError(res, err);
    }
  });

  // Service plans (Customers division CRUD)
  app.post('/api/plans', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'customers', 'crud');
    if (!admin) return;
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const id = await createServicePlanRow(admin, body);
      let mikrotikSync: { ok: boolean; mode: 'live' | 'simulator'; detail: string } | undefined;
      if (body.syncToMikrotik !== false && String(body.mikrotikProfile || '').trim()) {
        mikrotikSync = await syncPlanToMikrotikProfile({
          profileName: String(body.mikrotikProfile),
          downloadMbps: Number(body.downloadMbps) || 20,
          uploadMbps: Number(body.uploadMbps) || 10,
        });
      }
      res.json({ id, mikrotikSync });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/plans/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'customers', 'crud');
    if (!admin) return;
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      await updateServicePlanRow(String(req.params.id), body);
      let mikrotikSync: { ok: boolean; mode: 'live' | 'simulator'; detail: string } | undefined;
      if (body.syncToMikrotik !== false && String(body.mikrotikProfile || '').trim()) {
        mikrotikSync = await syncPlanToMikrotikProfile({
          profileName: String(body.mikrotikProfile),
          downloadMbps: Number(body.downloadMbps) || 20,
          uploadMbps: Number(body.uploadMbps) || 10,
        });
      }
      res.json({ ok: true, mikrotikSync });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/plans/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'customers', 'crud');
    if (!admin) return;
    try {
      await deleteServicePlanRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Customers (Customers division CRUD)
  app.post('/api/customers', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'customers', 'crud');
    if (!admin) return;
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const pppoeUser =
        String(body.pppoeUser || '').trim() ||
        generateAutoPppoeUsername(String(body.fullName || ''));
      const pppoePassword =
        String(body.pppoePassword || '').trim() || generateAutoPppoePassword();
      const id = await createCustomerRow(admin, { ...body, pppoeUser });

      let mikrotikSync: { ok: boolean; mode: 'live' | 'simulator'; detail: string } | undefined;
      if (body.syncToMikrotik !== false && pppoeUser) {
        const supabase = getSupabaseAdmin();
        const { data: planRow } = await supabase
          .from('service_plans')
          .select('mikrotik_profile')
          .eq('id', String(body.planId || ''))
          .maybeSingle();
        const profile =
          String(body.mikrotikProfile || planRow?.mikrotik_profile || 'default').trim() || 'default';
        mikrotikSync = await syncCustomerToMikrotikSecret({
          pppoeUser,
          password: pppoePassword,
          profile,
          ipAddress: body.ipAddress ? String(body.ipAddress) : undefined,
          disabled: String(body.status || 'active') !== 'active',
          comment: String(body.fullName || pppoeUser),
        });
      }

      res.json({ id, pppoeUser, mikrotikSync });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/customers/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'customers', 'crud');
    if (!admin) return;
    try {
      const customerId = String(req.params.id);
      const body = (req.body || {}) as Record<string, unknown>;
      await updateCustomerRow(customerId, body);

      let mikrotikSync: { ok: boolean; mode: 'live' | 'simulator'; detail: string } | undefined;
      if (body.syncToMikrotik !== false) {
        const supabase = getSupabaseAdmin();
        const { data: cust } = await supabase
          .from('customers')
          .select('pppoe_user, ip_address, plan_id, status, full_name')
          .eq('id', customerId)
          .maybeSingle();
        if (cust?.pppoe_user) {
          const { data: planRow } = await supabase
            .from('service_plans')
            .select('mikrotik_profile')
            .eq('id', String(cust.plan_id || ''))
            .maybeSingle();
          mikrotikSync = await syncCustomerToMikrotikSecret({
            pppoeUser: String(cust.pppoe_user),
            password: body.pppoePassword ? String(body.pppoePassword) : undefined,
            profile: String(planRow?.mikrotik_profile || 'default'),
            ipAddress: String(cust.ip_address || ''),
            disabled: String(cust.status || 'active') !== 'active',
            comment: String(cust.full_name || ''),
          });
        }
      }

      res.json({ ok: true, mikrotikSync });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/customers/:id/status', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'customers', 'crud');
    if (!admin) return;
    try {
      const customerId = String(req.params.id);
      const st = String(req.body?.status || 'active');
      if (st !== 'active' && st !== 'suspended' && st !== 'terminated') {
        res.status(400).json({ error: 'Status pelanggan tidak valid.' });
        return;
      }
      await updateCustomerStatusRow(
        customerId,
        st,
        req.body?.reason ? String(req.body.reason) : undefined
      );

      const supabase = getSupabaseAdmin();
      const { data: cust } = await supabase
        .from('customers')
        .select('pppoe_user, ip_address, plan_id, full_name')
        .eq('id', customerId)
        .maybeSingle();
      let mikrotikSync: { ok: boolean; mode: 'live' | 'simulator'; detail: string } | undefined;
      if (cust?.pppoe_user) {
        const { data: planRow } = await supabase
          .from('service_plans')
          .select('mikrotik_profile')
          .eq('id', String(cust.plan_id || ''))
          .maybeSingle();
        mikrotikSync = await syncCustomerToMikrotikSecret({
          pppoeUser: String(cust.pppoe_user),
          profile: String(planRow?.mikrotik_profile || 'default'),
          ipAddress: String(cust.ip_address || ''),
          disabled: st !== 'active',
          comment: String(cust.full_name || ''),
        });
        if (st !== 'active') {
          await kickActivePppSession(String(cust.pppoe_user));
        }
      }

      res.json({ ok: true, mikrotikSync });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/customers/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'customers', 'crud');
    if (!admin) return;
    try {
      const customerId = String(req.params.id);
      const supabase = getSupabaseAdmin();
      const { data: cust } = await supabase
        .from('customers')
        .select('pppoe_user')
        .eq('id', customerId)
        .maybeSingle();

      await deleteCustomerRow(customerId);

      if (cust?.pppoe_user) {
        await kickActivePppSession(String(cust.pppoe_user));
        if (req.query.deleteFromMikrotik === 'true') {
          const cfg = await getServerMikrotikConfig();
          if (!cfg.simulatorEnabled && cfg.mikrotikHost && cfg.mikrotikUser) {
            const base = {
              host: cfg.mikrotikHost,
              port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
              user: cfg.mikrotikUser,
              password: cfg.mikrotikPassword,
              useTls: cfg.mikrotikUseTls,
            };
            const found = await mikrotikHttpCall({
              ...base,
              method: 'GET',
              endpoint: `/rest/ppp/secret?name=${encodeURIComponent(String(cust.pppoe_user))}`,
            });
            if (found.ok && Array.isArray(found.data) && found.data.length > 0) {
              const sid = String((found.data[0] as Record<string, unknown>)['.id'] || '');
              if (sid) {
                await mikrotikHttpCall({
                  ...base,
                  method: 'DELETE',
                  endpoint: `/rest/ppp/secret/${encodeURIComponent(sid)}`,
                });
              }
            }
          }
        }
      }

      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Invoices & WA logs (Billing division CRUD)
  app.post('/api/invoices/generate', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'billing', 'crud');
    if (!admin) return;
    try {
      const period = String(req.body?.period || '');
      if (!/^\d{4}-\d{2}$/.test(period)) {
        res.status(400).json({ error: 'Format periode harus YYYY-MM.' });
        return;
      }
      const createdCount = await generateMonthlyInvoicesRows(admin, period);
      res.json({ createdCount });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/invoices/:id/pay', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'billing', 'crud');
    if (!admin) return;
    try {
      await markInvoicePaidRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/invoices/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'billing', 'crud');
    if (!admin) return;
    try {
      await deleteInvoiceRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/invoices/:id/wa-dispatch', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'billing', 'crud');
    if (!admin) return;
    try {
      await recordWaDispatchRows(admin, String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Installations (Analytics & Installations division CRUD)
  app.post('/api/installations', async (req: Request, res: Response) => {
    const member = await requireSectionAccess(req, res, 'analytics', 'crud');
    if (!member) return;
    try {
      const id = await createInstallationRow(member, req.body || {});
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/installations/:id/status', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'analytics', 'crud');
    if (!admin) return;
    try {
      await updateInstallationStatusRow(
        String(req.params.id),
        String(req.body?.status || 'scheduled'),
        req.body?.notes !== undefined ? String(req.body.notes) : undefined
      );
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/installations/:id/complete', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'analytics', 'crud');
    if (!admin) return;
    try {
      const pppoeUser = String(req.body?.pppoeUser || '').trim();
      const ipAddress = String(req.body?.ipAddress || '').trim();
      const planId = String(req.body?.planId || '');
      const custId = await completeInstallationRow(admin, String(req.params.id), {
        planId,
        pppoeUser,
        ipAddress,
        dueDay: Number(req.body?.dueDay || 10),
      });

      if (pppoeUser) {
        const supabase = getSupabaseAdmin();
        const { data: planRow } = await supabase
          .from('service_plans')
          .select('mikrotik_profile')
          .eq('id', planId)
          .maybeSingle();
        await syncCustomerToMikrotikSecret({
          pppoeUser,
          password: generateAutoPppoePassword(),
          profile: String(planRow?.mikrotik_profile || 'default'),
          ipAddress: ipAddress || undefined,
          disabled: false,
          comment: `Aktivasi instalasi ${custId}`,
        });
      }

      res.json({ customerId: custId });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Integration Config (Settings division CRUD)
  app.put('/api/config/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'settings', 'crud');
    if (!admin) return;
    try {
      await saveIntegrationConfigRow(admin, String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Operational Finance & Cash Categories (Operations division CRUD)
  app.post('/api/operations/transactions', async (req: Request, res: Response) => {
    const member = await requireSectionAccess(req, res, 'operations', 'crud');
    if (!member) return;
    try {
      const id = await createOperationalTxRow(member, req.body || {});
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/operations/transactions/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'operations', 'crud');
    if (!admin) return;
    try {
      await updateOperationalTxRow(admin, String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/operations/transactions/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'operations', 'crud');
    if (!admin) return;
    try {
      await deleteOperationalTxRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/categories', async (req: Request, res: Response) => {
    const member = await requireSectionAccess(req, res, 'operations', 'crud');
    if (!member) return;
    try {
      const txType = req.body?.txType === 'inflow' ? 'inflow' : 'outflow';
      const id = await createCashCategoryRow(member, String(req.body?.name || ''), txType);
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/categories/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'operations', 'crud');
    if (!admin) return;
    try {
      await deleteCashCategoryRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Inventory & Movements (Inventory division CRUD)
  app.post('/api/inventory/items', async (req: Request, res: Response) => {
    const member = await requireSectionAccess(req, res, 'inventory', 'crud');
    if (!member) return;
    try {
      const id = await createInventoryItemRow(member, req.body || {});
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/inventory/items/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'inventory', 'crud');
    if (!admin) return;
    try {
      await updateInventoryItemRow(String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/inventory/items/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'inventory', 'crud');
    if (!admin) return;
    try {
      await deleteInventoryItemRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/inventory/inbound', async (req: Request, res: Response) => {
    const member = await requireSectionAccess(req, res, 'inventory', 'crud');
    if (!member) return;
    try {
      const movementId = await recordInventoryInboundRow(member, req.body || {});
      res.json({ movementId });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/inventory/outbound', async (req: Request, res: Response) => {
    const member = await requireSectionAccess(req, res, 'inventory', 'crud');
    if (!member) return;
    try {
      const movement = await recordInventoryOutboundRow(member, req.body || {});
      res.json({ movement });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Evidences (authenticated read scoped to division)
  app.get('/api/evidences/:kind/:id', async (req: Request, res: Response) => {
    const kind = req.params.kind === 'inventory' ? 'inventory' : 'operational';
    const requiredSection = kind === 'inventory' ? 'inventory' : 'operations';
    const member = await requireSectionAccess(req, res, requiredSection, 'view');
    if (!member) return;
    try {
      const evidence = await fetchEvidenceRow(kind, String(req.params.id));
      res.json({ evidence });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Sample Seeders (Super Admin only)
  app.post('/api/seed/:scope', async (req: Request, res: Response) => {
    const admin = await requireSuperAdminAuth(req, res);
    if (!admin) return;
    try {
      const scope = String(req.params.scope);
      if (scope === 'isp') await seedInitialIspRows(admin);
      else if (scope === 'operations') await seedOperationalSampleRows(admin);
      else if (scope === 'inventory') await seedInventorySampleRows(admin);
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // ==================== MIKROTIK & WHATSAPP PROXIES ====================

  app.post('/api/mikrotik/test', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, ['settings', 'mikrotik'], 'crud');
    if (!admin) return;

    const { host, port, user, password, useTls } = req.body as {
      host?: string;
      port?: number;
      user?: string;
      password?: string;
      useTls?: boolean;
    };

    if (!host || !user) {
      res.status(400).json({ ok: false, error: 'Host dan username MikroTik wajib diisi.' });
      return;
    }

    const [resourceRes, identityRes] = await Promise.all([
      mikrotikHttpCall({
        host,
        port: Number(port) || (useTls ? 443 : 80),
        user,
        password: password || '',
        useTls: Boolean(useTls),
        method: 'GET',
        endpoint: '/rest/system/resource',
      }),
      mikrotikHttpCall({
        host,
        port: Number(port) || (useTls ? 443 : 80),
        user,
        password: password || '',
        useTls: Boolean(useTls),
        method: 'GET',
        endpoint: '/rest/system/identity',
      }),
    ]);

    if (!resourceRes.ok) {
      res.status(200).json({
        ok: false,
        error: resourceRes.error || `RouterOS merespons HTTP ${resourceRes.status}`,
      });
      return;
    }

    const resourceData = (resourceRes.data || {}) as Record<string, unknown>;
    const identityData = (identityRes.data || {}) as Record<string, unknown>;

    res.json({
      ok: true,
      identity: String(identityData.name || 'MikroTik-Router'),
      version: String(resourceData.version || 'RouterOS v7'),
      boardName: String(resourceData['board-name'] || 'RouterBOARD'),
      cpuLoad: Number(resourceData['cpu-load'] || 0),
      uptime: String(resourceData.uptime || '-'),
    });
  });

  app.post('/api/mikrotik/traffic', async (req: Request, res: Response) => {
    const member = await requireSectionAccess(req, res, ['overview', 'mikrotik', 'customers'], 'view');
    if (!member) return;

    const { config: clientConfig, customers } = req.body as {
      config?: MikrotikConfigPayload;
      customers?: CustomerTrafficInput[];
    };

    const serverCfg = await getServerMikrotikConfig();
    const canOverrideConfig = hasSectionAccess(member, ['settings', 'mikrotik'], 'crud');
    const effectiveCfg =
      canOverrideConfig && clientConfig?.mikrotikHost && clientConfig?.mikrotikUser
        ? {
            mikrotikHost: clientConfig.mikrotikHost,
            mikrotikPort: Number(clientConfig.mikrotikPort) || (clientConfig.mikrotikUseTls ? 443 : 80),
            mikrotikUser: clientConfig.mikrotikUser,
            mikrotikPassword: clientConfig.mikrotikPassword || serverCfg.mikrotikPassword,
            mikrotikUseTls: Boolean(clientConfig.mikrotikUseTls),
            mikrotikInterface: clientConfig.mikrotikInterface || serverCfg.mikrotikInterface,
            simulatorEnabled: Boolean(clientConfig.simulatorEnabled),
          }
        : serverCfg;

    const customerList = Array.isArray(customers) ? customers : [];
    const ifaceName = effectiveCfg.mikrotikInterface || 'ether1-ISP';

    if (!effectiveCfg.simulatorEnabled && effectiveCfg.mikrotikHost && effectiveCfg.mikrotikUser) {
      const port = Number(effectiveCfg.mikrotikPort) || (effectiveCfg.mikrotikUseTls ? 443 : 80);
      const useTls = Boolean(effectiveCfg.mikrotikUseTls);

      const [monitorRes, pppActiveRes, queueRes, resourceRes, identityRes] = await Promise.all([
        mikrotikHttpCall({
          host: effectiveCfg.mikrotikHost,
          port,
          user: effectiveCfg.mikrotikUser,
          password: effectiveCfg.mikrotikPassword || '',
          useTls,
          method: 'POST',
          endpoint: '/rest/interface/monitor-traffic',
          body: { interface: ifaceName, once: '' },
        }),
        mikrotikHttpCall({
          host: effectiveCfg.mikrotikHost,
          port,
          user: effectiveCfg.mikrotikUser,
          password: effectiveCfg.mikrotikPassword || '',
          useTls,
          method: 'GET',
          endpoint: '/rest/ppp/active?.proplist=name,address,uptime',
        }),
        mikrotikHttpCall({
          host: effectiveCfg.mikrotikHost,
          port,
          user: effectiveCfg.mikrotikUser,
          password: effectiveCfg.mikrotikPassword || '',
          useTls,
          method: 'GET',
          endpoint: '/rest/queue/simple?.proplist=name,target,rate,bytes',
        }),
        mikrotikHttpCall({
          host: effectiveCfg.mikrotikHost,
          port,
          user: effectiveCfg.mikrotikUser,
          password: effectiveCfg.mikrotikPassword || '',
          useTls,
          method: 'GET',
          endpoint: '/rest/system/resource',
        }),
        mikrotikHttpCall({
          host: effectiveCfg.mikrotikHost,
          port,
          user: effectiveCfg.mikrotikUser,
          password: effectiveCfg.mikrotikPassword || '',
          useTls,
          method: 'GET',
          endpoint: '/rest/system/identity',
        }),
      ]);

      if (monitorRes.ok || resourceRes.ok) {
        const monitorArr = Array.isArray(monitorRes.data) ? monitorRes.data : [monitorRes.data];
        const firstMon = (monitorArr[0] || {}) as Record<string, unknown>;
        const uplinkRxMbps = Number(
          (Number(firstMon['rx-bits-per-second'] || 0) / 1_000_000).toFixed(2)
        );
        const uplinkTxMbps = Number(
          (Number(firstMon['tx-bits-per-second'] || 0) / 1_000_000).toFixed(2)
        );

        const activeRows = Array.isArray(pppActiveRes.data)
          ? (pppActiveRes.data as Record<string, unknown>[])
          : [];
        const queueRows = Array.isArray(queueRes.data)
          ? (queueRes.data as Record<string, unknown>[])
          : [];
        const resourceObj = (resourceRes.data || {}) as Record<string, unknown>;
        const identityObj = (identityRes.data || {}) as Record<string, unknown>;

        const activeByName = new Map<string, Record<string, unknown>>();
        for (const row of activeRows) {
          if (row.name) activeByName.set(String(row.name).toLowerCase(), row);
        }

        const queueByTargetOrName = new Map<string, Record<string, unknown>>();
        for (const q of queueRows) {
          if (q.name) queueByTargetOrName.set(String(q.name).toLowerCase(), q);
          if (q.target) queueByTargetOrName.set(String(q.target).split('/')[0].toLowerCase(), q);
        }

        const customerTraffic: Record<string, SimulatedTrafficRow> = {};
        for (const cust of customerList) {
          const userKey = cust.pppoeUser.trim().toLowerCase();
          const ipKey = cust.ipAddress.trim().toLowerCase();
          const active = activeByName.get(userKey);
          const activeIpKey = active?.address ? String(active.address).trim().toLowerCase() : '';
          const q =
            queueByTargetOrName.get(userKey) ||
            queueByTargetOrName.get(`<pppoe-${userKey}>`) ||
            (activeIpKey ? queueByTargetOrName.get(activeIpKey) : undefined) ||
            (ipKey ? queueByTargetOrName.get(ipKey) : undefined);

          let rxMbps = 0;
          let txMbps = 0;
          let monthlyRxGb = 0;
          let monthlyTxGb = 0;

          if (q && typeof q.rate === 'string') {
            const [upBps, downBps] = String(q.rate).split('/').map(Number);
            txMbps = Number(((upBps || 0) / 1_000_000).toFixed(2));
            rxMbps = Number(((downBps || 0) / 1_000_000).toFixed(2));
          }
          if (q && typeof q.bytes === 'string') {
            const [upBytes, downBytes] = String(q.bytes).split('/').map(Number);
            monthlyTxGb = Number(((upBytes || 0) / 1_073_741_824).toFixed(2));
            monthlyRxGb = Number(((downBytes || 0) / 1_073_741_824).toFixed(2));
          }

          customerTraffic[cust.id] = {
            customerId: cust.id,
            pppoeUser: cust.pppoeUser,
            online: Boolean(active || (q && (rxMbps > 0 || txMbps > 0))),
            rxMbps,
            txMbps,
            uptime: active ? String(active.uptime || '-') : q ? 'Queue Aktif' : 'Offline',
            monthlyRxGb,
            monthlyTxGb,
            latencyMs: active ? 8 : 0,
          };
        }

        res.json({
          mode: 'live',
          routerIdentity: String(identityObj.name || effectiveCfg.mikrotikHost),
          interfaceName: ifaceName,
          uplinkRxMbps,
          uplinkTxMbps,
          cpuLoad: Number(resourceObj['cpu-load'] || 0),
          activeSessions: activeRows.length,
          timestamp: new Date().toISOString(),
          customerTraffic,
        });
        return;
      }

      res.json(
        generateSimulatedTelemetry(
          customerList,
          ifaceName,
          monitorRes.error || resourceRes.error || 'Router tidak merespons, beralih otomatis ke simulator.'
        )
      );
      return;
    }

    res.json(generateSimulatedTelemetry(customerList, ifaceName));
  });

  app.post('/api/mikrotik/toggle-isolate', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, ['mikrotik', 'customers'], 'crud');
    if (!admin) return;

    const { config: clientConfig, pppoeUser, ipAddress, isolate } = req.body as {
      config?: MikrotikConfigPayload;
      pppoeUser?: string;
      ipAddress?: string;
      isolate?: boolean;
    };

    const serverCfg = await getServerMikrotikConfig();
    const effectiveCfg =
      clientConfig?.mikrotikHost && clientConfig?.mikrotikUser
        ? {
            mikrotikHost: clientConfig.mikrotikHost,
            mikrotikPort: Number(clientConfig.mikrotikPort) || (clientConfig.mikrotikUseTls ? 443 : 80),
            mikrotikUser: clientConfig.mikrotikUser,
            mikrotikPassword: clientConfig.mikrotikPassword || serverCfg.mikrotikPassword,
            mikrotikUseTls: Boolean(clientConfig.mikrotikUseTls),
            simulatorEnabled: Boolean(clientConfig.simulatorEnabled),
          }
        : serverCfg;

    if (!effectiveCfg.simulatorEnabled && effectiveCfg.mikrotikHost && effectiveCfg.mikrotikUser) {
      const port = Number(effectiveCfg.mikrotikPort) || (effectiveCfg.mikrotikUseTls ? 443 : 80);
      const useTls = Boolean(effectiveCfg.mikrotikUseTls);

      const secretsRes = await mikrotikHttpCall({
        host: effectiveCfg.mikrotikHost,
        port,
        user: effectiveCfg.mikrotikUser,
        password: effectiveCfg.mikrotikPassword || '',
        useTls,
        method: 'GET',
        endpoint: `/rest/ppp/secret?name=${encodeURIComponent(pppoeUser || '')}`,
      });

      if (secretsRes.ok && Array.isArray(secretsRes.data) && secretsRes.data.length > 0) {
        const secret = secretsRes.data[0] as Record<string, unknown>;
        const secretId = String(secret['.id'] || '');
        if (secretId) {
          await mikrotikHttpCall({
            host: effectiveCfg.mikrotikHost,
            port,
            user: effectiveCfg.mikrotikUser,
            password: effectiveCfg.mikrotikPassword || '',
            useTls,
            method: 'PATCH',
            endpoint: `/rest/ppp/secret/${encodeURIComponent(secretId)}`,
            body: { disabled: isolate ? 'true' : 'false' },
          });
        }
      }

      if (isolate && pppoeUser) {
        await kickActivePppSession(pppoeUser);
      }

      res.json({
        ok: true,
        mode: 'live',
        detail: isolate
          ? `PPPoE ${pppoeUser} (${ipAddress || '-'}) diisolir & sesi aktif diputus di RouterOS.`
          : `PPPoE ${pppoeUser} diaktifkan kembali pada RouterOS.`,
      });
      return;
    }

    res.json({
      ok: true,
      mode: 'simulator',
      detail: isolate
        ? `Simulasi isolir queue ${pppoeUser} (${ipAddress || '-'}) diterapkan.`
        : `Simulasi aktivasi queue ${pppoeUser} (${ipAddress || '-'}) diterapkan.`,
    });
  });

  // Remote MikroTik Snapshot (Read-Only for Mikrotik viewers)
  app.get('/api/mikrotik/remote', async (req: Request, res: Response) => {
    const member = await requireSectionAccess(req, res, 'mikrotik', 'view');
    if (!member) return;
    try {
      const supabase = getSupabaseAdmin();
      const [custRes, planRes] = await Promise.all([
        supabase.from('customers').select('*').order('full_name', { ascending: true }),
        supabase.from('service_plans').select('*').order('price_idr', { ascending: true }),
      ]);
      const planList: PlanSyncInput[] = (planRes.data || []).map((r) => ({
        id: String(r.id),
        name: String(r.name || ''),
        downloadMbps: Number(r.download_mbps || 20),
        uploadMbps: Number(r.upload_mbps || 10),
        mikrotikProfile: String(r.mikrotik_profile || ''),
        priceIdr: Number(r.price_idr || 0),
      }));
      const planMap = new Map(planList.map((p) => [p.id, p]));
      const customerList: CustomerSyncInput[] = (custRes.data || []).map((r) => {
        const p = planMap.get(String(r.plan_id || ''));
        return {
          id: String(r.id),
          fullName: String(r.full_name || ''),
          pppoeUser: String(r.pppoe_user || ''),
          ipAddress: String(r.ip_address || ''),
          planId: String(r.plan_id || ''),
          planName: String(r.plan_name || ''),
          status: (String(r.status || 'active') as 'active' | 'suspended' | 'terminated'),
          downloadMbps: p?.downloadMbps || 20,
          uploadMbps: p?.uploadMbps || 10,
        };
      });

      const snapshot = await fetchMikrotikRemoteSnapshot(customerList, planList);
      res.json(snapshot);
    } catch (err) {
      sendError(res, err, 'Gagal memuat snapshot remote MikroTik.');
    }
  });

  // Pull & Import Existing PPPoE Customers + Profiles from MikroTik -> Supabase
  app.post('/api/mikrotik/sync-customers', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, ['mikrotik', 'customers'], 'crud');
    if (!admin) return;
    try {
      const cfg = await getServerMikrotikConfig();
      if (cfg.simulatorEnabled || !cfg.mikrotikHost || !cfg.mikrotikUser) {
        res.status(400).json({
          error:
            'Nonaktifkan Mode Simulator dan isi IP Publik / Cloud DDNS MikroTik terlebih dahulu di Pengaturan untuk menarik pelanggan asli dari router.',
        });
        return;
      }

      const base = {
        host: cfg.mikrotikHost,
        port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
        user: cfg.mikrotikUser,
        password: cfg.mikrotikPassword,
        useTls: cfg.mikrotikUseTls,
      };

      const [secRes, profRes] = await Promise.all([
        mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/ppp/secret' }),
        mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/ppp/profile' }),
      ]);

      if (!secRes.ok || !Array.isArray(secRes.data)) {
        res.status(502).json({
          error:
            secRes.error ||
            `Gagal membaca daftar PPPoE Secret dari MikroTik (HTTP ${secRes.status}).`,
        });
        return;
      }

      const secrets = (secRes.data as Record<string, unknown>[]).map((r) => ({
        name: String(r.name || ''),
        profile: String(r.profile || 'default'),
        remoteAddress: String(r['remote-address'] || ''),
        disabled: r.disabled === 'true' || r.disabled === true,
        comment: String(r.comment || ''),
      }));

      const profiles = Array.isArray(profRes.data)
        ? (profRes.data as Record<string, unknown>[]).map((p) => ({
            name: String(p.name || ''),
            rateLimit: String(p['rate-limit'] || ''),
          }))
        : [];

      const result = await syncMikrotikCustomersRows(admin, secrets, profiles);
      res.json({ ok: true, ...result });
    } catch (err) {
      sendError(res, err, 'Gagal menyinkronkan pelanggan dari MikroTik.');
    }
  });

  // Remote CRUD PPPoE Secret
  app.post('/api/mikrotik/pppoe/upsert', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const name = String(body.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Username PPPoE wajib diisi.' });
        return;
      }
      const result = await syncCustomerToMikrotikSecret({
        pppoeUser: name,
        password: body.password ? String(body.password) : undefined,
        profile: String(body.profile || 'default'),
        ipAddress: body.remoteAddress ? String(body.remoteAddress) : undefined,
        disabled: Boolean(body.disabled),
        comment: body.comment !== undefined ? String(body.comment) : undefined,
        service: body.service ? String(body.service) : 'pppoe',
      });
      if (body.disabled) {
        await kickActivePppSession(name);
      }
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/mikrotik/pppoe/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    try {
      const cfg = await getServerMikrotikConfig();
      if (cfg.simulatorEnabled || !cfg.mikrotikHost) {
        res.json({ ok: true, mode: 'simulator', detail: 'PPPoE Secret dihapus (mode simulator).' });
        return;
      }
      const result = await mikrotikHttpCall({
        host: cfg.mikrotikHost,
        port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
        user: cfg.mikrotikUser,
        password: cfg.mikrotikPassword,
        useTls: cfg.mikrotikUseTls,
        method: 'DELETE',
        endpoint: `/rest/ppp/secret/${encodeURIComponent(String(req.params.id))}`,
      });
      res.json({
        ok: result.ok,
        mode: 'live',
        detail: result.ok ? 'PPPoE Secret dihapus dari MikroTik.' : result.error || 'Gagal menghapus secret.',
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/mikrotik/pppoe/kick', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Nama PPPoE wajib diisi.' });
        return;
      }
      const result = await kickActivePppSession(name);
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  // Remote CRUD Simple Queue
  app.post('/api/mikrotik/queues/upsert', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const id = body.id ? String(body.id).trim() : '';
      const name = String(body.name || '').trim();
      const target = String(body.target || '').trim();
      const maxLimit = String(body.maxLimit || '').trim();
      if (!name || !target || !maxLimit) {
        res.status(400).json({ error: 'Nama queue, target IP, dan max-limit wajib diisi.' });
        return;
      }
      const cfg = await getServerMikrotikConfig();
      if (cfg.simulatorEnabled || !cfg.mikrotikHost) {
        res.json({
          ok: true,
          mode: 'simulator',
          detail: `Queue "${name}" (${target} -> ${maxLimit}) disimpan pada mode simulator.`,
        });
        return;
      }
      const base = {
        host: cfg.mikrotikHost,
        port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
        user: cfg.mikrotikUser,
        password: cfg.mikrotikPassword,
        useTls: cfg.mikrotikUseTls,
      };
      const payload: Record<string, unknown> = {
        name,
        target,
        'max-limit': maxLimit,
        disabled: body.disabled ? 'true' : 'false',
      };
      if (body.comment !== undefined) payload.comment = String(body.comment).slice(0, 140);

      const apiRes = id
        ? await mikrotikHttpCall({
            ...base,
            method: 'PATCH',
            endpoint: `/rest/queue/simple/${encodeURIComponent(id)}`,
            body: payload,
          })
        : await mikrotikHttpCall({
            ...base,
            method: 'PUT',
            endpoint: '/rest/queue/simple',
            body: payload,
          });
      res.json({
        ok: apiRes.ok,
        mode: 'live',
        detail: apiRes.ok
          ? `Simple Queue "${name}" berhasil disimpan di MikroTik.`
          : apiRes.error || `Gagal menyimpan Simple Queue (HTTP ${apiRes.status}).`,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/mikrotik/queues/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    try {
      const cfg = await getServerMikrotikConfig();
      if (cfg.simulatorEnabled || !cfg.mikrotikHost) {
        res.json({ ok: true, mode: 'simulator', detail: 'Simple Queue dihapus (mode simulator).' });
        return;
      }
      const result = await mikrotikHttpCall({
        host: cfg.mikrotikHost,
        port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
        user: cfg.mikrotikUser,
        password: cfg.mikrotikPassword,
        useTls: cfg.mikrotikUseTls,
        method: 'DELETE',
        endpoint: `/rest/queue/simple/${encodeURIComponent(String(req.params.id))}`,
      });
      res.json({
        ok: result.ok,
        mode: 'live',
        detail: result.ok ? 'Simple Queue dihapus dari MikroTik.' : result.error || 'Gagal menghapus queue.',
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Remote CRUD PPP Profile
  app.post('/api/mikrotik/profiles/upsert', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const name = String(body.name || '').trim();
      const uploadMbps = Math.max(1, Number(body.uploadMbps) || 10);
      const downloadMbps = Math.max(1, Number(body.downloadMbps) || 20);
      if (!name) {
        res.status(400).json({ error: 'Nama PPP Profile wajib diisi.' });
        return;
      }
      const result = await syncPlanToMikrotikProfile({
        profileName: name,
        downloadMbps,
        uploadMbps,
        localAddress: body.localAddress ? String(body.localAddress) : undefined,
        remoteAddress: body.remoteAddress ? String(body.remoteAddress) : undefined,
      });
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/mikrotik/profiles/:id', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    try {
      const cfg = await getServerMikrotikConfig();
      if (cfg.simulatorEnabled || !cfg.mikrotikHost) {
        res.json({ ok: true, mode: 'simulator', detail: 'PPP Profile dihapus (mode simulator).' });
        return;
      }
      const result = await mikrotikHttpCall({
        host: cfg.mikrotikHost,
        port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
        user: cfg.mikrotikUser,
        password: cfg.mikrotikPassword,
        useTls: cfg.mikrotikUseTls,
        method: 'DELETE',
        endpoint: `/rest/ppp/profile/${encodeURIComponent(String(req.params.id))}`,
      });
      res.json({
        ok: result.ok,
        mode: 'live',
        detail: result.ok ? 'PPP Profile dihapus dari MikroTik.' : result.error || 'Gagal menghapus profile.',
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Remote Interface Enable/Disable & System Reboot
  app.post('/api/mikrotik/interfaces/toggle', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    try {
      const id = String(req.body?.id || '').trim();
      const disabled = Boolean(req.body?.disabled);
      if (!id) {
        res.status(400).json({ error: 'ID interface wajib disertakan.' });
        return;
      }
      const cfg = await getServerMikrotikConfig();
      if (cfg.simulatorEnabled || !cfg.mikrotikHost) {
        res.json({
          ok: true,
          mode: 'simulator',
          detail: `Interface ${id} ${disabled ? 'dinonaktifkan' : 'diaktifkan'} (simulator).`,
        });
        return;
      }
      const result = await mikrotikHttpCall({
        host: cfg.mikrotikHost,
        port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
        user: cfg.mikrotikUser,
        password: cfg.mikrotikPassword,
        useTls: cfg.mikrotikUseTls,
        method: 'PATCH',
        endpoint: `/rest/interface/${encodeURIComponent(id)}`,
        body: { disabled: disabled ? 'true' : 'false' },
      });
      res.json({
        ok: result.ok,
        mode: 'live',
        detail: result.ok
          ? `Interface berhasil ${disabled ? 'dinonaktifkan' : 'diaktifkan'} di MikroTik.`
          : result.error || 'Gagal mengubah status interface.',
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/mikrotik/system/reboot', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'mikrotik', 'crud');
    if (!admin) return;
    if (req.body?.confirm !== true) {
      res.status(400).json({ error: 'Konfirmasi reboot wajib disetujui.' });
      return;
    }
    try {
      const cfg = await getServerMikrotikConfig();
      if (cfg.simulatorEnabled || !cfg.mikrotikHost) {
        res.json({
          ok: true,
          mode: 'simulator',
          detail: 'Perintah reboot router dijalankan pada mode simulator.',
        });
        return;
      }
      const result = await mikrotikHttpCall({
        host: cfg.mikrotikHost,
        port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
        user: cfg.mikrotikUser,
        password: cfg.mikrotikPassword,
        useTls: cfg.mikrotikUseTls,
        method: 'POST',
        endpoint: '/rest/system/reboot',
        body: {},
      });
      res.json({
        ok: result.ok,
        mode: 'live',
        detail: result.ok
          ? 'Perintah reboot dikirim ke MikroTik RouterOS. Router akan offline 30-60 detik.'
          : result.error || 'Gagal mengirim perintah reboot.',
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
    const admin = await requireSectionAccess(req, res, 'billing', 'crud');
    if (!admin) return;

    const { provider, endpoint, apiKey, phone, message, invoiceNumber } = req.body as {
      provider?: 'fonnte' | 'wablas' | 'custom_webhook' | 'wa_me_only';
      endpoint?: string;
      apiKey?: string;
      phone?: string;
      message?: string;
      invoiceNumber?: string;
    };

    if (!phone || !message) {
      res.status(400).json({ ok: false, error: 'Nomor WhatsApp dan isi pesan wajib tersedia.' });
      return;
    }

    // Load server-stored integration config as fallback so masked client credentials still work
    const supabase = getSupabaseAdmin();
    const { data: cfgRow } = await supabase
      .from('integration_config')
      .select('wa_provider, wa_endpoint, wa_api_key')
      .neq('id', 'cfg_rbac_meta')
      .limit(1)
      .maybeSingle();

    const effectiveProvider =
      provider ||
      ((cfgRow?.wa_provider as 'fonnte' | 'wablas' | 'custom_webhook' | 'wa_me_only') || 'wa_me_only');
    const effectiveEndpoint =
      effectiveProvider === 'wa_me_only'
        ? ''
        : (endpoint || String(cfgRow?.wa_endpoint || '')).trim();
    const effectiveApiKey = (apiKey || String(cfgRow?.wa_api_key || '')).trim();

    const normalized = normalizePhone(phone);
    const waMeUrl = `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;

    if (effectiveProvider === 'wa_me_only' || !effectiveEndpoint) {
      res.json({
        ok: true,
        method: 'wa_me',
        waMeUrl,
        detail: 'Tautan wa.me siap dibuka.',
      });
      return;
    }

    const safeEndpoint = validateGatewayEndpoint(effectiveEndpoint);
    if (!safeEndpoint) {
      res.json({
        ok: false,
        method: 'gateway_api',
        waMeUrl,
        detail: 'Endpoint WhatsApp Gateway harus berupa URL HTTP/HTTPS publik yang valid.',
      });
      return;
    }

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      let bodyPayload: Record<string, unknown> = {};

      if (effectiveProvider === 'fonnte') {
        if (effectiveApiKey) headers.Authorization = effectiveApiKey;
        bodyPayload = { target: normalized, message, countryCode: '62' };
      } else if (effectiveProvider === 'wablas') {
        if (effectiveApiKey) headers.Authorization = effectiveApiKey;
        bodyPayload = { phone: normalized, message };
      } else {
        if (effectiveApiKey) headers.Authorization = `Bearer ${effectiveApiKey}`;
        bodyPayload = { phone: normalized, message, invoiceNumber };
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const gwResponse = await fetch(safeEndpoint.toString(), {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const textBody = await gwResponse.text();
      if (!gwResponse.ok) {
        res.json({
          ok: false,
          method: 'gateway_api',
          waMeUrl,
          detail: `Gateway HTTP ${gwResponse.status}: ${textBody.slice(0, 180)}`,
        });
        return;
      }

      res.json({
        ok: true,
        method: 'gateway_api',
        waMeUrl,
        detail: `Terkirim via ${effectiveProvider} (HTTP ${gwResponse.status}).`,
      });
    } catch (err) {
      res.json({
        ok: false,
        method: 'gateway_api',
        waMeUrl,
        detail: err instanceof Error ? err.message : 'Gagal menghubungi WhatsApp Gateway.',
      });
    }
  });

  return app;
}
