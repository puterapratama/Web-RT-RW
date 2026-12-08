import {
  Activity,
  AlertTriangle,
  Cpu,
  Download,
  Edit3,
  Eye,
  Globe,
  HardDrive,
  Layers,
  Network,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Router,
  Search,
  Server,
  ShieldCheck,
  Sliders,
  Terminal,
  Trash2,
  UserCheck,
  Wifi,
  WifiOff,
  X,
  ZapOff,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  deleteRemotePppSecret,
  deleteRemoteProfile,
  deleteRemoteQueue,
  fetchMikrotikRemoteSnapshot,
  kickRemotePppSession,
  rebootRemoteMikrotik,
  syncCustomersFromMikrotik,
  toggleRemoteInterface,
  upsertRemotePppSecret,
  upsertRemoteProfile,
  upsertRemoteQueue,
} from '../lib/ispService';
import type {
  IntegrationConfig,
  MikrotikProfileRow,
  MikrotikPppSecretRow,
  MikrotikQueueRow,
  MikrotikRemoteSnapshot,
  NavSection,
} from '../lib/ispTypes';

interface MikrotikRemoteViewProps {
  config: IntegrationConfig | null;
  isAdmin: boolean;
  onNavigate: (section: NavSection) => void;
  onWorkspaceSynced: () => Promise<void>;
}

type RemoteTab = 'pppoe' | 'interfaces' | 'queues' | 'profiles' | 'logs';

export function MikrotikRemoteView({
  config,
  isAdmin,
  onNavigate,
  onWorkspaceSynced,
}: MikrotikRemoteViewProps) {
  const [snapshot, setSnapshot] = useState<MikrotikRemoteSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [activeTab, setActiveTab] = useState<RemoteTab>('pppoe');
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Modals (Admin only)
  const [showPppModal, setShowPppModal] = useState(false);
  const [editingPpp, setEditingPpp] = useState<MikrotikPppSecretRow | null>(null);
  const [pppName, setPppName] = useState('');
  const [pppPassword, setPppPassword] = useState('');
  const [pppProfile, setPppProfile] = useState('default');
  const [pppRemoteIp, setPppRemoteIp] = useState('');
  const [pppComment, setPppComment] = useState('');
  const [pppDisabled, setPppDisabled] = useState(false);

  const [showQueueModal, setShowQueueModal] = useState(false);
  const [editingQueue, setEditingQueue] = useState<MikrotikQueueRow | null>(null);
  const [qName, setQName] = useState('');
  const [qTarget, setQTarget] = useState('10.20.1.0/32');
  const [qMaxLimit, setQMaxLimit] = useState('10M/20M');
  const [qComment, setQComment] = useState('');
  const [qDisabled, setQDisabled] = useState(false);

  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editingProfile, setEditingProfile] = useState<MikrotikProfileRow | null>(null);
  const [profName, setProfName] = useState('');
  const [profDown, setProfDown] = useState(20);
  const [profUp, setProfUp] = useState(10);
  const [profLocal, setProfLocal] = useState('10.20.0.1');
  const [profRemote, setProfRemote] = useState('pool-pppoe-client');

  const [showRebootConfirm, setShowRebootConfirm] = useState(false);

  const loadSnapshot = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const data = await fetchMikrotikRemoteSnapshot();
      setSnapshot(data);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal memuat data remote MikroTik.',
      });
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot(true);
  }, [loadSnapshot]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      void loadSnapshot(false);
    }, 5000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadSnapshot]);

  const filteredSecrets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = snapshot?.secrets || [];
    if (!q) return list;
    return list.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.comment.toLowerCase().includes(q) ||
        s.profile.toLowerCase().includes(q) ||
        s.activeIp.toLowerCase().includes(q) ||
        s.remoteAddress.toLowerCase().includes(q)
    );
  }, [snapshot, search]);

  const filteredQueues = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = snapshot?.queues || [];
    if (!q) return list;
    return list.filter(
      (row) =>
        row.name.toLowerCase().includes(q) ||
        row.target.toLowerCase().includes(q) ||
        row.comment.toLowerCase().includes(q)
    );
  }, [snapshot, search]);

  async function handleSyncCustomers() {
    if (!isAdmin) return;
    setBusyKey('sync-customers');
    setNotice(null);
    try {
      const res = await syncCustomersFromMikrotik();
      await onWorkspaceSynced();
      await loadSnapshot(false);
      setNotice({
        ok: true,
        text: `Sinkronisasi MikroTik berhasil: ${res.importedCount} pelanggan baru diimpor, ${res.updatedCount} pelanggan diperbarui, ${res.createdPlansCount} paket baru dibuat otomatis.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menarik pelanggan dari MikroTik.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  function openNewPppModal() {
    if (!isAdmin) return;
    setEditingPpp(null);
    setPppName('');
    setPppPassword('');
    setPppProfile(snapshot?.profiles[0]?.name || 'default');
    setPppRemoteIp('');
    setPppComment('');
    setPppDisabled(false);
    setShowPppModal(true);
  }

  function openEditPppModal(sec: MikrotikPppSecretRow) {
    if (!isAdmin) return;
    setEditingPpp(sec);
    setPppName(sec.name);
    setPppPassword('');
    setPppProfile(sec.profile || 'default');
    setPppRemoteIp(sec.remoteAddress || '');
    setPppComment(sec.comment || '');
    setPppDisabled(sec.disabled);
    setShowPppModal(true);
  }

  async function handleSavePpp(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setBusyKey('save-ppp');
    try {
      const res = await upsertRemotePppSecret({
        name: pppName,
        password: pppPassword || undefined,
        profile: pppProfile,
        remoteAddress: pppRemoteIp || undefined,
        disabled: pppDisabled,
        comment: pppComment,
      });
      setShowPppModal(false);
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menyimpan PPPoE Secret.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleTogglePppSecret(sec: MikrotikPppSecretRow) {
    if (!isAdmin) return;
    setBusyKey(`ppp-${sec.id}`);
    try {
      const res = await upsertRemotePppSecret({
        name: sec.name,
        profile: sec.profile,
        remoteAddress: sec.remoteAddress,
        disabled: !sec.disabled,
        comment: sec.comment,
      });
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal mengubah status PPPoE Secret.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleKickPpp(name: string) {
    if (!isAdmin) return;
    setBusyKey(`kick-${name}`);
    try {
      const res = await kickRemotePppSession(name);
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal memutus sesi PPPoE.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeletePpp(sec: MikrotikPppSecretRow) {
    if (!isAdmin) return;
    setBusyKey(`del-ppp-${sec.id}`);
    try {
      const res = await deleteRemotePppSecret(sec.id);
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menghapus PPPoE Secret.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  function openNewQueueModal() {
    if (!isAdmin) return;
    setEditingQueue(null);
    setQName('');
    setQTarget('10.20.1.0/32');
    setQMaxLimit('10M/20M');
    setQComment('');
    setQDisabled(false);
    setShowQueueModal(true);
  }

  function openEditQueueModal(q: MikrotikQueueRow) {
    if (!isAdmin) return;
    setEditingQueue(q);
    setQName(q.name);
    setQTarget(q.target);
    setQMaxLimit(q.maxLimit || '10M/20M');
    setQComment(q.comment || '');
    setQDisabled(q.disabled);
    setShowQueueModal(true);
  }

  async function handleSaveQueue(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setBusyKey('save-queue');
    try {
      const res = await upsertRemoteQueue({
        id: editingQueue?.id,
        name: qName,
        target: qTarget,
        maxLimit: qMaxLimit,
        disabled: qDisabled,
        comment: qComment,
      });
      setShowQueueModal(false);
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menyimpan Simple Queue.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteQueue(q: MikrotikQueueRow) {
    if (!isAdmin) return;
    setBusyKey(`del-q-${q.id}`);
    try {
      const res = await deleteRemoteQueue(q.id);
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menghapus Simple Queue.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  function openNewProfileModal() {
    if (!isAdmin) return;
    setEditingProfile(null);
    setProfName('');
    setProfDown(20);
    setProfUp(10);
    setProfLocal('10.20.0.1');
    setProfRemote('pool-pppoe-client');
    setShowProfileModal(true);
  }

  function openEditProfileModal(p: MikrotikProfileRow) {
    if (!isAdmin) return;
    setEditingProfile(p);
    setProfName(p.name);
    const parts = (p.rateLimit || '10M/20M').split('/');
    setProfUp(Math.max(1, parseInt(parts[0] || '10', 10) || 10));
    setProfDown(Math.max(1, parseInt(parts[1] || '20', 10) || 20));
    setProfLocal(p.localAddress || '');
    setProfRemote(p.remoteAddress || '');
    setShowProfileModal(true);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setBusyKey('save-profile');
    try {
      const res = await upsertRemoteProfile({
        name: profName,
        uploadMbps: profUp,
        downloadMbps: profDown,
        localAddress: profLocal || undefined,
        remoteAddress: profRemote || undefined,
      });
      setShowProfileModal(false);
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menyimpan PPP Profile.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteProfile(p: MikrotikProfileRow) {
    if (!isAdmin) return;
    setBusyKey(`del-prof-${p.id}`);
    try {
      const res = await deleteRemoteProfile(p.id);
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal menghapus PPP Profile.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleInterface(id: string, currentlyDisabled: boolean) {
    if (!isAdmin) return;
    setBusyKey(`iface-${id}`);
    try {
      const res = await toggleRemoteInterface(id, !currentlyDisabled);
      setNotice({ ok: res.ok, text: res.detail });
      await loadSnapshot(false);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal mengubah status interface.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRebootRouter() {
    if (!isAdmin) return;
    setBusyKey('reboot');
    try {
      const res = await rebootRemoteMikrotik();
      setShowRebootConfirm(false);
      setNotice({ ok: res.ok, text: res.detail });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Gagal mengirim perintah reboot router.',
      });
    } finally {
      setBusyKey(null);
    }
  }

  const isLive = snapshot?.mode === 'live';

  return (
    <div className="space-y-6">
      {/* RBAC Notice for Normal User */}
      {!isAdmin ? (
        <div className="p-4 rounded-xl bg-amber-950/35 border border-amber-500/40 text-xs text-amber-200 flex items-center gap-3">
          <Eye className="w-4 h-4 text-amber-400 shrink-0" />
          <div>
            <p className="font-semibold">Mode Lihat Saja (Akses User)</p>
            <p className="text-amber-200/85 mt-0.5">
              Anda dapat memantau traffic interface, status pelanggan PPPoE online/offline, Simple
              Queue, dan log MikroTik secara real-time. Penambahan, perubahan, penghapusan (CRUD),
              isolir, dan kontrol remote MikroTik hanya dapat diakses oleh{' '}
              <strong className="text-white">Super Admin</strong>.
            </p>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-cyan-950/25 border border-cyan-500/35 text-xs text-cyan-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-white">
                Konsol Remote Cloud MikroTik RouterOS v7 (Akses Super Admin)
              </p>
              <p className="text-slate-300 mt-0.5 leading-relaxed">
                Kelola MikroTik langsung dari browser tanpa perlu satu jaringan LAN atau Winbox.
                Pastikan MikroTik dapat diakses via{' '}
                <strong className="text-cyan-300">IP Publik</strong>,{' '}
                <strong className="text-cyan-300">MikroTik Cloud DDNS (*.sn.mynetname.net)</strong>
                , atau <strong className="text-cyan-300">Tunnel/VPN</strong> dengan layanan REST
                API (<code className="font-mono text-cyan-300">www-ssl</code> port 443) aktif.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSyncCustomers}
              disabled={busyKey === 'sync-customers'}
              className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {busyKey === 'sync-customers'
                  ? 'Menarik Data...'
                  : 'Tarik Pelanggan dari MikroTik'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="px-3 py-2 rounded-lg border border-slate-700 hover:border-cyan-500/50 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5 text-cyan-400" />
              <span>Konfigurasi Router</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRebootConfirm(true)}
              className="px-3 py-2 rounded-lg border border-red-500/40 hover:bg-red-500/10 text-red-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reboot</span>
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            notice.ok
              ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
              : 'bg-red-950/40 border-red-700 text-red-200'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {snapshot?.fallbackReason && (
        <div className="px-4 py-3 rounded-lg bg-amber-950/35 border border-amber-500/40 text-xs text-amber-200 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Router live belum terjangkau ({snapshot.fallbackReason}). Menampilkan telemetri simulator.
          </span>
        </div>
      )}

      {/* Router Hardware & Connection Status Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Status Koneksi Remote</span>
            <Globe className={`w-4 h-4 ${isLive ? 'text-emerald-400' : 'text-cyan-400'}`} />
          </div>
          <p className="mt-1.5 text-sm font-semibold text-white truncate">
            {snapshot?.system.identity || 'Menghubungkan...'}
          </p>
          <p className="mt-0.5 text-[11px] font-mono text-slate-400 truncate">
            {isLive ? 'LIVE' : 'SIMULATOR'} · {config?.mikrotikHost || snapshot?.host || '-'}:
            {snapshot?.port || 443}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>RouterOS &amp; Board</span>
            <Router className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="mt-1.5 text-sm font-mono font-semibold text-white truncate">
            {snapshot?.system.version || '-'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400 truncate">
            {snapshot?.system.boardName || '-'} ({snapshot?.system.architecture || '-'})
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>CPU &amp; Uptime</span>
            <Cpu className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-1.5 text-lg font-mono font-semibold text-emerald-400 tabular-nums">
            {snapshot ? `${snapshot.system.cpuLoad}%` : '-'}
          </p>
          <p className="mt-0.5 text-[11px] font-mono text-slate-400 truncate">
            Uptime: {snapshot?.system.uptime || '-'}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Memori Tersedia</span>
            <HardDrive className="w-4 h-4 text-indigo-400" />
          </div>
          <p className="mt-1.5 text-lg font-mono font-semibold text-white tabular-nums">
            {snapshot ? `${snapshot.system.freeMemoryMb} MB` : '-'}
          </p>
          <p className="mt-0.5 text-[11px] font-mono text-slate-400">
            Total {snapshot?.system.totalMemoryMb || 0} MB RAM
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Sesi PPPoE &amp; Queue</span>
            <UserCheck className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="mt-1.5 text-lg font-mono font-semibold text-cyan-400 tabular-nums">
            {snapshot?.system.activePppCount ?? 0} Aktif
          </p>
          <p className="mt-0.5 text-[11px] font-mono text-slate-400">
            {snapshot?.system.totalSecretsCount ?? 0} Secret ·{' '}
            {snapshot?.system.totalQueuesCount ?? 0} Queue
          </p>
        </div>
      </div>

      {/* Sub-Tabs & Toolbar */}
      <div className="p-4 rounded-xl bg-[#0F1623] border border-slate-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[#070B12] border border-slate-800">
          {(
            [
              { id: 'pppoe', label: `PPPoE & Pelanggan (${snapshot?.secrets.length || 0})`, icon: UsersIcon },
              { id: 'interfaces', label: `Interface (${snapshot?.interfaces.length || 0})`, icon: Network },
              { id: 'queues', label: `Simple Queue (${snapshot?.queues.length || 0})`, icon: Activity },
              { id: 'profiles', label: `PPP Profile (${snapshot?.profiles.length || 0})`, icon: Layers },
              { id: 'logs', label: `System Log (${snapshot?.logs.length || 0})`, icon: Terminal },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === tab.id
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {(activeTab === 'pppoe' || activeTab === 'queues') && (
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari user, IP, comment..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>
          )}

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 px-2.5 py-1.5 rounded-lg bg-[#070B12] border border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-slate-700 accent-cyan-500"
            />
            <span>Live 5s</span>
          </label>

          <button
            type="button"
            onClick={() => void loadSnapshot(true)}
            className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-cyan-500/50 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {isAdmin && activeTab === 'pppoe' && (
            <button
              type="button"
              onClick={openNewPppModal}
              className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah PPPoE Secret</span>
            </button>
          )}
          {isAdmin && activeTab === 'queues' && (
            <button
              type="button"
              onClick={openNewQueueModal}
              className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Queue</span>
            </button>
          )}
          {isAdmin && activeTab === 'profiles' && (
            <button
              type="button"
              onClick={openNewProfileModal}
              className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Profile</span>
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: PPPoE Secrets & Live Customer Sessions */}
      {activeTab === 'pppoe' && (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">PPPoE User &amp; Pelanggan Web</th>
                  <th className="py-3 px-4 font-medium">Profile Paket</th>
                  <th className="py-3 px-4 font-medium">IP Aktif / Remote IP</th>
                  <th className="py-3 px-4 font-medium">Status &amp; Uptime</th>
                  <th className="py-3 px-4 font-medium text-right">Traffic Live</th>
                  {isAdmin && <th className="py-3 px-4 font-medium text-right">Remote Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {filteredSecrets.map((sec) => (
                  <tr key={sec.id} className="hover:bg-[#151E2E]/70 transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-mono font-semibold text-cyan-300">{sec.name}</p>
                      <p className="text-slate-300 mt-0.5">
                        {sec.linkedCustomerName || sec.comment || '-'}
                      </p>
                      {!sec.linkedCustomerId && (
                        <span className="text-[11px] text-amber-400">
                          Belum tersinkron di DB Web (klik Tarik Pelanggan)
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-200">
                      <p>{sec.profile}</p>
                      <p className="text-[11px] text-slate-500">{sec.service}</p>
                    </td>
                    <td className="py-3 px-4 font-mono">
                      <p className="text-slate-200">{sec.activeIp || sec.remoteAddress || '-'}</p>
                      {sec.callerId && (
                        <p className="text-[11px] text-slate-500">{sec.callerId}</p>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      {sec.disabled ? (
                        <span className="text-amber-400 font-medium">Disabled / Isolir</span>
                      ) : sec.online ? (
                        <div className="flex items-center gap-1.5 text-emerald-400 font-medium">
                          <Wifi className="w-3.5 h-3.5" />
                          <span>Online · {sec.uptime}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 text-slate-400">
                          <WifiOff className="w-3.5 h-3.5" />
                          <span>Offline</span>
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <p className="text-cyan-300">↓ {sec.rxMbps.toFixed(2)} Mbps</p>
                      <p className="text-indigo-300">↑ {sec.txMbps.toFixed(2)} Mbps</p>
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleTogglePppSecret(sec)}
                            disabled={busyKey === `ppp-${sec.id}`}
                            className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                              sec.disabled
                                ? 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                                : 'border-amber-500/40 text-amber-300 hover:bg-amber-500/10'
                            }`}
                          >
                            {sec.disabled ? 'Enable' : 'Isolir'}
                          </button>
                          {sec.online && (
                            <button
                              type="button"
                              onClick={() => void handleKickPpp(sec.name)}
                              disabled={busyKey === `kick-${sec.name}`}
                              title="Putus sesi aktif (Kick)"
                              className="p-1.5 rounded border border-slate-700 hover:border-amber-500/60 text-amber-300 cursor-pointer"
                            >
                              <ZapOff className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditPppModal(sec)}
                            title="Edit Secret di MikroTik"
                            className="p-1.5 rounded border border-slate-700 hover:border-cyan-500/60 text-slate-300 hover:text-cyan-300 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeletePpp(sec)}
                            disabled={busyKey === `del-ppp-${sec.id}`}
                            title="Hapus Secret dari MikroTik"
                            className="p-1.5 rounded border border-slate-700 hover:border-red-500/60 text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {filteredSecrets.length === 0 && (
                  <tr>
                    <td colSpan={isAdmin ? 6 : 5} className="py-10 text-center text-xs text-slate-500">
                      Belum ada data PPPoE Secret yang cocok.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Interfaces */}
      {activeTab === 'interfaces' && (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">Interface</th>
                  <th className="py-3 px-4 font-medium">Tipe &amp; Catatan</th>
                  <th className="py-3 px-4 font-medium">Status Link</th>
                  <th className="py-3 px-4 font-medium text-right">Rate Saat Ini</th>
                  <th className="py-3 px-4 font-medium text-right">Total Akumulasi</th>
                  {isAdmin && <th className="py-3 px-4 font-medium text-right">Kontrol</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {(snapshot?.interfaces || []).map((iface) => (
                  <tr key={iface.id} className="hover:bg-[#151E2E]/70 transition-colors">
                    <td className="py-3 px-4 font-mono font-semibold text-white">{iface.name}</td>
                    <td className="py-3 px-4 text-slate-300">
                      <span className="font-mono text-slate-400">{iface.type}</span>
                      {iface.comment && <span className="ml-2">· {iface.comment}</span>}
                    </td>
                    <td className="py-3 px-4">
                      {iface.disabled ? (
                        <span className="text-red-400 font-medium">Disabled</span>
                      ) : iface.running ? (
                        <span className="text-emerald-400 font-medium">Running (Up)</span>
                      ) : (
                        <span className="text-amber-400 font-medium">No Link</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <span className="text-cyan-300">↓ {iface.rxMbps.toFixed(2)}M</span>
                      <span className="text-slate-500 mx-1.5">/</span>
                      <span className="text-indigo-300">↑ {iface.txMbps.toFixed(2)}M</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums">
                      ↓ {iface.rxByteGb} GB · ↑ {iface.txByteGb} GB
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleToggleInterface(iface.id, iface.disabled)}
                          disabled={busyKey === `iface-${iface.id}`}
                          className={`px-2.5 py-1 rounded border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                            iface.disabled
                              ? 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                              : 'border-amber-500/40 text-amber-300 hover:bg-amber-500/10'
                          }`}
                        >
                          <Power className="w-3 h-3" />
                          <span>{iface.disabled ? 'Enable' : 'Disable'}</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Simple Queues */}
      {activeTab === 'queues' && (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">Nama Queue</th>
                  <th className="py-3 px-4 font-medium">Target IP</th>
                  <th className="py-3 px-4 font-medium">Max Limit (Up/Down)</th>
                  <th className="py-3 px-4 font-medium text-right">Rate Live</th>
                  <th className="py-3 px-4 font-medium text-right">Total Pemakaian</th>
                  {isAdmin && <th className="py-3 px-4 font-medium text-right">Remote CRUD</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {filteredQueues.map((q) => (
                  <tr key={q.id} className="hover:bg-[#151E2E]/70 transition-colors">
                    <td className="py-3 px-4">
                      <p className="font-mono font-semibold text-cyan-300">{q.name}</p>
                      {q.comment && <p className="text-slate-400 mt-0.5">{q.comment}</p>}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-200">{q.target}</td>
                    <td className="py-3 px-4 font-mono text-emerald-300">{q.maxLimit || '-'}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <span className="text-cyan-300">↓ {q.rxMbps.toFixed(2)}M</span>
                      <span className="text-slate-500 mx-1">/</span>
                      <span className="text-indigo-300">↑ {q.txMbps.toFixed(2)}M</span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-slate-300 tabular-nums">
                      {q.totalGb} GB
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditQueueModal(q)}
                            className="p-1.5 rounded border border-slate-700 hover:border-cyan-500/60 text-slate-300 hover:text-cyan-300 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteQueue(q)}
                            disabled={busyKey === `del-q-${q.id}`}
                            className="p-1.5 rounded border border-slate-700 hover:border-red-500/60 text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {filteredQueues.length === 0 && (
                  <tr>
                    <td colSpan={isAdmin ? 6 : 5} className="py-10 text-center text-xs text-slate-500">
                      Belum ada data Simple Queue.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: PPP Profiles */}
      {activeTab === 'profiles' && (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0B111C] text-xs text-slate-400">
                  <th className="py-3 px-4 font-medium">Nama Profile</th>
                  <th className="py-3 px-4 font-medium">Rate Limit (Tx/Rx)</th>
                  <th className="py-3 px-4 font-medium">Local Address</th>
                  <th className="py-3 px-4 font-medium">Remote Pool / Address</th>
                  <th className="py-3 px-4 font-medium">Only One</th>
                  {isAdmin && <th className="py-3 px-4 font-medium text-right">Remote CRUD</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-xs">
                {(snapshot?.profiles || []).map((prof) => (
                  <tr key={prof.id} className="hover:bg-[#151E2E]/70 transition-colors">
                    <td className="py-3 px-4 font-mono font-semibold text-cyan-300">
                      {prof.name}
                    </td>
                    <td className="py-3 px-4 font-mono text-emerald-300">
                      {prof.rateLimit || 'Unlimited'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-300">
                      {prof.localAddress || '-'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-300">
                      {prof.remoteAddress || '-'}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-400">{prof.onlyOne}</td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditProfileModal(prof)}
                            className="p-1.5 rounded border border-slate-700 hover:border-cyan-500/60 text-slate-300 hover:text-cyan-300 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteProfile(prof)}
                            disabled={busyKey === `del-prof-${prof.id}`}
                            className="p-1.5 rounded border border-slate-700 hover:border-red-500/60 text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: System Logs */}
      {activeTab === 'logs' && (
        <div className="rounded-xl bg-[#0F1623] border border-slate-800/90 p-5 space-y-2">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <h3 className="text-sm font-display font-semibold text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-cyan-400" />
              <span>Log Sistem RouterOS Terbaru</span>
            </h3>
            <span className="text-[11px] font-mono text-slate-400">
              Terakhir diperbarui: {snapshot?.fetchedAt ? new Date(snapshot.fetchedAt).toLocaleTimeString('id-ID') : '-'}
            </span>
          </div>
          <div className="divide-y divide-slate-800/70 font-mono text-xs">
            {(snapshot?.logs || []).map((l) => (
              <div key={l.id} className="py-2 flex flex-col sm:flex-row sm:items-center gap-2">
                <span className="text-slate-500 w-24 shrink-0">{l.time}</span>
                <span className="text-cyan-400 w-36 shrink-0 truncate">{l.topics}</span>
                <span className="text-slate-200">{l.message}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Add/Edit PPPoE Secret (Admin Only) */}
      {isAdmin && showPppModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePpp}
            className="w-full max-w-md rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                {editingPpp ? `Edit PPPoE: ${editingPpp.name}` : 'Tambah PPPoE Secret MikroTik'}
              </h3>
              <button
                type="button"
                onClick={() => setShowPppModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="block">
              <span className="text-slate-300">Username PPPoE *</span>
              <input
                required
                disabled={Boolean(editingPpp)}
                value={pppName}
                onChange={(e) => setPppName(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono disabled:opacity-60"
              />
            </label>
            <label className="block">
              <span className="text-slate-300">
                Password PPPoE {editingPpp ? '(kosongkan jika tidak diubah)' : '*'}
              </span>
              <input
                type="password"
                required={!editingPpp}
                value={pppPassword}
                onChange={(e) => setPppPassword(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-slate-300">PPP Profile</span>
                <input
                  required
                  value={pppProfile}
                  onChange={(e) => setPppProfile(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Remote IP (Opsional)</span>
                <input
                  value={pppRemoteIp}
                  onChange={(e) => setPppRemoteIp(e.target.value)}
                  placeholder="10.20.1.55"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
            </div>
            <label className="block">
              <span className="text-slate-300">Comment / Nama Pelanggan</span>
              <input
                value={pppComment}
                onChange={(e) => setPppComment(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
              />
            </label>
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pppDisabled}
                onChange={(e) => setPppDisabled(e.target.checked)}
                className="rounded border-slate-700 accent-amber-500"
              />
              <span>Nonaktifkan / Isolir PPPoE Secret ini</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPppModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyKey === 'save-ppp'}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
              >
                {busyKey === 'save-ppp' ? 'Menyimpan...' : 'Simpan ke MikroTik'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Add/Edit Simple Queue (Admin Only) */}
      {isAdmin && showQueueModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveQueue}
            className="w-full max-w-md rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                {editingQueue ? `Edit Queue: ${editingQueue.name}` : 'Tambah Simple Queue MikroTik'}
              </h3>
              <button
                type="button"
                onClick={() => setShowQueueModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="block">
              <span className="text-slate-300">Nama Queue *</span>
              <input
                required
                value={qName}
                onChange={(e) => setQName(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-slate-300">Target IP / Subnet *</span>
                <input
                  required
                  value={qTarget}
                  onChange={(e) => setQTarget(e.target.value)}
                  placeholder="10.20.1.50/32"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Max Limit (Up/Down) *</span>
                <input
                  required
                  value={qMaxLimit}
                  onChange={(e) => setQMaxLimit(e.target.value)}
                  placeholder="10M/20M"
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
            </div>
            <label className="block">
              <span className="text-slate-300">Comment</span>
              <input
                value={qComment}
                onChange={(e) => setQComment(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowQueueModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyKey === 'save-queue'}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
              >
                {busyKey === 'save-queue' ? 'Menyimpan...' : 'Simpan Queue'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Add/Edit PPP Profile (Admin Only) */}
      {isAdmin && showProfileModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProfile}
            className="w-full max-w-md rounded-xl bg-[#0F1623] border border-slate-700 p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-white">
                {editingProfile ? `Edit Profile: ${editingProfile.name}` : 'Tambah PPP Profile MikroTik'}
              </h3>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="block">
              <span className="text-slate-300">Nama Profile *</span>
              <input
                required
                value={profName}
                onChange={(e) => setProfName(e.target.value)}
                placeholder="pppoe-20M"
                className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-slate-300">Download (Mbps)</span>
                <input
                  type="number"
                  min={1}
                  required
                  value={profDown}
                  onChange={(e) => setProfDown(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Upload (Mbps)</span>
                <input
                  type="number"
                  min={1}
                  required
                  value={profUp}
                  onChange={(e) => setProfUp(Number(e.target.value))}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Local Address</span>
                <input
                  value={profLocal}
                  onChange={(e) => setProfLocal(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">Remote Pool</span>
                <input
                  value={profRemote}
                  onChange={(e) => setProfRemote(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-lg bg-[#070B12] border border-slate-800 text-slate-100 font-mono"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyKey === 'save-profile'}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
              >
                {busyKey === 'save-profile' ? 'Menyimpan...' : 'Simpan Profile'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Remote Reboot Modal (Admin Only) */}
      {isAdmin && showRebootConfirm && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-[#0F1623] border border-red-700/60 p-6 space-y-4">
            <h3 className="text-base font-display font-semibold text-white flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-400" />
              <span>Konfirmasi Reboot MikroTik</span>
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Router <span className="font-mono text-white">{snapshot?.system.identity}</span>{' '}
              akan direstart dari jarak jauh. Seluruh sesi PPPoE dan koneksi internet pelanggan akan
              terputus sementara sekitar 30–60 detik.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRebootConfirm(false)}
                className="px-4 py-2 rounded-lg border border-slate-700 text-xs text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyKey === 'reboot'}
                onClick={() => void handleRebootRouter()}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
              >
                {busyKey === 'reboot' ? 'Mengirim Perintah...' : 'Ya, Reboot Router Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function UsersIcon({ className }: { className?: string }) {
  return <UserCheck className={className} />;
}
