import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

export function normalizeSupabaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    // If user pasted dashboard URL (https://supabase.com/dashboard/project/<ref>/...)
    if (
      parsed.hostname === 'supabase.com' ||
      parsed.hostname === 'app.supabase.com' ||
      parsed.hostname === 'supabase.io'
    ) {
      const match = /\/project\/([a-z0-9_-]+)/i.exec(parsed.pathname);
      if (match?.[1]) {
        return `https://${match[1]}.supabase.co`;
      }
    }
    // Strip any accidental /rest/v1, /auth/v1, or extra path pasted into SUPABASE_URL
    if (parsed.hostname.endsWith('.supabase.co') || parsed.hostname.endsWith('.supabase.in')) {
      return parsed.origin;
    }
    const cleanPath = parsed.pathname.replace(/\/(rest|auth|storage|realtime)\/v1.*$/i, '').replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export function isSupabaseConfigured(): boolean {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL || '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^["']|["']$/g, '');
  return Boolean(url && key);
}

export function getSupabaseAdmin(): SupabaseClient {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL || '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^["']|["']$/g, '');
  if (!url || !key) {
    throw new Error('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi pada server.');
  }
  const compositeKey = `${url}::${key.slice(0, 12)}`;
  if (!cachedClient || cachedKey !== compositeKey) {
    cachedClient = createClient(url, key, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
    cachedKey = compositeKey;
  }
  return cachedClient;
}
