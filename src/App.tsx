import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  onSnapshot,
} from 'firebase/firestore';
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
  Router,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnalyticsView } from './components/AnalyticsView';
import { AuthGate } from './components/AuthGate';
import { BillingView } from './components/BillingView';
import { CustomersView } from './components/CustomersView';
import { InventoryView } from './components/InventoryView';
import { OperationalFinanceView } from './components/OperationalFinanceView';
import { OverviewView } from './components/OverviewView';
import { SettingsView } from './components/SettingsView';
import { auth, db } from './lib/firebase';
import { handleFirestoreError, OperationType } from './lib/firestoreErrors';
import {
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
  ensureDefaultConfig,
  generateMonthlyInvoicesForActiveCustomers,
  getInventoryEvidence,
  getOperationalEvidence,
  markInvoicePaid,
  recordInventoryInbound,
  recordInventoryOutbound,
  recordWaInvoiceDispatch,
  resolveUserWebsiteRole,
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
  { id: 'settings', label: 'Pengaturan Integrasi', icon: Settings },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [actualRole, setActualRole] = useState<WebsiteRole | null>(null);
  const [roleLoading, setRoleLoading] = useState(false);
  const [previewAsUser, setPreviewAsUser] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Firestore synced state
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
  const [loadingData, setLoadingData] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);

  // Live MikroTik polling state
  const [pollingPaused, setPollingPaused] = useState(false);
  const [telemetry, setTelemetry] = useState<MikrotikTelemetrySnapshot | null>(null);
  const [trafficHistory, setTrafficHistory] = useState<TrafficHistoryPoint[]>([]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (!currentUser) {
        setActualRole(null);
        setRoleLoading(false);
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
        setLoadingData(false);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;
    setRoleLoading(true);
    void resolveUserWebsiteRole(user.uid, user.email, user.emailVerified)
      .then((res) => {
        if (cancelled) return;
        setActualRole(res.role);
        setRoleLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setActualRole(null);
        setRoleLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  const configInitRef = useRef<string | null>(null);

  useEffect(() => {
    if (!authReady || !user || roleLoading) return;
    if (!actualRole) {
      setLoadingData(false);
      return;
    }
    setLoadingData(true);

    const unsubPlans = onSnapshot(
      collection(db, 'service_plans'),
      (snap) => {
        setPlans(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServicePlan, 'id'>) })));
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'service_plans');
      }
    );

    const unsubCustomers = onSnapshot(
      collection(db, 'customers'),
      (snap) => {
        setCustomers(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) }))
            .sort((a, b) => a.fullName.localeCompare(b.fullName))
        );
        setLoadingData(false);
      },
      (err) => {
        setAppError(err.message);
        setLoadingData(false);
        handleFirestoreError(err, OperationType.LIST, 'customers');
      }
    );

    const unsubInvoices = onSnapshot(
      collection(db, 'invoices'),
      (snap) => {
        setInvoices(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Invoice, 'id'>) }))
            .sort((a, b) => b.dueDate.localeCompare(a.dueDate))
        );
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'invoices');
      }
    );

    const unsubInstallations = onSnapshot(
      collection(db, 'installations'),
      (snap) => {
        setInstallations(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Installation, 'id'>) }))
        );
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'installations');
      }
    );

    const unsubLogs = onSnapshot(
      collection(db, 'wa_logs'),
      (snap) => {
        setWaLogs(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<WaLog, 'id'>) }))
            .sort((a, b) => {
              const ta = a.createdAt?.toMillis?.() || 0;
              const tb = b.createdAt?.toMillis?.() || 0;
              return tb - ta;
            })
        );
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'wa_logs');
      }
    );

    const unsubConfig = onSnapshot(
      collection(db, 'integration_config'),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<IntegrationConfig, 'id'>),
        }));
        setConfigs(list);
        if (actualRole === 'admin' && list.length === 0 && configInitRef.current !== user.uid) {
          configInitRef.current = user.uid;
          void ensureDefaultConfig(user.uid);
        }
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'integration_config');
      }
    );

    const unsubOperationalTx = onSnapshot(
      collection(db, 'operational_transactions'),
      (snap) => {
        setOperationalTx(
          snap.docs
            .map((d) => ({
              id: d.id,
              ...(d.data() as Omit<OperationalTransaction, 'id'>),
            }))
            .sort((a, b) => b.txDate.localeCompare(a.txDate))
        );
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'operational_transactions');
      }
    );

    const unsubCashCategories = onSnapshot(
      collection(db, 'cash_categories'),
      (snap) => {
        setCashCategories(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<CashCategory, 'id'>) }))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'cash_categories');
      }
    );

    const unsubInventoryItems = onSnapshot(
      collection(db, 'inventory_items'),
      (snap) => {
        setInventoryItems(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryItem, 'id'>) }))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'inventory_items');
      }
    );

    const unsubInventoryMovements = onSnapshot(
      collection(db, 'inventory_movements'),
      (snap) => {
        setInventoryMovements(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryMovement, 'id'>) }))
            .sort((a, b) => {
              const dateCmp = b.movementDate.localeCompare(a.movementDate);
              if (dateCmp !== 0) return dateCmp;
              const ta = a.createdAt?.toMillis?.() || 0;
              const tb = b.createdAt?.toMillis?.() || 0;
              return tb - ta;
            })
        );
      },
      (err) => {
        setAppError(err.message);
        handleFirestoreError(err, OperationType.LIST, 'inventory_movements');
      }
    );

    let unsubAccessRoles: (() => void) | null = null;
    if (actualRole === 'admin') {
      unsubAccessRoles = onSnapshot(
        collection(db, 'access_roles'),
        (snap) => {
          setAccessRoles(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<AccessRole, 'id'>) }))
              .sort((a, b) => a.email.localeCompare(b.email))
          );
        },
        (err) => {
          setAppError(err.message);
          handleFirestoreError(err, OperationType.LIST, 'access_roles');
        }
      );
    } else {
      setAccessRoles([]);
    }

    return () => {
      unsubPlans();
      unsubCustomers();
      unsubInvoices();
      unsubInstallations();
      unsubLogs();
      unsubConfig();
      unsubOperationalTx();
      unsubCashCategories();
      unsubInventoryItems();
      unsubInventoryMovements();
      if (unsubAccessRoles) unsubAccessRoles();
    };
  }, [authReady, user, roleLoading, actualRole]);

  const activeConfig = useMemo(() => {
    if (!user) return null;
    return configs.find((c) => c.ownerId === user.uid) || configs[0] || null;
  }, [configs, user]);

  const pollMikrotikTraffic = useCallback(async () => {
    if (!user) return;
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
      const resp = await fetch('/api/mikrotik/traffic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
  }, [user, plans, customers, activeConfig]);

  useEffect(() => {
    if (!user || !actualRole || pollingPaused) return;
    void pollMikrotikTraffic();
    const timer = setInterval(() => {
      void pollMikrotikTraffic();
    }, 3000);
    return () => clearInterval(timer);
  }, [user, actualRole, pollingPaused, pollMikrotikTraffic]);

  if (!authReady || (user && roleLoading)) {
    return (
      <div className="min-h-screen bg-[#070B12] text-slate-300 flex items-center justify-center text-sm">
        Memuat sesi dan hak akses operator NOC...
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  if (!actualRole) {
    return (
      <div className="min-h-screen bg-[#070B12] text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-[#0F1623] border border-slate-800 rounded-xl p-6 space-y-4">
          <div className="w-11 h-11 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold text-white">
              Akses Website Belum Terdaftar
            </h1>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Akun Google <span className="font-mono text-slate-200">{user.email}</span> belum
              didaftarkan oleh Admin pada sistem 2 Akses Website (Akses Admin atau Akses User).
            </p>
            <p className="text-xs text-slate-500 mt-2 leading-relaxed">
              Hubungi Administrator NetPulse NOC untuk mendaftarkan email Anda di menu Pengaturan
              Integrasi, lalu muat ulang halaman ini.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="w-full py-2.5 px-4 rounded-lg border border-slate-700 hover:border-red-500/50 text-xs font-medium text-slate-200 hover:text-red-300 flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Keluar / Ganti Akun Google</span>
          </button>
        </div>
      </div>
    );
  }

  const effectiveRole: WebsiteRole =
    actualRole === 'admin' && previewAsUser ? 'user' : actualRole;
  const isAdmin = effectiveRole === 'admin';
  const currentNav = NAV_ITEMS.find((item) => item.id === activeSection) || NAV_ITEMS[0];

  async function handleSeedData() {
    if (!user || !isAdmin) return;
    setSeeding(true);
    try {
      await seedInitialIspData(user.uid);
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
          </nav>
        </div>

        <div className="p-4 border-t border-slate-800/90 space-y-3">
          <div className="text-xs space-y-1.5">
            <p className="text-slate-400 truncate">{activeConfig?.ispName || 'NetPulse RT/RW Net'}</p>
            <p className="font-mono text-slate-200 truncate">{user.email}</p>
            <div className="flex items-center gap-1.5 pt-0.5">
              {isAdmin ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-300">
                  <ShieldCheck className="w-3 h-3" />
                  <span>Akses Admin (Full)</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300">
                  <Eye className="w-3 h-3" />
                  <span>Akses User (Lihat & Input)</span>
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
            onClick={() => void signOut(auth)}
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

          <div className="flex items-center gap-3 shrink-0">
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
              onQuickMarkPaid={(invoiceId) => void markInvoicePaid(invoiceId)}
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
                await createCustomer(user.uid, payload);
              }}
              onUpdateCustomer={async (customerId, payload) => {
                await updateCustomerProfile(customerId, payload);
              }}
              onUpdateStatus={async (customerId, status, reason) => {
                await updateCustomerStatus(customerId, status, reason);
              }}
              onDeleteCustomer={async (customerId) => {
                await deleteCustomerRecord(customerId);
              }}
              onCreatePlan={async (payload) => {
                await createServicePlan(user.uid, payload);
              }}
            />
          )}

          {activeSection === 'billing' && (
            <BillingView
              invoices={invoices}
              waLogs={waLogs}
              config={activeConfig}
              isAdmin={isAdmin}
              onGenerateInvoices={(period) =>
                generateMonthlyInvoicesForActiveCustomers(
                  user.uid,
                  customers,
                  invoices,
                  period
                )
              }
              onMarkPaid={(invoiceId) => markInvoicePaid(invoiceId)}
              onRecordWaDispatch={(invoice, params) =>
                recordWaInvoiceDispatch(user.uid, invoice, params)
              }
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
                await createOperationalTransaction(user.uid, payload);
              }}
              onUpdateTransaction={async (existingTx, payload) => {
                await updateOperationalTransaction(user.uid, existingTx, payload);
              }}
              onDeleteTransaction={async (tx) => {
                await deleteOperationalTransaction(tx);
              }}
              onFetchEvidence={(evidenceId) => getOperationalEvidence(evidenceId)}
              onCreateCategory={async (name, txType) => {
                await createCashCategory(user.uid, name, txType);
              }}
              onDeleteCategory={async (catId) => {
                await deleteCashCategory(catId);
              }}
              onSeedOperationalSample={async () => {
                await seedOperationalSampleData(user.uid);
              }}
            />
          )}

          {activeSection === 'inventory' && (
            <InventoryView
              items={inventoryItems}
              movements={inventoryMovements}
              config={activeConfig}
              isAdmin={isAdmin}
              operatorEmail={user.email || ''}
              onCreateItem={(payload) => createInventoryItem(user.uid, payload)}
              onUpdateItem={(itemId, payload) => updateInventoryItemProfile(itemId, payload)}
              onDeleteItem={(itemId) => deleteInventoryItem(itemId)}
              onRecordInbound={(item, payload) =>
                recordInventoryInbound(user.uid, item, payload)
              }
              onRecordOutbound={(item, payload) =>
                recordInventoryOutbound(user.uid, item, inventoryMovements, payload)
              }
              onFetchEvidence={(evidenceId) => getInventoryEvidence(evidenceId)}
              onSeedSampleInventory={() => seedInventorySampleData(user.uid)}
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
                await createInstallationTicket(user.uid, payload);
              }}
              onUpdateInstallationStatus={async (installId, status, notes) => {
                await updateInstallationStatus(installId, status, notes);
              }}
              onCompleteInstallationAndActivate={async (
                install,
                plan,
                pppoeUser,
                ipAddress,
                dueDay
              ) => {
                await completeInstallationAndActivateCustomer(
                  user.uid,
                  install,
                  plan,
                  pppoeUser,
                  ipAddress,
                  dueDay
                );
              }}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              config={activeConfig}
              isAdmin={isAdmin}
              currentUserEmail={user.email || ''}
              accessRoles={accessRoles}
              onSaveConfig={async (values) => {
                const cfgId =
                  activeConfig?.id ||
                  `cfg_${user.uid}`.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128);
                await saveIntegrationConfig(user.uid, cfgId, values);
              }}
              onSaveAccessRole={async (payload) => {
                await upsertAccessRole(user.uid, payload);
              }}
              onDeleteAccessRole={async (roleId) => {
                await deleteAccessRole(roleId);
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}
