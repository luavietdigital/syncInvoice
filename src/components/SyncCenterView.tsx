import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Eye,
  EyeOff,
  FileUp,
  History,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  batchCreateInvoices,
  clearSyncedData,
  createSyncLog,
  fetchCompanyInvoices,
  getApiAuthHeaders,
  sealCompanyGdtPassword,
  touchCompanySyncStatus,
  updateCompanyGdtCredentials,
  type InvoiceInput,
} from '../firebase';
import type { Company, Invoice, InvoiceDirection, SyncLog } from '../types';
import {
  formatDateForGdt,
  formatDateVN,
  formatNumberVN,
  formatTimestampVN,
} from '../utils/formatters';
import {
  buildInvoiceDedupKey,
  normalizeCqtCode,
  normalizeGdtPortalInvoices,
  parseUploadedInvoiceFiles,
} from '../utils/invoiceParser';
import { ApiRequestError, fetchApiJsonWithWarmupRetry, parseApiJson } from '../utils/apiResponse';

function splitIsoDateRangeIntoGdtChunks(
  fromIso: string,
  toIso: string,
  maxDaysPerChunk: number = 15
): Array<{ from: string; to: string; fromIso: string; toIso: string }> {
  const startParts = fromIso.split('-').map(Number);
  const endParts = toIso.split('-').map(Number);
  if (startParts.length !== 3 || endParts.length !== 3) {
    return [
      {
        from: formatDateForGdt(fromIso),
        to: formatDateForGdt(toIso),
        fromIso,
        toIso,
      },
    ];
  }
  const start = new Date(Date.UTC(startParts[0], startParts[1] - 1, startParts[2]));
  const end = new Date(Date.UTC(endParts[0], endParts[1] - 1, endParts[2]));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return [];
  }
  const fmtDmy = (d: Date) =>
    `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
  const fmtIso = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const chunks: Array<{ from: string; to: string; fromIso: string; toIso: string }> = [];
  let cursor = new Date(start.getTime());
  const stepMs = Math.max(1, maxDaysPerChunk - 1) * 86400 * 1000;
  while (cursor <= end && chunks.length < 28) {
    const chunkEnd = new Date(cursor.getTime() + stepMs);
    const boundedEnd = chunkEnd > end ? end : chunkEnd;
    chunks.push({
      from: fmtDmy(cursor),
      to: fmtDmy(boundedEnd),
      fromIso: fmtIso(cursor),
      toIso: fmtIso(boundedEnd),
    });
    cursor = new Date(boundedEnd.getTime() + 86400 * 1000);
  }
  return chunks;
}

export interface GdtSessionState {
  companyId: string;
  token: string;
  username: string;
  name?: string;
}

interface SyncCenterViewProps {
  uid: string;
  companies: Company[];
  invoices: Invoice[];
  syncLogs: SyncLog[];
  initialCompanyId: string;
  gdtSession?: GdtSessionState | null;
  onGdtSessionChange?: (session: GdtSessionState | null) => void;
  onAddCompany: () => void;
  onNotify: (msg: string) => void;
  onCompanyInvoicesSynced: (companyId: string) => Promise<void> | void;
  onSyncedDataCleared: (companyId?: string) => void;
}

export function SyncCenterView({
  uid,
  companies,
  invoices,
  syncLogs,
  initialCompanyId,
  gdtSession,
  onGdtSessionChange,
  onAddCompany,
  onNotify,
  onCompanyInvoicesSynced,
  onSyncedDataCleared,
}: SyncCenterViewProps) {
  const [activeTab, setActiveTab] = useState<'gdt' | 'import' | 'logs'>('gdt');
  const [targetCompanyId, setTargetCompanyId] = useState<string>(
    initialCompanyId !== 'ALL' ? initialCompanyId : companies[0]?.id || ''
  );
  const [direction, setDirection] = useState<'purchase' | 'sales' | 'both'>('both');
  const [includeSco, setIncludeSco] = useState(true);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));

  // File import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [parsingFiles, setParsingFiles] = useState(false);
  const [parsedPreview, setParsedPreview] = useState<InvoiceInput[]>([]);
  const [skippedFiles, setSkippedFiles] = useState<string[]>([]);
  const [savingImport, setSavingImport] = useState(false);

  // GDT Live Portal state (session token & unsaved password kept strictly in React memory)
  const [gdtUsername, setGdtUsername] = useState('');
  const [captchaKey, setCaptchaKey] = useState('');
  const [captchaSvgUrl, setCaptchaSvgUrl] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [captchaValue, setCaptchaValue] = useState('');
  const [gdtPassword, setGdtPassword] = useState('');
  const [showGdtPassword, setShowGdtPassword] = useState(false);
  const [useSavedPassword, setUseSavedPassword] = useState(false);
  const [savePasswordOnLogin, setSavePasswordOnLogin] = useState(false);
  const [gdtToken, setGdtToken] = useState('');
  const [gdtProfile, setGdtProfile] = useState<{ username?: string; name?: string } | null>(null);
  const [showManualToken, setShowManualToken] = useState(false);
  const [gdtBusy, setGdtBusy] = useState(false);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);
  const [gdtNotice, setGdtNotice] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(
    null
  );
  const captchaInputRef = useRef<HTMLInputElement>(null);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearScope, setClearScope] = useState<'all' | 'selected'>('all');
  const [clearingData, setClearingData] = useState(false);

  const selectedCompany = useMemo(
    () => companies.find((c) => c.id === targetCompanyId) || companies[0] || null,
    [companies, targetCompanyId]
  );

  // Existing invoice dedup sets for currently selected company (used for import preview)
  const companyExistingSets = useMemo(() => {
    const keys = new Set<string>();
    const cqts = new Set<string>();
    if (!selectedCompany) return { keys, cqts };
    for (const inv of invoices) {
      if (inv.companyId !== selectedCompany.id) continue;
      keys.add(buildInvoiceDedupKey(inv));
      const cqt = normalizeCqtCode(inv.cqtCode);
      if (cqt) cqts.add(cqt);
    }
    return { keys, cqts };
  }, [invoices, selectedCompany]);

  const importPreviewStats = useMemo(() => {
    const seen = new Set<string>(companyExistingSets.keys);
    const seenCqt = new Set<string>(companyExistingSets.cqts);
    const duplicateFlags: boolean[] = [];
    let newCount = 0;
    let duplicateCount = 0;

    for (const inv of parsedPreview) {
      const k = buildInvoiceDedupKey(inv);
      const cqt = normalizeCqtCode(inv.cqtCode);
      const isDup = seen.has(k) || Boolean(cqt && seenCqt.has(cqt));
      duplicateFlags.push(isDup);
      if (isDup) {
        duplicateCount += 1;
      } else {
        seen.add(k);
        if (cqt) seenCqt.add(cqt);
        newCount += 1;
      }
    }
    return { duplicateFlags, newCount, duplicateCount };
  }, [parsedPreview, companyExistingSets]);

  // Keep targetCompanyId synchronized when user switches company from the sidebar or Companies view
  useEffect(() => {
    if (initialCompanyId && initialCompanyId !== 'ALL') {
      setTargetCompanyId(initialCompanyId);
    }
  }, [initialCompanyId]);

  const hasSavedPassword = Boolean(selectedCompany?.gdtPasswordCipher);

  // Sync editable GDT username & saved password state when company changes, restoring in-memory session if matching company
  useEffect(() => {
    if (selectedCompany) {
      setGdtUsername(selectedCompany.gdtUsername || selectedCompany.taxCode);
      setGdtPassword('');
      setShowGdtPassword(false);
      if (gdtSession && gdtSession.companyId === selectedCompany.id && gdtSession.token) {
        setGdtToken(gdtSession.token);
        setGdtProfile({ username: gdtSession.username, name: gdtSession.name });
      } else {
        setGdtToken('');
        setGdtProfile(null);
      }
      setGdtNotice(null);
    }
  }, [selectedCompany?.id]);

  // Keep saved-password mode synced if the user saves/removes a company's password in CompanyModal
  useEffect(() => {
    setUseSavedPassword(hasSavedPassword);
    setSavePasswordOnLogin(!hasSavedPassword);
  }, [selectedCompany?.id, hasSavedPassword]);

  const fetchGdtCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    try {
      const { res, json } = await fetchApiJsonWithWarmupRetry<{
        reachable?: boolean;
        key?: string;
        svgContent?: string;
      }>(
        async () => {
          const authHeaders = await getApiAuthHeaders();
          return fetch('/api/gdt/captcha', {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              ...authHeaders,
            },
          });
        },
        'Không tải được mã Captcha từ Cổng Tổng cục Thuế',
        {
          maxWarmupRetries: 4,
          onRetry: ({ attempt, maxAttempts }) => {
            setGdtNotice({
              type: 'info',
              text: `Máy chủ đang khởi động lại, đang tự động tải Captcha (${attempt}/${maxAttempts})...`,
            });
          },
        }
      );
      if (!res.ok || !json.reachable || !json.key || !json.svgContent) {
        setGdtNotice({
          type: 'error',
          text:
            json.error ||
            'Không tải được mã Captcha từ Cổng Tổng cục Thuế. Vui lòng thử bấm Tải lại Captcha.',
        });
        return;
      }
      setCaptchaKey(json.key);
      setCaptchaSvgUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(json.svgContent)}`);
      setCaptchaValue('');
      setGdtNotice((prev) => (prev?.type === 'info' ? null : prev));
    } catch (err) {
      setGdtNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể kết nối Cổng Tổng cục Thuế lúc này.',
      });
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  // Automatically load live Captcha when opening the GDT tab
  useEffect(() => {
    if (activeTab === 'gdt' && !captchaSvgUrl && companies.length > 0) {
      void fetchGdtCaptcha();
    }
  }, [activeTab, captchaSvgUrl, companies.length, fetchGdtCaptcha]);

  function applyQuickPeriod(preset: 'this_month' | 'last_month' | 'this_quarter') {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const fmt = (d: Date) => {
      const yy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${yy}-${mm}-${dd}`;
    };

    if (preset === 'this_month') {
      setDateFrom(fmt(new Date(y, m, 1)));
      setDateTo(fmt(now));
    } else if (preset === 'last_month') {
      setDateFrom(fmt(new Date(y, m - 1, 1)));
      setDateTo(fmt(new Date(y, m, 0)));
    } else {
      const qStartMonth = Math.floor(m / 3) * 3;
      setDateFrom(fmt(new Date(y, qStartMonth, 1)));
      setDateTo(fmt(now));
    }
  }

  async function handleFilesSelected(files: FileList | null) {
    if (!files || files.length === 0) return;
    if (!selectedCompany) {
      onNotify('Vui lòng thêm ít nhất 1 doanh nghiệp khách hàng trước khi nhập hóa đơn.');
      return;
    }
    setParsingFiles(true);
    try {
      const fallbackDir: InvoiceDirection = direction === 'sales' ? 'sales' : 'purchase';
      const result = await parseUploadedInvoiceFiles(
        files,
        selectedCompany,
        fallbackDir,
        invoices
      );
      setParsedPreview((prev) => [...prev, ...result.invoices]);
      setSkippedFiles(result.skippedFiles);
      if (result.invoices.length > 0) {
        onNotify(`Đã đọc thành công ${result.invoices.length} hóa đơn từ tệp tải lên.`);
      } else {
        onNotify('Không đọc được hóa đơn hợp lệ từ tệp đã chọn.');
      }
    } finally {
      setParsingFiles(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleCommitImport() {
    if (!selectedCompany || parsedPreview.length === 0) return;
    setSavingImport(true);
    try {
      // Query authoritative existing invoices for this company before committing so duplicates are never saved
      let companyExisting: Invoice[] = invoices.filter((i) => i.companyId === selectedCompany.id);
      try {
        companyExisting = await fetchCompanyInvoices(uid, selectedCompany.id);
      } catch {
        // Fallback to in-memory list
      }

      const existingKeySet = new Set<string>(companyExisting.map((i) => buildInvoiceDedupKey(i)));
      const existingCqtSet = new Set<string>();
      for (const inv of companyExisting) {
        const cqt = normalizeCqtCode(inv.cqtCode);
        if (cqt) existingCqtSet.add(cqt);
      }

      const brandNew: InvoiceInput[] = [];
      for (const item of parsedPreview) {
        const key = buildInvoiceDedupKey(item);
        const cqt = normalizeCqtCode(item.cqtCode);
        if (existingKeySet.has(key) || (cqt && existingCqtSet.has(cqt))) {
          continue;
        }
        existingKeySet.add(key);
        if (cqt) existingCqtSet.add(cqt);
        brandNew.push({
          ...item,
          riskFlags: item.riskFlags.filter((f) => f !== 'duplicate_number'),
        });
      }

      const skippedDupes = parsedPreview.length - brandNew.length;
      const count = await batchCreateInvoices(uid, brandNew);
      const riskCount = brandNew.filter((i) => i.riskFlags.length > 0).length;
      const hasXml = parsedPreview.some((i) => i.source === 'xml_import');

      await createSyncLog(uid, {
        companyId: selectedCompany.id,
        companyName: selectedCompany.name,
        companyTaxCode: selectedCompany.taxCode,
        syncType: hasXml ? 'xml_import' : 'excel_import',
        direction:
          parsedPreview.every((i) => i.direction === 'purchase')
            ? 'purchase'
            : parsedPreview.every((i) => i.direction === 'sales')
            ? 'sales'
            : 'both',
        dateFrom,
        dateTo,
        status: 'completed',
        totalFetched: parsedPreview.length,
        newCount: count,
        updatedCount: 0,
        riskCount,
        message:
          count === 0 && skippedDupes > 0
            ? `Kiểm trùng: bỏ qua toàn bộ ${skippedDupes} hóa đơn đã tồn tại ở ${selectedCompany.shortName}.`
            : `Nhập ${count} hóa đơn mới${skippedDupes > 0 ? `, bỏ qua ${skippedDupes} HĐ trùng` : ''} (${riskCount} cảnh báo) cho ${selectedCompany.shortName}.`,
      });

      await touchCompanySyncStatus(
        selectedCompany.id,
        'connected',
        new Date().toISOString()
      );
      await onCompanyInvoicesSynced(selectedCompany.id);

      setParsedPreview([]);
      setSkippedFiles([]);
      onNotify(
        count === 0 && skippedDupes > 0
          ? `Tất cả ${skippedDupes} hóa đơn trong tệp đã tồn tại trước đó — không lưu trùng.`
          : `Đã lưu ${count} hóa đơn mới${skippedDupes > 0 ? ` (bỏ qua ${skippedDupes} hóa đơn trùng)` : ''} vào hồ sơ ${selectedCompany.shortName}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi lưu hóa đơn nhập khẩu.');
    } finally {
      setSavingImport(false);
    }
  }

  async function handleGdtLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCompany) return;
    const usingSaved = useSavedPassword && Boolean(selectedCompany.gdtPasswordCipher);
    const trimmedUsername = gdtUsername.trim() || selectedCompany.taxCode;

    if (!usingSaved && !gdtPassword) {
      setGdtNotice({
        type: 'error',
        text: 'Vui lòng nhập mật khẩu Cổng Thuế để đăng nhập.',
      });
      return;
    }

    setGdtBusy(true);
    setGdtNotice(null);
    try {
      const authPayload = usingSaved
        ? {
            username: trimmedUsername,
            companyId: selectedCompany.id,
            encryptedPassword: selectedCompany.gdtPasswordCipher,
            ckey: captchaKey,
            cvalue: captchaValue.trim(),
          }
        : {
            username: trimmedUsername,
            password: gdtPassword,
            ckey: captchaKey,
            cvalue: captchaValue.trim(),
          };

      const { res, json } = await fetchApiJsonWithWarmupRetry<{
        token?: string;
        profile?: { username?: string; name?: string } | null;
      }>(
        async () => {
          const authHeaders = await getApiAuthHeaders();
          return fetch('/api/gdt/authenticate', {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              ...authHeaders,
            },
            body: JSON.stringify(authPayload),
          });
        },
        'Đăng nhập Cổng Thuế thất bại',
        {
          maxWarmupRetries: 4,
          onRetry: ({ attempt, maxAttempts }) => {
            setGdtNotice({
              type: 'info',
              text: `Máy chủ đang khởi động lại, đang tự động đăng nhập lại (${attempt}/${maxAttempts})...`,
            });
          },
        }
      );
      if (!res.ok || !json.token) {
        setGdtNotice({
          type: 'error',
          text: json.error || 'Đăng nhập Cổng Thuế thất bại. Hãy kiểm tra lại mật khẩu hoặc Captcha.',
        });
        // Auto refresh captcha after failed login since GDT invalidates used captcha
        void fetchGdtCaptcha();
        return;
      }

      // Optionally save/update encrypted password into company profile when user typed a manual password
      let savedCredSuffix = '';
      if (!usingSaved && savePasswordOnLogin && gdtPassword) {
        try {
          const cipher = await sealCompanyGdtPassword(selectedCompany.id, gdtPassword);
          await updateCompanyGdtCredentials(selectedCompany.id, trimmedUsername, cipher);
          savedCredSuffix = ' Đã lưu mật khẩu cổng thuế (mã hóa) cho các lần đăng nhập sau.';
        } catch {
          // Non-blocking: login already succeeded
        }
      }

      setGdtToken(json.token);
      setGdtProfile(json.profile || { username: trimmedUsername });
      onGdtSessionChange?.({
        companyId: selectedCompany.id,
        token: json.token,
        username: json.profile?.username || trimmedUsername,
        name: json.profile?.name,
      });
      setGdtPassword('');
      setCaptchaValue('');
      setGdtNotice({
        type: 'success',
        text: `Kết nối Cổng Tổng cục Thuế thành công (${json.profile?.name || json.profile?.username || trimmedUsername}). Bạn có thể bấm Đồng bộ hóa đơn ngay.${savedCredSuffix}`,
      });
    } catch (err) {
      setGdtNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi kết nối khi đăng nhập Cổng Tổng cục Thuế.',
      });
    } finally {
      setGdtBusy(false);
    }
  }

  async function handleVerifyManualToken() {
    const cleanedToken = gdtToken.trim().replace(/^Bearer\s+/i, '').trim();
    if (!cleanedToken) return;
    if (cleanedToken !== gdtToken) {
      setGdtToken(cleanedToken);
    }
    setGdtBusy(true);
    setGdtNotice(null);
    try {
      const { res, json } = await fetchApiJsonWithWarmupRetry<{
        valid?: boolean;
        username?: string;
        name?: string;
      }>(
        async () => {
          const authHeaders = await getApiAuthHeaders();
          return fetch('/api/gdt/profile', {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              ...authHeaders,
            },
            body: JSON.stringify({ gdtToken: cleanedToken }),
          });
        },
        'Không thể kiểm tra Token GDT',
        {
          maxWarmupRetries: 4,
          onRetry: ({ attempt, maxAttempts }) => {
            setGdtNotice({
              type: 'info',
              text: `Máy chủ đang khởi động lại, đang tự động kiểm tra lại Token (${attempt}/${maxAttempts})...`,
            });
          },
        }
      );
      if (!res.ok || !json.valid) {
        setGdtProfile(null);
        setGdtNotice({
          type: 'error',
          text: json.error || 'Token không hợp lệ hoặc đã hết hạn.',
        });
        return;
      }
      setGdtProfile({ username: json.username, name: json.name });
      if (selectedCompany) {
        onGdtSessionChange?.({
          companyId: selectedCompany.id,
          token: cleanedToken,
          username: json.username || selectedCompany.taxCode,
          name: json.name,
        });
      }
      setGdtNotice({
        type: 'success',
        text: `Token hợp lệ — Đã xác thực MST ${json.username || ''}${json.name ? ` (${json.name})` : ''}.`,
      });
    } catch (err) {
      setGdtNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể kiểm tra Token lúc này.',
      });
    } finally {
      setGdtBusy(false);
    }
  }

  async function handlePullFromGdt() {
    if (!selectedCompany || !gdtToken.trim()) {
      setGdtNotice({
        type: 'error',
        text: 'Vui lòng đăng nhập Cổng Tổng cục Thuế (hoặc nhập Token hợp lệ) ở cột bên trái trước.',
      });
      return;
    }
    setGdtBusy(true);
    setGdtNotice(null);
    try {
      const directionsToRun: InvoiceDirection[] =
        direction === 'both' ? ['purchase', 'sales'] : [direction];
      const allPulled: InvoiceInput[] = [];

      // Query authoritative existing invoices strictly for this target company so duplicates are skipped BEFORE fetching back
      let companyExisting: Invoice[] = invoices.filter((i) => i.companyId === selectedCompany.id);
      try {
        companyExisting = await fetchCompanyInvoices(uid, selectedCompany.id);
      } catch {
        // Fallback to in-memory list if fetch fails transiently
      }

      const existingKeySet = new Set<string>(companyExisting.map((i) => buildInvoiceDedupKey(i)));
      const existingCqtSet = new Set<string>();
      for (const inv of companyExisting) {
        const cqt = normalizeCqtCode(inv.cqtCode);
        if (cqt) existingCqtSet.add(cqt);
      }
      // GDT natively supports up to 30 days per query; 30-day chunks halve request count and prevent HTTP 429
      const dateChunks = splitIsoDateRangeIntoGdtChunks(dateFrom, dateTo, 30);
      if (dateChunks.length === 0) {
        throw new Error('Khoảng thời gian Từ ngày – Đến ngày không hợp lệ.');
      }

      let totalFoundOnGdt = 0;
      let skippedOnServer = 0;
      const totalSteps = directionsToRun.length * dateChunks.length;
      let currentStep = 0;
      let prevChunkRateLimited = false;

      const shiftIsoDate = (iso: string, deltaDays: number): string => {
        const parts = iso.split('-').map(Number);
        if (parts.length !== 3) return iso;
        const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      };

      for (const dir of directionsToRun) {
        const dirLabel = dir === 'purchase' ? 'Mua vào' : 'Bán ra';
        for (const chunk of dateChunks) {
          if (currentStep > 0) {
            // Gentle pacing between chunks to stay safely below GDT's HTTP 429 burst limit
            await new Promise((r) => setTimeout(r, prevChunkRateLimited ? 1800 : 750));
          }
          currentStep += 1;
          const baseStepLabel =
            totalSteps > 1
              ? `Đang đồng bộ ${dirLabel} (${chunk.from} – ${chunk.to}) [${currentStep}/${totalSteps}]...`
              : `Đang đồng bộ ${dirLabel} (${chunk.from} – ${chunk.to})...`;
          setSyncProgress(baseStepLabel);

          // Send only existing keys near this chunk's date window to keep POST payload small & fast
          const windowMinIso = shiftIsoDate(chunk.fromIso, -3);
          const windowMaxIso = shiftIsoDate(chunk.toIso, 3);
          const chunkKeys: string[] = [];
          const chunkCqts: string[] = [];
          for (const inv of companyExisting) {
            if (inv.direction !== dir) continue;
            const dStr = (inv.issueDate || '').slice(0, 10);
            if (dStr && (dStr < windowMinIso || dStr > windowMaxIso)) continue;
            chunkKeys.push(buildInvoiceDedupKey(inv));
            const cqt = normalizeCqtCode(inv.cqtCode);
            if (cqt) chunkCqts.push(cqt);
          }

          let json: {
            datas?: Array<Record<string, unknown>>;
            totalFound?: number;
            skippedDuplicates?: number;
            partialRateLimited?: boolean;
            error?: string;
            retryAfterMs?: number;
          } | null = null;
          let lastChunkErr: Error | null = null;

          let warmupRetries = 0;
          let rateLimitRetries = 0;
          let timeoutRetries = 0;

          for (let attempt = 0; attempt < 9; attempt += 1) {
            try {
              const freshAuthHeaders = await getApiAuthHeaders();
              const res = await fetch('/api/gdt/query-invoices', {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                  'Content-Type': 'application/json',
                  ...freshAuthHeaders,
                },
                body: JSON.stringify({
                  gdtToken: gdtToken.trim(),
                  direction: dir,
                  dateFrom: chunk.from,
                  dateTo: chunk.to,
                  includeSco,
                  skipExisting: true,
                  existingKeys: chunkKeys.slice(0, 2000),
                  existingCqtCodes: chunkCqts.slice(0, 2000),
                }),
              });
              const parsed = await parseApiJson<{
                datas?: Array<Record<string, unknown>>;
                totalFound?: number;
                skippedDuplicates?: number;
                partialRateLimited?: boolean;
              }>(res, `Không thể truy vấn hóa đơn ${dirLabel}`);
              if (!res.ok) {
                const isRateLimited =
                  res.status === 429 ||
                  Boolean(parsed.error && parsed.error.includes('HTTP 429'));
                if (isRateLimited) {
                  throw new ApiRequestError(
                    parsed.error ||
                      'Cổng Tổng cục Thuế đang giới hạn tốc độ truy vấn (HTTP 429).',
                    429,
                    'rate_limit',
                    typeof parsed.retryAfterMs === 'number' ? parsed.retryAfterMs : 4500
                  );
                }
                const errKind =
                  res.status === 502 || res.status === 503 || res.status === 504
                    ? 'timeout'
                    : 'http';
                throw new ApiRequestError(
                  parsed.error || `Không thể truy vấn hóa đơn ${dirLabel}.`,
                  res.status,
                  errKind
                );
              }
              json = parsed;
              prevChunkRateLimited = Boolean(parsed.partialRateLimited);
              lastChunkErr = null;
              break;
            } catch (chunkErr) {
              const errObj =
                chunkErr instanceof Error
                  ? chunkErr
                  : new Error(`Không thể truy vấn hóa đơn ${dirLabel}.`);
              lastChunkErr = errObj;

              const isWarmup =
                (errObj instanceof ApiRequestError &&
                  (errObj.kind === 'warmup' ||
                    (errObj.kind === 'html' && errObj.status === 200))) ||
                errObj.message.includes('Starting Server');

              const isRateLimit =
                (errObj instanceof ApiRequestError && errObj.kind === 'rate_limit') ||
                errObj.message.includes('HTTP 429');

              const isTransient =
                (errObj instanceof ApiRequestError &&
                  (errObj.kind === 'timeout' || errObj.kind === 'html')) ||
                errObj.message.includes('HTML') ||
                errObj.message.includes('HTTP 502') ||
                errObj.message.includes('HTTP 503') ||
                errObj.message.includes('HTTP 504');

              if (isWarmup && warmupRetries < 5) {
                warmupRetries += 1;
                const waitMs = Math.min(6000, 2500 + (warmupRetries - 1) * 1000);
                setSyncProgress(
                  `Máy chủ đang khởi động lại — tự động thử lại ${dirLabel} (${chunk.from} – ${chunk.to}) [${warmupRetries}/5]...`
                );
                await new Promise((r) => setTimeout(r, waitMs));
                setSyncProgress(baseStepLabel);
                continue;
              }

              if (isRateLimit && rateLimitRetries < 3) {
                rateLimitRetries += 1;
                const suggested =
                  errObj instanceof ApiRequestError && errObj.retryAfterMs
                    ? errObj.retryAfterMs
                    : 4500;
                const waitMs = Math.min(12000, suggested * rateLimitRetries);
                const waitSec = Math.ceil(waitMs / 1000);
                setSyncProgress(
                  `Cổng Thuế đang giới hạn tốc độ (HTTP 429) — tạm nghỉ ${waitSec}s rồi tự động tiếp tục [${rateLimitRetries}/3]...`
                );
                await new Promise((r) => setTimeout(r, waitMs));
                setSyncProgress(baseStepLabel);
                continue;
              }

              if (isTransient && timeoutRetries < 2) {
                timeoutRetries += 1;
                const waitMs = 2200 * timeoutRetries;
                setSyncProgress(
                  `Kết nối tạm gián đoạn — đang thử lại ${dirLabel} (${chunk.from} – ${chunk.to}) [${timeoutRetries}/2]...`
                );
                await new Promise((r) => setTimeout(r, waitMs));
                setSyncProgress(baseStepLabel);
                continue;
              }

              throw errObj;
            }
          }

          if (lastChunkErr || !json) {
            throw lastChunkErr || new Error(`Không thể truy vấn hóa đơn ${dirLabel}.`);
          }

          const rows = json.datas || [];
          totalFoundOnGdt += typeof json.totalFound === 'number' ? json.totalFound : rows.length;
          skippedOnServer +=
            typeof json.skippedDuplicates === 'number' ? json.skippedDuplicates : 0;

          const normalized = normalizeGdtPortalInvoices(
            rows,
            selectedCompany,
            dir,
            companyExisting
          );
          allPulled.push(...normalized);
        }
      }

      // Second-line client deduplication guard (also protects against overlapping windows / directions)
      const brandNew: InvoiceInput[] = [];
      let skippedOnClient = 0;
      for (const item of allPulled) {
        const key = buildInvoiceDedupKey(item);
        const cqt = normalizeCqtCode(item.cqtCode);
        if (existingKeySet.has(key) || (cqt && existingCqtSet.has(cqt))) {
          skippedOnClient += 1;
          continue;
        }
        existingKeySet.add(key);
        if (cqt) existingCqtSet.add(cqt);
        brandNew.push({
          ...item,
          riskFlags: item.riskFlags.filter((f) => f !== 'duplicate_number'),
        });
      }

      const totalSkippedDupes = skippedOnServer + skippedOnClient;
      const saved = await batchCreateInvoices(uid, brandNew);
      const riskCount = brandNew.filter((i) => i.riskFlags.length > 0).length;

      await createSyncLog(uid, {
        companyId: selectedCompany.id,
        companyName: selectedCompany.name,
        companyTaxCode: selectedCompany.taxCode,
        syncType: 'gdt_portal',
        direction,
        dateFrom,
        dateTo,
        status: 'completed',
        totalFetched: totalFoundOnGdt,
        newCount: saved,
        updatedCount: 0,
        riskCount,
        message:
          totalFoundOnGdt === 0
            ? 'Không có hóa đơn phát sinh trong khoảng ngày đã chọn.'
            : saved === 0 && totalSkippedDupes > 0
            ? `Kiểm trùng: cả ${totalFoundOnGdt} HĐ trên GDT đều đã đồng bộ trước đó — không lấy về thêm.`
            : `GDT có ${totalFoundOnGdt} HĐ: lấy mới ${saved} HĐ${totalSkippedDupes > 0 ? `, bỏ qua ${totalSkippedDupes} HĐ trùng` : ''}.`,
      });

      await touchCompanySyncStatus(selectedCompany.id, 'connected', new Date().toISOString());
      if (saved > 0) {
        await onCompanyInvoicesSynced(selectedCompany.id);
      }

      const summaryMsg =
        totalFoundOnGdt === 0
          ? 'Đã kết nối thành công nhưng không có hóa đơn nào trong khoảng thời gian này.'
          : saved === 0 && totalSkippedDupes > 0
          ? `Kiểm trùng hoàn tất: tất cả ${totalFoundOnGdt} hóa đơn trong kỳ đã tồn tại từ lần đồng bộ trước — bỏ qua ${totalSkippedDupes} hóa đơn trùng, không lấy về thêm.`
          : `Đồng bộ hoàn tất: GDT có ${totalFoundOnGdt} hóa đơn — lấy mới ${saved}${totalSkippedDupes > 0 ? `, bỏ qua ${totalSkippedDupes} hóa đơn trùng` : ''}.`;
      setGdtNotice({ type: 'success', text: summaryMsg });
      onNotify(summaryMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Đồng bộ GDT thất bại.';
      setGdtNotice({ type: 'error', text: msg });
      if (selectedCompany) {
        await createSyncLog(uid, {
          companyId: selectedCompany.id,
          companyName: selectedCompany.name,
          companyTaxCode: selectedCompany.taxCode,
          syncType: 'gdt_portal',
          direction,
          dateFrom,
          dateTo,
          status: 'failed',
          totalFetched: 0,
          newCount: 0,
          updatedCount: 0,
          riskCount: 0,
          message: msg,
        });
      }
    } finally {
      setSyncProgress(null);
      setGdtBusy(false);
    }
  }

  async function handleConfirmClearSyncedData() {
    setClearingData(true);
    try {
      const targetId = clearScope === 'selected' ? selectedCompany?.id : undefined;
      const res = await clearSyncedData(uid, companies, targetId);
      onSyncedDataCleared(targetId);
      setClearModalOpen(false);
      setGdtNotice({
        type: 'success',
        text: targetId
          ? `Đã xóa ${res.invoicesDeleted} hóa đơn và ${res.logsDeleted} nhật ký đồng bộ của ${selectedCompany?.shortName}. Bạn có thể đồng bộ lại từ đầu.`
          : `Đã xóa toàn bộ ${res.invoicesDeleted} hóa đơn và ${res.logsDeleted} nhật ký đồng bộ của tất cả doanh nghiệp. Danh sách công ty vẫn được giữ nguyên để bạn đồng bộ lại từ đầu.`,
      });
      onNotify(
        `Đã xóa ${res.invoicesDeleted} hóa đơn và ${res.logsDeleted} nhật ký đồng bộ.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa dữ liệu đã đồng bộ.');
    } finally {
      setClearingData(false);
    }
  }

  if (companies.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <p className="text-sm font-semibold text-slate-900">
          Chưa có doanh nghiệp nào để đồng bộ hóa đơn
        </p>
        <p className="text-xs text-slate-500 mt-1.5">
          Hãy thêm ít nhất một công ty khách hàng trong danh mục trước khi kéo hóa đơn hoặc nhập tệp XML / Excel.
        </p>
        <button
          type="button"
          onClick={onAddCompany}
          className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg"
        >
          Thêm doanh nghiệp ngay
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Mode Selector Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('gdt')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'gdt'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CloudDownload className="w-3.5 h-3.5" />
            Kết nối Cổng Tổng cục Thuế
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('import')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'import'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileUp className="w-3.5 h-3.5" />
            Nhập XML / ZIP / Excel GDT
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('logs')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'logs'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Lịch sử đồng bộ ({syncLogs.length})
          </button>
        </div>

        {/* Target Company Selector & Reset Synced Data Action */}
        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab !== 'logs' && (
            <>
              <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                Doanh nghiệp:
              </label>
              <select
                value={selectedCompany?.id || ''}
                onChange={(e) => setTargetCompanyId(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white max-w-[300px]"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.taxCode} — {c.shortName}
                  </option>
                ))}
              </select>
            </>
          )}
          {(invoices.length > 0 || syncLogs.length > 0) && (
            <button
              type="button"
              onClick={() => {
                setClearScope('all');
                setClearModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Xóa dữ liệu đã đồng bộ
            </button>
          )}
        </div>
      </div>

      {/* Inline Clear Synced Data Confirmation Modal */}
      {clearModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 text-red-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Xóa dữ liệu hóa đơn đã đồng bộ
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Thao tác này sẽ xóa các hóa đơn và lịch sử đồng bộ tương ứng để bạn đồng bộ lại từ đầu. Danh mục công ty khách hàng vẫn được giữ nguyên.
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                <input
                  type="radio"
                  name="clearScope"
                  checked={clearScope === 'all'}
                  onChange={() => setClearScope('all')}
                  className="mt-0.5 accent-red-600"
                />
                <div className="text-xs">
                  <div className="font-medium text-slate-900">
                    Xóa toàn bộ tất cả doanh nghiệp ({formatNumberVN(invoices.length)} hóa đơn)
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    Làm sạch hoàn toàn dữ liệu hóa đơn và nhật ký đồng bộ để bắt đầu lại từ đầu.
                  </div>
                </div>
              </label>

              {selectedCompany && (
                <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                  <input
                    type="radio"
                    name="clearScope"
                    checked={clearScope === 'selected'}
                    onChange={() => setClearScope('selected')}
                    className="mt-0.5 accent-red-600"
                  />
                  <div className="text-xs">
                    <div className="font-medium text-slate-900">
                      Chỉ xóa của {selectedCompany.taxCode} · {selectedCompany.shortName}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      Giữ nguyên dữ liệu hóa đơn của các doanh nghiệp khác.
                    </div>
                  </div>
                </label>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setClearModalOpen(false)}
                disabled={clearingData}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={handleConfirmClearSyncedData}
                disabled={clearingData}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-60"
              >
                {clearingData ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                {clearingData ? 'Đang xóa dữ liệu...' : 'Xác nhận xóa'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: Direct GDT Portal Sync */}
      {activeTab === 'gdt' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Left: Authenticate / Live Captcha */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  1. Đăng nhập Cổng Hóa đơn điện tử (hoadondientu.gdt.gov.vn)
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {hasSavedPassword && useSavedPassword
                    ? 'Tài khoản và mật khẩu cổng thuế đã được nạp sẵn từ hồ sơ công ty — bạn chỉ cần nhập mã Captcha.'
                    : 'Mật khẩu được mã hóa AES-256 nếu chọn lưu theo công ty; Token phiên chỉ giữ tạm trong bộ nhớ.'}
                </p>
              </div>
              {gdtToken && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                  Đã kết nối
                </span>
              )}
            </div>

            {gdtNotice && (
              <div
                className={`px-3.5 py-2.5 text-xs rounded-lg border leading-relaxed ${
                  gdtNotice.type === 'success'
                    ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                    : gdtNotice.type === 'error'
                    ? 'text-red-700 bg-red-50 border-red-200'
                    : 'text-slate-700 bg-slate-50 border-slate-200'
                }`}
              >
                {gdtNotice.text}
              </div>
            )}

            {gdtProfile && gdtToken && (
              <div className="px-4 py-3 bg-emerald-50/50 border border-emerald-200 rounded-lg flex items-center justify-between gap-3">
                <div className="text-xs">
                  <div className="font-semibold text-emerald-900">
                    Phiên GDT đang hoạt động: <span className="font-mono">{gdtProfile.username}</span>
                  </div>
                  {gdtProfile.name && (
                    <div className="text-emerald-700 mt-0.5">{gdtProfile.name}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setGdtToken('');
                    setGdtProfile(null);
                    setGdtNotice(null);
                    onGdtSessionChange?.(null);
                    void fetchGdtCaptcha();
                  }}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                >
                  Đổi tài khoản
                </button>
              </div>
            )}

            <form onSubmit={handleGdtLogin} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tên đăng nhập Cổng Thuế (MST)
                </label>
                <input
                  type="text"
                  value={gdtUsername}
                  onChange={(e) => setGdtUsername(e.target.value)}
                  placeholder="Nhập MST đăng nhập hoadondientu.gdt.gov.vn"
                  required
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Mật khẩu Cổng Thuế
                  </label>
                  {hasSavedPassword && (
                    <button
                      type="button"
                      onClick={() => {
                        setUseSavedPassword((prev) => !prev);
                        setGdtPassword('');
                      }}
                      className="text-[11px] font-medium text-[#0F766E] hover:text-[#115E59]"
                    >
                      {useSavedPassword ? 'Nhập mật khẩu khác' : 'Dùng mật khẩu đã lưu'}
                    </button>
                  )}
                </div>

                {hasSavedPassword && useSavedPassword ? (
                  <div className="px-3 py-2 text-xs bg-emerald-50/70 border border-emerald-200 rounded-lg flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-emerald-800 font-medium">
                      <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      Đã tự động nạp mật khẩu đã lưu từ hồ sơ công ty
                    </span>
                    <span className="font-mono text-[11px] text-emerald-700/80 select-none">
                      ••••••••
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="relative">
                      <input
                        type={showGdtPassword ? 'text' : 'password'}
                        value={gdtPassword}
                        onChange={(e) => setGdtPassword(e.target.value)}
                        placeholder="Mật khẩu tài khoản hoadondientu.gdt.gov.vn"
                        required
                        className="w-full pl-3 pr-9 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowGdtPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        aria-label={showGdtPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      >
                        {showGdtPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={savePasswordOnLogin}
                        onChange={(e) => setSavePasswordOnLogin(e.target.checked)}
                        className="w-3.5 h-3.5 accent-[#0F766E] rounded"
                      />
                      Lưu mật khẩu cổng thuế vào hồ sơ công ty này (lần sau chỉ cần nhập Captcha)
                    </label>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700">Mã xác thực Captcha</label>
                  <button
                    type="button"
                    onClick={() => void fetchGdtCaptcha()}
                    disabled={captchaLoading}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:text-[#115E59]"
                  >
                    {captchaLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    Đổi mã Captcha
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <div className="h-10 min-w-[160px] border border-slate-200 rounded-lg bg-slate-50 flex items-center justify-center px-2 overflow-hidden">
                    {captchaLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                    ) : captchaSvgUrl ? (
                      <img
                        src={captchaSvgUrl}
                        alt="Mã xác thực Captcha từ Tổng cục Thuế"
                        referrerPolicy="no-referrer"
                        className="h-9 object-contain"
                      />
                    ) : (
                      <span className="text-[11px] text-slate-400">Chưa tải Captcha</span>
                    )}
                  </div>
                  <input
                    ref={captchaInputRef}
                    type="text"
                    value={captchaValue}
                    onChange={(e) => setCaptchaValue(e.target.value)}
                    placeholder="Nhập ký tự bên trái"
                    required
                    className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={gdtBusy || !captchaKey}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors disabled:opacity-50"
              >
                {gdtBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                Đăng nhập &amp; Kết nối Cổng Tổng cục Thuế
              </button>
            </form>

            {/* Optional Bearer Token Paste Toggle */}
            <div className="pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowManualToken((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {showManualToken ? 'Ẩn ô nhập Bearer Token thủ công' : 'Hoặc dán Bearer Token trực tiếp'}
              </button>
              {showManualToken && (
                <div className="mt-2.5 space-y-2">
                  <textarea
                    rows={3}
                    value={gdtToken}
                    onChange={(e) => setGdtToken(e.target.value)}
                    placeholder="Dán chuỗi JWT Token từ hoadondientu.gdt.gov.vn..."
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleVerifyManualToken()}
                    disabled={gdtBusy || !gdtToken.trim()}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50"
                  >
                    Kiểm tra Token
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Right: Run Query */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                2. Tham số đồng bộ hóa đơn về hồ sơ công ty
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Hệ thống tự động chia nhỏ khoảng thời gian trên 30 ngày, phân trang toàn bộ hóa đơn và bỏ qua các số hóa đơn đã đồng bộ trước đó.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">Chọn nhanh kỳ kê khai</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyQuickPeriod('this_month')}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                  >
                    Tháng này
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickPeriod('last_month')}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                  >
                    Tháng trước
                  </button>
                  <button
                    type="button"
                    onClick={() => applyQuickPeriod('this_quarter')}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                  >
                    Quý này
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Từ ngày</label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Đến ngày</label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Loại hóa đơn đồng bộ
              </label>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as 'purchase' | 'sales' | 'both')}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="both">Cả hóa đơn mua vào &amp; bán ra</option>
                <option value="purchase">Chỉ hóa đơn đầu vào (Mua vào)</option>
                <option value="sales">Chỉ hóa đơn đầu ra (Bán ra)</option>
              </select>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeSco}
                  onChange={(e) => setIncludeSco(e.target.checked)}
                  className="w-4 h-4 accent-[#0F766E] rounded"
                />
                Bao gồm hóa đơn khởi tạo từ máy tính tiền (SCO)
              </label>
              <div className="flex items-start gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
                <span>
                  <span className="font-medium text-slate-800">Kiểm trùng tự động:</span> Hệ thống tự đối chiếu theo MST người bán, Mẫu số, Ký hiệu, Số hóa đơn và Mã CQT. Hóa đơn trùng với lần đồng bộ trước sẽ được bỏ qua ngay và không lấy về lại.
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handlePullFromGdt}
              disabled={gdtBusy || !gdtToken.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors disabled:opacity-50"
            >
              {gdtBusy ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <CloudDownload className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">
                {syncProgress || 'Bắt đầu đồng bộ hóa đơn từ Tổng cục Thuế'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: Batch XML / ZIP / Excel Import */}
      {activeTab === 'import' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Nhập hàng loạt từ tệp hóa đơn điện tử (XML / ZIP / Excel)
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Hỗ trợ tải cùng lúc nhiều file <span className="font-mono">.xml</span>, gói{' '}
                  <span className="font-mono">.zip</span> tải từ Viettel S-Invoice / MISA / GDT, hoặc file bảng kê{' '}
                  <span className="font-mono">.xlsx / .csv</span> xuất từ hoadondientu.gdt.gov.vn.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500">Chiều mặc định (khi nhập Excel):</span>
                <select
                  value={direction === 'sales' ? 'sales' : 'purchase'}
                  onChange={(e) => setDirection(e.target.value as 'purchase' | 'sales')}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="purchase">Hóa đơn mua vào</option>
                  <option value="sales">Hóa đơn bán ra</option>
                </select>
              </div>
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleFilesSelected(e.dataTransfer.files);
              }}
              className="border-2 border-dashed border-slate-300 hover:border-[#0F766E] rounded-xl p-8 text-center transition-colors bg-slate-50/50"
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".xml,.zip,.xlsx,.csv"
                onChange={(e) => void handleFilesSelected(e.target.files)}
                className="hidden"
              />
              <FileUp className="w-8 h-8 text-[#0F766E] mx-auto mb-2.5" />
              <p className="text-sm font-medium text-slate-900">
                Kéo thả file XML, ZIP hoặc Excel bảng kê vào đây
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Hệ thống tự động đối chiếu MST <span className="font-mono font-medium">{selectedCompany?.taxCode}</span> trong file XML để phân loại Mua vào / Bán ra và kiểm tra sai lệch cộng tiền.
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsingFiles}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors"
              >
                {parsingFiles && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Chọn tệp từ máy tính
              </button>
            </div>

            {skippedFiles.length > 0 && (
              <div className="px-4 py-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg">
                Bỏ qua {skippedFiles.length} tệp không đúng định dạng hóa đơn: {skippedFiles.join(', ')}
              </div>
            )}
          </div>

          {parsedPreview.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 bg-slate-50">
                <div className="text-xs font-semibold text-slate-900">
                  Xem trước {parsedPreview.length} hóa đơn ({importPreviewStats.newCount} hóa đơn mới
                  {importPreviewStats.duplicateCount > 0
                    ? ` · bỏ qua ${importPreviewStats.duplicateCount} hóa đơn trùng`
                    : ''}
                  ) — {selectedCompany?.shortName}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setParsedPreview([])}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200 rounded-lg"
                  >
                    Hủy danh sách
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitImport}
                    disabled={savingImport || importPreviewStats.newCount === 0}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg disabled:opacity-50"
                  >
                    {savingImport ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    {importPreviewStats.newCount > 0
                      ? `Lưu ${importPreviewStats.newCount} hóa đơn mới`
                      : 'Tất cả đều trùng'}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-4 font-medium">Loại</th>
                      <th className="py-2 px-4 font-medium">Ký hiệu / Số</th>
                      <th className="py-2 px-4 font-medium">Ngày lập</th>
                      <th className="py-2 px-4 font-medium">Đối tác</th>
                      <th className="py-2 px-4 font-medium text-right">Tổng tiền</th>
                      <th className="py-2 px-4 font-medium">Kiểm tra tự động</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedPreview.map((inv, idx) => {
                      const isDup = importPreviewStats.duplicateFlags[idx];
                      return (
                        <tr
                          key={`${inv.invoiceNumber}-${idx}`}
                          className={isDup ? 'bg-slate-50/70 text-slate-400' : ''}
                        >
                          <td className="py-2 px-4 whitespace-nowrap">
                            {inv.direction === 'purchase' ? 'Mua vào' : 'Bán ra'}
                          </td>
                          <td className="py-2 px-4 font-mono whitespace-nowrap">
                            {inv.templateCode}/{inv.serialNumber} — {inv.invoiceNumber}
                          </td>
                          <td className="py-2 px-4 font-mono whitespace-nowrap">
                            {formatDateVN(inv.issueDate)}
                          </td>
                          <td className="py-2 px-4 max-w-[220px] truncate">{inv.partnerName}</td>
                          <td className="py-2 px-4 text-right font-mono font-medium">
                            {formatNumberVN(inv.totalAmount)}
                          </td>
                          <td className="py-2 px-4 whitespace-nowrap">
                            {isDup ? (
                              <span className="text-amber-700 font-medium">
                                Trùng — sẽ bỏ qua
                              </span>
                            ) : inv.riskFlags.length > 0 ? (
                              <span className="inline-flex items-center gap-1 text-red-600 font-medium">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {inv.riskFlags.length} cảnh báo
                              </span>
                            ) : (
                              <span className="text-emerald-700">Hợp lệ (Mới)</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Sync Audit Logs */}
      {activeTab === 'logs' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {syncLogs.length === 0 ? (
            <div className="py-12 px-6 text-center text-xs text-slate-500">
              Chưa có lịch sử đồng bộ nào được ghi nhận.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Thời gian</th>
                    <th className="py-2.5 px-4 font-semibold">Doanh nghiệp</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Hình thức</th>
                    <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Số HĐ mới</th>
                    <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Cảnh báo</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Kết quả</th>
                    <th className="py-2.5 px-4 font-semibold">Chi tiết phiên</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {syncLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                        {formatTimestampVN(log.createdAt)}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{log.companyName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{log.companyTaxCode}</div>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-slate-700">
                        {log.syncType === 'gdt_portal'
                          ? 'Cổng GDT'
                          : log.syncType === 'xml_import'
                          ? 'Nhập XML/ZIP'
                          : log.syncType === 'excel_import'
                          ? 'Nhập Excel'
                          : 'Đồng bộ hàng loạt'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-900">
                        {formatNumberVN(log.newCount)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-red-600">
                        {log.riskCount > 0 ? formatNumberVN(log.riskCount) : '0'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            log.status === 'completed'
                              ? 'text-emerald-700'
                              : log.status === 'partial'
                              ? 'text-amber-700'
                              : 'text-red-600'
                          }`}
                        >
                          {log.status === 'completed'
                            ? 'Thành công'
                            : log.status === 'partial'
                            ? 'Hoàn tất một phần'
                            : 'Thất bại'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 max-w-xs truncate">
                        {log.message}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
