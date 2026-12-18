import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  CloudDownload,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FileUp,
  FolderOpen,
  Loader2,
  Pencil,
  Printer,
  SearchCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  getDesktopBridge,
  isDesktopLocalMode,
  saveOriginalXmlToArchive,
} from '../desktopMode';
import {
  deleteInvoice,
  getApiAuthHeaders,
  updateInvoiceAccounting,
  updateInvoiceDetailEnrichment,
  updateInvoiceProviderInfo,
} from '../firebase';
import { parseApiJson } from '../utils/apiResponse';
import { ARCHIVE_ROOT_DIRNAME, getInvoiceArchiveLocation } from '../utils/invoiceArchiveLayout';
import {
  ACCOUNTING_STATUS_LABELS,
  CQT_STATUS_LABELS,
  FIELD_LIMITS,
  INVOICE_STATUS_LABELS,
  PARTNER_TAX_STATUS_LABELS,
  PATTERNS,
  RISK_FLAG_LABELS,
  type AccountingStatus,
  type Company,
  type Invoice,
  type PartnerTaxStatus,
} from '../types';
import {
  buildPrefilledProviderLookupUrl,
  findProviderByTaxCode,
  findProviderByUrlOrText,
  KNOWN_EINVOICE_PROVIDERS,
  normalizeWebHttpUrl,
} from '../utils/einvoiceProvider';
import { formatDateVN, formatNumberVN, formatVnd, roundMoney } from '../utils/formatters';
import {
  computeRiskFlags,
  downloadInvoiceXml,
  extractGdtInvoiceDetailPatch,
  parseVietnameseXmlInvoice,
  recomputeInvoiceFromLocalItems,
} from '../utils/invoiceParser';
import {
  InvoicePrintPreviewModal,
  type ProviderFeedbackNotice,
} from './InvoicePrintPreviewModal';

interface InvoiceDetailDrawerProps {
  invoice: Invoice | null;
  company?: Company | null;
  gdtToken?: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onNavigateToGdtLogin?: (companyId: string) => void;
  onInvoiceUpdated?: (updated: Invoice) => void;
  onInvoiceDeleted?: (invoiceId: string) => void;
}

export function InvoiceDetailDrawer({
  invoice,
  company,
  gdtToken,
  onClose,
  onNotify,
  onNavigateToGdtLogin,
  onInvoiceUpdated,
  onInvoiceDeleted,
}: InvoiceDetailDrawerProps) {
  const [accountingStatus, setAccountingStatus] = useState<AccountingStatus>('unprocessed');
  const [partnerTaxStatus, setPartnerTaxStatus] = useState<PartnerTaxStatus>('active');
  const [accountingNote, setAccountingNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [checkingMst, setCheckingMst] = useState(false);
  const [mstCheckMessage, setMstCheckMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [fetchingDetail, setFetchingDetail] = useState(false);
  const [detailNotice, setDetailNotice] = useState<string | null>(null);
  const [downloadingProvider, setDownloadingProvider] = useState(false);
  const [providerNotice, setProviderNotice] = useState<
    (ProviderFeedbackNotice & {
      secretCode?: string;
      sellerTaxCode?: string;
      archivedRelPath?: string | null;
    }) | null
  >(null);
  const [editingProvider, setEditingProvider] = useState(false);
  const [savingProvider, setSavingProvider] = useState(false);
  const [draftProviderTaxCode, setDraftProviderTaxCode] = useState('');
  const [draftProviderName, setDraftProviderName] = useState('');
  const [draftLookupUrl, setDraftLookupUrl] = useState('');
  const [draftSecretCode, setDraftSecretCode] = useState('');
  const [copiedField, setCopiedField] = useState<'secret' | 'mst' | null>(null);
  const xmlFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!invoice) return;
    setAccountingStatus(invoice.accountingStatus);
    setPartnerTaxStatus(invoice.partnerTaxStatus);
    setAccountingNote(invoice.accountingNote || '');
    setMstCheckMessage(null);
    setConfirmDelete(false);
    setPrintPreviewOpen(false);
    setDetailNotice(null);
    setProviderNotice(null);
    setEditingProvider(false);
    setDraftProviderTaxCode(invoice.providerTaxCode || '');
    setDraftProviderName(invoice.providerName || '');
    setDraftLookupUrl(invoice.providerLookupUrl || '');
    setDraftSecretCode(invoice.providerSecretCode || '');
    setCopiedField(null);
  }, [invoice]);

  if (!invoice) return null;
  const activeInvoice = invoice;

  async function handleSaveAccounting() {
    setSaving(true);
    try {
      const updatedRiskFlags = computeRiskFlags(
        {
          ...activeInvoice,
          partnerTaxStatus,
        },
        []
      );
      await updateInvoiceAccounting(activeInvoice.id, {
        accountingStatus,
        accountingNote,
        partnerTaxStatus,
        riskFlags: updatedRiskFlags,
      });
      onInvoiceUpdated?.({
        ...activeInvoice,
        accountingStatus,
        accountingNote,
        partnerTaxStatus,
        riskFlags: updatedRiskFlags,
      });
      onNotify('Đã cập nhật trạng thái hạch toán & ghi chú hóa đơn.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể lưu thay đổi.');
    } finally {
      setSaving(false);
    }
  }

  async function handleVerifyPartnerMst() {
    const mst = activeInvoice.partnerTaxCode.trim();
    if (!PATTERNS.taxCode.test(mst)) {
      setMstCheckMessage('Hóa đơn không có mã số thuế đối tác hợp lệ (10 số) để tra cứu.');
      return;
    }
    setCheckingMst(true);
    setMstCheckMessage(null);
    try {
      const authHeaders = await getApiAuthHeaders();
      const res = await fetch('/api/taxpayer/lookup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ taxCode: mst }),
      });
      const json = await parseApiJson<{
        found?: boolean;
        name?: string;
        address?: string;
      }>(res, 'Không thể kết nối dịch vụ tra cứu MST lúc này');
      if (res.ok && json.found) {
        setPartnerTaxStatus('active');
        setMstCheckMessage(`Đã xác minh: ${json.name || mst} — Đang hoạt động trong CSDL doanh nghiệp.`);
      } else {
        setMstCheckMessage(
          json.error || 'Không tìm thấy trên CSDL tra cứu nhanh. Cần đối chiếu trực tiếp tại tratuunnt.gdt.gov.vn.'
        );
      }
    } catch (err) {
      setMstCheckMessage(
        err instanceof Error ? err.message : 'Không thể kết nối dịch vụ tra cứu MST lúc này.'
      );
    } finally {
      setCheckingMst(false);
    }
  }

  async function handleFetchDetailFromGdt() {
    if (!gdtToken) {
      setDetailNotice(
        'Bạn chưa có phiên đăng nhập Cổng Thuế đang mở cho doanh nghiệp này. Hãy đăng nhập tại Đồng bộ & Nhập file hoặc nạp trực tiếp file XML gốc tải từ Cổng Thuế.'
      );
      return;
    }
    const sellerTaxCode =
      activeInvoice.direction === 'purchase'
        ? activeInvoice.partnerTaxCode
        : activeInvoice.companyTaxCode;
    if (!sellerTaxCode) {
      setDetailNotice('Thiếu mã số thuế người bán để truy vấn chi tiết từ Cổng Thuế.');
      return;
    }

    setFetchingDetail(true);
    setDetailNotice(null);
    try {
      const authHeaders = await getApiAuthHeaders();
      const res = await fetch('/api/gdt/invoice-detail', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          gdtToken,
          nbmst: sellerTaxCode,
          khhdon: activeInvoice.serialNumber,
          shdon: activeInvoice.invoiceNumber,
          khmshdon: activeInvoice.templateCode,
        }),
      });
      const json = await parseApiJson<{
        detail?: Record<string, unknown>;
      }>(res, 'Không tải được chi tiết hóa đơn từ Cổng Tổng cục Thuế');
      if (!res.ok || !json.detail) {
        setDetailNotice(
          json.error || 'Không tải được chi tiết hóa đơn từ Cổng Tổng cục Thuế.'
        );
        return;
      }

      const patch = extractGdtInvoiceDetailPatch(json.detail, activeInvoice);
      await updateInvoiceDetailEnrichment(activeInvoice.id, patch);
      onInvoiceUpdated?.({
        ...activeInvoice,
        ...patch,
      });
      onNotify(
        `Đã tải đầy đủ chi tiết hóa đơn (${patch.items.length} dòng hàng, ${patch.fees.length} khoản phí/lệ phí) từ Cổng Tổng cục Thuế.`
      );
    } catch (err) {
      setDetailNotice(
        err instanceof Error ? err.message : 'Lỗi khi tải chi tiết hóa đơn từ Cổng Thuế.'
      );
    } finally {
      setFetchingDetail(false);
    }
  }

  function downloadProviderBlobFile(
    fileName: string,
    mimeType: string,
    payload: string,
    isBase64: boolean
  ) {
    let blob: Blob;
    if (isBase64) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      blob = new Blob([bytes], { type: mimeType || 'application/pdf' });
    } else {
      blob = new Blob([payload], { type: mimeType || 'text/html;charset=utf-8' });
    }
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }

  async function handleCopyText(value: string, label: string, field: 'secret' | 'mst') {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      onNotify(`Đã sao chép ${label}.`);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      onNotify(`Không thể tự sao chép ${label}, bạn hãy chọn và copy trực tiếp.`);
    }
  }

  async function handleSaveProviderInfo() {
    const cleanUrl = draftLookupUrl.trim() ? normalizeWebHttpUrl(draftLookupUrl) : '';
    if (draftLookupUrl.trim() && !cleanUrl) {
      setProviderNotice({
        type: 'error',
        message: 'Link tra cứu phải bắt đầu bằng https:// hoặc http:// và không chứa ký tự không hợp lệ.',
      });
      return;
    }
    const cleanTax = draftProviderTaxCode.replace(/[^0-9-]/g, '').slice(0, FIELD_LIMITS.providerTaxCodeMax);
    const matchedKnown =
      findProviderByTaxCode(cleanTax) ||
      findProviderByUrlOrText(cleanUrl) ||
      findProviderByUrlOrText(draftProviderName);

    const updates = {
      providerTaxCode: cleanTax || matchedKnown?.taxCode || '',
      providerName: (draftProviderName.trim() || matchedKnown?.name || '').slice(
        0,
        FIELD_LIMITS.providerNameMax
      ),
      providerLookupUrl: cleanUrl || matchedKnown?.defaultLookupUrl || '',
      providerSecretCode: draftSecretCode.trim().slice(0, FIELD_LIMITS.providerSecretCodeMax),
    };

    setSavingProvider(true);
    setProviderNotice(null);
    try {
      await updateInvoiceProviderInfo(activeInvoice.id, updates);
      onInvoiceUpdated?.({
        ...activeInvoice,
        ...updates,
      });
      setEditingProvider(false);
      onNotify('Đã lưu thông tin tra cứu nhà cung cấp hóa đơn điện tử.');
    } catch (err) {
      setProviderNotice({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Không thể lưu thông tin nhà cung cấp lúc này.',
      });
    } finally {
      setSavingProvider(false);
    }
  }

  async function handleDownloadFromProvider() {
    const sellerTaxCode =
      activeInvoice.direction === 'purchase'
        ? activeInvoice.partnerTaxCode
        : activeInvoice.companyTaxCode;

    if (
      !activeInvoice.providerLookupUrl &&
      !activeInvoice.providerSecretCode &&
      !activeInvoice.providerTaxCode &&
      !activeInvoice.providerName
    ) {
      setEditingProvider(true);
      setProviderNotice({
        type: 'info',
        message:
          'Hóa đơn đồng bộ tóm tắt chưa có Link tra cứu / Mã bí mật. Hãy bấm "Nạp XML gốc" hoặc nhập thông tin bên dưới để tải bản thể hiện từ nhà cung cấp.',
      });
      return;
    }

    setDownloadingProvider(true);
    setProviderNotice(null);
    try {
      const authHeaders = await getApiAuthHeaders();
      const res = await fetch('/api/provider/fetch-representation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          invoiceId: activeInvoice.id,
          lookupUrl: activeInvoice.providerLookupUrl || '',
          secretCode: activeInvoice.providerSecretCode || '',
          providerTaxCode: activeInvoice.providerTaxCode || '',
          providerName: activeInvoice.providerName || '',
          sellerTaxCode: sellerTaxCode || '',
          invoiceNumber: activeInvoice.invoiceNumber,
          serialNumber: activeInvoice.serialNumber,
          templateCode: activeInvoice.templateCode,
        }),
      });

      const data = await parseApiJson<{
        status?: 'file' | 'html_viewer' | 'portal_required';
        fileName?: string;
        mimeType?: string;
        base64?: string;
        html?: string;
        portalUrl?: string;
        providerName?: string;
        secretCode?: string;
        sellerTaxCode?: string;
        archivedRelPath?: string | null;
        message?: string;
      }>(res, 'Không thể kết nối cổng nhà cung cấp hóa đơn điện tử lúc này');

      if (!res.ok) {
        setProviderNotice({
          type: 'error',
          message: data.error || 'Không thể tải bản thể hiện từ cổng nhà cung cấp.',
        });
        return;
      }

      if (data.status === 'file' && data.base64) {
        const fileName =
          data.fileName ||
          `BanTheHien_${activeInvoice.serialNumber}_${activeInvoice.invoiceNumber}.pdf`;
        downloadProviderBlobFile(
          fileName,
          data.mimeType || 'application/pdf',
          data.base64,
          true
        );
        const savedSuffix = data.archivedRelPath
          ? ' Đã lưu tự động vào thư mục hồ sơ công ty.'
          : '';
        const msg = `Đã tải xuống bản thể hiện gốc (${fileName}) từ ${
          data.providerName || activeInvoice.providerName || 'nhà cung cấp HĐĐT'
        }.${savedSuffix}`;
        setProviderNotice({
          type: 'info',
          message: msg,
          portalUrl: data.portalUrl,
          archivedRelPath: data.archivedRelPath || null,
        });
        onNotify(msg);
        return;
      }

      if (data.status === 'html_viewer' && data.html) {
        const fileName =
          data.fileName ||
          `BanTheHien_NCC_${activeInvoice.serialNumber}_${activeInvoice.invoiceNumber}.html`;
        downloadProviderBlobFile(fileName, 'text/html;charset=utf-8', data.html, false);
        const savedSuffix = data.archivedRelPath
          ? ' Đã lưu tự động vào thư mục hồ sơ công ty.'
          : '';
        const msg = `Đã tải xuống bản thể hiện HTML gốc (${fileName}) từ ${
          data.providerName || activeInvoice.providerName || 'nhà cung cấp HĐĐT'
        }.${savedSuffix}`;
        setProviderNotice({
          type: 'info',
          message: msg,
          portalUrl: data.portalUrl,
          archivedRelPath: data.archivedRelPath || null,
        });
        onNotify(msg);
        return;
      }

      setProviderNotice({
        type: 'portal',
        message:
          data.message ||
          'Cổng tra cứu của nhà cung cấp yêu cầu xác nhận Captcha trực tiếp. Hãy mở cổng tra cứu và dán Mã bí mật.',
        portalUrl:
          data.portalUrl ||
          buildPrefilledProviderLookupUrl(activeInvoice) ||
          activeInvoice.providerLookupUrl,
        secretCode: data.secretCode || activeInvoice.providerSecretCode,
        sellerTaxCode: data.sellerTaxCode || sellerTaxCode,
      });
    } catch (err) {
      setProviderNotice({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Không thể tải bản thể hiện từ cổng nhà cung cấp.',
      });
    } finally {
      setDownloadingProvider(false);
    }
  }

  async function handleUploadXmlDetail(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setFetchingDetail(true);
    setDetailNotice(null);
    try {
      const xmlText = await file.text();
      const fallbackCompany: Company = company || {
        id: activeInvoice.companyId,
        ownerId: activeInvoice.ownerId,
        taxCode: activeInvoice.companyTaxCode,
        name: activeInvoice.companyName,
        shortName: activeInvoice.companyName,
        address: '',
        taxOffice: '',
        filingPeriod: 'quarterly',
        gdtUsername: activeInvoice.companyTaxCode,
        providerType: 'gdt',
        connectionStatus: 'connected',
        autoSyncEnabled: false,
        assignedStaff: '',
        lastSyncAt: '',
        notes: '',
      };
      const parsed = parseVietnameseXmlInvoice(
        xmlText,
        fallbackCompany,
        activeInvoice.direction,
        []
      );
      if (!parsed) {
        setDetailNotice('Tệp XML không đúng định dạng hóa đơn điện tử theo quy định của Chính phủ và Bộ Tài chính.');
        return;
      }
      const patch = {
        subtotal: parsed.subtotal || activeInvoice.subtotal,
        vatAmount: parsed.vatAmount,
        totalAmount: parsed.totalAmount || activeInvoice.totalAmount,
        discountAmount: parsed.discountAmount || 0,
        feeAmount: parsed.feeAmount || 0,
        fees: parsed.fees || [],
        items: parsed.items.length > 0 ? parsed.items : activeInvoice.items,
        cqtCode: parsed.cqtCode || activeInvoice.cqtCode,
        providerTaxCode: parsed.providerTaxCode || activeInvoice.providerTaxCode || '',
        providerName: parsed.providerName || activeInvoice.providerName || '',
        providerLookupUrl: parsed.providerLookupUrl || activeInvoice.providerLookupUrl || '',
        providerSecretCode: parsed.providerSecretCode || activeInvoice.providerSecretCode || '',
        riskFlags: computeRiskFlags(
          {
            ...activeInvoice,
            subtotal: parsed.subtotal || activeInvoice.subtotal,
            vatAmount: parsed.vatAmount,
            totalAmount: parsed.totalAmount || activeInvoice.totalAmount,
            discountAmount: parsed.discountAmount || 0,
            feeAmount: parsed.feeAmount || 0,
            cqtCode: parsed.cqtCode || activeInvoice.cqtCode,
          },
          []
        ),
      };
      await updateInvoiceDetailEnrichment(activeInvoice.id, patch);
      if (isDesktopLocalMode()) {
        void saveOriginalXmlToArchive(activeInvoice.id, xmlText).catch(() => {});
      }
      setDraftProviderTaxCode(patch.providerTaxCode);
      setDraftProviderName(patch.providerName);
      setDraftLookupUrl(patch.providerLookupUrl);
      setDraftSecretCode(patch.providerSecretCode);
      onInvoiceUpdated?.({
        ...activeInvoice,
        ...patch,
      });
      onNotify(
        `Đã cập nhật chi tiết từ XML gốc (${patch.items.length} dòng hàng, ${patch.fees.length} khoản phí/lệ phí${
          patch.providerLookupUrl || patch.providerSecretCode ? ', kèm thông tin tra cứu NCC' : ''
        }).`
      );
    } catch (err) {
      setDetailNotice(err instanceof Error ? err.message : 'Không thể đọc tệp XML gốc.');
    } finally {
      setFetchingDetail(false);
      if (xmlFileRef.current) xmlFileRef.current.value = '';
    }
  }

  async function handleRecalculateFromItems() {
    setFetchingDetail(true);
    setDetailNotice(null);
    try {
      const patch = recomputeInvoiceFromLocalItems(activeInvoice);
      await updateInvoiceDetailEnrichment(activeInvoice.id, patch);
      onInvoiceUpdated?.({
        ...activeInvoice,
        ...patch,
      });
      onNotify(
        `Đã tính lại tiền hàng (${formatVnd(patch.subtotal)}) và chiết khấu / giảm thuế (${formatVnd(patch.discountAmount)}) từ chi tiết dòng hàng.`
      );
    } catch (err) {
      setDetailNotice(
        err instanceof Error ? err.message : 'Không thể tính lại số liệu từ dòng hàng.'
      );
    } finally {
      setFetchingDetail(false);
    }
  }

  async function handleDelete() {
    setSaving(true);
    try {
      await deleteInvoice(activeInvoice.id);
      onInvoiceDeleted?.(activeInvoice.id);
      onNotify(`Đã xóa hóa đơn số ${activeInvoice.invoiceNumber}.`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa hóa đơn.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40">
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>{activeInvoice.direction === 'purchase' ? 'Hóa đơn mua vào' : 'Hóa đơn bán ra'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{activeInvoice.companyTaxCode}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{activeInvoice.companyName}</span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mt-1 font-mono">
              {activeInvoice.templateCode}/{activeInvoice.serialNumber} — Số {activeInvoice.invoiceNumber}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg transition-colors shrink-0"
            aria-label="Đóng chi tiết"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Risk Warning Section (No thick left accent border; clean hairline border) */}
          {activeInvoice.riskFlags.length > 0 && (
            <div className="p-4 bg-red-50/70 border border-red-200 rounded-lg">
              <div className="flex items-center gap-2 text-sm font-semibold text-red-800 mb-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                Phát hiện {activeInvoice.riskFlags.length} cảnh báo cần kiểm tra trước khi kê khai
              </div>
              <ul className="space-y-1 text-xs text-red-700 list-disc pl-5">
                {activeInvoice.riskFlags.map((flag) => (
                  <li key={flag}>{RISK_FLAG_LABELS[flag] || flag}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Core Invoice Metadata Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200">
            <div>
              <div className="text-xs text-slate-500">Ngày lập hóa đơn</div>
              <div className="text-sm font-mono font-medium text-slate-900 mt-1">
                {formatDateVN(activeInvoice.issueDate)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Trạng thái HĐĐT</div>
              <div
                className={`text-sm font-medium mt-1 ${
                  activeInvoice.invoiceStatus === 'cancelled'
                    ? 'text-red-600'
                    : activeInvoice.invoiceStatus === 'new'
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                }`}
              >
                {INVOICE_STATUS_LABELS[activeInvoice.invoiceStatus]}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Tình trạng CQT</div>
              <div className="text-sm font-medium text-slate-900 mt-1">
                {CQT_STATUS_LABELS[activeInvoice.cqtStatus]}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Thanh toán / Tiền tệ</div>
              <div className="text-sm font-medium text-slate-900 mt-1">
                {activeInvoice.paymentMethod} · {activeInvoice.currency}
              </div>
            </div>
          </div>

          {/* Partner Block */}
          <div className="space-y-2 pb-5 border-b border-slate-200">
            <div className="flex items-center justify-between gap-4">
              <h3 className="text-xs font-semibold text-slate-500">
                {activeInvoice.direction === 'purchase' ? 'Đơn vị bán hàng (Nhà cung cấp)' : 'Đơn vị mua hàng (Khách hàng)'}
              </h3>
              <button
                type="button"
                onClick={handleVerifyPartnerMst}
                disabled={checkingMst}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E] hover:text-[#115E59] whitespace-nowrap"
              >
                {checkingMst ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <SearchCheck className="w-3.5 h-3.5" />
                )}
                Kiểm tra MST đối tác
              </button>
            </div>
            <div className="text-sm font-semibold text-slate-900">{activeInvoice.partnerName}</div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>
                MST: <span className="font-mono font-medium text-slate-900">{activeInvoice.partnerTaxCode || 'Không có MST'}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  partnerTaxStatus === 'closed_risk'
                    ? 'text-red-600 font-medium'
                    : partnerTaxStatus === 'suspended'
                    ? 'text-amber-700 font-medium'
                    : 'text-emerald-700 font-medium'
                }
              >
                {PARTNER_TAX_STATUS_LABELS[partnerTaxStatus]}
              </span>
            </div>
            {activeInvoice.partnerAddress && (
              <div className="text-xs text-slate-500">Địa chỉ: {activeInvoice.partnerAddress}</div>
            )}
            {activeInvoice.cqtCode && (
              <div className="text-xs text-slate-500">
                Mã CQT: <span className="font-mono text-slate-700 break-all">{activeInvoice.cqtCode}</span>
              </div>
            )}
            {mstCheckMessage && (
              <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 mt-2">
                {mstCheckMessage}
              </p>
            )}
          </div>

          {/* E-Invoice Service Provider & Original Representation Download Block */}
          {(() => {
            const sellerMst =
              activeInvoice.direction === 'purchase'
                ? activeInvoice.partnerTaxCode
                : activeInvoice.companyTaxCode;
            const resolvedKnown =
              findProviderByTaxCode(activeInvoice.providerTaxCode) ||
              findProviderByUrlOrText(activeInvoice.providerLookupUrl) ||
              findProviderByUrlOrText(activeInvoice.providerName);
            const displayProviderName =
              activeInvoice.providerName || resolvedKnown?.name || '';
            const prefilledPortalUrl = normalizeWebHttpUrl(
              buildPrefilledProviderLookupUrl(activeInvoice)
            );
            const hasProviderMeta = Boolean(
              displayProviderName ||
                activeInvoice.providerTaxCode ||
                prefilledPortalUrl ||
                activeInvoice.providerSecretCode
            );

            return (
              <div className="space-y-3 pb-5 border-b border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-slate-500" />
                    <h3 className="text-xs font-semibold text-slate-500">
                      Nhà cung cấp HĐĐT &amp; Bản thể hiện gốc
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingProvider((prev) => !prev)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      <Pencil className="w-3 h-3" />
                      {editingProvider
                        ? 'Đóng sửa'
                        : hasProviderMeta
                        ? 'Sửa thông tin tra cứu'
                        : 'Nhập link / mã tra cứu'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadFromProvider()}
                      disabled={downloadingProvider}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      {downloadingProvider ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileDown className="w-3.5 h-3.5" />
                      )}
                      Tải bản thể hiện từ NCC
                    </button>
                  </div>
                </div>

                {!editingProvider && hasProviderMeta && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
                    {(displayProviderName || activeInvoice.providerTaxCode) && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-500">Đơn vị giải pháp (NCC):</span>
                        <span className="font-medium text-slate-900 text-right">
                          {displayProviderName || 'Chưa rõ tên NCC'}
                          {activeInvoice.providerTaxCode && (
                            <span className="font-mono text-slate-500 ml-1.5">
                              ({activeInvoice.providerTaxCode})
                            </span>
                          )}
                        </span>
                      </div>
                    )}

                    {prefilledPortalUrl && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-500">Link tra cứu:</span>
                        <a
                          href={prefilledPortalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[#0F766E] hover:underline break-all text-right"
                        >
                          <span className="truncate max-w-[320px]">{prefilledPortalUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </div>
                    )}

                    {activeInvoice.providerSecretCode && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-500">Mã bí mật / tra cứu:</span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-slate-900 bg-white border border-slate-200 px-2 py-0.5 rounded">
                            {activeInvoice.providerSecretCode}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyText(
                                activeInvoice.providerSecretCode || '',
                                'Mã bí mật / tra cứu',
                                'secret'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded"
                            title="Sao chép Mã bí mật"
                          >
                            {copiedField === 'secret' ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            Copy
                          </button>
                        </div>
                      </div>
                    )}

                    {sellerMst && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-500">MST người bán (tra cứu NCC):</span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-slate-800">{sellerMst}</span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyText(sellerMst, 'MST người bán', 'mst')
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded"
                          >
                            {copiedField === 'mst' ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            Copy
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!editingProvider && !hasProviderMeta && (
                  <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
                    Chưa có Link tra cứu và Mã bí mật từ tệp XML của nhà cung cấp (MISA meInvoice, Viettel S-Invoice, VNPT-Invoice,...). Bạn có thể bấm{' '}
                    <span className="font-medium text-slate-700">Tải chi tiết hàng &amp; phí từ GDT</span>,{' '}
                    <span className="font-medium text-slate-700">Nạp XML gốc</span> hoặc bấm{' '}
                    <span className="font-medium text-slate-700">Nhập link / mã tra cứu</span> để lưu.
                  </p>
                )}

                {editingProvider && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          Chọn nhanh NCC phổ biến
                        </label>
                        <select
                          value={
                            KNOWN_EINVOICE_PROVIDERS.find(
                              (p) => p.taxCode === draftProviderTaxCode
                            )?.taxCode || ''
                          }
                          onChange={(e) => {
                            const selected = findProviderByTaxCode(e.target.value);
                            if (selected) {
                              setDraftProviderTaxCode(selected.taxCode);
                              setDraftProviderName(selected.name);
                              if (!draftLookupUrl.trim()) {
                                setDraftLookupUrl(selected.defaultLookupUrl);
                              }
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25"
                        >
                          <option value="">-- Chọn nhà cung cấp hoặc nhập tay --</option>
                          {KNOWN_EINVOICE_PROVIDERS.map((p) => (
                            <option key={p.taxCode} value={p.taxCode}>
                              {p.shortName} ({p.taxCode})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          MST tổ chức cung cấp giải pháp
                        </label>
                        <input
                          type="text"
                          value={draftProviderTaxCode}
                          onChange={(e) => setDraftProviderTaxCode(e.target.value)}
                          maxLength={FIELD_LIMITS.providerTaxCodeMax}
                          placeholder="Ví dụ: 0101243150 (MISA)"
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          Tên nhà cung cấp HĐĐT
                        </label>
                        <input
                          type="text"
                          value={draftProviderName}
                          onChange={(e) => setDraftProviderName(e.target.value)}
                          maxLength={FIELD_LIMITS.providerNameMax}
                          placeholder="MISA meInvoice / Viettel S-Invoice..."
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25"
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          Mã bí mật / Mã tra cứu
                        </label>
                        <input
                          type="text"
                          value={draftSecretCode}
                          onChange={(e) => setDraftSecretCode(e.target.value)}
                          maxLength={FIELD_LIMITS.providerSecretCodeMax}
                          placeholder="Mã trong <TTKhac> của XML"
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Link tra cứu hóa đơn (URL)
                      </label>
                      <input
                        type="url"
                        value={draftLookupUrl}
                        onChange={(e) => setDraftLookupUrl(e.target.value)}
                        maxLength={FIELD_LIMITS.providerLookupUrlMax}
                        placeholder="https://www.meinvoice.vn/tra-cuu/ hoặc cổng tra cứu trên XML"
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingProvider(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200/60 rounded-md"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveProviderInfo()}
                        disabled={savingProvider}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-md disabled:opacity-50"
                      >
                        {savingProvider && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Lưu thông tin tra cứu
                      </button>
                    </div>
                  </div>
                )}

                {providerNotice && (
                  <div
                    className={`p-3 rounded-lg border text-xs space-y-2 ${
                      providerNotice.type === 'error'
                        ? 'bg-red-50 border-red-200 text-red-800'
                        : providerNotice.type === 'portal'
                        ? 'bg-indigo-50 border-indigo-200 text-indigo-950'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    }`}
                  >
                    <div>{providerNotice.message}</div>
                    {providerNotice.archivedRelPath &&
                      getDesktopBridge()?.openArchiveItem && (
                        <div className="pt-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              void getDesktopBridge()?.openArchiveItem?.(
                                providerNotice.archivedRelPath || '',
                                true
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-md"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            Mở vị trí tệp trong thư mục
                          </button>
                        </div>
                      )}
                    {providerNotice.type === 'portal' && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {providerNotice.portalUrl && normalizeWebHttpUrl(providerNotice.portalUrl) && (
                          <a
                            href={normalizeWebHttpUrl(providerNotice.portalUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-md transition-colors whitespace-nowrap"
                          >
                            Mở cổng tra cứu NCC
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {providerNotice.secretCode && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyText(
                                providerNotice.secretCode || '',
                                'Mã bí mật / tra cứu',
                                'secret'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-900 bg-white border border-indigo-200 hover:bg-indigo-100 rounded-md"
                          >
                            <Copy className="w-3 h-3" />
                            Copy Mã: <span className="font-mono">{providerNotice.secretCode}</span>
                          </button>
                        )}
                        {providerNotice.sellerTaxCode && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyText(
                                providerNotice.sellerTaxCode || '',
                                'MST người bán',
                                'mst'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-900 bg-white border border-indigo-200 hover:bg-indigo-100 rounded-md"
                          >
                            <Copy className="w-3 h-3" />
                            Copy MST bán:{' '}
                            <span className="font-mono">{providerNotice.sellerTaxCode}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Line Items Table */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-xs font-semibold text-slate-500">
                Chi tiết hàng hóa, dịch vụ ({activeInvoice.items.length} dòng)
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={xmlFileRef}
                  type="file"
                  accept=".xml"
                  onChange={(e) => void handleUploadXmlDetail(e.target.files)}
                  className="hidden"
                />
                {activeInvoice.subtotal === 0 && activeInvoice.items.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleRecalculateFromItems()}
                      disabled={fetchingDetail}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 hover:text-amber-950 whitespace-nowrap disabled:opacity-50"
                    >
                      <Calculator className="w-3.5 h-3.5" />
                      Tính lại từ dòng hàng
                    </button>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void handleFetchDetailFromGdt()}
                  disabled={fetchingDetail}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E] hover:text-[#115E59] whitespace-nowrap disabled:opacity-50"
                >
                  {fetchingDetail ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5" />
                  )}
                  Tải chi tiết hàng &amp; phí từ GDT
                </button>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => xmlFileRef.current?.click()}
                  disabled={fetchingDetail}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap disabled:opacity-50"
                >
                  <FileUp className="w-3.5 h-3.5" />
                  Nạp XML gốc
                </button>
              </div>
            </div>

            {detailNotice && (
              <div className="mb-3 px-3 py-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-2">
                <span>{detailNotice}</span>
                {!gdtToken && onNavigateToGdtLogin && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateToGdtLogin(activeInvoice.companyId);
                    }}
                    className="font-semibold text-[#0F766E] hover:underline whitespace-nowrap"
                  >
                    Đi tới đăng nhập Cổng Thuế
                  </button>
                )}
              </div>
            )}
            {activeInvoice.items.length > 0 ? (
              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-3 font-medium w-10">STT</th>
                      <th className="py-2 px-3 font-medium">Tên hàng hóa, dịch vụ</th>
                      <th className="py-2 px-3 font-medium text-right">SL</th>
                      <th className="py-2 px-3 font-medium text-right">Đơn giá</th>
                      <th className="py-2 px-3 font-medium text-right">VAT</th>
                      <th className="py-2 px-3 font-medium text-right">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeInvoice.items.map((item, idx) => (
                      <tr key={`${item.stt}-${idx}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-mono text-slate-500">{item.stt}</td>
                        <td className="py-2.5 px-3 text-slate-900">
                          <div>{item.name}</div>
                          <div className="text-[11px] text-slate-500">ĐVT: {item.unit}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                          {formatNumberVN(item.quantity)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                          {formatNumberVN(item.unitPrice)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                          {item.vatRate}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-medium text-slate-900">
                          {formatNumberVN(item.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-3 px-4 bg-slate-50 border border-slate-200 rounded-lg">
                Hóa đơn đồng bộ từ bảng kê tóm tắt (không kèm danh sách dòng hàng chi tiết). Nhập file XML gốc để xem từng dòng hàng hóa.
              </p>
            )}

            {/* Financial Totals */}
            <div className="mt-4 pt-4 border-t border-slate-200 space-y-2 text-sm">
              <div className="flex items-center justify-between text-slate-600">
                <span>
                  {activeInvoice.templateCode === '2'
                    ? 'Cộng tiền hàng'
                    : 'Cộng tiền hàng chưa thuế'}
                </span>
                <span className="font-mono">{formatVnd(activeInvoice.subtotal)}</span>
              </div>
              {!(activeInvoice.templateCode === '2' && activeInvoice.vatAmount === 0) && (
                <div className="flex items-center justify-between text-slate-600">
                  <span>Tiền thuế GTGT ({activeInvoice.vatRateSummary})</span>
                  <span className="font-mono">{formatVnd(activeInvoice.vatAmount)}</span>
                </div>
              )}

              {(activeInvoice.discountAmount || 0) > 0 && (
                <div className="flex items-center justify-between text-amber-800">
                  <span>
                    {activeInvoice.templateCode === '2'
                      ? 'Chiết khấu / Giảm thuế theo NQ'
                      : 'Chiết khấu thương mại'}
                  </span>
                  <span className="font-mono">- {formatVnd(activeInvoice.discountAmount || 0)}</span>
                </div>
              )}

              {((activeInvoice.feeAmount || 0) > 0 ||
                (activeInvoice.fees && activeInvoice.fees.length > 0)) && (
                <div className="pt-1.5 border-t border-slate-100 space-y-1">
                  {activeInvoice.fees && activeInvoice.fees.length > 0 ? (
                    <>
                      <div className="text-xs font-medium text-slate-700">
                        Các khoản phí, lệ phí:
                      </div>
                      {activeInvoice.fees.map((fee, idx) => (
                        <div
                          key={`${fee.name}-${idx}`}
                          className="flex items-center justify-between text-xs text-slate-600 pl-3"
                        >
                          <span className="truncate pr-3">· {fee.name}</span>
                          <span className="font-mono text-slate-800 whitespace-nowrap">
                            + {formatVnd(fee.amount)}
                          </span>
                        </div>
                      ))}
                      {(activeInvoice.feeAmount || 0) > 0 && activeInvoice.fees.length > 1 && (
                        <div className="flex items-center justify-between text-slate-700 font-medium pt-0.5">
                          <span>Tổng cộng phí, lệ phí</span>
                          <span className="font-mono">+ {formatVnd(activeInvoice.feeAmount || 0)}</span>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex items-center justify-between text-slate-700">
                      <span>Tiền phí, lệ phí khác</span>
                      <span className="font-mono">+ {formatVnd(activeInvoice.feeAmount || 0)}</span>
                    </div>
                  )}
                </div>
              )}

              {(() => {
                const accountedTotal = roundMoney(
                  activeInvoice.subtotal +
                    activeInvoice.vatAmount +
                    (activeInvoice.feeAmount || 0) -
                    (activeInvoice.discountAmount || 0)
                );
                const unexplainedDiff = roundMoney(activeInvoice.totalAmount - accountedTotal);
                if (Math.abs(unexplainedDiff) <= 10) return null;
                return (
                  <div className="p-2.5 rounded-lg bg-amber-50/80 border border-amber-200 space-y-2">
                    <div className="flex items-center justify-between text-xs font-medium text-amber-900">
                      <span>Khoản phí / lệ phí / chiết khấu chưa tách chi tiết</span>
                      <span className="font-mono whitespace-nowrap">
                        {unexplainedDiff > 0 ? '+ ' : '- '}
                        {formatVnd(Math.abs(unexplainedDiff))}
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-800 leading-relaxed">
                      Hóa đơn này đã được lưu trước khi cập nhật tách chi tiết dòng hàng, phí/lệ phí hoặc mức giảm thuế trên Hóa đơn bán hàng (mẫu số 2). Bấm tải lại chi tiết từ Cổng Thuế hoặc tính lại từ dòng hàng để khớp chính xác số liệu.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {activeInvoice.subtotal === 0 && activeInvoice.items.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleRecalculateFromItems()}
                          disabled={fetchingDetail}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          <Calculator className="w-3.5 h-3.5" />
                          Tính lại từ dòng hàng
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleFetchDetailFromGdt()}
                        disabled={fetchingDetail}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        {fetchingDetail ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CloudDownload className="w-3.5 h-3.5" />
                        )}
                        Tải chi tiết hàng &amp; phí từ GDT
                      </button>
                    </div>
                  </div>
                );
              })()}

              <div className="flex items-center justify-between text-base font-semibold text-slate-900 pt-2 border-t border-slate-100">
                <span>Tổng tiền thanh toán</span>
                <span className="font-mono text-[#0F766E]">{formatVnd(activeInvoice.totalAmount)}</span>
              </div>
            </div>
          </div>

          {/* Accounting Processing Form */}
          <div className="pt-5 border-t border-slate-200 space-y-4">
            <h3 className="text-xs font-semibold text-slate-500">Nghiệp vụ hạch toán kế toán</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Trạng thái hạch toán
                </label>
                <select
                  value={accountingStatus}
                  onChange={(e) => setAccountingStatus(e.target.value as AccountingStatus)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                >
                  {(Object.keys(ACCOUNTING_STATUS_LABELS) as AccountingStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {ACCOUNTING_STATUS_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Đánh giá tình trạng MST đối tác
                </label>
                <select
                  value={partnerTaxStatus}
                  onChange={(e) => setPartnerTaxStatus(e.target.value as PartnerTaxStatus)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                >
                  {(Object.keys(PARTNER_TAX_STATUS_LABELS) as PartnerTaxStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {PARTNER_TAX_STATUS_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Ghi chú kế toán / Số chứng từ hạch toán
              </label>
              <textarea
                rows={3}
                value={accountingNote}
                onChange={(e) => setAccountingNote(e.target.value)}
                maxLength={500}
                placeholder="Ví dụ: Đã hạch toán TK 6427, chứng từ PC-0124, đã đối chiếu hợp đồng..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 hover:text-red-700 px-2 py-1.5 rounded-md hover:bg-red-50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa hóa đơn này
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-red-700 font-medium">Xác nhận xóa?</span>
                  <button
                    type="button"
                    onClick={handleDelete}
                    disabled={saving}
                    className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md"
                  >
                    Xóa ngay
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md"
                  >
                    Hủy
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={handleSaveAccounting}
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                Lưu kiểm tra &amp; hạch toán
              </button>
            </div>
          </div>
        </div>

        {/* Drawer Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-3.5 border-t border-slate-200 bg-slate-50">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadInvoiceXml(activeInvoice)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Tải XML (HĐĐT)
            </button>
            <button
              type="button"
              onClick={() => setPrintPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              In bản thể hiện
            </button>
            {(activeInvoice.providerLookupUrl ||
              activeInvoice.providerSecretCode ||
              activeInvoice.providerTaxCode ||
              activeInvoice.providerName) && (
              <button
                type="button"
                onClick={() => void handleDownloadFromProvider()}
                disabled={downloadingProvider}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {downloadingProvider ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                Tải từ NCC
              </button>
            )}
            {isDesktopLocalMode() && getDesktopBridge()?.openArchiveItem && (
              <button
                type="button"
                onClick={() => {
                  const loc = getInvoiceArchiveLocation(
                    activeInvoice,
                    company?.name || activeInvoice.companyName
                  );
                  const bridge = getDesktopBridge();
                  void bridge
                    ?.openArchiveItem?.(
                      `${ARCHIVE_ROOT_DIRNAME}/${loc.relativeHtmlPath}`,
                      true
                    )
                    .then((opened) => {
                      if (!opened) {
                        void bridge?.openDataFolder?.(
                          `${ARCHIVE_ROOT_DIRNAME}/${loc.relativeFolderPath}`
                        );
                      }
                    });
                }}
                title="Mở thư mục chứa tệp XML / bản thể hiện của hóa đơn này trên máy"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F766E] bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Vị trí lưu
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            Đóng
          </button>
        </div>
      </div>

      {printPreviewOpen && (
        <InvoicePrintPreviewModal
          invoice={activeInvoice}
          onClose={() => setPrintPreviewOpen(false)}
          onNotify={onNotify}
          onRefreshDetailFromGdt={() => void handleFetchDetailFromGdt()}
          refreshingDetail={fetchingDetail}
          onDownloadFromProvider={() => void handleDownloadFromProvider()}
          downloadingFromProvider={downloadingProvider}
          providerFeedback={providerNotice}
        />
      )}
    </div>
  );
}
