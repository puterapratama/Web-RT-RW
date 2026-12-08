import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { detectSupabaseKeyRole, getSupabaseAdmin, isSupabaseConfigured } from './_supabase.ts';

export type MemberRole = 'admin' | 'user';
export type NavSection =
  | 'overview'
  | 'mikrotik'
  | 'customers'
  | 'billing'
  | 'operations'
  | 'inventory'
  | 'analytics'
  | 'settings';
export type PermissionLevel = 'none' | 'view' | 'crud';
export type MenuPermissions = Record<NavSection, PermissionLevel>;

export const ALL_NAV_SECTIONS: NavSection[] = [
  'overview',
  'mikrotik',
  'customers',
  'billing',
  'operations',
  'inventory',
  'analytics',
  'settings',
];

export interface RoleTemplate {
  id: string;
  name: string;
  description: string;
  permissions: MenuPermissions;
  isSystem?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AuthenticatedMember {
  id: string;
  email: string;
  displayName: string;
  role: MemberRole;
  isSuperAdmin: boolean;
  roleName: string;
  roleId?: string;
  permissions: MenuPermissions;
  isActive: boolean;
  createdBy: string;
  createdAt?: string;
  updatedAt?: string;
}

interface MemberRow {
  id: string;
  email: string;
  display_name: string;
  role: MemberRole;
  is_super_admin?: boolean;
  role_id?: string;
  role_name?: string;
  permissions?: Partial<MenuPermissions> | string | null;
  password_hash: string;
  is_active: boolean;
  created_by: string;
  created_at?: string;
  updated_at?: string;
}

interface RbacMetaPayload {
  roles: RoleTemplate[];
  memberOverrides: Record<
    string,
    {
      isSuperAdmin?: boolean;
      roleId?: string;
      roleName?: string;
      permissions?: Partial<MenuPermissions>;
    }
  >;
}

const RBAC_META_CONFIG_ID = 'cfg_rbac_meta';

export function buildFullPermissions(): MenuPermissions {
  return {
    overview: 'crud',
    mikrotik: 'crud',
    customers: 'crud',
    billing: 'crud',
    operations: 'crud',
    inventory: 'crud',
    analytics: 'crud',
    settings: 'crud',
  };
}

export function buildEmptyPermissions(): MenuPermissions {
  return {
    overview: 'none',
    mikrotik: 'none',
    customers: 'none',
    billing: 'none',
    operations: 'none',
    inventory: 'none',
    analytics: 'none',
    settings: 'none',
  };
}

export function buildDefaultViewerPermissions(): MenuPermissions {
  return {
    overview: 'view',
    mikrotik: 'view',
    customers: 'view',
    billing: 'view',
    operations: 'view',
    inventory: 'view',
    analytics: 'view',
    settings: 'none',
  };
}

export const DEFAULT_ROLE_TEMPLATES: RoleTemplate[] = [
  {
    id: 'role_admin_ops',
    name: 'Admin',
    description: 'Mengelola penuh seluruh operasional harian, pelanggan, MikroTik, billing, dan kas.',
    permissions: {
      overview: 'crud',
      mikrotik: 'crud',
      customers: 'crud',
      billing: 'crud',
      operations: 'crud',
      inventory: 'crud',
      analytics: 'crud',
      settings: 'view',
    },
  },
  {
    id: 'role_inventory',
    name: 'Admin Inventory',
    description: 'Khusus divisi gudang: kelola master barang, barang masuk, barang keluar, dan laporan stok.',
    permissions: {
      overview: 'none',
      mikrotik: 'none',
      customers: 'none',
      billing: 'none',
      operations: 'none',
      inventory: 'crud',
      analytics: 'none',
      settings: 'none',
    },
  },
  {
    id: 'role_finance',
    name: 'Admin Keuangan & Billing',
    description: 'Khusus divisi keuangan: tagihan invoice WA, pelunasan, dan arus kas operasional.',
    permissions: {
      overview: 'view',
      mikrotik: 'none',
      customers: 'view',
      billing: 'crud',
      operations: 'crud',
      inventory: 'none',
      analytics: 'view',
      settings: 'none',
    },
  },
  {
    id: 'role_noc',
    name: 'Teknisi NOC & MikroTik',
    description: 'Khusus teknisi jaringan: remote MikroTik, pelanggan, dan jadwal pemasangan.',
    permissions: {
      overview: 'view',
      mikrotik: 'crud',
      customers: 'crud',
      billing: 'none',
      operations: 'none',
      inventory: 'view',
      analytics: 'crud',
      settings: 'none',
    },
  },
  {
    id: 'role_viewer',
    name: 'User (Lihat Saja)',
    description: 'Hanya memantau data operasional, traffic, dan laporan tanpa hak ubah/hapus.',
    permissions: buildDefaultViewerPermissions(),
  },
];

export function sanitizePermissions(
  raw: unknown,
  isSuperAdmin = false,
  fallbackMode: 'viewer' | 'empty' = 'empty'
): MenuPermissions {
  if (isSuperAdmin) {
    return buildFullPermissions();
  }
  const base =
    fallbackMode === 'viewer' ? buildDefaultViewerPermissions() : buildEmptyPermissions();

  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      obj = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      obj = null;
    }
  } else if (raw && typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }

  if (!obj) return base;

  const result = { ...base };
  for (const sec of ALL_NAV_SECTIONS) {
    const val = obj[sec];
    if (val === 'none' || val === 'view' || val === 'crud') {
      result[sec] = val;
    }
  }
  return result;
}

function isMissingSchemaObjectError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    code === '42P01' ||
    code === '42703' ||
    msg.includes('could not find') ||
    msg.includes('does not exist')
  );
}

async function readRbacMetaFallback(): Promise<RbacMetaPayload> {
  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from('integration_config')
      .select('wa_template')
      .eq('id', RBAC_META_CONFIG_ID)
      .maybeSingle();

    if (data && typeof data.wa_template === 'string' && data.wa_template.trim().startsWith('{')) {
      const parsed = JSON.parse(data.wa_template) as Partial<RbacMetaPayload>;
      return {
        roles: Array.isArray(parsed.roles) ? parsed.roles : [],
        memberOverrides:
          parsed.memberOverrides && typeof parsed.memberOverrides === 'object'
            ? parsed.memberOverrides
            : {},
      };
    }
  } catch {
    // Ignore parse/table errors and return clean default
  }
  return { roles: [], memberOverrides: {} };
}

async function writeRbacMetaFallback(meta: RbacMetaPayload): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('integration_config').upsert(
    {
      id: RBAC_META_CONFIG_ID,
      isp_name: '__RBAC_META__',
      isp_address: '',
      isp_phone: '',
      mikrotik_host: '',
      mikrotik_port: 443,
      mikrotik_user: '',
      mikrotik_password: '',
      mikrotik_use_tls: true,
      mikrotik_interface: '',
      simulator_enabled: true,
      wa_provider: 'wa_me_only',
      wa_endpoint: '',
      wa_api_key: '',
      wa_template: JSON.stringify(meta),
      owner_id: 'system',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) {
    console.error('Failed to persist RBAC metadata fallback:', error);
    throw new Error('Gagal menyimpan konfigurasi role ke database.');
  }
}

export function makeSafeId(prefix: string): string {
  const rand = crypto.randomBytes(6).toString('hex');
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const expectedBuf = Buffer.from(keyHex, 'hex');
    const actualBuf = crypto.scryptSync(password, salt, expectedBuf.length);
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}

function safeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function isPrimaryAdminRow(row: Pick<MemberRow, 'email' | 'created_by'>): boolean {
  const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (envAdminEmail && row.email.toLowerCase() === envAdminEmail) {
    return true;
  }
  return (
    row.created_by === 'env_admin' ||
    row.created_by === 'primary_admin' ||
    row.created_by === 'bootstrap'
  );
}

function hasStoredPermissions(raw: unknown): boolean {
  if (!raw) return false;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return Boolean(parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0);
    } catch {
      return false;
    }
  }
  if (typeof raw === 'object') {
    return Object.keys(raw as Record<string, unknown>).length > 0;
  }
  return false;
}

function mapMemberRow(
  row: MemberRow,
  override?: RbacMetaPayload['memberOverrides'][string]
): AuthenticatedMember {
  const isPrimary = isPrimaryAdminRow(row);
  const isSuperAdmin =
    isPrimary ||
    override?.isSuperAdmin === true ||
    row.is_super_admin === true ||
    (row.role === 'admin' &&
      override?.isSuperAdmin !== false &&
      row.is_super_admin !== false &&
      !hasStoredPermissions(row.permissions) &&
      !override?.permissions);

  const rawPermissions = override?.permissions ?? row.permissions;
  const fallbackMode: 'viewer' | 'empty' = hasStoredPermissions(rawPermissions) ? 'empty' : 'viewer';
  const permissions = sanitizePermissions(rawPermissions, isSuperAdmin, fallbackMode);

  const roleName = isSuperAdmin
    ? 'Super Admin'
    : String(override?.roleName || row.role_name || (row.role === 'admin' ? 'Admin' : 'User')).trim() ||
      'User';

  const roleId = isSuperAdmin ? 'super_admin' : String(override?.roleId || row.role_id || '');

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: isSuperAdmin ? 'admin' : row.role,
    isSuperAdmin,
    roleName,
    roleId,
    permissions,
    isActive: Boolean(row.is_active),
    createdBy: row.created_by || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createSessionForMember(memberId: string): Promise<string> {
  const supabase = getSupabaseAdmin();
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const { error } = await supabase.from('app_sessions').insert({
    token_hash: tokenHash,
    member_id: memberId,
    expires_at: expiresAt,
  });
  if (error) {
    console.error('Failed to create session:', error);
    throw new Error('Gagal membuat sesi login pada database.');
  }
  return rawToken;
}

export async function deleteSessionToken(rawToken: string): Promise<void> {
  if (!isSupabaseConfigured() || !rawToken) return;
  const supabase = getSupabaseAdmin();
  const tokenHash = hashSessionToken(rawToken);
  await supabase.from('app_sessions').delete().eq('token_hash', tokenHash);
}

export async function getAuthStatus(): Promise<{
  supabaseConfigured: boolean;
  hasAdmin: boolean;
  passcodeConfigured: boolean;
  schemaReady: boolean;
  configError?: string;
}> {
  const passcodeConfigured = Boolean((process.env.ADMIN_PASSCODE || '').trim());
  if (!isSupabaseConfigured()) {
    return {
      supabaseConfigured: false,
      hasAdmin: false,
      passcodeConfigured,
      schemaReady: false,
    };
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('app_members')
      .select('id')
      .eq('role', 'admin')
      .eq('is_active', true)
      .limit(1);

    if (error) {
      console.error('Supabase schema check failed:', error.code, error.message);
      const msg = String(error.message || '');
      const isMissingTable =
        error.code === 'PGRST205' ||
        error.code === '42P01' ||
        msg.toLowerCase().includes('could not find the table') ||
        msg.toLowerCase().includes('does not exist');

      let configError: string | undefined;
      if (!isMissingTable) {
        const keyRole = detectSupabaseKeyRole();
        if (keyRole === 'anon_or_publishable') {
          configError =
            'Server masih memakai kunci publik (anon / sb_publishable_). Ganti SUPABASE_SERVICE_ROLE_KEY dengan kunci Secret (sb_secret_ / service_role), lalu Redeploy Vercel.';
        } else if (error.code === '42501') {
          configError =
            'Izin tabel Supabase ditolak (42501). Jalankan perintah GRANT USAGE ON SCHEMA public TO service_role; GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role; di Supabase SQL Editor.';
        } else {
          configError = `Gagal terhubung ke Supabase (${error.code || 'ERR'}: ${msg || 'Periksa SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY'}).`;
        }
      }

      return {
        supabaseConfigured: true,
        hasAdmin: false,
        passcodeConfigured,
        schemaReady: false,
        configError,
      };
    }

    return {
      supabaseConfigured: true,
      hasAdmin: Array.isArray(data) && data.length > 0,
      passcodeConfigured,
      schemaReady: true,
    };
  } catch (err) {
    console.error('Auth status check error:', err);
    return {
      supabaseConfigured: true,
      hasAdmin: false,
      passcodeConfigured,
      schemaReady: false,
      configError: err instanceof Error ? err.message : 'Gagal menghubungi server Supabase.',
    };
  }
}

async function resolveMemberOverrides(row: MemberRow): Promise<AuthenticatedMember> {
  const needsFallback =
    row.permissions === undefined && row.role_name === undefined && row.is_super_admin === undefined;
  if (!needsFallback && hasStoredPermissions(row.permissions)) {
    return mapMemberRow(row);
  }
  const meta = await readRbacMetaFallback();
  return mapMemberRow(row, meta.memberOverrides[row.id]);
}

export async function loginMember(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; member: AuthenticatedMember }> {
  const supabase = getSupabaseAdmin();
  const cleanEmail = payload.email.trim().toLowerCase().slice(0, 160);
  const password = payload.password || '';

  if (!cleanEmail || !password) {
    throw new Error('Email/Username dan password wajib diisi.');
  }

  const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const envAdminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();

  if (envPasscode && safeEqualText(password, envPasscode)) {
    const matchesConfiguredEmail = envAdminEmail ? cleanEmail === envAdminEmail : true;

    if (matchesConfiguredEmail) {
      const { data: existing, error: existingErr } = await supabase
        .from('app_members')
        .select('*')
        .eq('email', cleanEmail)
        .maybeSingle();

      if (existingErr) {
        console.error('Primary admin lookup error:', existingErr.code, existingErr.message);
        const msg = String(existingErr.message || '');
        if (existingErr.code === 'PGRST205' || existingErr.code === '42P01' || msg.includes('app_members')) {
          throw new Error('Tabel database Supabase belum siap. Jalankan seluruh isi file supabase/schema.sql di Supabase SQL Editor.');
        }
        throw new Error(`Koneksi Supabase gagal saat memeriksa Super Admin (${existingErr.code || 'ERR'}: ${msg}).`);
      }

      if (existing) {
        const row = existing as MemberRow;
        if (row.role === 'admin' && row.is_active) {
          const token = await createSessionForMember(row.id);
          return { token, member: await resolveMemberOverrides(row) };
        }
      } else {
        const { data: existingAdmins } = await supabase
          .from('app_members')
          .select('id')
          .eq('role', 'admin')
          .limit(1);

        const canProvisionPrimary =
          (envAdminEmail && cleanEmail === envAdminEmail) ||
          (!envAdminEmail && (!existingAdmins || existingAdmins.length === 0));

        if (canProvisionPrimary) {
          const id = makeSafeId('mbr');
          const nowIso = new Date().toISOString();
          const basePayload = {
            id,
            email: cleanEmail,
            display_name: 'Super Admin NOC',
            role: 'admin',
            password_hash: hashPassword(envPasscode),
            is_active: true,
            created_by: 'primary_admin',
            created_at: nowIso,
            updated_at: nowIso,
          };

          let insertedRes = await supabase
            .from('app_members')
            .insert({
              ...basePayload,
              is_super_admin: true,
              role_id: 'super_admin',
              role_name: 'Super Admin',
              permissions: buildFullPermissions(),
            })
            .select()
            .single();

          if (insertedRes.error && isMissingSchemaObjectError(insertedRes.error)) {
            insertedRes = await supabase
              .from('app_members')
              .insert(basePayload)
              .select()
              .single();
          }

          if (insertedRes.error) {
            console.error('Primary admin insert error:', insertedRes.error.code, insertedRes.error.message);
            throw new Error(
              `Gagal menyimpan akun Super Admin ke Supabase (${insertedRes.error.code || 'ERR'}: ${insertedRes.error.message}). Pastikan SUPABASE_SERVICE_ROLE_KEY memakai secret service_role key.`
            );
          }

          if (insertedRes.data) {
            const member = await resolveMemberOverrides(insertedRes.data as MemberRow);
            const token = await createSessionForMember(member.id);
            return { token, member };
          }
        }
      }
    }
  }

  const { data: memberData, error: findErr } = await supabase
    .from('app_members')
    .select('*')
    .eq('email', cleanEmail)
    .maybeSingle();

  if (findErr) {
    console.error('Member lookup error:', findErr.code, findErr.message);
    const msg = String(findErr.message || '');
    if (findErr.code === 'PGRST205' || findErr.code === '42P01' || msg.includes('app_members')) {
      throw new Error('Tabel database Supabase belum siap. Jalankan seluruh isi file supabase/schema.sql di Supabase SQL Editor.');
    }
    throw new Error(`Gagal memeriksa akun pada database (${findErr.code || 'ERR'}: ${msg}).`);
  }

  if (!memberData) {
    const { data: existingAdmins } = await supabase
      .from('app_members')
      .select('id')
      .eq('role', 'admin')
      .limit(1);
    if ((!existingAdmins || existingAdmins.length === 0) && !envPasscode) {
      throw new Error(
        'Akun Super Admin belum dikonfigurasi pada server. Atur ADMIN_EMAIL dan ADMIN_PASSCODE di Environment Variables Vercel.'
      );
    }
    throw new Error('Akun atau password tidak sesuai.');
  }

  const row = memberData as MemberRow;
  if (!row.is_active) {
    throw new Error('Akun Anda sedang dinonaktifkan oleh Super Admin.');
  }

  if (!verifyPassword(password, row.password_hash)) {
    throw new Error('Akun atau password tidak sesuai.');
  }

  const member = await resolveMemberOverrides(row);
  const token = await createSessionForMember(member.id);
  return { token, member };
}

export async function verifyBearerMember(req: Request): Promise<AuthenticatedMember | null> {
  if (!isSupabaseConfigured()) return null;
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice('Bearer '.length).trim();
  if (!rawToken) return null;

  const supabase = getSupabaseAdmin();
  const tokenHash = hashSessionToken(rawToken);
  const nowIso = new Date().toISOString();

  const { data: sessionRow, error: sessErr } = await supabase
    .from('app_sessions')
    .select('member_id, expires_at')
    .eq('token_hash', tokenHash)
    .gt('expires_at', nowIso)
    .maybeSingle();

  if (sessErr || !sessionRow) return null;

  const { data: memberRow, error: mbrErr } = await supabase
    .from('app_members')
    .select('*')
    .eq('id', (sessionRow as { member_id: string }).member_id)
    .eq('is_active', true)
    .maybeSingle();

  if (mbrErr || !memberRow) return null;
  return resolveMemberOverrides(memberRow as MemberRow);
}

export function hasSectionAccess(
  member: AuthenticatedMember,
  sections: NavSection | NavSection[],
  minLevel: 'view' | 'crud' = 'view'
): boolean {
  if (member.isSuperAdmin) return true;
  const list = Array.isArray(sections) ? sections : [sections];
  return list.some((sec) => {
    const level = member.permissions[sec] || 'none';
    if (minLevel === 'crud') return level === 'crud';
    return level === 'view' || level === 'crud';
  });
}

export async function requireMemberAuth(
  req: Request,
  res: Response
): Promise<AuthenticatedMember | null> {
  if (!isSupabaseConfigured()) {
    res.status(503).json({
      error: 'Database Supabase belum dikonfigurasi pada server.',
    });
    return null;
  }

  const member = await verifyBearerMember(req);
  if (!member) {
    res.status(401).json({
      error: 'Sesi tidak valid atau telah berakhir. Silakan login kembali.',
    });
    return null;
  }
  return member;
}

export async function requireSuperAdminAuth(
  req: Request,
  res: Response
): Promise<AuthenticatedMember | null> {
  const member = await requireMemberAuth(req, res);
  if (!member) return null;
  if (!member.isSuperAdmin) {
    res.status(403).json({
      error: 'Akses ditolak. Fitur ini hanya tersedia untuk Super Admin.',
    });
    return null;
  }
  return member;
}

export async function requireAdminAuth(
  req: Request,
  res: Response
): Promise<AuthenticatedMember | null> {
  return requireSuperAdminAuth(req, res);
}

export async function requireSectionAccess(
  req: Request,
  res: Response,
  sections: NavSection | NavSection[],
  minLevel: 'view' | 'crud' = 'crud'
): Promise<AuthenticatedMember | null> {
  const member = await requireMemberAuth(req, res);
  if (!member) return null;
  if (!hasSectionAccess(member, sections, minLevel)) {
    res.status(403).json({
      error:
        minLevel === 'crud'
          ? `Akses ditolak. Role "${member.roleName}" tidak memiliki izin kelola/ubah pada modul ini.`
          : `Akses ditolak. Role "${member.roleName}" tidak memiliki izin melihat modul ini.`,
    });
    return null;
  }
  return member;
}

// ==================== CUSTOM ROLE TEMPLATES ====================

async function seedDefaultRolesIfEmptyInTable(): Promise<RoleTemplate[]> {
  const supabase = getSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const rows = DEFAULT_ROLE_TEMPLATES.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    permissions: r.permissions,
    is_system: false,
    created_at: nowIso,
    updated_at: nowIso,
  }));
  await supabase.from('app_roles').upsert(rows, { onConflict: 'id' });
  return DEFAULT_ROLE_TEMPLATES;
}

export async function listRoleTemplates(): Promise<RoleTemplate[]> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('app_roles')
    .select('*')
    .order('name', { ascending: true });

  if (!error) {
    if (!data || data.length === 0) {
      return seedDefaultRolesIfEmptyInTable();
    }
    return (data as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      name: String(r.name || ''),
      description: String(r.description || ''),
      permissions: sanitizePermissions(r.permissions, false, 'empty'),
      isSystem: Boolean(r.is_system),
      createdAt: r.created_at ? String(r.created_at) : undefined,
      updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    }));
  }

  if (isMissingSchemaObjectError(error)) {
    const meta = await readRbacMetaFallback();
    if (meta.roles.length === 0) {
      meta.roles = DEFAULT_ROLE_TEMPLATES;
      await writeRbacMetaFallback(meta);
    }
    return meta.roles.map((r) => ({
      ...r,
      permissions: sanitizePermissions(r.permissions, false, 'empty'),
    }));
  }

  console.error('List role templates error:', error);
  throw new Error('Gagal memuat daftar role divisi.');
}

export async function upsertRoleTemplate(payload: {
  id?: string;
  name: string;
  description?: string;
  permissions: Partial<MenuPermissions>;
}): Promise<RoleTemplate> {
  const cleanName = payload.name.trim().slice(0, 60);
  if (cleanName.length < 2) {
    throw new Error('Nama role / divisi minimal 2 karakter.');
  }
  if (cleanName.toLowerCase() === 'super admin') {
    throw new Error('Nama "Super Admin" khusus untuk pengelola utama.');
  }
  const cleanDesc = String(payload.description || '').trim().slice(0, 200);
  const cleanPerms = sanitizePermissions(payload.permissions, false, 'empty');
  const nowIso = new Date().toISOString();
  const supabase = getSupabaseAdmin();

  const existingId = payload.id?.trim() || '';
  const targetId = existingId || makeSafeId('role');

  const { data, error } = await supabase
    .from('app_roles')
    .upsert(
      {
        id: targetId,
        name: cleanName,
        description: cleanDesc,
        permissions: cleanPerms,
        is_system: false,
        updated_at: nowIso,
      },
      { onConflict: 'id' }
    )
    .select()
    .single();

  if (!error && data) {
    return {
      id: String(data.id),
      name: String(data.name),
      description: String(data.description || ''),
      permissions: sanitizePermissions(data.permissions, false, 'empty'),
      isSystem: Boolean(data.is_system),
      createdAt: data.created_at ? String(data.created_at) : undefined,
      updatedAt: data.updated_at ? String(data.updated_at) : undefined,
    };
  }

  if (isMissingSchemaObjectError(error)) {
    const meta = await readRbacMetaFallback();
    if (meta.roles.length === 0) meta.roles = [...DEFAULT_ROLE_TEMPLATES];
    const idx = meta.roles.findIndex((r) => r.id === targetId);
    const saved: RoleTemplate = {
      id: targetId,
      name: cleanName,
      description: cleanDesc,
      permissions: cleanPerms,
      updatedAt: nowIso,
    };
    if (idx >= 0) meta.roles[idx] = { ...meta.roles[idx], ...saved };
    else meta.roles.push({ ...saved, createdAt: nowIso });
    await writeRbacMetaFallback(meta);
    return saved;
  }

  console.error('Upsert role template error:', error);
  if (String(error?.code || '') === '23505') {
    throw new Error(`Role "${cleanName}" sudah ada.`);
  }
  throw new Error('Gagal menyimpan role divisi.');
}

export async function deleteRoleTemplate(roleId: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('app_roles').delete().eq('id', roleId);
  if (!error) return;

  if (isMissingSchemaObjectError(error)) {
    const meta = await readRbacMetaFallback();
    meta.roles = meta.roles.filter((r) => r.id !== roleId);
    await writeRbacMetaFallback(meta);
    return;
  }
  console.error('Delete role template error:', error);
  throw new Error('Gagal menghapus role divisi.');
}

// ==================== MEMBERS MANAGEMENT (SUPER ADMIN ONLY) ====================

export async function listMembers(): Promise<AuthenticatedMember[]> {
  const supabase = getSupabaseAdmin();
  const [{ data, error }, meta] = await Promise.all([
    supabase.from('app_members').select('*').order('email', { ascending: true }),
    readRbacMetaFallback(),
  ]);

  if (error) {
    console.error('List members error:', error);
    throw new Error('Gagal memuat daftar anggota.');
  }

  return ((data || []) as MemberRow[]).map((row) =>
    mapMemberRow(row, meta.memberOverrides[row.id])
  );
}

export async function createOrUpdateMemberByAdmin(
  admin: AuthenticatedMember,
  payload: {
    id?: string;
    email: string;
    displayName: string;
    role?: MemberRole;
    isSuperAdmin?: boolean;
    roleId?: string;
    roleName?: string;
    permissions?: Partial<MenuPermissions>;
    isActive: boolean;
    password?: string;
  }
): Promise<AuthenticatedMember> {
  const supabase = getSupabaseAdmin();
  const cleanEmail = payload.email.trim().toLowerCase().slice(0, 160);
  const cleanName = payload.displayName.trim().slice(0, 100) || cleanEmail;
  const wantSuperAdmin = Boolean(payload.isSuperAdmin || payload.role === 'admin');
  const cleanRoleName = wantSuperAdmin
    ? 'Super Admin'
    : String(payload.roleName || 'Staff').trim().slice(0, 60) || 'Staff';
  const cleanRoleId = wantSuperAdmin ? 'super_admin' : String(payload.roleId || '').trim().slice(0, 80);
  const cleanPermissions = sanitizePermissions(
    payload.permissions,
    wantSuperAdmin,
    payload.permissions ? 'empty' : 'viewer'
  );
  const dbRole: MemberRole = wantSuperAdmin ? 'admin' : 'user';
  const nowIso = new Date().toISOString();

  if (!cleanEmail || cleanEmail.length < 3) {
    throw new Error('Email atau username anggota minimal 3 karakter.');
  }

  if (payload.id) {
    const { data: targetRow } = await supabase
      .from('app_members')
      .select('id, email, created_by')
      .eq('id', payload.id)
      .maybeSingle();

    if (!targetRow) {
      throw new Error('Akun anggota tidak ditemukan.');
    }

    const targetIsPrimary = isPrimaryAdminRow(
      targetRow as Pick<MemberRow, 'email' | 'created_by'>
    );

    if (targetIsPrimary && (!payload.isActive || !wantSuperAdmin)) {
      throw new Error('Akun Super Admin Utama tidak dapat dinonaktifkan atau diturunkan aksesnya.');
    }

    if (payload.id === admin.id && (!payload.isActive || !wantSuperAdmin)) {
      throw new Error('Anda tidak dapat menonaktifkan atau menurunkan peran akun Anda sendiri.');
    }

    const baseUpdates: Record<string, unknown> = {
      email: targetIsPrimary ? (targetRow as { email: string }).email : cleanEmail,
      display_name: cleanName,
      role: dbRole,
      is_active: Boolean(payload.isActive),
      updated_at: nowIso,
    };

    if (payload.password && payload.password.trim().length > 0) {
      if (payload.password.trim().length < 6) {
        throw new Error('Password baru anggota minimal 6 karakter.');
      }
      baseUpdates.password_hash = hashPassword(payload.password.trim());
    }

    let usedFallbackCols = false;
    let res = await supabase
      .from('app_members')
      .update({
        ...baseUpdates,
        is_super_admin: wantSuperAdmin,
        role_id: cleanRoleId,
        role_name: cleanRoleName,
        permissions: cleanPermissions,
      })
      .eq('id', payload.id)
      .select()
      .single();

    if (res.error && isMissingSchemaObjectError(res.error)) {
      usedFallbackCols = true;
      res = await supabase
        .from('app_members')
        .update(baseUpdates)
        .eq('id', payload.id)
        .select()
        .single();
    }

    if (res.error || !res.data) {
      console.error('Update member error:', res.error);
      throw new Error('Gagal memperbarui data anggota.');
    }

    const meta = await readRbacMetaFallback();
    if (usedFallbackCols || meta.memberOverrides[payload.id]) {
      meta.memberOverrides[payload.id] = {
        isSuperAdmin: wantSuperAdmin,
        roleId: cleanRoleId,
        roleName: cleanRoleName,
        permissions: cleanPermissions,
      };
      await writeRbacMetaFallback(meta);
    }

    if (!payload.isActive) {
      await supabase.from('app_sessions').delete().eq('member_id', payload.id);
    }

    return mapMemberRow(res.data as MemberRow, meta.memberOverrides[payload.id]);
  }

  const rawPass = (payload.password || '').trim();
  if (rawPass.length < 6) {
    throw new Error('Password awal anggota wajib diisi minimal 6 karakter.');
  }

  const { data: dup } = await supabase
    .from('app_members')
    .select('id')
    .eq('email', cleanEmail)
    .maybeSingle();

  if (dup) {
    throw new Error(`Email/username "${cleanEmail}" sudah terdaftar.`);
  }

  const newId = makeSafeId('mbr');
  const baseInsert = {
    id: newId,
    email: cleanEmail,
    display_name: cleanName,
    role: dbRole,
    password_hash: hashPassword(rawPass),
    is_active: Boolean(payload.isActive),
    created_by: admin.email,
    created_at: nowIso,
    updated_at: nowIso,
  };

  let usedFallbackCols = false;
  let insRes = await supabase
    .from('app_members')
    .insert({
      ...baseInsert,
      is_super_admin: wantSuperAdmin,
      role_id: cleanRoleId,
      role_name: cleanRoleName,
      permissions: cleanPermissions,
    })
    .select()
    .single();

  if (insRes.error && isMissingSchemaObjectError(insRes.error)) {
    usedFallbackCols = true;
    insRes = await supabase.from('app_members').insert(baseInsert).select().single();
  }

  if (insRes.error || !insRes.data) {
    console.error('Create member error:', insRes.error);
    throw new Error('Gagal menambahkan anggota baru.');
  }

  if (usedFallbackCols) {
    const meta = await readRbacMetaFallback();
    meta.memberOverrides[newId] = {
      isSuperAdmin: wantSuperAdmin,
      roleId: cleanRoleId,
      roleName: cleanRoleName,
      permissions: cleanPermissions,
    };
    await writeRbacMetaFallback(meta);
    return mapMemberRow(insRes.data as MemberRow, meta.memberOverrides[newId]);
  }

  return mapMemberRow(insRes.data as MemberRow);
}

export async function deleteMemberByAdmin(
  admin: AuthenticatedMember,
  memberId: string
): Promise<void> {
  if (memberId === admin.id) {
    throw new Error('Anda tidak dapat menghapus akun Super Admin yang sedang digunakan.');
  }
  const supabase = getSupabaseAdmin();
  const { data: targetRow } = await supabase
    .from('app_members')
    .select('id, email, created_by')
    .eq('id', memberId)
    .maybeSingle();

  if (
    targetRow &&
    isPrimaryAdminRow(targetRow as Pick<MemberRow, 'email' | 'created_by'>)
  ) {
    throw new Error('Akun Super Admin Utama tidak dapat dihapus.');
  }

  const { error } = await supabase.from('app_members').delete().eq('id', memberId);
  if (error) {
    console.error('Delete member error:', error);
    throw new Error('Gagal menghapus anggota.');
  }

  const meta = await readRbacMetaFallback();
  if (meta.memberOverrides[memberId]) {
    delete meta.memberOverrides[memberId];
    await writeRbacMetaFallback(meta);
  }
}
