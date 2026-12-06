import express from 'express';
import http from 'node:http';
import https from 'node:https';
import type { Express, Request, Response } from 'express';
import {
  createOrUpdateMemberByAdmin,
  deleteMemberByAdmin,
  deleteSessionToken,
  getAuthStatus,
  listMembers,
  loginMember,
  requireAdminAuth,
  requireMemberAuth,
  verifyBearerMember,
} from './_auth.ts';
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
  deleteOperationalTxRow,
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
  updateCustomerRow,
  updateCustomerStatusRow,
  updateInstallationStatusRow,
  updateInventoryItemRow,
  updateOperationalTxRow,
} from './_repo.ts';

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

function isBlockedInternalTarget(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('127.') ||
    host.startsWith('169.254.') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }
  return false;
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

function mikrotikHttpCall(options: {
  host: string;
  port: number;
  user: string;
  password: string;
  useTls: boolean;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT';
  endpoint: string;
  body?: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  return new Promise((resolve) => {
    const cleanHost = options.host
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .split(':')[0];

    if (isBlockedInternalTarget(cleanHost)) {
      resolve({
        ok: false,
        status: 400,
        data: null,
        error: 'Host MikroTik tidak valid atau mengarah ke alamat loopback/internal.',
      });
      return;
    }

    const safePort = Math.min(65535, Math.max(1, Math.trunc(Number(options.port) || 443)));
    const payload = options.body ? JSON.stringify(options.body) : undefined;
    const authToken = Buffer.from(`${options.user}:${options.password}`).toString('base64');
    const transport = options.useTls ? https : http;

    const req = transport.request(
      {
        hostname: cleanHost,
        port: safePort,
        path: options.endpoint,
        method: options.method,
        timeout: options.timeoutMs ?? 4000,
        rejectUnauthorized: false,
        headers: {
          Authorization: `Basic ${authToken}`,
          'Content-Type': 'application/json',
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          try {
            const parsed = raw ? JSON.parse(raw) : {};
            const status = res.statusCode || 500;
            resolve({
              ok: status >= 200 && status < 300,
              status,
              data: parsed,
            });
          } catch {
            resolve({
              ok: false,
              status: res.statusCode || 500,
              data: raw,
              error: 'Respons router bukan format JSON yang valid.',
            });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({
        ok: false,
        status: 504,
        data: null,
        error: 'Koneksi ke RouterOS REST API timeout (> 4 detik).',
      });
    });

    req.on('error', (err) => {
      resolve({
        ok: false,
        status: 502,
        data: null,
        error: err.message || 'Gagal menghubungi host MikroTik.',
      });
    });

    if (payload) {
      req.write(payload);
    }
    req.end();
  });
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

  // Member management (Admin only)
  app.get('/api/members', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      const members = await listMembers();
      res.json({ members });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/members', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      const member = await createOrUpdateMemberByAdmin(admin, {
        id: req.body?.id ? String(req.body.id) : undefined,
        email: String(req.body?.email || ''),
        displayName: String(req.body?.displayName || ''),
        role: req.body?.role === 'admin' ? 'admin' : 'user',
        isActive: req.body?.isActive !== false,
        password: req.body?.password ? String(req.body.password) : undefined,
      });
      res.json({ member });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/members/:id', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await deleteMemberByAdmin(admin, String(req.params.id));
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

  // Service plans
  app.post('/api/plans', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const id = await createServicePlanRow(member, req.body || {});
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Customers
  app.post('/api/customers', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const id = await createCustomerRow(member, req.body || {});
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/customers/:id', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await updateCustomerRow(String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/customers/:id/status', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      const st = String(req.body?.status || 'active');
      if (st !== 'active' && st !== 'suspended' && st !== 'terminated') {
        res.status(400).json({ error: 'Status pelanggan tidak valid.' });
        return;
      }
      await updateCustomerStatusRow(
        String(req.params.id),
        st,
        req.body?.reason ? String(req.body.reason) : undefined
      );
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/customers/:id', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await deleteCustomerRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Invoices & WA logs
  app.post('/api/invoices/generate', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const period = String(req.body?.period || '');
      if (!/^\d{4}-\d{2}$/.test(period)) {
        res.status(400).json({ error: 'Format periode harus YYYY-MM.' });
        return;
      }
      const createdCount = await generateMonthlyInvoicesRows(member, period);
      res.json({ createdCount });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/invoices/:id/pay', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await markInvoicePaidRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/invoices/:id/wa-dispatch', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await recordWaDispatchRows(admin, String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Installations
  app.post('/api/installations', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const id = await createInstallationRow(member, req.body || {});
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.patch('/api/installations/:id/status', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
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
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      const custId = await completeInstallationRow(admin, String(req.params.id), {
        planId: String(req.body?.planId || ''),
        pppoeUser: String(req.body?.pppoeUser || ''),
        ipAddress: String(req.body?.ipAddress || ''),
        dueDay: Number(req.body?.dueDay || 10),
      });
      res.json({ customerId: custId });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Integration Config (Admin only write)
  app.put('/api/config/:id', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await saveIntegrationConfigRow(admin, String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Operational Finance & Cash Categories
  app.post('/api/operations/transactions', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const id = await createOperationalTxRow(member, req.body || {});
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/operations/transactions/:id', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await updateOperationalTxRow(admin, String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/operations/transactions/:id', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await deleteOperationalTxRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/categories', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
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
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await deleteCashCategoryRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Inventory & Movements
  app.post('/api/inventory/items', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const id = await createInventoryItemRow(member, req.body || {});
      res.json({ id });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.put('/api/inventory/items/:id', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await updateInventoryItemRow(String(req.params.id), req.body || {});
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/inventory/items/:id', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;
    try {
      await deleteInventoryItemRow(String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/inventory/inbound', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const movementId = await recordInventoryInboundRow(member, req.body || {});
      res.json({ movementId });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/inventory/outbound', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    try {
      const movement = await recordInventoryOutboundRow(member, req.body || {});
      res.json({ movement });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Evidences (authenticated read)
  app.get('/api/evidences/:kind/:id', async (req: Request, res: Response) => {
    const member = await requireMemberAuth(req, res);
    if (!member) return;
    const kind = req.params.kind === 'inventory' ? 'inventory' : 'operational';
    try {
      const evidence = await fetchEvidenceRow(kind, String(req.params.id));
      res.json({ evidence });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Sample Seeders (Admin only)
  app.post('/api/seed/:scope', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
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
    const admin = await requireAdminAuth(req, res);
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
    const member = await requireMemberAuth(req, res);
    if (!member) return;

    const { config, customers } = req.body as {
      config?: MikrotikConfigPayload;
      customers?: CustomerTrafficInput[];
    };

    const customerList = Array.isArray(customers) ? customers : [];
    const ifaceName = config?.mikrotikInterface || 'ether1-ISP';

    if (config && !config.simulatorEnabled && config.mikrotikHost && config.mikrotikUser) {
      const port = Number(config.mikrotikPort) || (config.mikrotikUseTls ? 443 : 80);
      const useTls = Boolean(config.mikrotikUseTls);

      const [monitorRes, pppActiveRes, queueRes, resourceRes] = await Promise.all([
        mikrotikHttpCall({
          host: config.mikrotikHost,
          port,
          user: config.mikrotikUser,
          password: config.mikrotikPassword || '',
          useTls,
          method: 'POST',
          endpoint: '/rest/interface/monitor-traffic',
          body: { interface: ifaceName, once: '' },
        }),
        mikrotikHttpCall({
          host: config.mikrotikHost,
          port,
          user: config.mikrotikUser,
          password: config.mikrotikPassword || '',
          useTls,
          method: 'GET',
          endpoint: '/rest/ppp/active?.proplist=name,address,uptime',
        }),
        mikrotikHttpCall({
          host: config.mikrotikHost,
          port,
          user: config.mikrotikUser,
          password: config.mikrotikPassword || '',
          useTls,
          method: 'GET',
          endpoint: '/rest/queue/simple?.proplist=name,target,rate,bytes',
        }),
        mikrotikHttpCall({
          host: config.mikrotikHost,
          port,
          user: config.mikrotikUser,
          password: config.mikrotikPassword || '',
          useTls,
          method: 'GET',
          endpoint: '/rest/system/resource',
        }),
      ]);

      if (monitorRes.ok) {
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

        const activeByName = new Map<string, Record<string, unknown>>();
        for (const row of activeRows) {
          if (row.name) activeByName.set(String(row.name), row);
        }

        const queueByTargetOrName = new Map<string, Record<string, unknown>>();
        for (const q of queueRows) {
          if (q.name) queueByTargetOrName.set(String(q.name), q);
          if (q.target) queueByTargetOrName.set(String(q.target).split('/')[0], q);
        }

        const customerTraffic: Record<string, SimulatedTrafficRow> = {};
        for (const cust of customerList) {
          const active = activeByName.get(cust.pppoeUser);
          const q =
            queueByTargetOrName.get(cust.pppoeUser) ||
            queueByTargetOrName.get(`<pppoe-${cust.pppoeUser}>`) ||
            queueByTargetOrName.get(cust.ipAddress);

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
            online: Boolean(active),
            rxMbps,
            txMbps,
            uptime: active ? String(active.uptime || '-') : 'Offline',
            monthlyRxGb,
            monthlyTxGb,
            latencyMs: active ? 8 : 0,
          };
        }

        res.json({
          mode: 'live',
          routerIdentity: config.mikrotikHost,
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
          monitorRes.error || 'Router tidak merespons, beralih otomatis ke simulator.'
        )
      );
      return;
    }

    res.json(generateSimulatedTelemetry(customerList, ifaceName));
  });

  app.post('/api/mikrotik/toggle-isolate', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
    if (!admin) return;

    const { config, pppoeUser, ipAddress, isolate } = req.body as {
      config?: MikrotikConfigPayload;
      pppoeUser?: string;
      ipAddress?: string;
      isolate?: boolean;
    };

    if (config && !config.simulatorEnabled && config.mikrotikHost && config.mikrotikUser) {
      const port = Number(config.mikrotikPort) || (config.mikrotikUseTls ? 443 : 80);
      const useTls = Boolean(config.mikrotikUseTls);

      const secretsRes = await mikrotikHttpCall({
        host: config.mikrotikHost,
        port,
        user: config.mikrotikUser,
        password: config.mikrotikPassword || '',
        useTls,
        method: 'GET',
        endpoint: `/rest/ppp/secret?name=${encodeURIComponent(pppoeUser || '')}`,
      });

      if (secretsRes.ok && Array.isArray(secretsRes.data) && secretsRes.data.length > 0) {
        const secret = secretsRes.data[0] as Record<string, unknown>;
        const secretId = String(secret['.id'] || '');
        if (secretId) {
          await mikrotikHttpCall({
            host: config.mikrotikHost,
            port,
            user: config.mikrotikUser,
            password: config.mikrotikPassword || '',
            useTls,
            method: 'PATCH',
            endpoint: `/rest/ppp/secret/${encodeURIComponent(secretId)}`,
            body: { disabled: isolate ? 'true' : 'false' },
          });
        }
      }

      res.json({
        ok: true,
        mode: 'live',
        detail: isolate
          ? `PPPoE ${pppoeUser} (${ipAddress}) diisolir pada RouterOS.`
          : `PPPoE ${pppoeUser} diaktifkan kembali pada RouterOS.`,
      });
      return;
    }

    res.json({
      ok: true,
      mode: 'simulator',
      detail: isolate
        ? `Simulasi isolir queue ${pppoeUser} (${ipAddress}) diterapkan.`
        : `Simulasi aktivasi queue ${pppoeUser} (${ipAddress}) diterapkan.`,
    });
  });

  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
    const admin = await requireAdminAuth(req, res);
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

    const normalized = normalizePhone(phone);
    const waMeUrl = `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;

    if (!provider || provider === 'wa_me_only' || !endpoint) {
      res.json({
        ok: true,
        method: 'wa_me',
        waMeUrl,
        detail: 'Tautan wa.me siap dibuka.',
      });
      return;
    }

    const safeEndpoint = validateGatewayEndpoint(endpoint);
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

      if (provider === 'fonnte') {
        if (apiKey) headers.Authorization = apiKey;
        bodyPayload = { target: normalized, message, countryCode: '62' };
      } else if (provider === 'wablas') {
        if (apiKey) headers.Authorization = apiKey;
        bodyPayload = { phone: normalized, message };
      } else {
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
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
        detail: `Terkirim via ${provider} (HTTP ${gwResponse.status}).`,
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
