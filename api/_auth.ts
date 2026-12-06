import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getSupabaseAdmin, isSupabaseConfigured } from './_supabase.ts';

export type MemberRole = 'admin' | 'user';

export interface AuthenticatedMember {
  id: string;
  email: string;
  displayName: string;
  role: MemberRole;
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
  password_hash: string;
  is_active: boolean;
  created_by: string;
  created_at?: string;
  updated_at?: string;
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

function mapMemberRow(row: MemberRow): AuthenticatedMember {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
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
      return {
        supabaseConfigured: true,
        hasAdmin: false,
        passcodeConfigured,
        schemaReady: false,
        configError: isMissingTable
          ? undefined
          : `Gagal terhubung ke Supabase (${error.code || 'ERR'}: ${msg || 'Periksa SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY'}).`,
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

  // Primary Admin recognition via server environment variables (ADMIN_EMAIL + ADMIN_PASSCODE)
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
        throw new Error(`Koneksi Supabase gagal saat memeriksa Admin Utama (${existingErr.code || 'ERR'}: ${msg}).`);
      }

      if (existing) {
        const row = existing as MemberRow;
        if (row.role === 'admin' && row.is_active) {
          const token = await createSessionForMember(row.id);
          return { token, member: mapMemberRow(row) };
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
          const { data: inserted, error: insErr } = await supabase
            .from('app_members')
            .insert({
              id,
              email: cleanEmail,
              display_name: 'Admin Utama NOC',
              role: 'admin',
              password_hash: hashPassword(envPasscode),
              is_active: true,
              created_by: 'primary_admin',
              created_at: nowIso,
              updated_at: nowIso,
            })
            .select()
            .single();

          if (insErr) {
            console.error('Primary admin insert error:', insErr.code, insErr.message);
            throw new Error(
              `Gagal menyimpan akun Admin Utama ke Supabase (${insErr.code || 'ERR'}: ${insErr.message}). Pastikan SUPABASE_SERVICE_ROLE_KEY memakai secret service_role key.`
            );
          }

          if (inserted) {
            const member = mapMemberRow(inserted as MemberRow);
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
        'Akun Admin Utama belum dikonfigurasi pada server. Atur ADMIN_EMAIL dan ADMIN_PASSCODE di Environment Variables Vercel.'
      );
    }
    throw new Error('Akun atau password tidak sesuai.');
  }

  const row = memberData as MemberRow;
  if (!row.is_active) {
    throw new Error('Akun Anda sedang dinonaktifkan oleh Admin.');
  }

  if (!verifyPassword(password, row.password_hash)) {
    throw new Error('Akun atau password tidak sesuai.');
  }

  const member = mapMemberRow(row);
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
  return mapMemberRow(memberRow as MemberRow);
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

export async function requireAdminAuth(
  req: Request,
  res: Response
): Promise<AuthenticatedMember | null> {
  const member = await requireMemberAuth(req, res);
  if (!member) return null;
  if (member.role !== 'admin') {
    res.status(403).json({
      error: 'Akses ditolak. Fitur ini hanya tersedia untuk Akses Admin.',
    });
    return null;
  }
  return member;
}

export async function listMembers(): Promise<AuthenticatedMember[]> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('app_members')
    .select('id, email, display_name, role, is_active, created_by, created_at, updated_at')
    .order('email', { ascending: true });

  if (error) {
    console.error('List members error:', error);
    throw new Error('Gagal memuat daftar anggota.');
  }

  return ((data || []) as MemberRow[]).map(mapMemberRow);
}

export async function createOrUpdateMemberByAdmin(
  admin: AuthenticatedMember,
  payload: {
    id?: string;
    email: string;
    displayName: string;
    role: MemberRole;
    isActive: boolean;
    password?: string;
  }
): Promise<AuthenticatedMember> {
  const supabase = getSupabaseAdmin();
  const cleanEmail = payload.email.trim().toLowerCase().slice(0, 160);
  const cleanName = payload.displayName.trim().slice(0, 100) || cleanEmail;
  const role: MemberRole = payload.role === 'admin' ? 'admin' : 'user';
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

    if (targetIsPrimary && (!payload.isActive || role !== 'admin')) {
      throw new Error('Akun Admin Utama tidak dapat dinonaktifkan atau diturunkan aksesnya.');
    }

    if (payload.id === admin.id && (!payload.isActive || role !== 'admin')) {
      throw new Error('Anda tidak dapat menonaktifkan atau menurunkan peran akun Anda sendiri.');
    }

    const updates: Record<string, unknown> = {
      email: targetIsPrimary ? (targetRow as { email: string }).email : cleanEmail,
      display_name: cleanName,
      role,
      is_active: Boolean(payload.isActive),
      updated_at: nowIso,
    };

    if (payload.password && payload.password.trim().length > 0) {
      if (payload.password.trim().length < 6) {
        throw new Error('Password baru anggota minimal 6 karakter.');
      }
      updates.password_hash = hashPassword(payload.password.trim());
    }

    const { data, error } = await supabase
      .from('app_members')
      .update(updates)
      .eq('id', payload.id)
      .select()
      .single();

    if (error || !data) {
      console.error('Update member error:', error);
      throw new Error('Gagal memperbarui data anggota.');
    }

    if (!payload.isActive) {
      await supabase.from('app_sessions').delete().eq('member_id', payload.id);
    }

    return mapMemberRow(data as MemberRow);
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
  const { data, error } = await supabase
    .from('app_members')
    .insert({
      id: newId,
      email: cleanEmail,
      display_name: cleanName,
      role,
      password_hash: hashPassword(rawPass),
      is_active: Boolean(payload.isActive),
      created_by: admin.email,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select()
    .single();

  if (error || !data) {
    console.error('Create member error:', error);
    throw new Error('Gagal menambahkan anggota baru.');
  }

  return mapMemberRow(data as MemberRow);
}

export async function deleteMemberByAdmin(
  admin: AuthenticatedMember,
  memberId: string
): Promise<void> {
  if (memberId === admin.id) {
    throw new Error('Anda tidak dapat menghapus akun Admin yang sedang digunakan.');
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
    throw new Error('Akun Admin Utama tidak dapat dihapus.');
  }

  const { error } = await supabase.from('app_members').delete().eq('id', memberId);
  if (error) {
    console.error('Delete member error:', error);
    throw new Error('Gagal menghapus anggota.');
  }
}
