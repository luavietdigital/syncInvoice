import type { Timestamp } from 'firebase/firestore';

export type FilingPeriod = 'monthly' | 'quarterly';
export type ProviderType =
  | 'gdt'
  | 'viettel_sinvoice'
  | 'misa_meinvoice'
  | 'vnpt_invoice'
  | 'bkav_ehoadon';
export type ConnectionStatus = 'connected' | 'token_expired' | 'not_configured' | 'error';

export type InvoiceDirection = 'purchase' | 'sales';
export type PartnerTaxStatus = 'active' | 'suspended' | 'closed_risk' | 'unchecked';
export type InvoiceStatus =
  | 'new'
  | 'replaced'
  | 'adjusted'
  | 'cancelled'
  | 'being_replaced'
  | 'being_adjusted';
export type CqtStatus = 'coded' | 'uncoded' | 'pos_cash_register' | 'pending_cqt';
export type AccountingStatus = 'unprocessed' | 'booked' | 'flagged' | 'excluded';
export type InvoiceSource = 'gdt_sync' | 'xml_import' | 'excel_import' | 'manual';

export type SyncType = 'gdt_portal' | 'xml_import' | 'excel_import' | 'batch_all';
export type SyncLogStatus = 'completed' | 'partial' | 'failed';

// Exact validation constants synchronized with firebase-blueprint.json & firestore.rules
export const FIELD_LIMITS = {
  id: 128,
  taxCodeMin: 10,
  taxCodeMax: 14,
  nameMax: 250,
  shortNameMax: 80,
  addressMax: 300,
  taxOfficeMax: 150,
  gdtUsernameMax: 60,
  gdtPasswordCipherMax: 512,
  assignedStaffMax: 100,
  lastSyncAtMax: 40,
  notesMax: 500,
  templateCodeMax: 20,
  serialNumberMax: 20,
  invoiceNumberMax: 20,
  partnerTaxCodeMax: 20,
  cqtCodeMax: 64,
  paymentMethodMax: 40,
  currencyMax: 10,
  vatRateSummaryMax: 30,
  riskFlagsMax: 10,
  itemsMax: 50,
  feesMax: 20,
  messageMax: 400,
  promoTitleMax: 140,
  promoSubtitleMax: 240,
  promoCtaLabelMax: 40,
  promoUrlMax: 500,
  providerTaxCodeMax: 20,
  providerNameMax: 150,
  providerLookupUrlMax: 500,
  providerSecretCodeMax: 128,
  releaseVersionMax: 20,
  releaseTitleMax: 140,
  releaseNotesMax: 2000,
  releaseUrlMax: 500,
  releaseSha256Max: 64,
} as const;

export const PATTERNS = {
  id: /^[a-zA-Z0-9_-]+$/,
  taxCode: /^[0-9]{10}(-[0-9]{3})?$/,
  issueDate: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  gdtPasswordCipher: /^(|v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+)$/,
  promoLinkUrl: /^(|https:\/\/.+|http:\/\/.+|tel:[0-9+.-]+)$/,
  promoImageUrl: /^(|https:\/\/.+|http:\/\/.+|\/[a-zA-Z0-9_.-/]+|asset:\/\/[a-zA-Z0-9_-]+)$/,
  providerLookupUrl: /^(|https:\/\/.+|http:\/\/.+)$/,
  releaseVersion: /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-[a-zA-Z0-9.-]+)?$/,
  releaseDownloadUrl: /^https:\/\/.+$/,
  releaseSha256: /^(|[a-fA-F0-9]{64})$/,
} as const;

export const ADMIN_EMAIL = 'kdcd.viettel.bdh@gmail.com';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  firmName: string;
  role: 'accountant' | 'admin';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Company {
  id: string;
  ownerId: string;
  taxCode: string;
  name: string;
  shortName: string;
  address: string;
  taxOffice: string;
  filingPeriod: FilingPeriod;
  gdtUsername: string;
  gdtPasswordCipher?: string;
  providerType: ProviderType;
  connectionStatus: ConnectionStatus;
  autoSyncEnabled: boolean;
  assignedStaff: string;
  lastSyncAt: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface InvoiceItem {
  stt: number;
  name: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  vatRate: string;
  amount: number;
  vatAmount: number;
}

export interface InvoiceFee {
  name: string;
  amount: number;
}

export interface Invoice {
  id: string;
  ownerId: string;
  companyId: string;
  companyTaxCode: string;
  companyName: string;
  direction: InvoiceDirection;
  templateCode: string;
  serialNumber: string;
  invoiceNumber: string;
  issueDate: string; // YYYY-MM-DD
  partnerTaxCode: string;
  partnerName: string;
  partnerAddress: string;
  partnerTaxStatus: PartnerTaxStatus;
  invoiceStatus: InvoiceStatus;
  cqtStatus: CqtStatus;
  cqtCode: string;
  paymentMethod: string;
  currency: string;
  subtotal: number;
  vatAmount: number;
  totalAmount: number;
  discountAmount?: number;
  feeAmount?: number;
  fees?: InvoiceFee[];
  vatRateSummary: string;
  accountingStatus: AccountingStatus;
  riskFlags: string[];
  items: InvoiceItem[];
  source: InvoiceSource;
  accountingNote: string;
  providerTaxCode?: string;
  providerName?: string;
  providerLookupUrl?: string;
  providerSecretCode?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SyncLog {
  id: string;
  ownerId: string;
  companyId: string;
  companyName: string;
  companyTaxCode: string;
  syncType: SyncType;
  direction: 'purchase' | 'sales' | 'both';
  dateFrom: string;
  dateTo: string;
  status: SyncLogStatus;
  totalFetched: number;
  newCount: number;
  updatedCount: number;
  riskCount: number;
  message: string;
  createdAt?: Timestamp;
}

export type PromoServiceCategory =
  | 'digital_signature'
  | 'e_invoice'
  | 'company_formation'
  | 'business_change'
  | 'suspension_dissolution'
  | 'general';

export type PromoDisplayMode = 'text_strip' | 'image_banner';

export interface PromoBanner {
  id: string;
  serviceCategory: PromoServiceCategory;
  displayMode: PromoDisplayMode;
  title: string;
  subtitle: string;
  ctaLabel: string;
  linkUrl: string;
  imageUrl: string;
  active: boolean;
  sortOrder: number;
  updatedBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DesktopRelease {
  id: string;
  version: string;
  title: string;
  releaseNotes: string;
  downloadUrl: string;
  sha256: string;
  mandatory: boolean;
  active: boolean;
  updatedBy: string;
  publishedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ActiveNavSection =
  | 'overview'
  | 'companies'
  | 'purchase'
  | 'sales'
  | 'sync_center'
  | 'risk_audit'
  | 'reports'
  | 'promo_admin';

export const PROVIDER_LABELS: Record<ProviderType, string> = {
  gdt: 'Cổng HDDT Tổng cục Thuế',
  viettel_sinvoice: 'Viettel S-Invoice',
  misa_meinvoice: 'MISA meInvoice',
  vnpt_invoice: 'VNPT-Invoice',
  bkav_ehoadon: 'Bkav eHoadon',
};

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  new: 'Hóa đơn mới',
  replaced: 'Hóa đơn thay thế',
  adjusted: 'Hóa đơn điều chỉnh',
  cancelled: 'Đã bị hủy',
  being_replaced: 'Đã bị thay thế',
  being_adjusted: 'Đã bị điều chỉnh',
};

export const CQT_STATUS_LABELS: Record<CqtStatus, string> = {
  coded: 'Đã cấp mã CQT',
  uncoded: 'Không có mã CQT',
  pos_cash_register: 'Từ máy tính tiền',
  pending_cqt: 'Chờ cấp mã CQT',
};

export const PARTNER_TAX_STATUS_LABELS: Record<PartnerTaxStatus, string> = {
  active: 'MST đang hoạt động',
  suspended: 'Tạm ngừng KD',
  closed_risk: 'Ngừng hoạt động / Rủi ro',
  unchecked: 'Chưa kiểm tra MST',
};

export const ACCOUNTING_STATUS_LABELS: Record<AccountingStatus, string> = {
  unprocessed: 'Chưa hạch toán',
  booked: 'Đã hạch toán',
  flagged: 'Cần rà soát',
  excluded: 'Loại trừ kê khai',
};

export const RISK_FLAG_LABELS: Record<string, string> = {
  mst_risk: 'MST đối tác rủi ro / ngừng hoạt động',
  mst_suspended: 'MST đối tác tạm ngừng kinh doanh',
  cancelled_invoice: 'Hóa đơn đã bị hủy / bị thay thế',
  adjusted_invoice: 'Hóa đơn điều chỉnh / bị điều chỉnh',
  amount_mismatch: 'Sai lệch cộng tiền hàng + thuế + phí - chiết khấu ≠ tổng tiền',
  duplicate_number: 'Nghi vấn trùng số hóa đơn',
};

export const PROMO_SERVICE_LABELS: Record<PromoServiceCategory, string> = {
  digital_signature: 'Chữ ký số',
  e_invoice: 'Hóa đơn điện tử',
  company_formation: 'Đăng ký doanh nghiệp',
  business_change: 'Thay đổi thông tin DN',
  suspension_dissolution: 'Tạm ngưng & Giải thể',
  general: 'Dịch vụ doanh nghiệp',
};

export const DEFAULT_PROMO_BANNERS: Array<
  Omit<PromoBanner, 'id' | 'updatedBy' | 'createdAt' | 'updatedAt'>
> = [
  {
    serviceCategory: 'digital_signature',
    displayMode: 'text_strip',
    title: 'Chữ ký số Doanh nghiệp (USB Token & Ký số từ xa) — Ưu đãi cấp mới và gia hạn nhanh',
    subtitle: 'Hỗ trợ cài đặt, gia hạn tận nơi và chiết khấu riêng cho kế toán dịch vụ giới thiệu khách hàng.',
    ctaLabel: 'Nhắn Zalo tư vấn',
    linkUrl: 'https://zalo.me/0337339577',
    imageUrl: '',
    active: true,
    sortOrder: 1,
  },
  {
    serviceCategory: 'e_invoice',
    displayMode: 'text_strip',
    title: 'Hóa đơn điện tử theo quy định của Chính phủ & Bộ Tài chính — Khởi tạo trong ngày',
    subtitle: 'Thiết kế mẫu hóa đơn miễn phí, hỗ trợ đăng ký tờ khai 01/ĐKTĐ-HĐĐT với cơ quan thuế.',
    ctaLabel: 'Nhận báo giá',
    linkUrl: 'https://zalo.me/0337339577',
    imageUrl: '',
    active: true,
    sortOrder: 2,
  },
  {
    serviceCategory: 'company_formation',
    displayMode: 'text_strip',
    title: 'Dịch vụ đăng ký thành lập doanh nghiệp trọn gói — Ra GPKD & con dấu nhanh',
    subtitle: 'Tư vấn loại hình, ngành nghề, hồ sơ thuế ban đầu cho doanh nghiệp mới thành lập.',
    ctaLabel: 'Liên hệ ngay',
    linkUrl: 'https://zalo.me/0337339577',
    imageUrl: '',
    active: true,
    sortOrder: 3,
  },
  {
    serviceCategory: 'business_change',
    displayMode: 'text_strip',
    title: 'Dịch vụ thay đổi thông tin doanh nghiệp: địa chỉ, vốn điều lệ, ngành nghề, người đại diện',
    subtitle: 'Soạn hồ sơ nhanh gọn, bàn giao kết quả đúng hẹn — giảm tải thủ tục hành chính cho kế toán.',
    ctaLabel: 'Tư vấn thủ tục',
    linkUrl: 'https://zalo.me/0337339577',
    imageUrl: '',
    active: true,
    sortOrder: 4,
  },
  {
    serviceCategory: 'suspension_dissolution',
    displayMode: 'text_strip',
    title: 'Dịch vụ tạm ngưng kinh doanh & giải thể doanh nghiệp trọn gói đúng quy định',
    subtitle: 'Hỗ trợ hoàn tất thủ tục đóng MST, thông báo tạm ngưng và trả giấy phép nhanh chóng.',
    ctaLabel: 'Tư vấn Zalo',
    linkUrl: 'https://zalo.me/0337339577',
    imageUrl: '',
    active: true,
    sortOrder: 5,
  },
];

export function clampStr(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `id_${Date.now()}`;
}

export function compareSemver(a: string, b: string): number {
  const parse = (ver: string) => {
    const clean = ver.trim().replace(/^v/i, '');
    const [core, pre = ''] = clean.split('-', 2);
    const nums = core.split('.').map((p) => Number.parseInt(p, 10) || 0);
    return {
      major: nums[0] || 0,
      minor: nums[1] || 0,
      patch: nums[2] || 0,
      pre,
    };
  };
  const va = parse(a);
  const vb = parse(b);
  if (va.major !== vb.major) return va.major > vb.major ? 1 : -1;
  if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1;
  if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1;
  if (!va.pre && vb.pre) return 1;
  if (va.pre && !vb.pre) return -1;
  if (va.pre !== vb.pre) return va.pre > vb.pre ? 1 : -1;
  return 0;
}
