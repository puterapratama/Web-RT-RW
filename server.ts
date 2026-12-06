import dotenv from 'dotenv';
import express from 'express';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Request, Response } from 'express';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

interface MikrotikConfigPayload {
  mikrotikHost?: string;
  mikrotikPort?: number;
  mikrotikUser?: string;
  mikrotikPassword?: string;
  mikrotikUseTls?: boolean;
  mikrotikInterface?: string;
  simulatorEnabled?: boolean;
}

interface CustomerTrafficInput {
  id: string;
  pppoeUser: string;
  ipAddress: string;
  status: 'active' | 'suspended' | 'terminated';
  downloadMbps?: number;
  uploadMbps?: number;
}

interface SimulatedTrafficRow {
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
    const cleanHost = options.host.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const payload = options.body ? JSON.stringify(options.body) : undefined;
    const authToken = Buffer.from(`${options.user}:${options.password}`).toString('base64');
    const transport = options.useTls ? https : http;

    const req = transport.request(
      {
        hostname: cleanHost,
        port: options.port,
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

// Persistent stateful accumulator per customer so simulated usage grows smoothly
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

    // Occasional realistic brief offline client simulation for 1 customer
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

    // Increment cumulative MB over 3s polling window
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Test MikroTik RouterOS v7 REST API connection
  app.post('/api/mikrotik/test', async (req: Request, res: Response) => {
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

  // Poll MikroTik RouterOS v7 traffic or run live simulator
  app.post('/api/mikrotik/traffic', async (req: Request, res: Response) => {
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

      // Live failed -> transparent fallback to simulator with reason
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

  // Toggle PPPoE / Queue isolation on MikroTik RouterOS v7
  app.post('/api/mikrotik/toggle-isolate', async (req: Request, res: Response) => {
    const { config, pppoeUser, ipAddress, isolate } = req.body as {
      config?: MikrotikConfigPayload;
      pppoeUser?: string;
      ipAddress?: string;
      isolate?: boolean;
    };

    if (config && !config.simulatorEnabled && config.mikrotikHost && config.mikrotikUser) {
      const port = Number(config.mikrotikPort) || (config.mikrotikUseTls ? 443 : 80);
      const useTls = Boolean(config.mikrotikUseTls);

      // Find PPP secret matching username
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

  // Dispatch WhatsApp invoice via Gateway API or return wa.me link
  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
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
      const gwResponse = await fetch(endpoint, {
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

  // Vite dev middleware vs static production serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NetPulse NOC server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
