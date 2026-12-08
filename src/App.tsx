import {
  Activity,
  BarChart3,
  ChevronDown,
  CreditCard,
  LogOut,
  Menu,
  Package,
  Receipt,
  Router,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  User,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnalyticsView } from './components/AnalyticsView';
import { AuthGate } from './components/AuthGate';
import { BillingView } from './components/BillingView';
import { CustomersView } from './components/CustomersView';
import { InventoryView } from './components/InventoryView';
import { MikrotikRemoteView } from './components/MikrotikRemoteView';
import { OperationalFinanceView } from './components/OperationalFinanceView';
import { OverviewView } from './components/OverviewView';
import { SettingsView } from './components/SettingsView';
import {
  authFetch,
  buildMenuPermissions,
  completeInstallationAndActivateCustomer,
  createCashCategory,
  createCustomer,
  createInstallationTicket,
  createInventoryItem,
  createOperationalTransaction,
  createServicePlan,
  deleteAccessRole,
  deleteCashCategory,
  deleteCustomerRecord,
  deleteInventoryItem,
  deleteInvoiceRecord,
  deleteOperationalTransaction,
  deleteRoleTemplate,
  deleteServicePlan,
  fetchMembers,
  fetchRoleTemplates,
  fetchWorkspace,
  generateMonthlyInvoicesForActiveCustomers,
  getInventoryEvidence,
  getOperationalEvidence,
  logoutSession,
  markInvoicePaid,
  recordInventoryInbound,
  recordInventoryOutbound,
  recordWaInvoiceDispatch,
  saveIntegrationConfig,
  seedInitialIspData,
  seedInventorySampleData,
  seedOperationalSampleData,
  syncCustomersFromMikrotik,
  updateCustomerProfile,
  updateCustomerStatus,
  updateInstallationStatus,
  updateInventoryItemProfile,
  updateOperationalTransaction,
  updateServicePlan,
  upsertAccessRole,
  upsertRoleTemplate,
} from './lib/ispService';
import type {
  AccessRole,
  CashCategory,
  Customer,
  Installation,
  IntegrationConfig,
  InventoryItem,
  InventoryMovement,
  Invoice,
  MenuPermissions,
  MikrotikTelemetrySnapshot,
  NavSection,
  OperationalTransaction,
  RoleTemplate,
  ServicePlan,
  TrafficHistoryPoint,
  WaLog,
} from './lib/ispTypes';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Ringkasan NOC', icon: Activity },
  { id: 'mikrotik', label: 'Remote MikroTik', icon: Terminal },
  { id: 'customers', label: 'Pelanggan & Paket', icon: Users },
  { id: 'billing', label: 'Keuangan & Invoice WA', icon: CreditCard },
  { id: 'operations', label: 'Keuangan Operasional', icon: Receipt },
  { id: 'inventory', label: 'Inventory & Stok', icon: Package },
  { id: 'analytics', label: 'Analitik & Pemasangan', icon: BarChart3 },
  { id: 'settings', label: 'Role, Akun & Integrasi', icon: Settings },
];

export default function App() {
  const [currentUser, setCurrentUser] = useState<AccessRole | null>(null);
  const [previewRoleId, setPreviewRoleId] = useState<string>('self');
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  // Supabase synced state
  const [plans, setPlans] = useState<ServicePlan[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [installations, setInstallations] = useState<Installation[]>([]);
  const [waLogs, setWaLogs] = useState<WaLog[]>([]);
  const [configs, setConfigs] = useState<IntegrationConfig[]>([]);
  const [operationalTx, setOperationalTx] = useState<OperationalTransaction[]>([]);
  const [cashCategories, setCashCategories] = useState<CashCategory[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [inventoryMovements, setInventoryMovements] = useState<InventoryMovement[]>([]);
  const [accessRoles, setAccessRoles] = useState<AccessRole[]>([]);
  const [roleTemplates, setRoleTemplates] = useState<RoleTemplate[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);

  // Live MikroTik polling state
  const [pollingPaused, setPollingPaused] = useState(false);
  const [telemetry, setTelemetry] = useState<MikrotikTelemetrySnapshot | null>(null);
  const [trafficHistory, setTrafficHistory] = useState<TrafficHistoryPoint[]>([]);

  const effectiveIsSuperAdmin = Boolean(currentUser?.isSuperAdmin && previewRoleId === 'self');

  const effectivePermissions = useMemo<MenuPermissions>(() => {
    if (!currentUser) return buildMenuPermissions('none');
    if (effectiveIsSuperAdmin) return buildMenuPermissions('crud');
    if (currentUser.isSuperAdmin && previewRoleId === 'viewer') {
      return {
        ...buildMenuPermissions('view'),
        settings: 'none',
      };
    }
    if (currentUser.isSuperAdmin && previewRoleId !== 'self') {
      const tpl = roleTemplates.find((r) => r.id === previewRoleId);
      if (tpl) return tpl.permissions;
    }
    return currentUser.permissions || buildMenuPermissions('none');
  }, [currentUser, effectiveIsSuperAdmin, previewRoleId, roleTemplates]);

  const effectiveRoleName = useMemo(() => {
    if (!currentUser) return '';
    if (effectiveIsSuperAdmin) return currentUser.roleName || 'Super Admin';
    if (currentUser.isSuperAdmin && previewRoleId === 'viewer') {
      return 'User (Lihat Saja)';
    }
    if (currentUser.isSuperAdmin && previewRoleId !== 'self') {
      const tpl = roleTemplates.find((r) => r.id === previewRoleId);
      if (tpl) return tpl.name;
    }
    return currentUser.roleName || (currentUser.isSuperAdmin ? 'Super Admin' : 'User');
  }, [currentUser, effectiveIsSuperAdmin, previewRoleId, roleTemplates]);

  const visibleNavItems = useMemo(() => {
    return NAV_ITEMS.filter(
      (item) =>
        effectiveIsSuperAdmin ||
        (effectivePermissions[item.id] && effectivePermissions[item.id] !== 'none')
    ).map((item) =>
      item.id === 'settings' && !effectiveIsSuperAdmin
        ? { ...item, label: 'Pengaturan Integrasi' }
        : item
    );
  }, [effectiveIsSuperAdmin, effectivePermissions]);

  const canPollTraffic = Boolean(
    currentUser &&
      (effectiveIsSuperAdmin ||
        effectivePermissions.overview !== 'none' ||
        effectivePermissions.mikrotik !== 'none' ||
        effectivePermissions.customers !== 'none')
  );

  useEffect(() => {
    if (!accountMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    if (!currentUser || visibleNavItems.length === 0) return;
    const isCurrentVisible = visibleNavItems.some((item) => item.id === activeSection);
    if (!isCurrentVisible) {
      setActiveSection(visibleNavItems[0].id);
    }
  }, [currentUser, visibleNavItems, activeSection]);

  const refreshWorkspace = useCallback(
    async (showSpinner = false) => {
      if (!currentUser) return;
      if (showSpinner) setLoadingData(true);
      try {
        const ws = await fetchWorkspace();
        setPlans(ws.plans);
        setCustomers(ws.customers);
        setInvoices(ws.invoices);
        setInstallations(ws.installations);
        setWaLogs(ws.waLogs);
        setConfigs(ws.configs);
        setOperationalTx(ws.operationalTx);
        setCashCategories(ws.cashCategories);
        setInventoryItems(ws.inventoryItems);
        setInventoryMovements(ws.inventoryMovements);

        if (currentUser.isSuperAdmin) {
          const [members, roles] = await Promise.all([fetchMembers(), fetchRoleTemplates()]);
          setAccessRoles(members);
          setRoleTemplates(roles);
        } else {
          setAccessRoles([]);
          setRoleTemplates([]);
        }
        setAppError(null);
      } catch (err) {
        setAppError(err instanceof Error ? err.message : 'Gagal menyinkronkan data Supabase.');
      } finally {
        if (showSpinner) setLoadingData(false);
      }
    },
    [currentUser]
  );

  useEffect(() => {
    if (!currentUser) return;
    void refreshWorkspace(true);
    const syncTimer = setInterval(() => {
      void refreshWorkspace(false);
    }, 15000);
    return () => clearInterval(syncTimer);
  }, [currentUser, refreshWorkspace]);

  const activeConfig = useMemo(() => {
    return configs[0] || null;
  }, [configs]);

  const pollMikrotikTraffic = useCallback(async () => {
    if (!currentUser || !canPollTraffic) return;
    const planMap = new Map(plans.map((p) => [p.id, p]));
    const payloadCustomers = customers.map((c) => {
      const plan = planMap.get(c.planId);
      return {
        id: c.id,
        pppoeUser: c.pppoeUser,
        ipAddress: c.ipAddress,
        status: c.status,
        downloadMbps: plan?.downloadMbps || 20,
        uploadMbps: plan?.uploadMbps || 10,
      };
    });

    try {
      const resp = await authFetch('/api/mikrotik/traffic', {
        method: 'POST',
        body: JSON.stringify({
          config: activeConfig,
          customers: payloadCustomers,
        }),
      });
      if (!resp.ok) return;
      const snapshot = (await resp.json()) as MikrotikTelemetrySnapshot;
      setTelemetry(snapshot);

      const now = new Date();
      const label = `${String(now.getHours()).padStart(2, '0')}:${String(
        now.getMinutes()
      ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

      setTrafficHistory((prev) => [
        ...prev.slice(-23),
        {
          timeLabel: label,
          rxMbps: snapshot.uplinkRxMbps,
          txMbps: snapshot.uplinkTxMbps,
        },
      ]);
    } catch {
      // Transient polling error handled silently until next cycle
    }
  }, [currentUser, canPollTraffic, plans, customers, activeConfig]);

  useEffect(() => {
    if (!currentUser || !canPollTraffic || pollingPaused) return;
    void pollMikrotikTraffic();
    const timer = setInterval(() => {
      void pollMikrotikTraffic();
    }, 3000);
    return () => clearInterval(timer);
  }, [currentUser, canPollTraffic, pollingPaused, pollMikrotikTraffic]);

  async function handleLogout() {
    await logoutSession();
    setCurrentUser(null);
    setPreviewRoleId('self');
    setAccessRoles([]);
    setRoleTemplates([]);
    setPlans([]);
    setCustomers([]);
    setInvoices([]);
    setInstallations([]);
    setWaLogs([]);
    setConfigs([]);
    setOperationalTx([]);
    setCashCategories([]);
    setInventoryItems([]);
    setInventoryMovements([]);
    setTelemetry(null);
    setTrafficHistory([]);
    setAppError(null);
  }

  function handleNavigate(target: NavSection) {
    if (
      effectiveIsSuperAdmin ||
      (effectivePermissions[target] && effectivePermissions[target] !== 'none')
    ) {
      setActiveSection(target);
      setMobileMenuOpen(false);
    }
  }

  function canCrud(section: NavSection): boolean {
    return effectiveIsSuperAdmin || effectivePermissions[section] === 'crud';
  }

  if (!currentUser) {
    return (
      <AuthGate
        onAuthenticated={(member) => {
          setCurrentUser(member);
          setPreviewRoleId('self');
          const firstAllowed = NAV_ITEMS.find(
            (item) =>
              member.isSuperAdmin ||
              (member.permissions?.[item.id] && member.permissions[item.id] !== 'none')
          );
          setActiveSection(firstAllowed?.id || 'overview');
        }}
      />
    );
  }

  const currentNav =
    visibleNavItems.find((item) => item.id === activeSection) ||
    visibleNavItems[0] ||
    NAV_ITEMS[0];

  async function handleSeedData() {
    if (!currentUser || !effectiveIsSuperAdmin) return;
    setSeeding(true);
    try {
      await seedInitialIspData();
      await refreshWorkspace(false);
    } finally {
      setSeeding(false);
    }
  }

  const userInitials = (currentUser.displayName || currentUser.email || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');

  return (
    <div className="min-h-screen bg-[#070B12] text-slate-100 flex">
      {/* Desktop & Mobile Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-[#0B111C] border-r border-slate-800/90 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-800/90 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 text-cyan-400 font-display font-semibold text-base whitespace-nowrap shrink-0">
            <Router className="w-5 h-5" />
            <span>NetPulse NOC</span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="p-3 space-y-1 flex-1 overflow-y-auto">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full px-3.5 py-2.5 rounded-lg text-xs font-medium flex items-center gap-3 transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/35'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-[#151E2E]/60 border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-cyan-400' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-6 border-b border-slate-800/90 bg-[#0B111C]/80 backdrop-blur-sm flex items-center justify-between gap-4 sticky top-0 z-20 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-800 text-slate-300 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm truncate">
              <span className="text-slate-500 hidden sm:inline">
                {activeConfig?.ispName || 'NetPulse NOC'}
              </span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-white truncate">
                {visibleNavItems.length > 0 ? currentNav.label : 'Menu Belum Tersedia'}
              </h1>
            </div>
          </div>

          {/* Top-Right Account Menu */}
          <div className="relative shrink-0" ref={accountMenuRef}>
            <button
              type="button"
              onClick={() => setAccountMenuOpen((open) => !open)}
              className="flex items-center gap-2.5 pl-2 pr-3 py-1.5 rounded-xl bg-[#070B12] border border-slate-800 hover:border-cyan-500/50 transition-colors cursor-pointer"
            >
              <div
                className={`w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-bold shrink-0 ${
                  effectiveIsSuperAdmin
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'bg-slate-800 text-slate-200 border border-slate-700'
                }`}
              >
                {userInitials || <User className="w-3.5 h-3.5" />}
              </div>
              <div className="text-left hidden sm:block max-w-[160px]">
                <p className="text-xs font-semibold text-white truncate leading-tight">
                  {currentUser.displayName}
                </p>
                <p className="text-[10px] text-slate-400 truncate leading-tight mt-0.5">
                  {effectiveRoleName}
                </p>
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                  accountMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {accountMenuOpen && (
              <div className="absolute right-0 mt-2 w-72 rounded-xl bg-[#0F1623] border border-slate-800 shadow-2xl p-3.5 space-y-3 z-50">
                <div className="space-y-1 pb-2.5 border-b border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-white truncate">
                      {currentUser.displayName}
                    </p>
                    {effectiveIsSuperAdmin && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/35 shrink-0">
                        <ShieldCheck className="w-3 h-3" />
                        <span>Super Admin</span>
                      </span>
                    )}
                  </div>
                  <p className="font-mono text-[11px] text-slate-400 truncate">
                    {currentUser.email}
                  </p>
                  {!effectiveIsSuperAdmin && (
                    <p className="text-[11px] text-slate-400 truncate">{effectiveRoleName}</p>
                  )}
                </div>

                {currentUser.isSuperAdmin && (
                  <div className="space-y-1.5 pb-2.5 border-b border-slate-800">
                    <label className="block text-[10px] font-medium text-slate-400 uppercase tracking-wide">
                      Simulasi Tampilan Role
                    </label>
                    <select
                      value={previewRoleId}
                      onChange={(e) => setPreviewRoleId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#070B12] border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                    >
                      <option value="self">Mode Super Admin (Full)</option>
                      {roleTemplates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          Preview: {tpl.name}
                        </option>
                      ))}
                      <option value="viewer">Preview: User (Lihat Saja)</option>
                    </select>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    void handleLogout();
                  }}
                  className="w-full py-2 px-3 rounded-lg border border-slate-800 hover:border-red-500/50 hover:bg-red-950/20 text-xs text-slate-300 hover:text-red-300 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Keluar Sesi</span>
                </button>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {appError && (
            <div className="mb-6 p-4 rounded-xl bg-red-950/40 border border-red-800 text-xs text-red-200 flex items-center justify-between gap-3">
              <span>Kesalahan sinkronisasi data: {appError}</span>
              <button
                type="button"
                onClick={() => setAppError(null)}
                className="text-red-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {visibleNavItems.length === 0 ? (
            <div className="p-8 rounded-xl bg-[#0F1623] border border-slate-800 text-center space-y-2.5 max-w-md mx-auto mt-10">
              <ShieldAlert className="w-8 h-8 text-slate-400 mx-auto" />
              <h2 className="text-base font-display font-semibold text-white">
                Belum Ada Menu Tersedia
              </h2>
              <p className="text-xs text-slate-400">
                Akun ini belum memiliki menu aktif. Silakan hubungi pengelola sistem.
              </p>
            </div>
          ) : (
            <>
              {activeSection === 'overview' && effectivePermissions.overview !== 'none' && (
                <OverviewView
                  customers={customers}
                  invoices={invoices}
                  installations={installations}
                  telemetry={telemetry}
                  trafficHistory={trafficHistory}
                  loadingData={loadingData}
                  seeding={seeding}
                  isAdmin={canCrud('billing')}
                  canSeed={effectiveIsSuperAdmin}
                  pollingPaused={pollingPaused}
                  onTogglePolling={() => setPollingPaused((p) => !p)}
                  onRefresh={() => void refreshWorkspace(false)}
                  onSeedData={handleSeedData}
                  onNavigate={handleNavigate}
                  onQuickMarkPaid={async (invoiceId) => {
                    await markInvoicePaid(invoiceId);
                    await refreshWorkspace(false);
                  }}
                />
              )}

              {activeSection === 'mikrotik' && effectivePermissions.mikrotik !== 'none' && (
                <MikrotikRemoteView
                  config={activeConfig}
                  isAdmin={canCrud('mikrotik')}
                  onNavigate={handleNavigate}
                  onWorkspaceSynced={() => refreshWorkspace(false)}
                />
              )}

              {activeSection === 'customers' && effectivePermissions.customers !== 'none' && (
                <CustomersView
                  customers={customers}
                  plans={plans}
                  config={activeConfig}
                  telemetry={telemetry}
                  isAdmin={canCrud('customers')}
                  onCreateCustomer={async (payload) => {
                    const res = await createCustomer(payload);
                    await refreshWorkspace(false);
                    return res.mikrotikSync;
                  }}
                  onUpdateCustomer={async (customerId, payload) => {
                    const res = await updateCustomerProfile(customerId, payload);
                    await refreshWorkspace(false);
                    return res.mikrotikSync;
                  }}
                  onUpdateStatus={async (customerId, status, reason) => {
                    await updateCustomerStatus(customerId, status, reason);
                    await refreshWorkspace(false);
                  }}
                  onDeleteCustomer={async (customerId, deleteFromMikrotik) => {
                    await deleteCustomerRecord(customerId, deleteFromMikrotik);
                    await refreshWorkspace(false);
                  }}
                  onCreatePlan={async (payload) => {
                    const res = await createServicePlan(payload);
                    await refreshWorkspace(false);
                    return res.mikrotikSync;
                  }}
                  onUpdatePlan={async (planId, payload) => {
                    const res = await updateServicePlan(planId, payload);
                    await refreshWorkspace(false);
                    return res.mikrotikSync;
                  }}
                  onDeletePlan={async (planId) => {
                    await deleteServicePlan(planId);
                    await refreshWorkspace(false);
                  }}
                  onSyncFromMikrotik={async () => {
                    const res = await syncCustomersFromMikrotik();
                    await refreshWorkspace(false);
                    return res;
                  }}
                />
              )}

              {activeSection === 'billing' && effectivePermissions.billing !== 'none' && (
                <BillingView
                  invoices={invoices}
                  waLogs={waLogs}
                  config={activeConfig}
                  isAdmin={canCrud('billing')}
                  onGenerateInvoices={async (period) => {
                    const count = await generateMonthlyInvoicesForActiveCustomers(period);
                    await refreshWorkspace(false);
                    return count;
                  }}
                  onMarkPaid={async (invoiceId) => {
                    await markInvoicePaid(invoiceId);
                    await refreshWorkspace(false);
                  }}
                  onDeleteInvoice={async (invoiceId) => {
                    await deleteInvoiceRecord(invoiceId);
                    await refreshWorkspace(false);
                  }}
                  onRecordWaDispatch={async (invoice, params) => {
                    await recordWaInvoiceDispatch(invoice, params);
                    await refreshWorkspace(false);
                  }}
                />
              )}

              {activeSection === 'operations' && effectivePermissions.operations !== 'none' && (
                <OperationalFinanceView
                  invoices={invoices}
                  transactions={operationalTx}
                  categories={cashCategories}
                  config={activeConfig}
                  isAdmin={canCrud('operations')}
                  onCreateTransaction={async (payload) => {
                    await createOperationalTransaction(payload);
                    await refreshWorkspace(false);
                  }}
                  onUpdateTransaction={async (existingTx, payload) => {
                    await updateOperationalTransaction(existingTx, payload);
                    await refreshWorkspace(false);
                  }}
                  onDeleteTransaction={async (tx) => {
                    await deleteOperationalTransaction(tx);
                    await refreshWorkspace(false);
                  }}
                  onFetchEvidence={(evidenceId) => getOperationalEvidence(evidenceId)}
                  onCreateCategory={async (name, txType) => {
                    await createCashCategory(name, txType);
                    await refreshWorkspace(false);
                  }}
                  onDeleteCategory={async (catId) => {
                    await deleteCashCategory(catId);
                    await refreshWorkspace(false);
                  }}
                  onSeedOperationalSample={async () => {
                    await seedOperationalSampleData();
                    await refreshWorkspace(false);
                  }}
                />
              )}

              {activeSection === 'inventory' && effectivePermissions.inventory !== 'none' && (
                <InventoryView
                  items={inventoryItems}
                  movements={inventoryMovements}
                  config={activeConfig}
                  isAdmin={canCrud('inventory')}
                  operatorEmail={currentUser.displayName || currentUser.email}
                  onCreateItem={async (payload) => {
                    const id = await createInventoryItem(payload);
                    await refreshWorkspace(false);
                    return id;
                  }}
                  onUpdateItem={async (itemId, payload) => {
                    await updateInventoryItemProfile(itemId, payload);
                    await refreshWorkspace(false);
                  }}
                  onDeleteItem={async (itemId) => {
                    await deleteInventoryItem(itemId);
                    await refreshWorkspace(false);
                  }}
                  onRecordInbound={async (item, payload) => {
                    const moveId = await recordInventoryInbound(item, payload);
                    await refreshWorkspace(false);
                    return moveId;
                  }}
                  onRecordOutbound={async (item, payload) => {
                    const move = await recordInventoryOutbound(item, payload);
                    await refreshWorkspace(false);
                    return move;
                  }}
                  onFetchEvidence={(evidenceId) => getInventoryEvidence(evidenceId)}
                  onSeedSampleInventory={async () => {
                    await seedInventorySampleData();
                    await refreshWorkspace(false);
                  }}
                />
              )}

              {activeSection === 'analytics' && effectivePermissions.analytics !== 'none' && (
                <AnalyticsView
                  customers={customers}
                  invoices={invoices}
                  installations={installations}
                  plans={plans}
                  isAdmin={canCrud('analytics')}
                  onCreateInstallation={async (payload) => {
                    await createInstallationTicket(payload);
                    await refreshWorkspace(false);
                  }}
                  onUpdateInstallationStatus={async (installId, status, notes) => {
                    await updateInstallationStatus(installId, status, notes);
                    await refreshWorkspace(false);
                  }}
                  onCompleteInstallationAndActivate={async (
                    install,
                    plan,
                    pppoeUser,
                    ipAddress,
                    dueDay
                  ) => {
                    await completeInstallationAndActivateCustomer(
                      install,
                      plan,
                      pppoeUser,
                      ipAddress,
                      dueDay
                    );
                    await refreshWorkspace(false);
                  }}
                />
              )}

              {activeSection === 'settings' && effectivePermissions.settings !== 'none' && (
                <SettingsView
                  config={activeConfig}
                  isSuperAdmin={effectiveIsSuperAdmin}
                  canEditSettings={canCrud('settings')}
                  currentUser={currentUser}
                  accessRoles={accessRoles}
                  roleTemplates={roleTemplates}
                  onSaveConfig={async (values) => {
                    const cfgId = activeConfig?.id || 'cfg_default';
                    await saveIntegrationConfig(cfgId, values);
                    await refreshWorkspace(false);
                  }}
                  onSaveAccessRole={async (payload) => {
                    await upsertAccessRole(payload);
                    await refreshWorkspace(false);
                  }}
                  onDeleteAccessRole={async (roleId) => {
                    await deleteAccessRole(roleId);
                    await refreshWorkspace(false);
                  }}
                  onSaveRoleTemplate={async (payload) => {
                    const saved = await upsertRoleTemplate(payload);
                    await refreshWorkspace(false);
                    return saved;
                  }}
                  onDeleteRoleTemplate={async (roleId) => {
                    await deleteRoleTemplate(roleId);
                    await refreshWorkspace(false);
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
