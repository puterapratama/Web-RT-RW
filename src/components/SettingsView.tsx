import {
  CheckCircle2,
  Edit3,
  Eye,
  KeyRound,
  Layers,
  Lock,
  MessageSquare,
  Plus,
  Router,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  authFetch,
  buildMenuPermissions,
  DEFAULT_WA_TEMPLATE,
  MENU_PERMISSION_META,
} from '../lib/ispService';
import type {
  AccessRole,
  IntegrationConfig,
  MenuPermissions,
  NavSection,
  PermissionLevel,
  RoleTemplate,
  WaProvider,
} from '../lib/ispTypes';

interface SettingsViewProps {
  config: IntegrationConfig | null;
  isSuperAdmin: boolean;
  canEditSettings: boolean;
  currentUser: AccessRole;
  accessRoles: AccessRole[];
  roleTemplates: RoleTemplate[];
  onSaveConfig: (
    values: Omit<IntegrationConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onSaveAccessRole: (payload: {
    id?: string;
    email: string;
    displayName: string;
    role?: 'admin' | 'user';
    isSuperAdmin?: boolean;
    roleId?: string;
    roleName?: string;
    permissions?: MenuPermissions;
    isActive: boolean;
    password?: string;
  }) => Promise<void>;
  onDeleteAccessRole: (roleId: string) => Promise<void>;
  onSaveRoleTemplate: (payload: {
    id?: string;
    name: string;
    description?: string;
    permissions: MenuPermissions;
  }) => Promise<RoleTemplate>;
  onDeleteRoleTemplate: (roleId: string) => Promise<void>;
}

function summarizePermissions(perms: MenuPermissions): Array<{
  id: NavSection;
  label: string;
  level: PermissionLevel;
}> {
  return MENU_PERMISSION_META.map((m) => ({
    id: m.id,
    label: m.label,
    level: perms[m.id] || 'none',
  })).filter((item) => item.level !== 'none');
}

function PermissionMatrixEditor({
  permissions,
  onChange,
  disabled = false,
}: {
  permissions: MenuPermissions;
  onChange: (next: MenuPermissions) => void;
  disabled?: boolean;
}) {
  function setLevel(section: NavSection, level: PermissionLevel) {
    if (disabled) return;
    onChange({ ...permissions, [section]: level });
  }

  function applyPreset(level: PermissionLevel) {
    if (disabled) return;
    onChange(buildMenuPermissions(level));
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-200">
          Hak Akses Menu &amp; Fitur Divisi
        </span>
        {!disabled && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => applyPreset('crud')}
              className="px-2 py-1 rounded border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
            >
              Penuh Semua
            </button>
            <button
              type="button"
              onClick={() => applyPreset('view')}
              className="px-2 py-1 rounded border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 cursor-pointer"
            >
              Lihat Semua
            </button>
            <button
              type="button"
              onClick={() => applyPreset('none')}
              className="px-2 py-1 rounded border border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Kosongkan
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {MENU_PERMISSION_META.map((menu) => {
          const val = permissions[menu.id] || 'none';
          return (
            <div
              key={menu.id}
              className="p-2.5 rounded-lg bg-[#0F1623] border border-slate-800 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-100 truncate">{menu.label}</p>
                <p className="text-[11px] text-slate-500 truncate">{menu.shortDesc}</p>
              </div>
              <div className="flex items-center gap-1 shrink-0 bg-[#070B12] p-0.5 rounded-md border border-slate-800 text-[11px]">
                {(
                  [
                    { id: 'none', label: 'Tutup', activeClass: 'bg-slate-700 text-slate-200' },
                    {
                      id: 'view',
                      label: 'Lihat',
                      activeClass: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
                    },
                    {
                      id: 'crud',
                      label: 'Penuh',
                      activeClass: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40',
                    },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setLevel(menu.id, opt.id)}
                    className={`px-2 py-1 rounded font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      val === opt.id ? opt.activeClass : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SettingsView({
  config,
  isSuperAdmin,
  canEditSettings,
  currentUser,
  accessRoles,
  roleTemplates,
  onSaveConfig,
  onSaveAccessRole,
  onDeleteAccessRole,
  onSaveRoleTemplate,
  onDeleteRoleTemplate,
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

  // RBAC management tabs (Super Admin only)
  const [rbacTab, setRbacTab] = useState<'members' | 'roles'>('members');

  // New Member Form State
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newIsSuperAdmin, setNewIsSuperAdmin] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('custom');
  const [newRoleName, setNewRoleName] = useState('Admin Inventory');
  const [newPermissions, setNewPermissions] = useState<MenuPermissions>(() => ({
    ...buildMenuPermissions('none'),
    inventory: 'crud',
  }));
  const [saveAsRoleTemplate, setSaveAsRoleTemplate] = useState(false);

  // Edit Member Modal State
  const [editingMember, setEditingMember] = useState<AccessRole | null>(null);
  const [editEmail, setEditEmail] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editIsSuperAdmin, setEditIsSuperAdmin] = useState(false);
  const [editTemplateId, setEditTemplateId] = useState<string>('custom');
  const [editRoleName, setEditRoleName] = useState('');
  const [editPermissions, setEditPermissions] = useState<MenuPermissions>(
    buildMenuPermissions('none')
  );

  // Role Template Form State
  const [editingTemplate, setEditingTemplate] = useState<RoleTemplate | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplPerms, setTplPerms] = useState<MenuPermissions>(buildMenuPermissions('view'));

  // Password Reset & Status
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

  // Apply template selection in Add Member form
  function handleSelectTemplateForNewMember(tplId: string) {
    setSelectedTemplateId(tplId);
    if (tplId === 'super_admin') {
      setNewIsSuperAdmin(true);
      setNewRoleName('Super Admin');
      setNewPermissions(buildMenuPermissions('crud'));
      setSaveAsRoleTemplate(false);
      return;
    }
    setNewIsSuperAdmin(false);
    if (tplId === 'custom') {
      return;
    }
    const found = roleTemplates.find((r) => r.id === tplId);
    if (found) {
      setNewRoleName(found.name);
      setNewPermissions({ ...found.permissions });
      setSaveAsRoleTemplate(false);
    }
  }

  function openEditMemberModal(ar: AccessRole) {
    setEditingMember(ar);
    setEditEmail(ar.email);
    setEditDisplayName(ar.displayName);
    setEditIsSuperAdmin(ar.isSuperAdmin);
    setEditTemplateId(ar.isSuperAdmin ? 'super_admin' : ar.roleId || 'custom');
    setEditRoleName(ar.roleName || (ar.isSuperAdmin ? 'Super Admin' : 'User'));
    setEditPermissions({ ...ar.permissions });
    setRoleError(null);
  }

  function handleSelectTemplateForEditMember(tplId: string) {
    setEditTemplateId(tplId);
    if (tplId === 'super_admin') {
      setEditIsSuperAdmin(true);
      setEditRoleName('Super Admin');
      setEditPermissions(buildMenuPermissions('crud'));
      return;
    }
    setEditIsSuperAdmin(false);
    if (tplId === 'custom') return;
    const found = roleTemplates.find((r) => r.id === tplId);
    if (found) {
      setEditRoleName(found.name);
      setEditPermissions({ ...found.permissions });
    }
  }

  async function handleTestMikrotik() {
    if (!canEditSettings) return;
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

  async function handleSubmitConfig(e: React.FormEvent) {
    e.preventDefault();
    if (!canEditSettings) return;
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

  async function handleAddMember(e: React.FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setRoleError(null);
    setRoleNotice(null);

    const cleanEmail = newEmail.trim().toLowerCase();
    const cleanRoleName = newIsSuperAdmin ? 'Super Admin' : newRoleName.trim();
    if (!cleanEmail || cleanEmail.length < 3) {
      setRoleError('Masukkan email atau username login minimal 3 karakter.');
      return;
    }
    if (newPassword.trim().length < 6) {
      setRoleError('Password awal akun minimal 6 karakter.');
      return;
    }
    if (!newIsSuperAdmin && cleanRoleName.length < 2) {
      setRoleError('Nama Role / Divisi wajib diisi minimal 2 karakter.');
      return;
    }
    if (
      !newIsSuperAdmin &&
      Object.values(newPermissions).every((lvl) => lvl === 'none')
    ) {
      setRoleError('Pilih minimal 1 menu yang bisa diakses oleh akun ini.');
      return;
    }

    setRoleBusy(true);
    try {
      let assignedRoleId =
        selectedTemplateId !== 'custom' && selectedTemplateId !== 'super_admin'
          ? selectedTemplateId
          : '';

      if (!newIsSuperAdmin && saveAsRoleTemplate) {
        const createdTpl = await onSaveRoleTemplate({
          name: cleanRoleName,
          description: `Role divisi ${cleanRoleName}`,
          permissions: newPermissions,
        });
        assignedRoleId = createdTpl.id;
      }

      await onSaveAccessRole({
        email: cleanEmail,
        displayName: newDisplayName.trim() || cleanEmail.split('@')[0],
        role: newIsSuperAdmin ? 'admin' : 'user',
        isSuperAdmin: newIsSuperAdmin,
        roleId: newIsSuperAdmin ? 'super_admin' : assignedRoleId,
        roleName: cleanRoleName,
        permissions: newIsSuperAdmin ? buildMenuPermissions('crud') : newPermissions,
        isActive: true,
        password: newPassword.trim(),
      });

      setRoleNotice(
        `Akun "${cleanEmail}" dengan role "${cleanRoleName}" berhasil dibuat dan disimpan ke Supabase.`
      );
      setNewEmail('');
      setNewDisplayName('');
      setNewPassword('');
      setSaveAsRoleTemplate(false);
    } catch (err) {
      setRoleError(err instanceof Error ? err.message : 'Gagal menyimpan akun anggota.');
    } finally {
      setRoleBusy(false);
    }
  }

  async function handleSaveEditedMember(e: React.FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin || !editingMember) return;
    setRoleError(null);
    setRoleNotice(null);

    const cleanRoleName = editIsSuperAdmin ? 'Super Admin' : editRoleName.trim();
    if (!editIsSuperAdmin && cleanRoleName.length < 2) {
      setRoleError('Nama Role / Divisi wajib diisi minimal 2 karakter.');
      return;
    }
    if (
      !editIsSuperAdmin &&
      Object.values(editPermissions).every((lvl) => lvl === 'none')
    ) {
      setRoleError('Pilih minimal 1 menu yang bisa diakses oleh akun ini.');
      return;
    }

    setRoleBusy(true);
    try {
      await onSaveAccessRole({
        id: editingMember.id,
        email: editEmail.trim().toLowerCase(),
        displayName: editDisplayName.trim() || editEmail.trim(),
        role: editIsSuperAdmin ? 'admin' : 'user',
        isSuperAdmin: editIsSuperAdmin,
        roleId:
          editIsSuperAdmin
            ? 'super_admin'
            : editTemplateId !== 'custom' && editTemplateId !== 'super_admin'
            ? editTemplateId
            : '',
        roleName: cleanRoleName,
        permissions: editIsSuperAdmin ? buildMenuPermissions('crud') : editPermissions,
        isActive: editingMember.isActive,
      });
      setRoleNotice(`Role dan hak akses untuk "${editDisplayName}" berhasil diperbarui.`);
      setEditingMember(null);
    } catch (err) {
      setRoleError(err instanceof Error ? err.message : 'Gagal memperbarui role akun.');
    } finally {
      setRoleBusy(false);
    }
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setRoleError(null);
    setRoleNotice(null);

    if (tplName.trim().length < 2) {
      setRoleError('Nama Role Divisi minimal 2 karakter.');
      return;
    }

    setRoleBusy(true);
    try {
      await onSaveRoleTemplate({
        id: editingTemplate?.id,
        name: tplName.trim(),
        description: tplDesc.trim(),
        permissions: tplPerms,
      });
      setRoleNotice(
        `Template role "${tplName.trim()}" berhasil ${
          editingTemplate ? 'diperbarui' : 'ditambahkan'
        }.`
      );
      setEditingTemplate(null);
      setTplName('');
      setTplDesc('');
      setTplPerms(buildMenuPermissions('view'));
    } catch (err) {
      setRoleError(err instanceof Error ? err.message : 'Gagal menyimpan template role.');
    } finally {
      setRoleBusy(false);
    }
  }

  async function handleResetMemberPassword(ar: AccessRole) {
    if (!isSuperAdmin) return;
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
        isSuperAdmin: ar.isSuperAdmin,
        roleId: ar.roleId,
        roleName: ar.roleName,
        permissions: ar.permissions,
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

  const myActivePermissions = summarizePermissions(currentUser.permissions);

  return (
    <div className="space-y-6 max-w-6xl">
      {!isSuperAdmin && (
        <div className="p-4 rounded-xl bg-amber-950/35 border border-amber-500/40 text-xs text-amber-200 flex items-center gap-3">
          <Lock className="w-4 h-4 text-amber-400 shrink-0" />
          <div>
            <p className="font-semibold">
              Role Anda: {currentUser.roleName}
            </p>
            <p className="text-amber-200/80 mt-0.5">
              {canEditSettings
                ? 'Anda memiliki izin mengelola pengaturan integrasi ISP/MikroTik/WA. Pengelolaan akun pengguna dan pembuatan role divisi hanya tersedia untuk Super Admin.'
                : 'Pengelolaan akun, role divisi, dan perubahan konfigurasi sistem hanya tersedia untuk Super Admin.'}
            </p>
          </div>
        </div>
      )}

      {/* Section 0: Manajemen Role Divisi & Akun Anggota (Super Admin Only) */}
      <div className="p-6 rounded-xl bg-[#0F1623] border border-slate-800/90 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-cyan-400" />
              <h2 className="text-base font-display font-semibold text-white">
                Manajemen Role Divisi &amp; Akun Pengguna
              </h2>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Super Admin memiliki kendali penuh dan dapat membuat role divisi bebas (Admin,
              Admin Inventory, Admin Keuangan, Teknisi NOC, dll.) beserta izin akses per menu.
            </p>
          </div>

          {isSuperAdmin && (
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B12] border border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setRbacTab('members')}
                className={`px-3 py-1.5 rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  rbacTab === 'members'
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Akun Pengguna ({accessRoles.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setRbacTab('roles')}
                className={`px-3 py-1.5 rounded-md font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  rbacTab === 'roles'
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Template Role Divisi ({roleTemplates.length})</span>
              </button>
            </div>
          )}
        </div>

        {isSuperAdmin ? (
          <>
            {roleNotice && (
              <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{roleNotice}</span>
              </div>
            )}
            {roleError && (
              <div className="p-3 rounded-lg bg-red-950/40 border border-red-800 text-xs text-red-200 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{roleError}</span>
              </div>
            )}

            {rbacTab === 'members' ? (
              <div className="space-y-5">
                {/* Form Tambah Akun + Pilih/Buat Role + Matriks Menu */}
                <form
                  onSubmit={handleAddMember}
                  className="p-4 rounded-xl bg-[#070B12] border border-slate-800 space-y-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <p className="font-semibold text-white text-sm flex items-center gap-2">
                      <Plus className="w-4 h-4 text-cyan-400" />
                      <span>Tambah Akun Baru &amp; Atur Role Divisi</span>
                    </p>
                    <span className="text-[11px] text-slate-400">
                      Pilih template role atau buat role &amp; akses menu secara kustom
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <label className="md:col-span-4">
                      <span className="text-slate-300">Email / Username Login *</span>
                      <input
                        required
                        minLength={3}
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                        placeholder="gudang@ispanda.id"
                        className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100 font-mono"
                      />
                    </label>
                    <label className="md:col-span-4">
                      <span className="text-slate-300">Nama Lengkap *</span>
                      <input
                        required
                        minLength={2}
                        value={newDisplayName}
                        onChange={(e) => setNewDisplayName(e.target.value)}
                        placeholder="misal: Budi (Divisi Inventory)"
                        className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                      />
                    </label>
                    <label className="md:col-span-4">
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
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <label className="md:col-span-5">
                      <span className="text-slate-300">Pilih Template Role / Tipe Akses</span>
                      <select
                        value={selectedTemplateId}
                        onChange={(e) => handleSelectTemplateForNewMember(e.target.value)}
                        className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                      >
                        <option value="custom">+ Buat Role Kustom Baru (Atur Manual)</option>
                        {roleTemplates.map((rt) => (
                          <option key={rt.id} value={rt.id}>
                            {rt.name}
                          </option>
                        ))}
                        <option value="super_admin">
                          Super Admin (Full Akses + Kelola Akun &amp; Role)
                        </option>
                      </select>
                    </label>

                    <label className="md:col-span-5">
                      <span className="text-slate-300">Nama Role / Divisi Akun Ini *</span>
                      <input
                        required={!newIsSuperAdmin}
                        disabled={newIsSuperAdmin}
                        value={newIsSuperAdmin ? 'Super Admin' : newRoleName}
                        onChange={(e) => {
                          setNewRoleName(e.target.value);
                          if (selectedTemplateId !== 'custom') setSelectedTemplateId('custom');
                        }}
                        placeholder="misal: Admin Inventory, Kasir, Teknisi NOC"
                        className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100 disabled:opacity-60"
                      />
                    </label>

                    <div className="md:col-span-2">
                      <button
                        type="submit"
                        disabled={roleBusy}
                        className="w-full py-2 px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{roleBusy ? 'Menyimpan...' : 'Buat Akun'}</span>
                      </button>
                    </div>
                  </div>

                  {!newIsSuperAdmin ? (
                    <div className="pt-2 space-y-3 border-t border-slate-800/80">
                      <PermissionMatrixEditor
                        permissions={newPermissions}
                        onChange={(next) => {
                          setNewPermissions(next);
                          if (selectedTemplateId !== 'custom') setSelectedTemplateId('custom');
                        }}
                      />
                      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={saveAsRoleTemplate}
                          onChange={(e) => setSaveAsRoleTemplate(e.target.checked)}
                          className="rounded border-slate-700 bg-[#0F1623] accent-cyan-500"
                        />
                        <span>
                          Simpan juga nama role &amp; pengaturan menu ini sebagai template role baru
                        </span>
                      </label>
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg bg-cyan-950/30 border border-cyan-500/35 text-cyan-200 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span>
                        Akun Super Admin otomatis mendapatkan akses penuh ke seluruh 8 menu serta
                        hak mengelola akun &amp; role.
                      </span>
                    </div>
                  )}
                </form>

                {/* Daftar Akun Pengguna */}
                <div className="border border-slate-800 rounded-lg divide-y divide-slate-800 bg-[#070B12] text-xs">
                  {accessRoles.map((ar) => {
                    const isSelf = ar.email.toLowerCase() === currentUser.email.toLowerCase();
                    const isPrimary =
                      ar.createdBy === 'primary_admin' ||
                      ar.createdBy === 'env_admin' ||
                      ar.createdBy === 'bootstrap';
                    const activePerms = summarizePermissions(ar.permissions);

                    return (
                      <div key={ar.id} className="px-4 py-3.5 space-y-2.5">
                        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <p className="font-semibold text-slate-100 flex flex-wrap items-center gap-2">
                              <span>{ar.displayName}</span>
                              {ar.isSuperAdmin ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 text-[11px]">
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>{isPrimary ? 'Super Admin Utama' : 'Super Admin'}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/40 text-indigo-300 text-[11px]">
                                  <Layers className="w-3 h-3" />
                                  <span>{ar.roleName}</span>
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
                            <p className="font-mono text-slate-400">{ar.email}</p>

                            {!ar.isSuperAdmin && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {activePerms.map((p) => (
                                  <span
                                    key={p.id}
                                    className={`px-2 py-0.5 rounded text-[11px] border ${
                                      p.level === 'crud'
                                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                        : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                    }`}
                                  >
                                    {p.label}: {p.level === 'crud' ? 'Penuh' : 'Lihat'}
                                  </span>
                                ))}
                                {activePerms.length === 0 && (
                                  <span className="text-[11px] text-red-400">
                                    Belum ada akses menu dipilih
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {!isSelf && !isPrimary && (
                              <button
                                type="button"
                                onClick={() => openEditMemberModal(ar)}
                                className="px-2.5 py-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Atur Role &amp; Akses</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setResetMemberId(resetMemberId === ar.id ? null : ar.id);
                                setResetPasswordValue('');
                              }}
                              className="px-2.5 py-1.5 rounded-md border border-slate-700 hover:border-cyan-500/60 text-xs text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>Ubah Password</span>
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
                                      isSuperAdmin: ar.isSuperAdmin,
                                      roleId: ar.roleId,
                                      roleName: ar.roleName,
                                      permissions: ar.permissions,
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
                      Belum ada anggota terdaftar. Gunakan form di atas untuk menambahkan akun divisi.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              /* TAB 2: KELOLA TEMPLATE ROLE DIVISI */
              <div className="space-y-5">
                <form
                  onSubmit={handleSaveTemplate}
                  className="p-4 rounded-xl bg-[#070B12] border border-slate-800 space-y-4 text-xs"
                >
                  <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                    <p className="font-semibold text-white text-sm flex items-center gap-2">
                      <Layers className="w-4 h-4 text-cyan-400" />
                      <span>
                        {editingTemplate
                          ? `Edit Template Role "${editingTemplate.name}"`
                          : 'Buat Template Role Divisi Baru'}
                      </span>
                    </p>
                    {editingTemplate && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTemplate(null);
                          setTplName('');
                          setTplDesc('');
                          setTplPerms(buildMenuPermissions('view'));
                        }}
                        className="text-slate-400 hover:text-white cursor-pointer"
                      >
                        Batal Edit
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <label className="md:col-span-4">
                      <span className="text-slate-300">Nama Role / Divisi *</span>
                      <input
                        required
                        minLength={2}
                        value={tplName}
                        onChange={(e) => setTplName(e.target.value)}
                        placeholder="misal: Admin Inventory, Admin Kasir"
                        className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                      />
                    </label>
                    <label className="md:col-span-6">
                      <span className="text-slate-300">Deskripsi Tugas Divisi</span>
                      <input
                        value={tplDesc}
                        onChange={(e) => setTplDesc(e.target.value)}
                        placeholder="Catatan tugas & tanggung jawab role ini..."
                        className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100"
                      />
                    </label>
                    <div className="md:col-span-2">
                      <button
                        type="submit"
                        disabled={roleBusy}
                        className="w-full py-2 px-3 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{editingTemplate ? 'Simpan Role' : 'Buat Role'}</span>
                      </button>
                    </div>
                  </div>

                  <PermissionMatrixEditor permissions={tplPerms} onChange={setTplPerms} />
                </form>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {roleTemplates.map((rt) => {
                    const summary = summarizePermissions(rt.permissions);
                    return (
                      <div
                        key={rt.id}
                        className="p-4 rounded-xl bg-[#070B12] border border-slate-800 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-white text-sm">{rt.name}</p>
                              <p className="text-slate-400 mt-0.5">
                                {rt.description || 'Role divisi kustom'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTemplate(rt);
                                  setTplName(rt.name);
                                  setTplDesc(rt.description || '');
                                  setTplPerms({ ...rt.permissions });
                                }}
                                title="Edit Role"
                                className="p-1.5 rounded-md border border-slate-700 hover:border-cyan-500 text-slate-300 hover:text-cyan-300 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteRoleTemplate(rt.id)}
                                title="Hapus Role"
                                className="p-1.5 rounded-md border border-slate-700 hover:border-red-500 text-slate-400 hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {summary.map((s) => (
                              <span
                                key={s.id}
                                className={`px-2 py-0.5 rounded text-[11px] border ${
                                  s.level === 'crud'
                                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                    : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                                }`}
                              >
                                {s.label}: {s.level === 'crud' ? 'Penuh' : 'Lihat'}
                              </span>
                            ))}
                            {summary.length === 0 && (
                              <span className="text-[11px] text-slate-500">
                                Tidak ada menu aktif
                              </span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            handleSelectTemplateForNewMember(rt.id);
                            setRbacTab('members');
                          }}
                          className="w-full py-1.5 px-3 rounded-lg border border-cyan-500/35 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 font-medium cursor-pointer"
                        >
                          Gunakan Role Ini untuk Akun Baru
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="space-y-3">
            <div className="p-3.5 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-300 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Akun Anda (<span className="font-mono text-white">{currentUser.email}</span>)
                terdaftar sebagai <strong className="text-cyan-300">{currentUser.roleName}</strong>.
              </span>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              {myActivePermissions.map((p) => (
                <span
                  key={p.id}
                  className={`px-2.5 py-1 rounded-md border inline-flex items-center gap-1.5 ${
                    p.level === 'crud'
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/35 text-amber-300'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>
                    {p.label}: {p.level === 'crud' ? 'Kelola Penuh (CRUD)' : 'Lihat Saja'}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Edit Member Role & Permissions Modal */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedMember}
            className="w-full max-w-3xl rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 max-h-[92vh] overflow-y-auto text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-display font-semibold text-white">
                  Atur Role &amp; Akses Menu — {editingMember.displayName}
                </h3>
                <p className="font-mono text-slate-400 mt-0.5">{editingMember.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label>
                <span className="text-slate-300">Email / Username Login</span>
                <input
                  required
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label>
                <span className="text-slate-300">Nama Lengkap</span>
                <input
                  required
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                />
              </label>
              <label>
                <span className="text-slate-300">Pilih Template Role</span>
                <select
                  value={editTemplateId}
                  onChange={(e) => handleSelectTemplateForEditMember(e.target.value)}
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
                >
                  <option value="custom">Role Kustom Manual</option>
                  {roleTemplates.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.name}
                    </option>
                  ))}
                  <option value="super_admin">Super Admin (Full Akses)</option>
                </select>
              </label>
              <label>
                <span className="text-slate-300">Nama Role / Divisi</span>
                <input
                  required={!editIsSuperAdmin}
                  disabled={editIsSuperAdmin}
                  value={editIsSuperAdmin ? 'Super Admin' : editRoleName}
                  onChange={(e) => {
                    setEditRoleName(e.target.value);
                    if (editTemplateId !== 'custom') setEditTemplateId('custom');
                  }}
                  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 disabled:opacity-60"
                />
              </label>
            </div>

            {!editIsSuperAdmin ? (
              <PermissionMatrixEditor
                permissions={editPermissions}
                onChange={(next) => {
                  setEditPermissions(next);
                  if (editTemplateId !== 'custom') setEditTemplateId('custom');
                }}
              />
            ) : (
              <div className="p-3 rounded-lg bg-cyan-950/30 border border-cyan-500/35 text-cyan-200">
                Super Admin memiliki akses CRUD penuh ke semua menu dan hak kelola akun/role.
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={roleBusy}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
              >
                {roleBusy ? 'Menyimpan...' : 'Simpan Perubahan Role'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Integration Config Form */}
      <form onSubmit={handleSubmitConfig} className="space-y-6">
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
                disabled={!canEditSettings}
                value={ispName}
                onChange={(e) => setIspName(e.target.value)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Nomor WhatsApp Admin</span>
              <input
                disabled={!canEditSettings}
                value={ispPhone}
                onChange={(e) => setIspPhone(e.target.value)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Alamat Kantor / NOC</span>
              <input
                disabled={!canEditSettings}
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
                disabled={!canEditSettings}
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
            <code className="text-cyan-300 font-mono">/rest/ppp/*</code>,{' '}
            <code className="text-cyan-300 font-mono">/rest/queue/simple</code>) melalui proxy
            server aman.
          </p>

          <div className="p-3.5 rounded-lg bg-[#070B12] border border-cyan-500/30 text-xs text-slate-300 space-y-1.5">
            <p className="font-semibold text-cyan-300">
              Panduan Remote MikroTik Tanpa Terhubung LAN / Winbox:
            </p>
            <p className="text-slate-400 leading-relaxed">
              1. Aktifkan IP Cloud DDNS di MikroTik:{' '}
              <code className="font-mono text-cyan-300">/ip cloud set ddns-enabled=yes</code> lalu
              gunakan alamat <code className="font-mono text-slate-200">xxxx.sn.mynetname.net</code>{' '}
              (atau IP Publik / domain VPN tunnel router Anda).
            </p>
            <p className="text-slate-400 leading-relaxed">
              2. Aktifkan REST API HTTPS:{' '}
              <code className="font-mono text-cyan-300">/ip service enable www-ssl</code> (port 443)
              dan pastikan firewall router mengizinkan koneksi masuk dari server cloud website ini.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label>
              <span className="text-slate-300">Host / IP Publik / Domain Router</span>
              <input
                disabled={!canEditSettings}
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
                disabled={!canEditSettings}
                value={mikrotikPort}
                onChange={(e) => setMikrotikPort(Number(e.target.value))}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Interface Uplink (ISP)</span>
              <input
                disabled={!canEditSettings}
                value={mikrotikInterface}
                onChange={(e) => setMikrotikInterface(e.target.value)}
                placeholder="ether1-ISP"
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Username API RouterOS</span>
              <input
                disabled={!canEditSettings}
                value={canEditSettings ? mikrotikUser : '••••••'}
                onChange={(e) => setMikrotikUser(e.target.value)}
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label>
              <span className="text-slate-300">Password API RouterOS</span>
              <input
                type="password"
                disabled={!canEditSettings}
                value={canEditSettings ? mikrotikPassword : '••••••••'}
                onChange={(e) => setMikrotikPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1.5 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <div className="flex items-end gap-3">
              <label className="inline-flex items-center gap-2 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={mikrotikUseTls}
                  onChange={(e) => setMikrotikUseTls(e.target.checked)}
                  className="rounded border-slate-700 bg-[#070B12] accent-cyan-500"
                />
                <span className="text-slate-300">Gunakan HTTPS (www-ssl)</span>
              </label>
              {canEditSettings && (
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
                disabled={!canEditSettings}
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
                disabled={!canEditSettings || waProvider === 'wa_me_only'}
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
                disabled={!canEditSettings || waProvider === 'wa_me_only'}
                value={canEditSettings ? waApiKey : '••••••••'}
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
              disabled={!canEditSettings}
              value={waTemplate}
              onChange={(e) => setWaTemplate(e.target.value)}
              className="mt-1.5 w-full px-3 py-2.5 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-sans leading-relaxed disabled:opacity-60"
            />
          </div>
        </div>

        {canEditSettings && (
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
