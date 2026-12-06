import {
  CheckCircle2,
  Eye,
  Lock,
  MessageSquare,
  Plus,
  Router,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  Wifi,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { authFetch, DEFAULT_WA_TEMPLATE } from '../lib/ispService';
import type {
  AccessRole,
  IntegrationConfig,
  WaProvider,
  WebsiteRole,
} from '../lib/ispTypes';

interface SettingsViewProps {
  config: IntegrationConfig | null;
  isAdmin: boolean;
  currentUserEmail: string;
  accessRoles: AccessRole[];
  onSaveConfig: (
    values: Omit<IntegrationConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onSaveAccessRole: (payload: {
    id?: string;
    email: string;
    displayName: string;
    role: WebsiteRole;
    isActive: boolean;
    password?: string;
  }) => Promise<void>;
  onDeleteAccessRole: (roleId: string) => Promise<void>;
}

export function SettingsView({
  config,
  isAdmin,
  currentUserEmail,
  accessRoles,
  onSaveConfig,
  onSaveAccessRole,
  onDeleteAccessRole,
}: SettingsViewProps) {
  const [ispName, setIspName] = useState(config?.ispName || 'NetPulse RT/RW Net');
  const [ispAddress, setIspAddress] = useState(config?.ispAddress || '');
  const [ispPhone, setIspPhone] = useState(config?.ispPhone || '');
  const [mikrotikHost, setMikrotikHost] = useState(config?.mikrotikHost || '192.168.88.1');
  const [mikrotikPort, setMikrotikPort] = useState(config?.mikrotikPort || 443);
  const [mikrotikUser, setMikrotikUser] = useState(config?.mikrotikUser || 'noc-api');
  const [mikrotikPassword, setMikrotikPassword] = useState(config?.mikrotikPassword || '');
  const [mikrotikUseTls, setMikrotikUseTls] = useState(config?.mikrotikUseTls ?? true);
  const [mikrotikInterface, setMikrotikInterface] = useState(
    config?.mikrotikInterface || 'ether1-ISP'
  );
  const [simulatorEnabled, setSimulatorEnabled] = useState(
    config?.simulatorEnabled ?? true
  );
  const [waProvider, setWaProvider] = useState<WaProvider>(
    config?.waProvider || 'wa_me_only'
  );
  const [waEndpoint, setWaEndpoint] = useState(config?.waEndpoint || '');
  const [waApiKey, setWaApiKey] = useState(config?.waApiKey || '');
  const [waTemplate, setWaTemplate] = useState(
    config?.waTemplate || DEFAULT_WA_TEMPLATE
  );

  // Access Role Management form state (Admin only)
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<WebsiteRole>('user');
  const [resetMemberId, setResetMemberId] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleNotice, setRoleNotice] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [testingRouter, setTestingRouter] = useState(false);
  const [routerTestResult, setRouterTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!config) return;
    setIspName(config.ispName);
    setIspAddress(config.ispAddress);
    setIspPhone(config.ispPhone);
    setMikrotikHost(config.mikrotikHost);
    setMikrotikPort(config.mikrotikPort);
    setMikrotikUser(config.mikrotikUser);
    setMikrotikPassword(config.mikrotikPassword);
    setMikrotikUseTls(config.mikrotikUseTls);
    setMikrotikInterface(config.mikrotikInterface);
    setSimulatorEnabled(config.simulatorEnabled);
    setWaProvider(config.waProvider);
    setWaEndpoint(config.waEndpoint);
    setWaApiKey(config.waApiKey);
    setWaTemplate(config.waTemplate);
  }, [config]);

  async function handleTestMikrotik() {
    if (!isAdmin) return;
    setTestingRouter(true);
    setRouterTestResult(null);
    try {
      const resp = await authFetch('/api/mikrotik/test', {
        method: 'POST',
        body: JSON.stringify({
          host: mikrotikHost,
          port: mikrotikPort,
          user: mikrotikUser,
          password: mikrotikPassword,
          useTls: mikrotikUseTls,
        }),
      });
      const data = (await resp.json()) as {
        ok: boolean;
        identity?: string;
        version?: string;
        boardName?: string;
        cpuLoad?: number;
        uptime?: string;
        error?: string;
      };
      if (data.ok) {
        setRouterTestResult({
          ok: true,
          message: `Terhubung ke ${data.identity} (${data.boardName} · ${data.version} · CPU ${data.cpuLoad}% · Uptime ${data.uptime})`,
        });
      } else {
        setRouterTestResult({
          ok: false,
          message:
            data.error ||
            'Router tidak dapat dijangkau. Aktifkan Mode Simulator jika router berada di LAN lokal tanpa IP publik.',
        });
      }
    } finally {
      setTestingRouter(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    setSavedBanner(false);
    try {
      await onSaveConfig({
        ispName,
        ispAddress,
        ispPhone,
        mikrotikHost,
        mikrotikPort,
        mikrotikUser,
        mikrotikPassword,
        mikrotikUseTls,
        mikrotikInterface,
        simulatorEnabled,
        waProvider,
        waEndpoint,
        waApiKey,
        waTemplate,
      });
      setSavedBanner(true);
    } finally {
      setSaving(false);
    }
  }

  async function handleAddRole(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setRoleError(null);
    setRoleNotice(null);
    const cleanEmail = newEmail.trim().toLowerCase();
    if (!cleanEmail || cleanEmail.length < 3) {
      setRoleError('Masukkan email atau username anggota minimal 3 karakter.');
      return;
    }
    if (newPassword.trim().length < 6) {
      setRoleError('Password awal anggota minimal 6 karakter.');
      return;
    }

    setRoleBusy(true);
    try {
      await onSaveAccessRole({
        email: cleanEmail,
        displayName: newDisplayName.trim() || cleanEmail.split('@')[0],
        role: newRole,
        isActive: true,
        password: newPassword.trim(),
      });
      setRoleNotice(
        `Anggota "${cleanEmail}" dengan ${
          newRole === 'admin'
            ? 'Akses Admin (Edit, Tambah, Hapus)'
            : 'Akses User (Lihat & Input Saja)'
        } berhasil ditambahkan.`
      );
      setNewEmail('');
      setNewDisplayName('');
      setNewPassword('');
    } catch (err) {
      setRoleError(err instanceof Error ? err.message : 'Gagal menyimpan hak akses anggota.');
    } finally {
      setRoleBusy(false);
    }
  }

  async function handleResetMemberPassword(ar: AccessRole) {
    if (!isAdmin) return;
    if (resetPasswordValue.trim().length < 6) {
      setRoleError('Password baru anggota minimal 6 karakter.');
      return;
    }
    setRoleBusy(true);
    setRoleError(null);
    setRoleNotice(null);
    try {
      await onSaveAccessRole({
        id: ar.id,
        email: ar.email,
        displayName: ar.displayName,
        role: ar.role,
        isActive: ar.isActive,
        password: resetPasswordValue.trim(),
      });
      setRoleNotice(`Password untuk "${ar.email}" berhasil diperbarui.`);
      setResetMemberId(null);
      setResetPasswordValue('');
    } catch (err) {
      setRoleError(err instanceof Error ? err.message : 'Gagal memperbarui password.');
    } finally {
      setRoleBusy(false);
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      {!isAdmin && (
        <div className="p-4 rounded-xl bg-amber-950/35 border border-amber-500/40 text-xs text-amber-200 flex items-center gap-3">
          <Lock className="w-4 h-4 text-amber-400 shrink-0" />
          <div>
            <p className="font-semibold">Mode Akses User (Lihat &amp; Input Saja)</p>
            <p className="text-amber-200/80 mt-0.5">
              Anda dapat melihat seluruh data dan menginput transaksi/pelanggan/barang baru,
              namun perubahan konfigurasi sistem, edit, dan hapus data hanya tersedia untuk
              Akses Admin.
            </p>
          </div>
        </div>
      )}

      {/* Section 0: Manajemen 2 Akses Website (Admin & User) */}
      <div className="p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-cyan-400" />
              <h2 className="text-base font-display font-semibold text-white">
                Manajemen 2 Akses Website (Akses Admin &amp; Akses User)
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Tambahkan anggota tim beserta username/email, password login, dan level aksesnya
              (tersimpan aman di database Supabase).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 rounded-lg bg-[#070B12] border border-cyan-500/35 space-y-1">
            <p className="font-semibold text-cyan-300 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              <span>1. Akses Admin (Akses Penuh)</span>
            </p>
            <p className="text-slate-400 leading-relaxed">
              Dapat <strong className="text-slate-200">melihat, menambahkan, mengedit,</strong>{' '}
              dan <strong className="text-slate-200">menghapus</strong> seluruh data di website,
              termasuk mengisolir/melunaskan tagihan &amp; mengelola akun anggota.
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#070B12] border border-slate-800 space-y-1">
            <p className="font-semibold text-slate-200 flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-emerald-400" />
              <span>2. Akses User (Lihat &amp; Input Saja)</span>
            </p>
            <p className="text-slate-400 leading-relaxed">
              Hanya dapat <strong className="text-slate-200">melihat</strong> semua data/laporan
              dan <strong className="text-slate-200">menginput</strong> data baru (pelanggan,
              transaksi kas, barang masuk/keluar). Tidak dapat mengedit atau menghapus data.
            </p>
          </div>
        </div>

        {isAdmin ? (
          <>
            {roleNotice && (
              <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{roleNotice}</span>
              </div>
            )}
            {roleError && (
              <div className="p-3 rounded-lg bg-red-950/40 border border-red-800 text-xs text-red-200">
                {roleError}
              </div>
            )}

            <form
              onSubmit={handleAddRole}
              className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs bg-[#070B12] p-4 rounded-lg border border-slate-800"
            >
              <label className="md:col-span-3">
                <span className="text-slate-300">Email / Username Login *</span>
                <input
                  required
                  minLength={3}
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="staf.gudang@isp.id"
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="md:col-span-3">
                <span className="text-slate-300">Nama Lengkap *</span>
                <input
                  required
                  minLength={2}
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="misal: Dimas Gudang"
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                />
              </label>
              <label className="md:col-span-2">
                <span className="text-slate-300">Password Awal *</span>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 6 karakter"
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                />
              </label>
              <label className="md:col-span-2">
                <span className="text-slate-300">Level Akses *</span>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as WebsiteRole)}
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                >
                  <option value="user">Akses User (Lihat &amp; Input)</option>
                  <option value="admin">Akses Admin (Full)</option>
                </select>
              </label>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={roleBusy}
                  className="w-full py-2 px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{roleBusy ? 'Menyimpan...' : 'Tambah Anggota'}</span>
                </button>
              </div>
            </form>

            <div className="border border-slate-800 rounded-lg divide-y divide-slate-800 bg-[#070B12] text-xs">
              {accessRoles.map((ar) => {
                const isSelf = ar.email.toLowerCase() === currentUserEmail.toLowerCase();
                const isPrimary =
                  ar.createdBy === 'primary_admin' ||
                  ar.createdBy === 'env_admin' ||
                  ar.createdBy === 'bootstrap';
                return (
                  <div key={ar.id} className="px-4 py-3 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-slate-100 flex items-center gap-2">
                          <span>{ar.displayName}</span>
                          {isPrimary && (
                            <span className="text-[11px] font-semibold text-cyan-300">
                              · Admin Utama
                            </span>
                          )}
                          {isSelf && (
                            <span className="text-[11px] font-mono text-cyan-400">· Anda</span>
                          )}
                          <span
                            className={
                              ar.isActive
                                ? 'text-emerald-400 text-[11px]'
                                : 'text-red-400 text-[11px]'
                            }
                          >
                            · {ar.isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </p>
                        <p className="font-mono text-slate-400 mt-0.5">{ar.email}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          disabled={isSelf || isPrimary}
                          value={ar.role}
                          onChange={(e) =>
                            void onSaveAccessRole({
                              id: ar.id,
                              email: ar.email,
                              displayName: ar.displayName,
                              role: e.target.value as WebsiteRole,
                              isActive: ar.isActive,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-md bg-[#0F1623] border border-slate-700 disabled:opacity-60 text-xs text-slate-100"
                        >
                          <option value="user">Akses User (Lihat &amp; Input)</option>
                          <option value="admin">Akses Admin (Edit, Tambah, Hapus)</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            setResetMemberId(resetMemberId === ar.id ? null : ar.id);
                            setResetPasswordValue('');
                          }}
                          className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:border-cyan-500/60 text-xs text-slate-300 cursor-pointer"
                        >
                          Ubah Password
                        </button>
                        {!isSelf && !isPrimary && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                void onSaveAccessRole({
                                  id: ar.id,
                                  email: ar.email,
                                  displayName: ar.displayName,
                                  role: ar.role,
                                  isActive: !ar.isActive,
                                })
                              }
                              className={`px-2.5 py-1.5 rounded-md border text-xs cursor-pointer ${
                                ar.isActive
                                  ? 'border-amber-500/40 text-amber-300 hover:bg-amber-500/10'
                                  : 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                              }`}
                            >
                              {ar.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteAccessRole(ar.id)}
                              title="Hapus Anggota"
                              className="p-1.5 rounded-md border border-slate-700 hover:border-red-500 text-slate-400 hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {resetMemberId === ar.id && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
                        <input
                          type="password"
                          minLength={6}
                          value={resetPasswordValue}
                          onChange={(e) => setResetPasswordValue(e.target.value)}
                          placeholder="Password baru (min. 6 karakter)"
                          className="px-3 py-1.5 rounded-md bg-[#0F1623] border border-slate-700 text-xs text-slate-100 flex-1 min-w-[200px]"
                        />
                        <button
                          type="button"
                          disabled={roleBusy}
                          onClick={() => void handleResetMemberPassword(ar)}
                          className="px-3 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
                        >
                          Simpan Password Baru
                        </button>
                        <button
                          type="button"
                          onClick={() => setResetMemberId(null)}
                          className="px-2.5 py-1.5 rounded-md border border-slate-700 text-xs text-slate-400 cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {accessRoles.length === 0 && (
                <p className="px-4 py-4 text-slate-500">
                  Belum ada anggota terdaftar. Gunakan form di atas untuk menambahkan anggota.
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="p-3.5 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-300 flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              Akun Anda (<span className="font-mono text-white">{currentUserEmail}</span>)
              terdaftar dengan <strong className="text-emerald-300">Akses User</strong>.
            </span>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {savedBanner && (
          <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Pengaturan ISP, MikroTik RouterOS, dan WhatsApp Gateway tersimpan ke cloud.</span>
          </div>
        )}

        {/* Section 1: ISP Identity */}
        <div className="p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 space-y-4">
          <h2 className="text-base font-display font-semibold text-white">
            Identitas RT/RW Net (Untuk Header Invoice PDF &amp; WhatsApp)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label>
              <span className="text-slate-300">Nama Brand / ISP</span>
              <input
                required
                disabled={!isAdmin}
                value={ispName}
                onChange={(e) => setIspName(e.target.value)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Nomor WhatsApp Admin</span>
              <input
                disabled={!isAdmin}
                value={ispPhone}
                onChange={(e) => setIspPhone(e.target.value)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Alamat Kantor / NOC</span>
              <input
                disabled={!isAdmin}
                value={ispAddress}
                onChange={(e) => setIspAddress(e.target.value)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 disabled:opacity-60"
              />
            </label>
          </div>
        </div>

        {/* Section 2: MikroTik RouterOS v7 REST API */}
        <div className="p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Router className="w-4 h-4 text-cyan-400" />
              <h2 className="text-base font-display font-semibold text-white">
                Integrasi API MikroTik RouterOS v7
              </h2>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={simulatorEnabled}
                onChange={(e) => setSimulatorEnabled(e.target.checked)}
                className="rounded border-slate-700 bg-[#070B12] accent-cyan-500"
              />
              <span>Aktifkan Simulator Live Traffic (Fallback Otomatis)</span>
            </label>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Aplikasi ini berkomunikasi dengan endpoint RouterOS v7 REST API (
            <code className="text-cyan-300 font-mono">/rest/interface/monitor-traffic</code>,{' '}
            <code className="text-cyan-300 font-mono">/rest/ppp/active</code>,{' '}
            <code className="text-cyan-300 font-mono">/rest/queue/simple</code>) melalui proxy
            server aman.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label>
              <span className="text-slate-300">Host / IP Publik / Domain Router</span>
              <input
                disabled={!isAdmin}
                value={mikrotikHost}
                onChange={(e) => setMikrotikHost(e.target.value)}
                placeholder="router.rtrwnet.id atau 103.x.x.x"
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Port REST API (80 / 443)</span>
              <input
                type="number"
                disabled={!isAdmin}
                value={mikrotikPort}
                onChange={(e) => setMikrotikPort(Number(e.target.value))}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Interface Uplink (ISP)</span>
              <input
                disabled={!isAdmin}
                value={mikrotikInterface}
                onChange={(e) => setMikrotikInterface(e.target.value)}
                placeholder="ether1-ISP"
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Username API RouterOS</span>
              <input
                disabled={!isAdmin}
                value={isAdmin ? mikrotikUser : '••••••'}
                onChange={(e) => setMikrotikUser(e.target.value)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Password API RouterOS</span>
              <input
                type="password"
                disabled={!isAdmin}
                value={isAdmin ? mikrotikPassword : '••••••••'}
                onChange={(e) => setMikrotikPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <div className="flex items-end gap-3">
              <label className="inline-flex items-center gap-2 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={mikrotikUseTls}
                  onChange={(e) => setMikrotikUseTls(e.target.checked)}
                  className="rounded border-slate-700 bg-[#070B12] accent-cyan-500"
                />
                <span className="text-slate-300">Gunakan HTTPS (www-ssl)</span>
              </label>
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleTestMikrotik}
                  disabled={testingRouter}
                  className="ml-auto px-3.5 py-2 rounded-lg border border-cyan-500/50 text-cyan-300 hover:bg-cyan-500/10 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Wifi className="w-3.5 h-3.5" />
                  <span>{testingRouter ? 'Menguji...' : 'Uji Koneksi'}</span>
                </button>
              )}
            </div>
          </div>

          {routerTestResult && (
            <div
              className={`p-3 rounded-lg border text-xs ${
                routerTestResult.ok
                  ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-950/30 border-amber-500/40 text-amber-300'
              }`}
            >
              {routerTestResult.message}
            </div>
          )}
        </div>

        {/* Section 3: WhatsApp Gateway & Message Template */}
        <div className="p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 space-y-4">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-cyan-400" />
            <h2 className="text-base font-display font-semibold text-white">
              Konfigurasi WhatsApp Gateway &amp; Template Invoice
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label>
              <span className="text-slate-300">Mode / Provider Pengiriman</span>
              <select
                disabled={!isAdmin}
                value={waProvider}
                onChange={(e) => setWaProvider(e.target.value as WaProvider)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 disabled:opacity-60"
              >
                <option value="wa_me_only">Generator Link wa.me + Cetak PDF</option>
                <option value="fonnte">Fonnte WhatsApp API</option>
                <option value="wablas">Wablas WhatsApp API</option>
                <option value="custom_webhook">Custom Webhook JSON</option>
              </select>
            </label>
            <label>
              <span className="text-slate-300">Endpoint API Gateway</span>
              <input
                disabled={!isAdmin || waProvider === 'wa_me_only'}
                value={waEndpoint}
                onChange={(e) => setWaEndpoint(e.target.value)}
                placeholder={
                  waProvider === 'fonnte'
                    ? 'https://api.fonnte.com/send'
                    : 'https://domain-gateway/api/send-message'
                }
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-50"
              />
            </label>
            <label>
              <span className="text-slate-300">API Token / Key Gateway</span>
              <input
                type="password"
                disabled={!isAdmin || waProvider === 'wa_me_only'}
                value={isAdmin ? waApiKey : '••••••••'}
                onChange={(e) => setWaApiKey(e.target.value)}
                placeholder="Token rahasia gateway"
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-50"
              />
            </label>
          </div>

          <div className="text-xs">
            <span className="text-slate-300 block">
              Template Pesan Otomatis (Variabel:{' '}
              <code className="text-cyan-300 font-mono">
                {'{isp} {nama} {invoice} {periode} {paket} {nominal} {jatuh_tempo} {status}'}
              </code>
              )
            </span>
            <textarea
              rows={5}
              disabled={!isAdmin}
              value={waTemplate}
              onChange={(e) => setWaTemplate(e.target.value)}
              className="mt-1.5 w-full px-3 py-2.5 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-sans leading-relaxed disabled:opacity-60"
            />
          </div>
        </div>

        {isAdmin && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold text-xs inline-flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Semua Pengaturan'}</span>
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
