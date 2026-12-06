import { signInWithPopup } from 'firebase/auth';
import { Activity, FileText, Router, ShieldCheck, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { auth, googleProvider } from '../lib/firebase';

export function AuthGate() {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleGoogleLogin() {
    setLoading(true);
    setErrorMsg(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.';
      if (msg.includes('popup-closed-by-user')) {
        setErrorMsg('Jendela login ditutup sebelum selesai. Silakan coba kembali.');
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  }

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
              invoice otomatis via WhatsApp saat jatuh tempo, dan lacak jadwal pemasangan
              lapangan dalam satu konsol.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-6 border-t border-slate-800/80">
            <div className="flex items-start gap-3">
              <Activity className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-200">
                  MikroTik RouterOS v7 API
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Pantau Rx/Tx live &amp; isolir otomatis
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <FileText className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-200">
                  Invoice WhatsApp &amp; PDF
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Gateway API, wa.me &amp; cetak struk
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <TrendingUp className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-200">
                  Analitik Detail Per Titik
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Pendapatan, baru, terminated &amp; pasang
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-200">
                  Database Cloud Persisten
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Sinkron real-time dengan login admin
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 p-8 lg:p-10 flex flex-col justify-center bg-[#0B111C]">
          <h2 className="text-lg font-display font-semibold text-white">
            Masuk Operator NOC
          </h2>
          <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
            Gunakan akun Google terverifikasi untuk mengakses database billing, router, dan
            jadwal instalasi ISP Anda.
          </p>

          {errorMsg && (
            <div className="mt-4 p-3 rounded-lg bg-red-950/50 border border-red-800/80 text-xs text-red-300">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={loading}
            className="mt-6 w-full py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold text-sm transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81Z"
              />
            </svg>
            <span>{loading ? 'Menghubungkan...' : 'Masuk dengan Google'}</span>
          </button>

          <p className="mt-6 text-xs text-slate-500 leading-relaxed">
            Data setiap operator diisolasi secara aman dengan verifikasi identitas Firebase
            Authentication.
          </p>
        </div>
      </div>
    </div>
  );
}
