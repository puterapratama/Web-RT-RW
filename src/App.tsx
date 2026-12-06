import {
  Activity,
  BarChart3,
  CreditCard,
  Eye,
  LogOut,
  Menu,
  Package,
  Pause,
  Play,
  Receipt,
  RefreshCw,
  Router,
  Settings,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnalyticsView } from './components/AnalyticsView';
import { AuthGate } from './components/AuthGate';
import { BillingView } from './components/BillingView';
import { CustomersView } from './components/CustomersView';
import { InventoryView } from './components/InventoryView';
import { OperationalFinanceView } from './components/OperationalFinanceView';
import { OverviewView } from './components/OverviewView';
import { SettingsView } from './components/SettingsView';
import {
  authFetch,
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
  deleteOperationalTransaction,
  fetchMembers,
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
  updateCustomerProfile,
  updateCustomerStatus,
  updateInstallationStatus,
  updateInventoryItemProfile,
  updateOperationalTransaction,
  upsertAccessRole,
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
  MikrotikTelemetrySnapshot,
  NavSection,
  OperationalTransaction,
  ServicePlan,
  TrafficHistoryPoint,
  WaLog,
  WebsiteRole,
} from './lib/ispTypes';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Ringkasan NOC', icon: Activity },
  { id: 'customers', label: 'Pelanggan & MikroTik', icon: Users },
  { id: 'billing', label: 'Keuangan & Invoice WA', icon: CreditCard },
  { id: 'operations', label: 'Keuangan Operasional', icon: Receipt },
  { id: 'inventory', label: 'Inventory & Stok', icon: Package },
  { id: 'analytics', label: 'Analitik & Pemasangan', icon: BarChart3 },
  { id: 'settings', label: 'Akses Anggota & Integrasi', icon: Settings },
];

export default function App() {
  const [currentUser, setCurrentUser] = useState<AccessRole | null>(null);
  const [previewAsUser, setPreviewAsUser] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);

  // Live MikroTik polling state
  const [pollingPaused, setPollingPaused] = useState(false);
  const [telemetry, setTelemetry] = useState<MikrotikTelemetrySnapshot | null>(null);
  const [trafficHistory, setTrafficHistory] = useState<TrafficHistoryPoint[]>([]);

  const actualRole: WebsiteRole | null = currentUser ? currentUser.role : null;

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

        if (currentUser.role === 'admin') {
          const members = await fetchMembers();
          setAccessRoles(members);
        } else {
          setAccessRoles([]);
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
    if (!currentUser) return;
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
  }, [currentUser, plans, customers, activeConfig]);

  useEffect(() => {
    if (!currentUser || pollingPaused) return;
    void pollMikrotikTraffic();
    const timer = setInterval(() => {
      void pollMikrotikTraffic();
    }, 3000);
    return () => clearInterval(timer);
  }, [currentUser, pollingPaused, pollMikrotikTraffic]);

  async function handleLogout() {
    await logoutSession();
    setCurrentUser(null);
    setPreviewAsUser(false);
    setAccessRoles([]);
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

  if (!currentUser || !actualRole) {
    return (
      <AuthGate
        onAuthenticated={(member) => {
          setCurrentUser(member);
          setPreviewAsUser(false);
          setActiveSection('overview');
        }}
      />
    );
  }

  const effectiveRole: WebsiteRole =
    actualRole === 'admin' && previewAsUser ? 'user' : actualRole;
  const isAdmin = effectiveRole === 'admin';
  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection) || NAV_ITEMS[0];

  async function handleSeedData() {
    if (!currentUser || !isAdmin) return;
    setSeeding(true);
    try {
      await seedInitialIspData();
      await refreshWorkspace(false);
    } finally {
      setSeeding(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#070B12] text-slate-100 flex">
      {/* Desktop & Mobile Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-[#0B111C] border-r border-slate-800/90 flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="h-16 px-5 border-b border-slate-800/90 flex items-center justify-between">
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

          <nav className="p-3 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveSection(item.id);
                    setMobileMenuOpen(false);
                  }}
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

            {actualRole === 'admin' && (
              <button
                type="button"
                onClick={() => {
                  setPreviewAsUser(false);
                  setActiveSection('settings');
                  setMobileMenuOpen(false);
                }}
                className="w-full mt-2 px-3.5 py-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-xs font-semibold text-cyan-300 flex items-center gap-2.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>Tambah Anggota (Admin)</span>
              </button>
            )}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-800/90 space-y-3">
          <div className="text-xs space-y-1.5">
            <p className="text-slate-400 truncate">{activeConfig?.ispName || 'NetPulse RT/RW Net'}</p>
            <p className="font-semibold text-white truncate">{currentUser.displayName}</p>
            <p className="font-mono text-slate-400 truncate text-[11px]">{currentUser.email}</p>
            <div className="flex items-center gap-1.5 pt-0.5">
              {isAdmin ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-300">
                  <ShieldCheck className="w-3 h-3" />
                  <span>Akses Admin (Full)</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300">
                  <Eye className="w-3 h-3" />
                  <span>Akses User (Lihat &amp; Input)</span>
                </span>
              )}
            </div>
          </div>

          {actualRole === 'admin' && (
            <div className="rounded-lg border border-slate-800 bg-[#070B12] p-1 flex items-center gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setPreviewAsUser(false)}
                className={`flex-1 py-1.5 px-2 rounded-md font-medium transition-colors cursor-pointer ${
                  !previewAsUser
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Mode Admin
              </button>
              <button
                type="button"
                onClick={() => setPreviewAsUser(true)}
                className={`flex-1 py-1.5 px-2 rounded-md font-medium transition-colors cursor-pointer ${
                  previewAsUser
                    ? 'bg-amber-500/15 text-amber-300 border border-amber-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Mode User
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full py-2 px-3 rounded-lg border border-slate-800 hover:border-red-500/50 text-xs text-slate-300 hover:text-red-300 flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar Sesi</span>
          </button>
        </div>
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
                {currentNav.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void refreshWorkspace(false)}
              title="Sinkronkan Data Terbaru"
              className="p-2 rounded-lg border border-slate-800 hover:border-cyan-500/50 text-slate-300 hover:text-cyan-300 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <div className="hidden md:flex items-center gap-2 text-xs font-mono text-slate-300 px-3 py-1.5 rounded-lg bg-[#070B12] border border-slate-800">
              <span
                className={`w-2 h-2 rounded-full ${
                  pollingPaused
                    ? 'bg-slate-500'
                    : telemetry?.mode === 'live'
                    ? 'bg-emerald-400'
                    : 'bg-cyan-400'
                }`}
              />
              <span>
                {pollingPaused
                  ? 'Polling Dijeda'
                  : telemetry?.mode === 'live'
                  ? 'MikroTik Live'
                  : 'Simulator Traffic'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setPollingPaused((p) => !p)}
              className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-cyan-500/60 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {pollingPaused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Lanjutkan</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-slate-400" />
                  <span>Jeda Traffic</span>
                </>
              )}
            </button>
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

          {activeSection === 'overview' && (
            <OverviewView
              customers={customers}
              invoices={invoices}
              installations={installations}
              telemetry={telemetry}
              trafficHistory={trafficHistory}
              loadingData={loadingData}
              seeding={seeding}
              isAdmin={isAdmin}
              onSeedData={handleSeedData}
              onNavigate={setActiveSection}
              onQuickMarkPaid={async (invoiceId) => {
                await markInvoicePaid(invoiceId);
                await refreshWorkspace(false);
              }}
            />
          )}

          {activeSection === 'customers' && (
            <CustomersView
              customers={customers}
              plans={plans}
              config={activeConfig}
              telemetry={telemetry}
              isAdmin={isAdmin}
              onCreateCustomer={async (payload) => {
                await createCustomer(payload);
                await refreshWorkspace(false);
              }}
              onUpdateCustomer={async (customerId, payload) => {
                await updateCustomerProfile(customerId, payload);
                await refreshWorkspace(false);
              }}
              onUpdateStatus={async (customerId, status, reason) => {
                await updateCustomerStatus(customerId, status, reason);
                await refreshWorkspace(false);
              }}
              onDeleteCustomer={async (customerId) => {
                await deleteCustomerRecord(customerId);
                await refreshWorkspace(false);
              }}
              onCreatePlan={async (payload) => {
                await createServicePlan(payload);
                await refreshWorkspace(false);
              }}
            />
          )}

          {activeSection === 'billing' && (
            <BillingView
              invoices={invoices}
              waLogs={waLogs}
              config={activeConfig}
              isAdmin={isAdmin}
              onGenerateInvoices={async (period) => {
                const count = await generateMonthlyInvoicesForActiveCustomers(period);
                await refreshWorkspace(false);
                return count;
              }}
              onMarkPaid={async (invoiceId) => {
                await markInvoicePaid(invoiceId);
                await refreshWorkspace(false);
              }}
              onRecordWaDispatch={async (invoice, params) => {
                await recordWaInvoiceDispatch(invoice, params);
                await refreshWorkspace(false);
              }}
            />
          )}

          {activeSection === 'operations' && (
            <OperationalFinanceView
              invoices={invoices}
              transactions={operationalTx}
              categories={cashCategories}
              config={activeConfig}
              isAdmin={isAdmin}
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

          {activeSection === 'inventory' && (
            <InventoryView
              items={inventoryItems}
              movements={inventoryMovements}
              config={activeConfig}
              isAdmin={isAdmin}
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

          {activeSection === 'analytics' && (
            <AnalyticsView
              customers={customers}
              invoices={invoices}
              installations={installations}
              plans={plans}
              isAdmin={isAdmin}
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

          {activeSection === 'settings' && (
            <SettingsView
              config={activeConfig}
              isAdmin={isAdmin}
              currentUserEmail={currentUser.email}
              accessRoles={accessRoles}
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
            />
          )}
        </main>
      </div>
    </div>
  );
}
