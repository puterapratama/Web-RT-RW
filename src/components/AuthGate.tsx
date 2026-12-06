import {
  Activity,
  Database,
  FileText,
  KeyRound,
  RefreshCw,
  Router,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  fetchAuthStatus,
  loginWithCredentials,
  type AuthStatusResponse,
} from '../lib/ispService';
import type { AccessRole } from '../lib/ispTypes';

interface AuthGateProps {
  onAuthenticated: (member: AccessRole) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const loadStatus = useCallback(async () => {
    setChecking(true);
    setErrorMsg(null);
    try {
      const s = await fetchAuthStatus();
      setStatus(s);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memeriksa koneksi server.');
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function handleSubmitLogin(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await loginWithCredentials({ email, password });
      onAuthenticated(res.member);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Email/username atau password salah.');
    } finally {
      setSubmitting(false);
    }
  }

  const needsSetupMode = Boolean(status?.supabaseConfigured && !status.schemaReady);

  return (
    <div className="min-h-screen bg-[#070B12] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 border border-slate-800/90 bg-[#0F1623] rounded-xl overflow-hidden">
        <div className="lg:col-span-7 p-8 lg:p-10 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800/90">
          <div>
            <div className="flex items-center gap-2.5 text-cyan-400 font-display font-semibold tracking-tight text-lg">
              <Router className="w-5 h-5" />
              <span>NetPulse NOC</span>
            </div>
            <h1 className="mt-6 text-3xl font-display font-semibold tracking-tight text-white leading-tight [text-wrap:balance]">
              Pusat Kendali Keuangan, Bandwidth MikroTik, dan Penagihan RT/RW Net
            </h1>
            <p className="mt-3 text-sm text-slate-400 leading-relaxed max-w-lg">
              Kelola langganan bulanan, pantau traffic PPPoE/Queue secara real-time, kirim
              invoice otomatis via WhatsApp saat jatuh tempo, serta kelola kas dan inventory
              dalam satu konsol berbasis Supabase.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-6 border-t border-slate-800/80">
            <div className="flex items-start gap-3">
              <Activity className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-200">MikroTik RouterOS v7 API</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Pantau Rx/Tx live &amp; isolir otomatis
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <FileText className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-200">Invoice WhatsApp &amp; PDF</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Gateway API, wa.me &amp; cetak struk
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <TrendingUp className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-200">Keuangan &amp; Inventory</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Kas operasional, barang sendiri &amp; mitra
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-200">Akses Admin &amp; Anggota</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Otomatis mengenali akun Admin Utama &amp; User
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 p-8 lg:p-10 flex flex-col justify-center bg-[#0B111C]">
          {checking ? (
            <div className="text-xs text-slate-400 flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
              <span>Memeriksa koneksi database Supabase...</span>
            </div>
          ) : !status?.supabaseConfigured ? (
            <div className="space-y-4">
              <div className="w-10 h-10 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center">
                <Database className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-display font-semibold text-white">
                  Hubungkan Environment Supabase
                </h2>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  Tambahkan Environment Variables berikut pada pengaturan project Vercel (atau
                  Secrets server), lalu jalankan file{' '}
                  <span className="font-mono text-cyan-300">supabase/schema.sql</span> di Supabase
                  SQL Editor:
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#070B12] border border-slate-800 space-y-2 text-xs font-mono text-slate-300">
                <p>1. SUPABASE_URL</p>
                <p>2. SUPABASE_SERVICE_ROLE_KEY</p>
                <p>3. ADMIN_EMAIL</p>
                <p>4. ADMIN_PASSCODE</p>
              </div>
              <button
                type="button"
                onClick={() => void loadStatus()}
                className="w-full py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Periksa Koneksi Ulang</span>
              </button>
            </div>
          ) : needsSetupMode ? (
            <div className="space-y-4">
              <div className="w-10 h-10 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center">
                <Database className="w-5 h-5" />
              </div>
              {status?.configError ? (
                <div>
                  <h2 className="text-lg font-display font-semibold text-white">
                    Periksa Koneksi &amp; Kunci Supabase
                  </h2>
                  <p className="mt-1.5 text-xs text-red-300 leading-relaxed">
                    {status.configError}
                  </p>
                  <p className="mt-2 text-xs text-slate-400 leading-relaxed">
                    Pastikan <span className="font-mono text-cyan-300">SUPABASE_URL</span> adalah
                    Project URL (<span className="font-mono">https://xxxx.supabase.co</span>) dan{' '}
                    <span className="font-mono text-cyan-300">SUPABASE_SERVICE_ROLE_KEY</span>{' '}
                    memakai kunci rahasia <strong className="text-slate-200">service_role</strong>.
                  </p>
                </div>
              ) : (
                <div>
                  <h2 className="text-lg font-display font-semibold text-white">
                    Jalankan Skema SQL Supabase
                  </h2>
                  <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                    Koneksi Supabase sudah terhubung, tetapi tabel belum dibuat. Buka{' '}
                    <strong className="text-slate-200">Supabase Dashboard → SQL Editor</strong>,
                    lalu jalankan isi file{' '}
                    <span className="font-mono text-cyan-300">supabase/schema.sql</span>.
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={() => void loadStatus()}
                className="w-full py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Cek Koneksi Ulang</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmitLogin} className="space-y-4">
              <div>
                <h2 className="text-lg font-display font-semibold text-white">
                  Masuk Operator NOC
                </h2>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Masuk dengan akun Admin Utama atau akun anggota yang telah dibuat oleh Admin
                  Utama.
                </p>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-lg bg-red-950/50 border border-red-800/80 text-xs text-red-300">
                  {errorMsg}
                </div>
              )}

              <div className="space-y-3 text-xs">
                <label className="block">
                  <span className="text-slate-300">Email / Username *</span>
                  <input
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@ispanda.id"
                    autoComplete="username"
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100 font-mono focus:border-cyan-500 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-300">Password *</span>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="current-password"
                    className="mt-1 w-full px-3 py-2 rounded-lg bg-[#0F1623] border border-slate-800 text-slate-100 focus:border-cyan-500 focus:outline-none"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                <span>{submitting ? 'Memverifikasi...' : 'Masuk ke Konsol'}</span>
              </button>

              <p className="text-xs text-slate-500 leading-relaxed">
                Sistem otomatis mengenali akun Admin Utama &amp; anggota. Akun anggota/user baru
                dibuat langsung oleh Admin Utama di dalam konsol.
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
