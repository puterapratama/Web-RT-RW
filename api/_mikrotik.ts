import http from 'node:http';
import https from 'node:https';
import { getSupabaseAdmin } from './_supabase.ts';

export interface ServerMikrotikConfig {
  mikrotikHost: string;
  mikrotikPort: number;
  mikrotikUser: string;
  mikrotikPassword: string;
  mikrotikUseTls: boolean;
  mikrotikInterface: string;
  simulatorEnabled: boolean;
}

export interface CustomerSyncInput {
  id: string;
  fullName: string;
  pppoeUser: string;
  ipAddress: string;
  planId: string;
  planName: string;
  status: 'active' | 'suspended' | 'terminated';
  downloadMbps?: number;
  uploadMbps?: number;
}

export interface PlanSyncInput {
  id: string;
  name: string;
  downloadMbps: number;
  uploadMbps: number;
  mikrotikProfile: string;
  priceIdr: number;
}

export function isBlockedInternalTarget(rawHost: string): boolean {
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

export function mikrotikHttpCall(options: {
  host: string;
  port: number;
  user: string;
  password: string;
  useTls: boolean;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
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
        timeout: options.timeoutMs ?? 4500,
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
        error: 'Koneksi ke RouterOS REST API timeout (> 4.5 detik).',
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

export async function getServerMikrotikConfig(): Promise<ServerMikrotikConfig> {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from('integration_config').select('*').limit(1).maybeSingle();
  const r = (data || {}) as Record<string, unknown>;
  return {
    mikrotikHost: String(r.mikrotik_host || ''),
    mikrotikPort: Number(r.mikrotik_port || (r.mikrotik_use_tls === false ? 80 : 443)),
    mikrotikUser: String(r.mikrotik_user || ''),
    mikrotikPassword: String(r.mikrotik_password || ''),
    mikrotikUseTls: r.mikrotik_use_tls !== false,
    mikrotikInterface: String(r.mikrotik_interface || 'ether1-ISP'),
    simulatorEnabled: r.simulator_enabled !== false,
  };
}

function parseRatePairMbps(rateStr: unknown): { txMbps: number; rxMbps: number } {
  if (typeof rateStr !== 'string' || !rateStr.includes('/')) {
    return { txMbps: 0, rxMbps: 0 };
  }
  const [upBps, downBps] = rateStr.split('/').map(Number);
  return {
    txMbps: Number(((upBps || 0) / 1_000_000).toFixed(2)),
    rxMbps: Number(((downBps || 0) / 1_000_000).toFixed(2)),
  };
}

function parseBytesPairGb(bytesStr: unknown): { txGb: number; rxGb: number } {
  if (typeof bytesStr !== 'string' || !bytesStr.includes('/')) {
    return { txGb: 0, rxGb: 0 };
  }
  const [upBytes, downBytes] = bytesStr.split('/').map(Number);
  return {
    txGb: Number(((upBytes || 0) / 1_073_741_824).toFixed(2)),
    rxGb: Number(((downBytes || 0) / 1_073_741_824).toFixed(2)),
  };
}

function buildSimulatedRemoteSnapshot(
  cfg: ServerMikrotikConfig,
  customers: CustomerSyncInput[],
  plans: PlanSyncInput[],
  fallbackReason?: string
) {
  const nowSec = Math.floor(Date.now() / 1000);
  const planMap = new Map(plans.map((p) => [p.id, p]));

  const secrets = customers.map((c, idx) => {
    const plan = planMap.get(c.planId);
    const maxDown = plan?.downloadMbps || c.downloadMbps || 20;
    const maxUp = plan?.uploadMbps || c.uploadMbps || 10;
    const wave = 0.35 + 0.3 * Math.sin(nowSec * 0.35 + idx * 1.1) + 0.15 * Math.cos(nowSec * 0.7 + idx);
    const util = Math.min(0.92, Math.max(0.08, wave));
    const online = c.status === 'active' && (idx + Math.floor(nowSec / 45)) % 23 !== 0;

    return {
      id: `*S${idx + 1}`,
      name: c.pppoeUser,
      service: 'pppoe',
      profile: plan?.mikrotikProfile || 'default',
      remoteAddress: c.ipAddress,
      localAddress: '10.20.0.1',
      disabled: c.status !== 'active',
      comment: c.fullName,
      online,
      uptime: online ? `${12 + ((idx * 7) % 120)}j ${(nowSec + idx) % 60}m` : c.status === 'suspended' ? 'Isolir' : 'Offline',
      callerId: `00:1A:2B:${String(10 + idx).padStart(2, '0')}:4C:${String(20 + idx).padStart(2, '0')}`,
      activeIp: online ? c.ipAddress : '',
      rxMbps: online ? Number((maxDown * util).toFixed(2)) : 0,
      txMbps: online ? Number((maxUp * util * 0.65).toFixed(2)) : 0,
      linkedCustomerId: c.id,
      linkedCustomerName: c.fullName,
    };
  });

  const totalRx = secrets.reduce((s, r) => s + r.rxMbps, 0);
  const totalTx = secrets.reduce((s, r) => s + r.txMbps, 0);
  const activeCount = secrets.filter((s) => s.online).length;

  const queues = customers.map((c, idx) => {
    const plan = planMap.get(c.planId);
    const maxDown = plan?.downloadMbps || c.downloadMbps || 20;
    const maxUp = plan?.uploadMbps || c.uploadMbps || 10;
    const sec = secrets[idx];
    return {
      id: `*Q${idx + 1}`,
      name: `queue-${c.pppoeUser}`,
      target: `${c.ipAddress || '10.20.1.0'}/32`,
      maxLimit: `${maxUp}M/${maxDown}M`,
      rxMbps: sec?.rxMbps || 0,
      txMbps: sec?.txMbps || 0,
      totalGb: Number((18.5 + idx * 4.7).toFixed(1)),
      disabled: c.status !== 'active',
      comment: `${c.fullName} (${c.planName})`,
    };
  });

  const profiles = plans.map((p, idx) => ({
    id: `*P${idx + 1}`,
    name: p.mikrotikProfile || p.name,
    rateLimit: `${p.uploadMbps}M/${p.downloadMbps}M`,
    localAddress: '10.20.0.1',
    remoteAddress: 'pool-pppoe-client',
    onlyOne: 'yes',
  }));

  const interfaces = [
    {
      id: '*1',
      name: cfg.mikrotikInterface || 'ether1-ISP',
      type: 'ether',
      running: true,
      disabled: false,
      rxMbps: Number(Math.max(12.4, totalRx * 1.05).toFixed(2)),
      txMbps: Number(Math.max(3.8, totalTx * 1.05).toFixed(2)),
      rxByteGb: 482.6,
      txByteGb: 118.4,
      comment: 'Uplink Fiber Metro-E',
    },
    {
      id: '*2',
      name: 'ether2-OLT-GPON',
      type: 'ether',
      running: true,
      disabled: false,
      rxMbps: Number((totalTx * 0.85).toFixed(2)),
      txMbps: Number((totalRx * 0.85).toFixed(2)),
      rxByteGb: 98.2,
      txByteGb: 394.1,
      comment: 'Distribusi OLT Pelanggan',
    },
    {
      id: '*3',
      name: 'ether3-POP-Timur',
      type: 'ether',
      running: true,
      disabled: false,
      rxMbps: Number((totalTx * 0.2).toFixed(2)),
      txMbps: Number((totalRx * 0.2).toFixed(2)),
      rxByteGb: 24.5,
      txByteGb: 88.3,
      comment: 'Link Wireless POP Timur',
    },
    {
      id: '*4',
      name: 'bridge-hotspot-local',
      type: 'bridge',
      running: true,
      disabled: false,
      rxMbps: 1.4,
      txMbps: 4.9,
      rxByteGb: 12.1,
      txByteGb: 44.8,
      comment: 'Manajemen & Voucher',
    },
  ];

  const logs = [
    {
      id: '*L1',
      time: new Date().toTimeString().slice(0, 8),
      topics: 'pppoe,ppp,info',
      message: `${secrets[0]?.name || 'pppoe-user'} connected (mode simulator)`,
    },
    {
      id: '*L2',
      time: new Date(Date.now() - 45000).toTimeString().slice(0, 8),
      topics: 'system,info',
      message: 'Remote web NOC telemetry terhubung',
    },
  ];

  return {
    mode: 'simulator' as const,
    fallbackReason,
    host: cfg.mikrotikHost || '192.168.88.1',
    port: cfg.mikrotikPort || 443,
    useTls: cfg.mikrotikUseTls,
    system: {
      identity: 'RB4011-Core-RTRW (Sim)',
      version: '7.15.3 (stable)',
      boardName: 'RB4011iGS+RM',
      architecture: 'arm',
      uptime: '18d 07:42:19',
      cpuLoad: Math.min(85, Math.max(9, Math.round(12 + totalRx * 0.25))),
      freeMemoryMb: 712,
      totalMemoryMb: 1024,
      activePppCount: activeCount,
      totalSecretsCount: secrets.length,
      totalQueuesCount: queues.length,
    },
    interfaces,
    secrets,
    queues,
    profiles,
    logs,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchMikrotikRemoteSnapshot(
  customers: CustomerSyncInput[],
  plans: PlanSyncInput[]
) {
  const cfg = await getServerMikrotikConfig();
  if (cfg.simulatorEnabled || !cfg.mikrotikHost || !cfg.mikrotikUser) {
    return buildSimulatedRemoteSnapshot(cfg, customers, plans);
  }

  const base = {
    host: cfg.mikrotikHost,
    port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
    user: cfg.mikrotikUser,
    password: cfg.mikrotikPassword,
    useTls: cfg.mikrotikUseTls,
  };

  const [resRes, idRes, ifaceRes, secretRes, activeRes, profileRes, queueRes, logRes] =
    await Promise.all([
      mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/system/resource' }),
      mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/system/identity' }),
      mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/interface' }),
      mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/ppp/secret' }),
      mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/ppp/active' }),
      mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/ppp/profile' }),
      mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/queue/simple' }),
      mikrotikHttpCall({ ...base, method: 'GET', endpoint: '/rest/log' }),
    ]);

  if (!resRes.ok) {
    return buildSimulatedRemoteSnapshot(
      cfg,
      customers,
      plans,
      resRes.error || `RouterOS tidak merespons (HTTP ${resRes.status}).`
    );
  }

  const resObj = (resRes.data || {}) as Record<string, unknown>;
  const idObj = (idRes.data || {}) as Record<string, unknown>;
  const ifaceList = Array.isArray(ifaceRes.data) ? (ifaceRes.data as Record<string, unknown>[]) : [];
  const secretList = Array.isArray(secretRes.data) ? (secretRes.data as Record<string, unknown>[]) : [];
  const activeList = Array.isArray(activeRes.data) ? (activeRes.data as Record<string, unknown>[]) : [];
  const profileList = Array.isArray(profileRes.data) ? (profileRes.data as Record<string, unknown>[]) : [];
  const queueList = Array.isArray(queueRes.data) ? (queueRes.data as Record<string, unknown>[]) : [];
  const logList = Array.isArray(logRes.data) ? (logRes.data as Record<string, unknown>[]) : [];

  const activeByName = new Map<string, Record<string, unknown>>();
  for (const a of activeList) {
    if (a.name) activeByName.set(String(a.name), a);
  }

  const queueByKey = new Map<string, Record<string, unknown>>();
  for (const q of queueList) {
    if (q.name) queueByKey.set(String(q.name), q);
    if (q.target) queueByKey.set(String(q.target).split('/')[0], q);
  }

  const custByPppoe = new Map(customers.map((c) => [c.pppoeUser.toLowerCase(), c]));

  // Monitor uplink interface live bits/sec if available
  const targetIface = cfg.mikrotikInterface || 'ether1-ISP';
  const uplinkMon = await mikrotikHttpCall({
    ...base,
    method: 'POST',
    endpoint: '/rest/interface/monitor-traffic',
    body: { interface: targetIface, once: '' },
    timeoutMs: 2500,
  });
  const uplinkMonArr = Array.isArray(uplinkMon.data) ? uplinkMon.data : [uplinkMon.data];
  const uplinkMonFirst = (uplinkMonArr[0] || {}) as Record<string, unknown>;
  const uplinkRxMbps = Number((Number(uplinkMonFirst['rx-bits-per-second'] || 0) / 1_000_000).toFixed(2));
  const uplinkTxMbps = Number((Number(uplinkMonFirst['tx-bits-per-second'] || 0) / 1_000_000).toFixed(2));

  const interfaces = ifaceList.map((row) => {
    const name = String(row.name || '');
    const isTarget = name === targetIface;
    return {
      id: String(row['.id'] || name),
      name,
      type: String(row.type || 'ether'),
      running: row.running === 'true' || row.running === true,
      disabled: row.disabled === 'true' || row.disabled === true,
      rxMbps: isTarget ? uplinkRxMbps : 0,
      txMbps: isTarget ? uplinkTxMbps : 0,
      rxByteGb: Number((Number(row['rx-byte'] || 0) / 1_073_741_824).toFixed(2)),
      txByteGb: Number((Number(row['tx-byte'] || 0) / 1_073_741_824).toFixed(2)),
      comment: row.comment ? String(row.comment) : undefined,
    };
  });

  const secrets = secretList.map((row) => {
    const name = String(row.name || '');
    const active = activeByName.get(name);
    const q =
      queueByKey.get(name) ||
      queueByKey.get(`<pppoe-${name}>`) ||
      queueByKey.get(String(active?.address || row['remote-address'] || ''));
    const rate = parseRatePairMbps(q?.rate);
    const linked = custByPppoe.get(name.toLowerCase());
    return {
      id: String(row['.id'] || name),
      name,
      service: String(row.service || 'pppoe'),
      profile: String(row.profile || 'default'),
      remoteAddress: String(row['remote-address'] || ''),
      localAddress: String(row['local-address'] || ''),
      disabled: row.disabled === 'true' || row.disabled === true,
      comment: String(row.comment || ''),
      online: Boolean(active),
      uptime: active ? String(active.uptime || '-') : 'Offline',
      callerId: active ? String(active['caller-id'] || '') : '',
      activeIp: active ? String(active.address || '') : '',
      rxMbps: rate.rxMbps,
      txMbps: rate.txMbps,
      linkedCustomerId: linked?.id,
      linkedCustomerName: linked?.fullName,
    };
  });

  const queues = queueList.map((q) => {
    const rate = parseRatePairMbps(q.rate);
    const bytes = parseBytesPairGb(q.bytes);
    return {
      id: String(q['.id'] || q.name),
      name: String(q.name || ''),
      target: String(q.target || ''),
      maxLimit: String(q['max-limit'] || ''),
      rxMbps: rate.rxMbps,
      txMbps: rate.txMbps,
      totalGb: Number((bytes.rxGb + bytes.txGb).toFixed(2)),
      disabled: q.disabled === 'true' || q.disabled === true,
      comment: String(q.comment || ''),
    };
  });

  const profiles = profileList.map((p) => ({
    id: String(p['.id'] || p.name),
    name: String(p.name || ''),
    rateLimit: String(p['rate-limit'] || ''),
    localAddress: String(p['local-address'] || ''),
    remoteAddress: String(p['remote-address'] || ''),
    onlyOne: String(p['only-one'] || 'default'),
  }));

  const logs = logList
    .slice(-30)
    .reverse()
    .map((l, idx) => ({
      id: String(l['.id'] || `log_${idx}`),
      time: String(l.time || ''),
      topics: String(l.topics || ''),
      message: String(l.message || ''),
    }));

  const freeMemBytes = Number(resObj['free-memory'] || 0);
  const totalMemBytes = Number(resObj['total-memory'] || 0);

  return {
    mode: 'live' as const,
    host: cfg.mikrotikHost,
    port: base.port,
    useTls: cfg.mikrotikUseTls,
    system: {
      identity: String(idObj.name || cfg.mikrotikHost),
      version: String(resObj.version || 'RouterOS v7'),
      boardName: String(resObj['board-name'] || 'RouterBOARD'),
      architecture: String(resObj['architecture-name'] || '-'),
      uptime: String(resObj.uptime || '-'),
      cpuLoad: Number(resObj['cpu-load'] || 0),
      freeMemoryMb: Math.round(freeMemBytes / 1_048_576),
      totalMemoryMb: Math.round(totalMemBytes / 1_048_576),
      activePppCount: activeList.length,
      totalSecretsCount: secrets.length,
      totalQueuesCount: queues.length,
    },
    interfaces,
    secrets,
    queues,
    profiles,
    logs,
    fetchedAt: new Date().toISOString(),
  };
}

export async function syncPlanToMikrotikProfile(params: {
  profileName: string;
  downloadMbps: number;
  uploadMbps: number;
  localAddress?: string;
  remoteAddress?: string;
}): Promise<{ ok: boolean; mode: 'live' | 'simulator'; detail: string }> {
  const cfg = await getServerMikrotikConfig();
  const profileName = params.profileName.trim().slice(0, 80);
  const rateLimit = `${Math.max(1, params.uploadMbps)}M/${Math.max(1, params.downloadMbps)}M`;

  if (cfg.simulatorEnabled || !cfg.mikrotikHost || !cfg.mikrotikUser) {
    return {
      ok: true,
      mode: 'simulator',
      detail: `Profile "${profileName}" (${rateLimit}) dicatat untuk sinkronisasi simulator.`,
    };
  }

  const base = {
    host: cfg.mikrotikHost,
    port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
    user: cfg.mikrotikUser,
    password: cfg.mikrotikPassword,
    useTls: cfg.mikrotikUseTls,
  };

  const existing = await mikrotikHttpCall({
    ...base,
    method: 'GET',
    endpoint: `/rest/ppp/profile?name=${encodeURIComponent(profileName)}`,
  });

  const body: Record<string, unknown> = {
    name: profileName,
    'rate-limit': rateLimit,
  };
  if (params.localAddress) body['local-address'] = params.localAddress.trim();
  if (params.remoteAddress) body['remote-address'] = params.remoteAddress.trim();

  if (existing.ok && Array.isArray(existing.data) && existing.data.length > 0) {
    const first = existing.data[0] as Record<string, unknown>;
    const id = String(first['.id'] || '');
    if (id) {
      const upd = await mikrotikHttpCall({
        ...base,
        method: 'PATCH',
        endpoint: `/rest/ppp/profile/${encodeURIComponent(id)}`,
        body,
      });
      return {
        ok: upd.ok,
        mode: 'live',
        detail: upd.ok
          ? `PPP Profile "${profileName}" (${rateLimit}) diperbarui di MikroTik.`
          : upd.error || `Gagal memperbarui PPP Profile (HTTP ${upd.status}).`,
      };
    }
  }

  const created = await mikrotikHttpCall({
    ...base,
    method: 'PUT',
    endpoint: '/rest/ppp/profile',
    body,
  });
  return {
    ok: created.ok,
    mode: 'live',
    detail: created.ok
      ? `PPP Profile "${profileName}" (${rateLimit}) dibuat di MikroTik.`
      : created.error || `Gagal membuat PPP Profile (HTTP ${created.status}).`,
  };
}

export async function syncCustomerToMikrotikSecret(params: {
  pppoeUser: string;
  password?: string;
  profile: string;
  ipAddress?: string;
  disabled?: boolean;
  comment?: string;
  service?: string;
}): Promise<{ ok: boolean; mode: 'live' | 'simulator'; detail: string }> {
  const cfg = await getServerMikrotikConfig();
  const username = params.pppoeUser.trim().slice(0, 80);

  if (cfg.simulatorEnabled || !cfg.mikrotikHost || !cfg.mikrotikUser) {
    return {
      ok: true,
      mode: 'simulator',
      detail: `PPPoE Secret "${username}" (profile: ${params.profile}) disinkronkan pada mode simulator.`,
    };
  }

  const base = {
    host: cfg.mikrotikHost,
    port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
    user: cfg.mikrotikUser,
    password: cfg.mikrotikPassword,
    useTls: cfg.mikrotikUseTls,
  };

  const existing = await mikrotikHttpCall({
    ...base,
    method: 'GET',
    endpoint: `/rest/ppp/secret?name=${encodeURIComponent(username)}`,
  });

  const body: Record<string, unknown> = {
    name: username,
    service: params.service || 'pppoe',
    profile: params.profile || 'default',
    disabled: params.disabled ? 'true' : 'false',
  };
  if (params.password && params.password.trim()) {
    body.password = params.password.trim();
  }
  if (params.ipAddress && params.ipAddress.trim()) {
    body['remote-address'] = params.ipAddress.trim();
  }
  if (params.comment !== undefined) {
    body.comment = params.comment.trim().slice(0, 140);
  }

  if (existing.ok && Array.isArray(existing.data) && existing.data.length > 0) {
    const first = existing.data[0] as Record<string, unknown>;
    const id = String(first['.id'] || '');
    if (id) {
      const upd = await mikrotikHttpCall({
        ...base,
        method: 'PATCH',
        endpoint: `/rest/ppp/secret/${encodeURIComponent(id)}`,
        body,
      });
      return {
        ok: upd.ok,
        mode: 'live',
        detail: upd.ok
          ? `PPPoE Secret "${username}" diperbarui di MikroTik.`
          : upd.error || `Gagal memperbarui PPPoE Secret (HTTP ${upd.status}).`,
      };
    }
  }

  if (!body.password) {
    body.password = '123456';
  }
  const created = await mikrotikHttpCall({
    ...base,
    method: 'PUT',
    endpoint: '/rest/ppp/secret',
    body,
  });
  return {
    ok: created.ok,
    mode: 'live',
    detail: created.ok
      ? `PPPoE Secret "${username}" ditambahkan ke MikroTik.`
      : created.error || `Gagal menambahkan PPPoE Secret (HTTP ${created.status}).`,
  };
}

export async function kickActivePppSession(
  pppoeUser: string
): Promise<{ ok: boolean; mode: 'live' | 'simulator'; detail: string }> {
  const cfg = await getServerMikrotikConfig();
  if (cfg.simulatorEnabled || !cfg.mikrotikHost || !cfg.mikrotikUser) {
    return {
      ok: true,
      mode: 'simulator',
      detail: `Sesi aktif "${pppoeUser}" diputuskan pada mode simulator.`,
    };
  }

  const base = {
    host: cfg.mikrotikHost,
    port: cfg.mikrotikPort || (cfg.mikrotikUseTls ? 443 : 80),
    user: cfg.mikrotikUser,
    password: cfg.mikrotikPassword,
    useTls: cfg.mikrotikUseTls,
  };

  const activeRes = await mikrotikHttpCall({
    ...base,
    method: 'GET',
    endpoint: `/rest/ppp/active?name=${encodeURIComponent(pppoeUser)}`,
  });

  if (activeRes.ok && Array.isArray(activeRes.data) && activeRes.data.length > 0) {
    for (const row of activeRes.data as Record<string, unknown>[]) {
      const activeId = String(row['.id'] || '');
      if (activeId) {
        await mikrotikHttpCall({
          ...base,
          method: 'DELETE',
          endpoint: `/rest/ppp/active/${encodeURIComponent(activeId)}`,
        });
      }
    }
    return {
      ok: true,
      mode: 'live',
      detail: `Sesi PPPoE "${pppoeUser}" berhasil di-disconnect dari MikroTik.`,
    };
  }

  return {
    ok: true,
    mode: 'live',
    detail: `User "${pppoeUser}" saat ini tidak memiliki sesi PPPoE aktif.`,
  };
}
