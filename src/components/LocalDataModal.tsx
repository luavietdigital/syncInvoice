import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Download,
  ExternalLink,
  FileArchive,
  FileCode2,
  FileText,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  downloadLocalArchiveFile,
  downloadLocalBackupJson,
  fetchLocalArchiveList,
  fetchLocalDbStats,
  getDesktopBridge,
  isDesktopLocalMode,
  rebuildLocalArchive,
  restoreLocalBackupFromFile,
  type ArchiveListResponse,
  type ArchivedInvoiceFile,
  type LocalDbStats,
} from '../desktopMode';
import { fetchLatestActiveDesktopRelease } from '../firebase';
import { compareSemver, type Company, type DesktopRelease, type Invoice } from '../types';
import { exportStructuredInvoicesZip } from '../utils/archiveZipExport';
import {
  ARCHIVE_ROOT_DIRNAME,
  buildCompanyArchiveFolderName,
  getInvoiceArchiveLocation,
} from '../utils/invoiceArchiveLayout';
import { buildInvoicePrintHtml } from '../utils/invoicePrint';
import { buildInvoiceXmlString } from '../utils/invoiceXml';

interface LocalDataModalProps {
  open: boolean;
  companies: Company[];
  invoices: Invoice[];
  initialCompanyId?: string;
  initialTab?: 'archive' | 'backup';
  onClose: () => void;
  onNotify: (msg: string) => void;
  onDataRestored: () => Promise<void>;
  onOpenUpdateModal?: (release: DesktopRelease) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function downloadTextBlob(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

interface WebVirtualArchiveItem extends ArchivedInvoiceFile {
  invoice: Invoice;
}

export function LocalDataModal({
  open,
  companies,
  invoices,
  initialCompanyId,
  initialTab = 'archive',
  onClose,
  onNotify,
  onDataRestored,
  onOpenUpdateModal,
}: LocalDataModalProps) {
  const desktopMode = isDesktopLocalMode();
  const bridge = getDesktopBridge();

  const [activeTab, setActiveTab] = useState<'archive' | 'backup'>(initialTab);
  const [stats, setStats] = useState<LocalDbStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  // Archive list & filters
  const [archiveData, setArchiveData] = useState<ArchiveListResponse | null>(null);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [filterCompanyFolder, setFilterCompanyFolder] = useState('');
  const [filterYear, setFilterYear] = useState('');
  const [filterMonth, setFilterMonth] = useState('');
  const [filterDirection, setFilterDirection] = useState('');
  const [filterExt, setFilterExt] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  const [busyAction, setBusyAction] = useState<
    'backup' | 'restore' | 'rebuild' | 'zip' | 'check_update' | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const companyNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const co of companies) {
      map.set(co.id, co.name || co.shortName || '');
    }
    return map;
  }, [companies]);

  // Resolve initial company folder when modal opens
  useEffect(() => {
    if (!open) return;
    setActiveTab(desktopMode ? initialTab : 'archive');
    setError(null);
    if (initialCompanyId && initialCompanyId !== 'ALL') {
      const targetCompany = companies.find((c) => c.id === initialCompanyId);
      if (targetCompany) {
        setFilterCompanyFolder(
          buildCompanyArchiveFolderName(
            targetCompany.taxCode,
            targetCompany.name || targetCompany.shortName
          )
        );
      } else {
        setFilterCompanyFolder('');
      }
    } else {
      setFilterCompanyFolder('');
    }
  }, [open, desktopMode, initialTab, initialCompanyId, companies]);

  const loadDesktopArchive = useCallback(async () => {
    if (!desktopMode) return;
    setLoadingArchive(true);
    setError(null);
    try {
      const res = await fetchLocalArchiveList({
        companyFolder: filterCompanyFolder || undefined,
        year: filterYear || undefined,
        month: filterMonth || undefined,
        direction: filterDirection || undefined,
        ext: filterExt || undefined,
        search: searchTerm.trim() || undefined,
      });
      setArchiveData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể đọc danh sách tệp hóa đơn.'
      );
    } finally {
      setLoadingArchive(false);
    }
  }, [
    desktopMode,
    filterCompanyFolder,
    filterYear,
    filterMonth,
    filterDirection,
    filterExt,
    searchTerm,
  ]);

  useEffect(() => {
    if (!open || !desktopMode) return;
    setLoadingStats(true);
    void fetchLocalDbStats()
      .then((res) => setStats(res))
      .catch((err) => {
        setError(
          err instanceof Error ? err.message : 'Không thể đọc thông tin kho dữ liệu.'
        );
      })
      .finally(() => setLoadingStats(false));
  }, [open, desktopMode]);

  useEffect(() => {
    if (!open || !desktopMode || activeTab !== 'archive') return;
    const timer = window.setTimeout(() => {
      void loadDesktopArchive();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, desktopMode, activeTab, loadDesktopArchive]);

  // Virtual structured file view for Web Mode or ZIP matching
  const webArchiveInfo = useMemo(() => {
    const entries: WebVirtualArchiveItem[] = [];
    const companyCounts = new Map<string, number>();
    const yearsSet = new Set<string>();
    const monthsSet = new Set<string>();

    for (const inv of invoices) {
      const preferredName = companyNameMap.get(inv.companyId) || inv.companyName;
      const loc = getInvoiceArchiveLocation(inv, preferredName);
      yearsSet.add(loc.yearFolder);
      monthsSet.add(loc.monthFolder);
      companyCounts.set(loc.companyFolder, (companyCounts.get(loc.companyFolder) || 0) + 2);

      const rawUpd = inv.updatedAt as unknown;
      const parsedUpdatedAt =
        typeof rawUpd === 'object' &&
        rawUpd !== null &&
        typeof (rawUpd as { toMillis?: unknown }).toMillis === 'function'
          ? Number((rawUpd as { toMillis: () => number }).toMillis())
          : typeof rawUpd === 'number'
          ? rawUpd
          : typeof rawUpd === 'string'
          ? Date.parse(rawUpd)
          : NaN;
      const common = {
        companyFolder: loc.companyFolder,
        taxCode: inv.companyTaxCode,
        companyName: preferredName,
        year: loc.yearFolder,
        month: loc.monthFolder,
        direction: loc.directionFolder,
        updatedAtMs: Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : Date.now(),
        invoice: inv,
      };
      entries.push(
        {
          ...common,
          relativePath: loc.relativeXmlPath,
          dataRelativePath: `${ARCHIVE_ROOT_DIRNAME}/${loc.relativeXmlPath}`,
          fileName: loc.xmlFileName,
          ext: 'xml',
          sizeBytes: 0,
        },
        {
          ...common,
          relativePath: loc.relativeHtmlPath,
          dataRelativePath: `${ARCHIVE_ROOT_DIRNAME}/${loc.relativeHtmlPath}`,
          fileName: loc.htmlFileName,
          ext: 'html',
          sizeBytes: 0,
        }
      );
    }

    const q = searchTerm.trim().toLowerCase();
    const filtered = entries
      .filter((item) => {
        if (filterCompanyFolder && item.companyFolder !== filterCompanyFolder) return false;
        if (filterYear && item.year !== filterYear) return false;
        if (filterMonth && item.month !== filterMonth) return false;
        if (filterDirection && item.direction !== filterDirection) return false;
        if (filterExt && item.ext !== filterExt) return false;
        if (q) {
          const hay = `${item.fileName} ${item.companyFolder} ${item.year} ${item.month} ${item.direction}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.fileName.localeCompare(a.fileName));

    return {
      totalStoredFiles: entries.length,
      totalMatched: filtered.length,
      truncated: filtered.length > 1500,
      items: filtered.slice(0, 1500),
      facets: {
        companies: Array.from(companyCounts.entries())
          .map(([folder, fileCount]) => ({ folder, fileCount }))
          .sort((a, b) => a.folder.localeCompare(b.folder, 'vi')),
        years: Array.from(yearsSet).sort((a, b) => b.localeCompare(a)),
        months: Array.from(monthsSet).sort((a, b) => a.localeCompare(b, 'vi')),
      },
    };
  }, [
    invoices,
    companyNameMap,
    filterCompanyFolder,
    filterYear,
    filterMonth,
    filterDirection,
    filterExt,
    searchTerm,
  ]);

  // Invoices matching the current archive filters (for structured .ZIP export)
  const matchingInvoicesForZip = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return invoices.filter((inv) => {
      const preferredName = companyNameMap.get(inv.companyId) || inv.companyName;
      const loc = getInvoiceArchiveLocation(inv, preferredName);
      if (filterCompanyFolder && loc.companyFolder !== filterCompanyFolder) return false;
      if (filterYear && loc.yearFolder !== filterYear) return false;
      if (filterMonth && loc.monthFolder !== filterMonth) return false;
      if (filterDirection && loc.directionFolder !== filterDirection) return false;
      if (q) {
        const hay = `${loc.baseFileName} ${loc.companyFolder} ${loc.yearFolder} ${loc.monthFolder} ${loc.directionFolder}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    invoices,
    companyNameMap,
    filterCompanyFolder,
    filterYear,
    filterMonth,
    filterDirection,
    searchTerm,
  ]);

  if (!open) return null;

  const displayedItems = desktopMode
    ? archiveData?.items || []
    : webArchiveInfo.items;
  const displayedFacets = desktopMode
    ? archiveData?.facets || webArchiveInfo.facets
    : webArchiveInfo.facets;
  const totalStoredFiles = desktopMode
    ? archiveData?.totalStoredFiles ?? 0
    : webArchiveInfo.totalStoredFiles;
  const totalMatched = desktopMode
    ? archiveData?.totalMatched ?? 0
    : webArchiveInfo.totalMatched;

  async function handleOpenRootFolder(subPath?: string) {
    if (!bridge?.openDataFolder) return;
    const ok = await bridge.openDataFolder(subPath);
    if (!ok) {
      onNotify('Không thể mở thư mục lưu trữ trên máy lúc này.');
    }
  }

  async function handleOpenArchiveItem(relDataPath: string, revealOnly: boolean) {
    if (!bridge?.openArchiveItem) return;
    const ok = await bridge.openArchiveItem(relDataPath, revealOnly);
    if (!ok) {
      onNotify('Không thể mở tệp hoặc vị trí thư mục lúc này.');
    }
  }

  async function handleRebuildArchive() {
    setBusyAction('rebuild');
    setError(null);
    try {
      const res = await rebuildLocalArchive();
      const [refreshedStats] = await Promise.all([
        fetchLocalDbStats(),
        loadDesktopArchive(),
      ]);
      setStats(refreshedStats);
      onNotify(
        `Đã đồng bộ sắp xếp ${res.invoiceCount} hóa đơn vào ${res.writtenFiles} tệp theo từng công ty và kỳ kê khai.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể đồng bộ lại kho tệp.'
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleExportZip() {
    setBusyAction('zip');
    setError(null);
    try {
      const labelParts = [
        filterCompanyFolder ? filterCompanyFolder.split(' - ')[0] : '',
        filterYear,
        filterMonth ? filterMonth.replace('Tháng ', 'T') : '',
      ].filter(Boolean);
      const res = await exportStructuredInvoicesZip(
        matchingInvoicesForZip,
        companies,
        { zipLabel: labelParts.join('_') || 'TatCa' }
      );
      onNotify(
        `Đã xuất ${res.fileName} gồm ${res.fileCount} tệp (${res.invoiceCount} hóa đơn) phân chia sẵn theo MST - Công ty.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể xuất gói ZIP lưu trữ.'
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleBackup() {
    setBusyAction('backup');
    setError(null);
    try {
      const fileName = await downloadLocalBackupJson();
      onNotify(`Đã xuất tệp sao lưu: ${fileName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất tệp sao lưu.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyAction('restore');
    setError(null);
    try {
      const res = await restoreLocalBackupFromFile(file);
      await onDataRestored();
      const [refreshed] = await Promise.all([
        fetchLocalDbStats(),
        loadDesktopArchive(),
      ]);
      setStats(refreshed);
      onNotify(
        `Đã khôi phục ${res.companiesRestored} doanh nghiệp và ${res.invoicesRestored} hóa đơn từ tệp sao lưu.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể khôi phục tệp sao lưu.'
      );
    } finally {
      setBusyAction(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleManualCheckUpdate() {
    setBusyAction('check_update');
    setError(null);
    const currentVer = bridge?.appVersion || '1.0.0';
    try {
      const latest = await fetchLatestActiveDesktopRelease();
      if (latest && compareSemver(latest.version, currentVer) > 0) {
        onClose();
        onOpenUpdateModal?.(latest);
      } else {
        onNotify(`Bạn đang sử dụng phiên bản mới nhất (v${currentVer}).`);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể kiểm tra bản cập nhật lúc này. Vui lòng thử lại sau.'
      );
    } finally {
      setBusyAction(null);
    }
  }

  function renderExtBadge(ext: string) {
    const upper = ext.toUpperCase();
    if (ext === 'pdf') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold font-mono rounded bg-red-50 text-red-700 border border-red-200 shrink-0">
          <FileText className="w-3 h-3" />
          {upper}
        </span>
      );
    }
    if (ext === 'xml') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold font-mono rounded bg-teal-50 text-[#0F766E] border border-teal-200 shrink-0">
          <FileCode2 className="w-3 h-3" />
          {upper}
        </span>
      );
    }
    if (ext === 'zip') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold font-mono rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
          <FileArchive className="w-3 h-3" />
          {upper}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold font-mono rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
        <FileText className="w-3 h-3" />
        {upper}
      </span>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0">
              {activeTab === 'archive' ? (
                <Archive className="w-4 h-4" />
              ) : (
                <HardDrive className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">
                {desktopMode
                  ? 'Kho lưu trữ hóa đơn & Dữ liệu trên máy'
                  : 'Kho lưu trữ tệp hóa đơn theo công ty'}
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Tự động phân loại theo <span className="font-mono">MST - Tên công ty / Năm / Tháng / Mua vào - Bán ra</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {desktopMode && (
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setActiveTab('archive')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    activeTab === 'archive'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Kho tệp hóa đơn
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('backup')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    activeTab === 'backup'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Vị trí lưu &amp; Sao lưu
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              aria-label="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="mx-5 mt-3 px-3.5 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg shrink-0">
            {error}
          </div>
        )}

        {/* TAB 1: Structured Invoice File Archive Browser & Filter */}
        {activeTab === 'archive' && (
          <div className="flex-1 min-h-0 flex flex-col p-4 sm:p-5 gap-3.5">
            {/* Path Banner & Actions */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-600">
                  {desktopMode
                    ? 'Đường dẫn thư mục lưu hồ sơ hóa đơn (cùng thư mục cài đặt):'
                    : 'Cấu trúc thư mục xuất hồ sơ hóa đơn:'}
                </div>
                <div className="text-xs font-mono text-slate-900 truncate mt-0.5">
                  {desktopMode
                    ? archiveData?.archiveDir ||
                      stats?.archiveDir ||
                      `<Thư mục cài đặt>\\data\\${ARCHIVE_ROOT_DIRNAME}`
                    : `${ARCHIVE_ROOT_DIRNAME}\\<MST - Tên công ty>\\<Năm>\\Tháng <MM>\\<Mua vào | Bán ra>\\`}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {desktopMode && bridge?.openDataFolder && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleOpenRootFolder(
                        filterCompanyFolder
                          ? `${ARCHIVE_ROOT_DIRNAME}/${filterCompanyFolder}`
                          : ARCHIVE_ROOT_DIRNAME
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#0F766E]" />
                    {filterCompanyFolder ? 'Mở thư mục công ty' : 'Mở thư mục gốc'}
                  </button>
                )}

                {desktopMode && (
                  <button
                    type="button"
                    onClick={() => void handleRebuildArchive()}
                    disabled={busyAction !== null}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap disabled:opacity-50"
                  >
                    {busyAction === 'rebuild' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    Đồng bộ lại tệp
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleExportZip()}
                  disabled={busyAction !== null || matchingInvoicesForZip.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg whitespace-nowrap disabled:opacity-50"
                >
                  {busyAction === 'zip' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Tải gói .ZIP ({matchingInvoicesForZip.length} HĐ)
                </button>
              </div>
            </div>

            {/* Filters Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 shrink-0">
              <select
                value={filterCompanyFolder}
                onChange={(e) => setFilterCompanyFolder(e.target.value)}
                aria-label="Lọc theo công ty"
                className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white truncate"
              >
                <option value="">Tất cả công ty ({displayedFacets.companies.length})</option>
                {displayedFacets.companies.map((c) => (
                  <option key={c.folder} value={c.folder}>
                    {c.folder} ({c.fileCount} tệp)
                  </option>
                ))}
              </select>

              <select
                value={filterYear}
                onChange={(e) => setFilterYear(e.target.value)}
                aria-label="Lọc theo năm"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Mọi năm</option>
                {displayedFacets.years.map((y) => (
                  <option key={y} value={y}>
                    Năm {y}
                  </option>
                ))}
              </select>

              <select
                value={filterMonth}
                onChange={(e) => setFilterMonth(e.target.value)}
                aria-label="Lọc theo tháng"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Mọi tháng</option>
                {displayedFacets.months.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <select
                value={filterDirection}
                onChange={(e) => setFilterDirection(e.target.value)}
                aria-label="Lọc theo chiều hóa đơn"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Mua &amp; Bán</option>
                <option value="Mua vào">Mua vào</option>
                <option value="Bán ra">Bán ra</option>
              </select>

              <select
                value={filterExt}
                onChange={(e) => setFilterExt(e.target.value)}
                aria-label="Lọc theo định dạng tệp"
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Mọi định dạng</option>
                <option value="pdf">Chỉ PDF (bản gốc)</option>
                <option value="xml">Chỉ XML</option>
                <option value="html">Chỉ HTML</option>
                {desktopMode && <option value="zip">Chỉ ZIP</option>}
              </select>
            </div>

            {/* Search & Counter */}
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Tìm số hóa đơn, ký hiệu, MST đối tác, tên đối tác..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
              </div>
              <div className="text-[11px] text-slate-500 font-mono whitespace-nowrap">
                Hiển thị {displayedItems.length} / {totalMatched} tệp phù hợp (Tổng {totalStoredFiles} tệp)
              </div>
            </div>

            {/* File List */}
            <div className="flex-1 min-h-0 border border-slate-200 rounded-lg overflow-y-auto divide-y divide-slate-100">
              {loadingArchive ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
                  Đang quét thư mục hồ sơ hóa đơn...
                </div>
              ) : displayedItems.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-2">
                  <FolderSearch className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-xs font-medium text-slate-700">
                    Chưa có tệp hóa đơn nào khớp bộ lọc hiện tại
                  </p>
                  <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                    {desktopMode
                      ? 'Khi đồng bộ hoặc nhập hóa đơn, hệ thống tự động tạo các tệp XML và bản thể hiện HTML/PDF theo từng thư mục MST - Tên công ty. Bạn có thể bấm "Đồng bộ lại tệp" để tạo lại ngay.'
                      : 'Hãy đồng bộ hoặc nhập hóa đơn cho doanh nghiệp để xem và tải bộ tệp được sắp xếp khoa học.'}
                  </p>
                </div>
              ) : (
                displayedItems.map((item) => {
                  const virtualItem = !desktopMode
                    ? (item as WebVirtualArchiveItem)
                    : null;
                  return (
                    <div
                      key={item.relativePath}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          {renderExtBadge(item.ext)}
                          <span
                            className="text-xs font-medium text-slate-900 font-mono truncate"
                            title={item.fileName}
                          >
                            {item.fileName}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          <span className="font-medium text-slate-700">
                            {item.companyFolder}
                          </span>
                          {' / '}
                          {item.year}
                          {' / '}
                          {item.month}
                          {' / '}
                          <span
                            className={
                              item.direction === 'Mua vào'
                                ? 'text-teal-700 font-medium'
                                : 'text-indigo-700 font-medium'
                            }
                          >
                            {item.direction}
                          </span>
                          {item.sizeBytes > 0 && (
                            <span className="ml-2 font-mono text-slate-400">
                              ({formatBytes(item.sizeBytes)})
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {desktopMode ? (
                          <>
                            {bridge?.openArchiveItem && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleOpenArchiveItem(
                                      item.dataRelativePath,
                                      false
                                    )
                                  }
                                  title="Mở tệp trực tiếp bằng ứng dụng mặc định trên máy"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#0F766E] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md whitespace-nowrap"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Mở tệp
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleOpenArchiveItem(
                                      item.dataRelativePath,
                                      true
                                    )
                                  }
                                  title="Mở thư mục chứa tệp trong Windows Explorer"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap"
                                >
                                  <FolderOpen className="w-3 h-3" />
                                  Vị trí
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void downloadLocalArchiveFile(
                                  item.relativePath,
                                  item.fileName
                                )
                              }
                              title="Tải bản sao tệp này"
                              className="p-1.5 text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-300 rounded-md"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          virtualItem && (
                            <button
                              type="button"
                              onClick={() => {
                                const content =
                                  item.ext === 'xml'
                                    ? buildInvoiceXmlString(virtualItem.invoice)
                                    : buildInvoicePrintHtml(virtualItem.invoice);
                                const mime =
                                  item.ext === 'xml'
                                    ? 'application/xml;charset=utf-8'
                                    : 'text/html;charset=utf-8';
                                downloadTextBlob(content, item.fileName, mime);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md whitespace-nowrap"
                            >
                              <Download className="w-3 h-3" />
                              Tải {item.ext.toUpperCase()}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Storage Location & JSON Backup/Restore (Desktop Mode Only) */}
        {activeTab === 'backup' && desktopMode && (
          <div className="p-5 space-y-4 overflow-y-auto">
            <div className="p-3.5 bg-teal-50/60 border border-teal-200/80 rounded-lg flex items-start gap-2.5 text-xs text-teal-900">
              <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
              <span>
                Thư mục dữ liệu (<span className="font-mono">data\</span>) được khởi tạo trực tiếp tại thư mục cài đặt phần mềm. Toàn bộ CSDL, mật khẩu cổng thuế (mã hóa AES-256) và hồ sơ tệp hóa đơn theo từng <span className="font-mono">MST - Tên công ty</span> đều nằm gọn trong thư mục này để dễ sao lưu hoặc chuyển sang máy mới.
              </span>
            </div>

            {loadingStats ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
                Đang kiểm tra kho dữ liệu...
              </div>
            ) : stats ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500">Doanh nghiệp</div>
                    <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {stats.companyCount}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500">Hóa đơn đã lưu</div>
                    <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {stats.invoiceCount}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500">Tệp trong hồ sơ</div>
                    <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {stats.archiveFileCount ?? 0}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500">Dung lượng CSDL</div>
                    <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {formatBytes(stats.dbSizeBytes)}
                    </div>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <div>
                    <div className="text-[11px] font-medium text-slate-600">
                      Thư mục dữ liệu chính (cùng thư mục cài đặt phần mềm):
                    </div>
                    <div className="text-xs font-mono text-slate-800 break-all mt-0.5">
                      {stats.dataDir}
                    </div>
                  </div>
                  {stats.archiveDir && (
                    <div className="pt-2 border-t border-slate-200/80">
                      <div className="text-[11px] font-medium text-slate-600">
                        Thư mục lưu tệp hóa đơn theo MST - Tên công ty:
                      </div>
                      <div className="text-xs font-mono text-slate-800 break-all mt-0.5">
                        {stats.archiveDir}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleRestoreFile}
              className="hidden"
            />

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-700">
                Phiên bản phần mềm đang cài đặt:{' '}
                <span className="font-mono font-semibold text-slate-900">
                  v{bridge?.appVersion || '1.0.0'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleManualCheckUpdate()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F766E] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {busyAction === 'check_update' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Kiểm tra cập nhật
              </button>
            </div>

            <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              {bridge?.openDataFolder && (
                <button
                  type="button"
                  onClick={() => void handleOpenRootFolder()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Mở thư mục dữ liệu
                </button>
              )}

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {busyAction === 'restore' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  Khôi phục (.json)
                </button>

                <button
                  type="button"
                  onClick={() => void handleBackup()}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {busyAction === 'backup' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Sao lưu toàn bộ (.json)
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
