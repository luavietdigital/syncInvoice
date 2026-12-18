import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertTriangle,
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  BookOpen,
  Building2,
  FileSpreadsheet,
  HardDrive,
  LayoutDashboard,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { CompaniesView } from './components/CompaniesView';
import { CompanyModal } from './components/CompanyModal';
import { DesktopUpdateModal } from './components/DesktopUpdateModal';
import { InvoiceDetailDrawer } from './components/InvoiceDetailDrawer';
import { InvoiceTableView } from './components/InvoiceTableView';
import { LocalDataModal } from './components/LocalDataModal';
import { OverviewView, ReportsView } from './components/OverviewAndReportsView';
import { PromoBannerAdminView } from './components/PromoBannerAdminView';
import { PromoBannerBar } from './components/PromoBannerBar';
import { SyncCenterView, type GdtSessionState } from './components/SyncCenterView';
import {
  getDesktopBridge,
  isDesktopLocalMode,
  LOCAL_ACCOUNTANT_UID,
} from './desktopMode';
import {
  auth,
  createCompany,
  ensureUserProfile,
  fetchAllInvoices,
  fetchCompanyInvoices,
  loadCachedPromoBanners,
  signInWithGoogle,
  signOutUser,
  subscribeActiveDesktopReleases,
  subscribeActivePromoBanners,
  subscribeAllDesktopReleases,
  subscribeAllPromoBanners,
  subscribeCompanies,
  subscribeSyncLogs,
  updateCompany,
  type CompanyInput,
} from './firebase';
import {
  ADMIN_EMAIL,
  compareSemver,
  type AccountingStatus,
  type ActiveNavSection,
  type Company,
  type DesktopRelease,
  type Invoice,
  type PromoBanner,
  type SyncLog,
} from './types';
import { seedAccountingFirmDemoData } from './utils/sampleData';

const SECTION_TITLES: Record<ActiveNavSection, string> = {
  overview: 'Tổng quan đa doanh nghiệp',
  companies: 'Danh mục công ty khách hàng',
  purchase: 'Hóa đơn đầu vào (Mua vào)',
  sales: 'Hóa đơn đầu ra (Bán ra)',
  sync_center: 'Đồng bộ & Nhập file hóa đơn',
  risk_audit: 'Cảnh báo rủi ro & Kiểm soát',
  reports: 'Xuất bảng kê GTGT & MISA',
  promo_admin: 'Quản trị Banner & Cập nhật',
};

export default function App() {
  const desktopMode = isDesktopLocalMode();
  const desktopBridge = getDesktopBridge();
  const currentAppVersion = desktopBridge?.appVersion || '1.0.0';
  const [authReady, setAuthReady] = useState(desktopMode);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  // Core data state (Firestore in Web Mode, 100% local PC database in Desktop Mode)
  const [companies, setCompanies] = useState<Company[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [invoicesTruncated, setInvoicesTruncated] = useState(false);
  const [syncLogs, setSyncLogs] = useState<SyncLog[]>([]);
  const [promoBanners, setPromoBanners] = useState<PromoBanner[]>(() => loadCachedPromoBanners());
  const [adminPromoBanners, setAdminPromoBanners] = useState<PromoBanner[]>([]);
  const [adminPromoLoading, setAdminPromoLoading] = useState(false);
  const [adminDesktopReleases, setAdminDesktopReleases] = useState<DesktopRelease[]>([]);
  const [adminReleasesLoading, setAdminReleasesLoading] = useState(false);
  const [latestDesktopRelease, setLatestDesktopRelease] = useState<DesktopRelease | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const autoPromptedVersionRef = useRef<string | null>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);

  // Workspace navigation & selection
  const [activeSection, setActiveSection] = useState<ActiveNavSection>('overview');
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('ALL');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Modals & Drawers
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [localDataModalOpen, setLocalDataModalOpen] = useState(false);
  const [archiveModalCompanyId, setArchiveModalCompanyId] = useState<string | undefined>(undefined);
  const [gdtSession, setGdtSession] = useState<GdtSessionState | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  function openArchiveModal(companyId?: string) {
    setArchiveModalCompanyId(companyId && companyId !== 'ALL' ? companyId : undefined);
    setLocalDataModalOpen(true);
  }

  function notify(message: string) {
    setToast(message);
  }

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Auth Readiness Gate (skipped in Desktop 100% Local Mode — no login required for accountants)
  useEffect(() => {
    if (desktopMode) {
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
        } catch (err) {
          setFirestoreError(err instanceof Error ? err.message : 'Không thể tải hồ sơ người dùng.');
        }
      } else {
        setCompanies([]);
        setInvoices([]);
        setSyncLogs([]);
        setGdtSession(null);
        setDataLoading(false);
      }
    });
    return unsub;
  }, [desktopMode]);

  // Live Subscriptions (companies & logs) + Paginated Multi-Company Invoices Loader
  const uid = desktopMode ? LOCAL_ACCOUNTANT_UID : user?.uid;
  const isAdminUser =
    !desktopMode && Boolean(user?.email && user.email.toLowerCase() === ADMIN_EMAIL);

  const reloadAllInvoices = useCallback(async (targetUid: string) => {
    try {
      const res = await fetchAllInvoices(targetUid);
      setInvoices(res.invoices);
      setInvoicesTruncated(res.truncated);
    } catch (err) {
      setFirestoreError(err instanceof Error ? err.message : 'Không thể tải danh sách hóa đơn.');
    }
  }, []);

  const reloadCompanyInvoices = useCallback(
    async (companyId: string) => {
      if (!uid || !companyId || companyId === 'ALL') return;
      try {
        const companyList = await fetchCompanyInvoices(uid, companyId);
        setInvoices((prev) => {
          const others = prev.filter((inv) => inv.companyId !== companyId);
          return [...companyList, ...others].sort((a, b) => {
            const dateCmp = b.issueDate.localeCompare(a.issueDate);
            if (dateCmp !== 0) return dateCmp;
            return b.invoiceNumber.localeCompare(a.invoiceNumber);
          });
        });
      } catch (err) {
        setFirestoreError(
          err instanceof Error ? err.message : 'Không thể làm mới hóa đơn của doanh nghiệp.'
        );
      }
    },
    [uid]
  );

  useEffect(() => {
    if (!authReady || !uid) return;
    setDataLoading(true);
    setFirestoreError(null);

    let cancelled = false;
    let loadedCompanies = false;
    let loadedInvoices = false;
    const checkDone = () => {
      if (!cancelled && loadedCompanies && loadedInvoices) setDataLoading(false);
    };

    const unsubCompanies = subscribeCompanies(
      uid,
      (list) => {
        setCompanies(list);
        loadedCompanies = true;
        checkDone();
      },
      (err) => {
        setFirestoreError(err.message);
        setDataLoading(false);
      }
    );

    const unsubLogs = subscribeSyncLogs(
      uid,
      (list) => setSyncLogs(list),
      (err) => setFirestoreError(err.message)
    );

    void fetchAllInvoices(uid)
      .then((res) => {
        if (cancelled) return;
        setInvoices(res.invoices);
        setInvoicesTruncated(res.truncated);
        loadedInvoices = true;
        checkDone();
      })
      .catch((err) => {
        if (cancelled) return;
        setFirestoreError(err instanceof Error ? err.message : 'Không thể tải danh sách hóa đơn.');
        setDataLoading(false);
      });

    return () => {
      cancelled = true;
      unsubCompanies();
      unsubLogs();
    };
  }, [authReady, uid]);

  // Live subscription to active remote-managed Promo Banners
  useEffect(() => {
    if (!authReady || !uid) return;
    const unsub = subscribeActivePromoBanners((list) => {
      setPromoBanners(list);
    });
    return unsub;
  }, [authReady, uid]);

  // Live subscription to active Desktop release announcements (Desktop Mode only)
  useEffect(() => {
    if (!desktopMode || !authReady) return;
    const unsub = subscribeActiveDesktopReleases((list) => {
      const top = list[0] || null;
      if (top && compareSemver(top.version, currentAppVersion) > 0) {
        setLatestDesktopRelease(top);
        if (autoPromptedVersionRef.current !== top.version) {
          autoPromptedVersionRef.current = top.version;
          setUpdateModalOpen(true);
        }
      } else {
        setLatestDesktopRelease(null);
      }
    });
    return unsub;
  }, [desktopMode, authReady, currentAppVersion]);

  // Admin-only full Promo Banners & Desktop Releases subscription when viewing Admin view
  useEffect(() => {
    if (!authReady || !uid || !isAdminUser || activeSection !== 'promo_admin') return;
    setAdminPromoLoading(true);
    setAdminReleasesLoading(true);
    const unsubBanners = subscribeAllPromoBanners(
      (list) => {
        setAdminPromoBanners(list);
        setAdminPromoLoading(false);
      },
      (err) => {
        setFirestoreError(err.message);
        setAdminPromoLoading(false);
      }
    );
    const unsubReleases = subscribeAllDesktopReleases(
      (list) => {
        setAdminDesktopReleases(list);
        setAdminReleasesLoading(false);
      },
      (err) => {
        setFirestoreError(err.message);
        setAdminReleasesLoading(false);
      }
    );
    return () => {
      unsubBanners();
      unsubReleases();
    };
  }, [authReady, uid, isAdminUser, activeSection]);

  // If the global firm-wide fetch hit the 5,000-invoice cap, ensure switching to a specific company loads 100% of that company's invoices
  useEffect(() => {
    if (uid && invoicesTruncated && selectedCompanyId !== 'ALL') {
      void reloadCompanyInvoices(selectedCompanyId);
    }
  }, [uid, invoicesTruncated, selectedCompanyId, reloadCompanyInvoices]);

  // Keep selectedCompanyId valid if a company gets deleted
  useEffect(() => {
    if (
      selectedCompanyId !== 'ALL' &&
      companies.length > 0 &&
      !companies.some((c) => c.id === selectedCompanyId)
    ) {
      setSelectedCompanyId('ALL');
    }
  }, [companies, selectedCompanyId]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === selectedCompanyId) || null,
    [companies, selectedCompanyId]
  );

  const selectedInvoice = useMemo(
    () => invoices.find((i) => i.id === selectedInvoiceId) || null,
    [invoices, selectedInvoiceId]
  );

  const navCounts = useMemo(() => {
    const scoped =
      selectedCompanyId === 'ALL'
        ? invoices
        : invoices.filter((i) => i.companyId === selectedCompanyId);
    return {
      companies: companies.length,
      purchase: scoped.filter((i) => i.direction === 'purchase').length,
      sales: scoped.filter((i) => i.direction === 'sales').length,
      risks: scoped.filter((i) => i.riskFlags.length > 0 || i.invoiceStatus !== 'new').length,
    };
  }, [companies.length, invoices, selectedCompanyId]);

  async function handleGoogleLogin() {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Không thể đăng nhập bằng Google. Vui lòng thử lại.'
      );
    } finally {
      setSigningIn(false);
    }
  }

  async function handleSaveCompany(
    data: CompanyInput,
    editingId?: string,
    preGeneratedId?: string
  ) {
    if (!uid) return;
    if (editingId) {
      const { lastSyncAt: _ignored, ...updateData } = data;
      await updateCompany(editingId, updateData);
      notify(`Đã cập nhật thông tin ${data.shortName}.`);
    } else {
      await createCompany(uid, data, preGeneratedId);
      notify(`Đã thêm doanh nghiệp ${data.shortName} (${data.taxCode}).`);
    }
  }

  async function handleSeedDemo() {
    if (!uid) return;
    setSeeding(true);
    try {
      const res = await seedAccountingFirmDemoData(uid);
      await reloadAllInvoices(uid);
      notify(
        `Đã khởi tạo ${res.companiesCreated} doanh nghiệp khách hàng và ${res.invoicesCreated} hóa đơn mẫu.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Không thể tạo dữ liệu mẫu.');
    } finally {
      setSeeding(false);
    }
  }

  function handleInvoiceUpdated(updated: Invoice) {
    setInvoices((prev) => prev.map((inv) => (inv.id === updated.id ? updated : inv)));
  }

  function handleInvoiceDeleted(invoiceId: string) {
    setInvoices((prev) => prev.filter((inv) => inv.id !== invoiceId));
  }

  function handleInvoicesBulkUpdated(ids: string[], newStatus: AccountingStatus) {
    const idSet = new Set(ids);
    setInvoices((prev) =>
      prev.map((inv) => (idSet.has(inv.id) ? { ...inv, accountingStatus: newStatus } : inv))
    );
  }

  function handleInvoicesBulkDeleted(ids: string[]) {
    const idSet = new Set(ids);
    setInvoices((prev) => prev.filter((inv) => !idSet.has(inv.id)));
  }

  function handleSyncedDataCleared(companyId?: string) {
    if (companyId) {
      setInvoices((prev) => prev.filter((inv) => inv.companyId !== companyId));
    } else {
      setInvoices([]);
      setInvoicesTruncated(false);
    }
    setSelectedInvoiceId(null);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
          Đang khởi tạo không gian làm việc...
        </div>
      </div>
    );
  }

  // Unauthenticated Sign-In Screen (Web Mode only; Desktop Mode enters directly)
  if (!desktopMode && !user) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between p-6">
        <header className="max-w-5xl w-full mx-auto flex items-center justify-between py-2">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/luaviet_logo4_157f0a9a.jpeg"
              alt="Logo SyncInvoice"
              className="w-9 h-9 rounded-lg object-cover shrink-0 border border-slate-200"
            />
            <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              SyncInvoice
            </span>
          </div>
          <span className="text-xs text-slate-500">
            Đồng bộ &amp; quản lý hóa đơn đa doanh nghiệp
          </span>
        </header>

        <main className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 items-center py-10">
          <div className="lg:col-span-7 space-y-5">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-tight [text-wrap:balance]">
              Quản lý &amp; đồng bộ hóa đơn điện tử tập trung cho kế toán dịch vụ
            </h1>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
              Theo dõi hóa đơn đầu vào, đầu ra cho nhiều doanh nghiệp khách hàng cùng lúc. Hỗ trợ kết nối Cổng Tổng cục Thuế, nhập hàng loạt file XML/ZIP/Excel HĐĐT, kiểm tra MST rủi ro và xuất bảng kê 01/GTGT hoặc mẫu nhập liệu MISA.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-4 border-t border-slate-200 text-xs text-slate-600">
              <div>
                <div className="font-semibold text-slate-900 mb-1">Đa doanh nghiệp</div>
                Chuyển đổi nhanh từng MST khách hàng, phân công kế toán và kỳ kê khai Tháng/Quý.
              </div>
              <div>
                <div className="font-semibold text-slate-900 mb-1">Kiểm soát rủi ro</div>
                Tự động cảnh báo hóa đơn hủy, điều chỉnh, sai lệch tiền hàng và tra cứu MST đối tác.
              </div>
              <div>
                <div className="font-semibold text-slate-900 mb-1">Xuất bảng kê chuẩn</div>
                Tải Excel bảng kê 01-1/GTGT, 01-2/GTGT, mẫu định khoản MISA và XML chuẩn HĐĐT.
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-8">
            <div className="flex items-center gap-2.5 text-[#0F766E] mb-4">
              <ShieldCheck className="w-5 h-5" />
              <span className="text-sm font-semibold text-slate-900">
                Đăng nhập tài khoản kế toán
              </span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed mb-6">
              Dữ liệu doanh nghiệp, hóa đơn và nhật ký đồng bộ được lưu trữ bảo mật và cô lập riêng theo tài khoản của bạn trên hệ thống đám mây.
            </p>

            {authError && (
              <div className="mb-4 px-3.5 py-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={signingIn}
              className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors disabled:opacity-60"
            >
              {signingIn && <Loader2 className="w-4 h-4 animate-spin" />}
              Đăng nhập bằng tài khoản Google
            </button>
          </div>
        </main>

        <footer className="max-w-5xl w-full mx-auto py-3 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between">
          <span>SyncInvoice — Phần mềm kế toán dịch vụ đa doanh nghiệp</span>
          <span>Theo quy định về hóa đơn điện tử, chứng từ điện tử của Chính phủ và Bộ Tài chính</span>
        </footer>
      </div>
    );
  }

  const navItems: Array<{
    id: ActiveNavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
    dangerCount?: boolean;
  }> = [
    { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard },
    { id: 'companies', label: 'Danh sách công ty', icon: Building2, count: navCounts.companies },
    { id: 'purchase', label: 'Hóa đơn mua vào', icon: ArrowDownLeft, count: navCounts.purchase },
    { id: 'sales', label: 'Hóa đơn bán ra', icon: ArrowUpRight, count: navCounts.sales },
    { id: 'sync_center', label: 'Đồng bộ & Nhập file', icon: RefreshCw },
    {
      id: 'risk_audit',
      label: 'Cảnh báo rủi ro',
      icon: AlertTriangle,
      count: navCounts.risks,
      dangerCount: navCounts.risks > 0,
    },
    { id: 'reports', label: 'Bảng kê & Xuất MISA', icon: FileSpreadsheet },
    ...(isAdminUser
      ? [
          {
            id: 'promo_admin' as ActiveNavSection,
            label: 'Banner & Cập nhật',
            icon: Megaphone,
          },
        ]
      : []),
  ];

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0F172A] text-slate-200">
      {/* Brand Header */}
      <div className="h-16 px-4 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/assets/aistudio/luaviet_logo4_157f0a9a.jpeg"
            alt="Logo SyncInvoice"
            className="w-9 h-9 rounded-lg object-cover shrink-0 ring-1 ring-slate-700/80"
          />
          <span className="text-[17px] font-bold tracking-tight text-white whitespace-nowrap leading-none">
            SyncInvoice
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-slate-400 hover:text-white"
          aria-label="Đóng menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Multi-Company Switcher */}
      <div className="px-4 py-4 border-b border-slate-800">
        <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
          Phạm vi doanh nghiệp
        </label>
        <select
          value={selectedCompanyId}
          onChange={(e) => setSelectedCompanyId(e.target.value)}
          className="w-full px-2.5 py-2 text-xs font-medium bg-[#1E293B] text-white border border-slate-700 rounded-lg focus:outline-none focus:border-[#14B8A6]"
        >
          <option value="ALL">Tất cả doanh nghiệp ({companies.length})</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.taxCode} · {c.shortName}
            </option>
          ))}
        </select>
      </div>

      {/* Main Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0F766E] text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.count !== undefined && (
                <span
                  className={`font-mono text-[11px] shrink-0 ${
                    active
                      ? 'text-teal-100'
                      : item.dangerCount
                      ? 'text-red-400 font-semibold'
                      : 'text-slate-400'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Support Contact & Account Footer */}
      <div className="h-[76px] px-3.5 border-t border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText('0337339577').catch(() => {});
            notify('Đã sao chép số Zalo hỗ trợ: 0337.339.577');
          }}
          title="Nhấp để sao chép số Zalo hỗ trợ"
          className="flex-1 min-w-0 text-left px-2.5 py-2 rounded-lg bg-slate-800/90 border border-teal-500/45 hover:border-teal-400 transition-colors"
        >
          <div className="text-[11px] font-medium text-slate-300 leading-tight truncate">
            Liên hệ hỗ trợ
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[13px] font-bold text-[#2DD4BF] font-mono tracking-tight whitespace-nowrap">
            <Phone className="w-3.5 h-3.5 shrink-0" />
            <span>Zalo: 0337.339.577</span>
          </div>
        </button>
        {desktopMode ? (
          <button
            type="button"
            onClick={() => openArchiveModal(selectedCompanyId)}
            title="Kho tệp hóa đơn & Dữ liệu trên máy tính"
            className="p-2 text-teal-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors shrink-0"
          >
            <HardDrive className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void signOutUser()}
            title="Đăng xuất"
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:w-56 xl:w-64 shrink-0 fixed inset-y-0 left-0 z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-56 xl:pl-64 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on Left, 1-2 Actions on Right */}
        <header className="sticky top-0 z-20 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
              aria-label="Mở menu điều hướng"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 truncate max-w-[180px] sm:max-w-[260px]">
                {activeCompany
                  ? `${activeCompany.taxCode} · ${activeCompany.shortName}`
                  : 'Tất cả doanh nghiệp'}
              </span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate">
                {SECTION_TITLES[activeSection]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {desktopMode && latestDesktopRelease && (
              <button
                type="button"
                onClick={() => setUpdateModalOpen(true)}
                title={`Đã có bản cập nhật mới v${latestDesktopRelease.version}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                Cập nhật v{latestDesktopRelease.version}
              </button>
            )}
            <button
              type="button"
              onClick={() => openArchiveModal(selectedCompanyId)}
              title="Mở kho tệp hóa đơn đã sắp xếp theo MST - Tên công ty"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F766E] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {desktopMode ? (
                <HardDrive className="w-3.5 h-3.5" />
              ) : (
                <Archive className="w-3.5 h-3.5" />
              )}
              {desktopMode ? 'Kho tệp & Dữ liệu' : 'Kho tệp HĐ'}
            </button>
            <a
              href="/Huong_Dan_Su_Dung_SyncInvoice.docx"
              download="Huong_Dan_Su_Dung_SyncInvoice.docx"
              title="Tải tài liệu Hướng dẫn sử dụng (.docx)"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-[#0F766E] bg-white hover:bg-teal-50/60 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Hướng dẫn (.docx)</span>
            </a>
            <button
              type="button"
              onClick={() => {
                setEditingCompany(null);
                setCompanyModalOpen(true);
              }}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm công ty
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('sync_center')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Đồng bộ hóa đơn
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-3 sm:p-4 xl:p-6 max-w-[1440px] w-full mx-auto">
          {firestoreError && (
            <div className="mb-5 px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between gap-4">
              <span className="break-all">Lỗi đồng bộ dữ liệu: {firestoreError}</span>
              <button
                type="button"
                onClick={() => setFirestoreError(null)}
                className="text-red-700 font-medium whitespace-nowrap"
              >
                Đóng
              </button>
            </div>
          )}

          {activeSection === 'overview' && (
            <OverviewView
              companies={companies}
              invoices={invoices}
              selectedCompanyId={selectedCompanyId}
              loading={dataLoading}
              seeding={seeding}
              onSeedDemoData={handleSeedDemo}
              onAddCompany={() => {
                setEditingCompany(null);
                setCompanyModalOpen(true);
              }}
              onSelectCompanyAndOpenInvoices={(companyId) => {
                setSelectedCompanyId(companyId);
                setActiveSection('purchase');
              }}
              onNavigate={(section) => setActiveSection(section)}
            />
          )}

          {activeSection === 'companies' && uid && (
            <CompaniesView
              uid={uid}
              companies={companies}
              invoices={invoices}
              loading={dataLoading}
              onAddCompany={() => {
                setEditingCompany(null);
                setCompanyModalOpen(true);
              }}
              onEditCompany={(co) => {
                setEditingCompany(co);
                setCompanyModalOpen(true);
              }}
              onOpenCompanyWorkspace={(companyId) => {
                setSelectedCompanyId(companyId);
                setActiveSection('purchase');
              }}
              onOpenCompanyArchive={(companyId) => openArchiveModal(companyId)}
              onSyncCompany={(companyId) => {
                setSelectedCompanyId(companyId);
                setActiveSection('sync_center');
              }}
              onCompanyDeleted={(companyId, deletedSyncedData) => {
                if (gdtSession?.companyId === companyId) {
                  setGdtSession(null);
                }
                if (deletedSyncedData) {
                  handleSyncedDataCleared(companyId);
                }
              }}
              onNotify={notify}
            />
          )}

          {(activeSection === 'purchase' ||
            activeSection === 'sales' ||
            activeSection === 'risk_audit') && (
            <InvoiceTableView
              mode={activeSection}
              invoices={invoices}
              companies={companies}
              selectedCompanyId={selectedCompanyId}
              loading={dataLoading}
              onSelectInvoice={(inv) => setSelectedInvoiceId(inv.id)}
              onNavigateToSync={() => setActiveSection('sync_center')}
              onNotify={notify}
              onInvoicesBulkUpdated={handleInvoicesBulkUpdated}
              onInvoicesBulkDeleted={handleInvoicesBulkDeleted}
            />
          )}

          {activeSection === 'sync_center' && uid && (
            <SyncCenterView
              uid={uid}
              companies={companies}
              invoices={invoices}
              syncLogs={syncLogs}
              initialCompanyId={selectedCompanyId}
              gdtSession={gdtSession}
              onGdtSessionChange={setGdtSession}
              onAddCompany={() => {
                setEditingCompany(null);
                setCompanyModalOpen(true);
              }}
              onNotify={notify}
              onCompanyInvoicesSynced={reloadCompanyInvoices}
              onSyncedDataCleared={handleSyncedDataCleared}
              onOpenCompanyArchive={(companyId) => openArchiveModal(companyId)}
            />
          )}

          {activeSection === 'reports' && (
            <ReportsView
              companies={companies}
              invoices={invoices}
              selectedCompanyId={selectedCompanyId}
              onNotify={notify}
            />
          )}

          {activeSection === 'promo_admin' && uid && isAdminUser && (
            <PromoBannerAdminView
              uid={uid}
              banners={adminPromoBanners}
              loading={adminPromoLoading}
              desktopReleases={adminDesktopReleases}
              releasesLoading={adminReleasesLoading}
              onNotify={notify}
            />
          )}
        </main>

        {/* Bottom Remote-Managed Service Banner (hidden on Purchase & Sales invoice grids) */}
        {activeSection !== 'purchase' &&
          activeSection !== 'sales' &&
          activeSection !== 'promo_admin' && (
            <PromoBannerBar banners={promoBanners} onNotify={notify} />
          )}
      </div>

      {/* Modals & Drawers */}
      <CompanyModal
        open={companyModalOpen}
        editingCompany={editingCompany}
        onClose={() => {
          setCompanyModalOpen(false);
          setEditingCompany(null);
        }}
        onSave={handleSaveCompany}
      />

      <InvoiceDetailDrawer
        invoice={selectedInvoice}
        company={
          selectedInvoice
            ? companies.find((c) => c.id === selectedInvoice.companyId) || null
            : null
        }
        gdtToken={
          selectedInvoice && gdtSession && gdtSession.companyId === selectedInvoice.companyId
            ? gdtSession.token
            : ''
        }
        onClose={() => setSelectedInvoiceId(null)}
        onNotify={notify}
        onNavigateToGdtLogin={(companyId) => {
          setSelectedCompanyId(companyId);
          setActiveSection('sync_center');
        }}
        onInvoiceUpdated={handleInvoiceUpdated}
        onInvoiceDeleted={handleInvoiceDeleted}
      />

      <LocalDataModal
        open={localDataModalOpen}
        companies={companies}
        invoices={invoices}
        initialCompanyId={archiveModalCompanyId}
        onClose={() => setLocalDataModalOpen(false)}
        onNotify={notify}
        onDataRestored={async () => {
          if (uid) await reloadAllInvoices(uid);
        }}
        onOpenUpdateModal={(rel) => {
          setLatestDesktopRelease(rel);
          setUpdateModalOpen(true);
        }}
      />

      {desktopMode && (
        <DesktopUpdateModal
          open={updateModalOpen}
          release={latestDesktopRelease}
          currentVersion={currentAppVersion}
          onClose={() => setUpdateModalOpen(false)}
          onNotify={notify}
        />
      )}

      {/* Quiet Toast Feedback */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-sm bg-[#0F172A] text-white text-xs font-medium px-4 py-3 rounded-lg shadow-lg border border-slate-700 flex items-center justify-between gap-3"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-slate-400 hover:text-white"
            aria-label="Đóng thông báo"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
