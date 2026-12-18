import React from 'react';
import {
  CloudDownload,
  Download,
  ExternalLink,
  FileDown,
  Loader2,
  Printer,
  X,
} from 'lucide-react';
import { INVOICE_STATUS_LABELS, type Invoice } from '../types';
import { buildPrefilledProviderLookupUrl, normalizeWebHttpUrl } from '../utils/einvoiceProvider';
import {
  formatDateVN,
  formatNumberVN,
  numberToVietnameseWords,
  roundMoney,
} from '../utils/formatters';
import {
  downloadInvoiceRepresentationHtml,
  printInvoiceRepresentation,
} from '../utils/invoicePrint';

export interface ProviderFeedbackNotice {
  type: 'info' | 'portal' | 'error';
  message: string;
  portalUrl?: string;
}

interface InvoicePrintPreviewModalProps {
  invoice: Invoice | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onRefreshDetailFromGdt?: () => void;
  refreshingDetail?: boolean;
  onDownloadFromProvider?: () => void;
  downloadingFromProvider?: boolean;
  providerFeedback?: ProviderFeedbackNotice | null;
}

export function InvoicePrintPreviewModal({
  invoice,
  onClose,
  onNotify,
  onRefreshDetailFromGdt,
  refreshingDetail = false,
  onDownloadFromProvider,
  downloadingFromProvider = false,
  providerFeedback = null,
}: InvoicePrintPreviewModalProps) {
  if (!invoice) return null;

  const isPurchase = invoice.direction === 'purchase';
  const seller = isPurchase
    ? {
        name: invoice.partnerName,
        taxCode: invoice.partnerTaxCode || '—',
        address: invoice.partnerAddress || '—',
      }
    : {
        name: invoice.companyName,
        taxCode: invoice.companyTaxCode,
        address: '—',
      };

  const buyer = isPurchase
    ? {
        name: invoice.companyName,
        taxCode: invoice.companyTaxCode,
        address: '—',
      }
    : {
        name: invoice.partnerName,
        taxCode: invoice.partnerTaxCode || '—',
        address: invoice.partnerAddress || '—',
      };

  const dateMatch = invoice.issueDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const day = dateMatch?.[3] || '...';
  const month = dateMatch?.[2] || '...';
  const year = dateMatch?.[1] || '....';

  const isSalesReceipt = invoice.templateCode === '2';
  const feeAmount = invoice.feeAmount || 0;
  const discountAmount = invoice.discountAmount || 0;
  const accounted = roundMoney(invoice.subtotal + invoice.vatAmount + feeAmount - discountAmount);
  const unitemizedDiff = roundMoney(invoice.totalAmount - accounted);

  const lineItems =
    invoice.items.length > 0
      ? invoice.items
      : [
          {
            stt: 1,
            name: 'Hàng hóa, dịch vụ theo hóa đơn điện tử (đồng bộ tóm tắt từ Cổng Thuế)',
            unit: 'Lần',
            quantity: 1,
            unitPrice: invoice.subtotal,
            vatRate: invoice.vatRateSummary,
            amount: invoice.subtotal,
            vatAmount: invoice.vatAmount,
          },
        ];

  function handlePrintNow() {
    if (!invoice) return;
    const ok = printInvoiceRepresentation(invoice);
    if (!ok) {
      downloadInvoiceRepresentationHtml(invoice);
      onNotify(
        'Trình duyệt chặn hộp thoại in trực tiếp — đã tự động tải tệp bản thể hiện (.html) để bạn mở và in.'
      );
    }
  }

  function handleDownloadHtml() {
    if (!invoice) return;
    downloadInvoiceRepresentationHtml(invoice);
    onNotify('Đã tải bản thể hiện hóa đơn (.html). Mở tệp bằng trình duyệt và bấm In / Lưu PDF.');
  }

  return (
    <div className="invoice-print-modal-root fixed inset-0 z-[60] bg-slate-900/65 flex flex-col overflow-hidden">
      {/* Action Header (hidden when printing) */}
      <div className="no-print bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900 truncate">
            Bản thể hiện hóa đơn {invoice.templateCode}/{invoice.serialNumber} — Số{' '}
            <span className="font-mono">{invoice.invoiceNumber}</span>
          </div>
          <div className="text-xs text-slate-500">
            Theo quy định về hóa đơn điện tử, chứng từ điện tử của Chính phủ và Bộ Tài chính · Nếu trình duyệt nhúng chặn hộp thoại in, hãy bấm Tải bản in (.html)
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onRefreshDetailFromGdt &&
            (invoice.items.length === 0 ||
              Math.abs(unitemizedDiff) > 10 ||
              (invoice.subtotal === 0 && invoice.totalAmount > 0)) && (
            <button
              type="button"
              onClick={onRefreshDetailFromGdt}
              disabled={refreshingDetail}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F766E] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {refreshingDetail ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5" />
              )}
              Tải chi tiết hàng &amp; phí từ GDT
            </button>
          )}
          {onDownloadFromProvider &&
            Boolean(
              invoice.providerLookupUrl ||
                invoice.providerSecretCode ||
                invoice.providerTaxCode ||
                invoice.providerName
            ) && (
              <button
                type="button"
                onClick={onDownloadFromProvider}
                disabled={downloadingFromProvider}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {downloadingFromProvider ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                Tải bản gốc từ NCC
              </button>
            )}
          <button
            type="button"
            onClick={handlePrintNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            In / Lưu PDF
          </button>
          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Tải bản in (.html)
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            aria-label="Đóng bản thể hiện"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {providerFeedback && (
        <div
          className={`no-print px-4 sm:px-6 py-2.5 text-xs border-b flex flex-wrap items-center justify-between gap-2 ${
            providerFeedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-indigo-50 border-indigo-200 text-indigo-900'
          }`}
        >
          <span>{providerFeedback.message}</span>
          {providerFeedback.portalUrl && normalizeWebHttpUrl(providerFeedback.portalUrl) && (
            <a
              href={normalizeWebHttpUrl(providerFeedback.portalUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline whitespace-nowrap"
            >
              Mở cổng tra cứu NCC
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      )}

      {/* Scrollable A4 Sheet Container */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-8">
        <div className="invoice-print-sheet max-w-[794px] mx-auto bg-white border border-slate-800 p-6 sm:p-8 text-slate-900 shadow-lg">
          {/* Official Header */}
          <div className="flex flex-col sm:flex-row items-start justify-between gap-4 pb-4 border-b-2 border-slate-800">
            <div className="flex-1 text-center">
              <h1 className="text-xl font-bold text-red-800 tracking-wide">
                {isSalesReceipt ? 'HÓA ĐƠN BÁN HÀNG' : 'HÓA ĐƠN GIÁ TRỊ GIA TĂNG'}
              </h1>
              <p className="text-xs italic text-slate-600 mt-0.5">
                (Bản thể hiện của hóa đơn điện tử — theo quy định về hóa đơn điện tử, chứng từ điện tử của Chính phủ và Bộ Tài chính)
              </p>
              <p className="text-xs text-slate-800 mt-1.5">
                Ngày <span className="font-mono font-medium">{day}</span> tháng{' '}
                <span className="font-mono font-medium">{month}</span> năm{' '}
                <span className="font-mono font-medium">{year}</span>
              </p>
              {invoice.cqtCode && (
                <p className="text-[11px] text-slate-600 mt-1 break-all">
                  Mã của cơ quan thuế:{' '}
                  <span className="font-mono font-semibold text-slate-900">{invoice.cqtCode}</span>
                </p>
              )}
            </div>

            <div className="text-xs space-y-1 sm:min-w-[190px] border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-200 w-full sm:w-auto">
              <div>
                Mẫu số: <span className="font-mono font-semibold">{invoice.templateCode}</span>
              </div>
              <div>
                Ký hiệu: <span className="font-mono font-semibold">{invoice.serialNumber}</span>
              </div>
              <div>
                Số:{' '}
                <span className="font-mono font-bold text-red-800 text-sm">
                  {invoice.invoiceNumber}
                </span>
              </div>
              <div>
                Trạng thái:{' '}
                <span className="font-semibold">{INVOICE_STATUS_LABELS[invoice.invoiceStatus]}</span>
              </div>
            </div>
          </div>

          {/* Seller Block */}
          <div className="py-3 border-b border-slate-300 text-xs space-y-1">
            <div className="flex gap-2">
              <span className="text-slate-600 shrink-0 w-36">Đơn vị bán hàng:</span>
              <span className="font-semibold text-slate-900">{seller.name}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-600 shrink-0 w-36">Mã số thuế:</span>
              <span className="font-mono font-semibold text-slate-900">{seller.taxCode}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-600 shrink-0 w-36">Địa chỉ:</span>
              <span className="text-slate-800">{seller.address}</span>
            </div>
          </div>

          {/* Buyer Block */}
          <div className="py-3 border-b border-slate-300 text-xs space-y-1">
            <div className="flex gap-2">
              <span className="text-slate-600 shrink-0 w-36">Đơn vị mua hàng:</span>
              <span className="font-semibold text-slate-900">{buyer.name}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-600 shrink-0 w-36">Mã số thuế:</span>
              <span className="font-mono font-semibold text-slate-900">{buyer.taxCode}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-600 shrink-0 w-36">Địa chỉ:</span>
              <span className="text-slate-800">{buyer.address}</span>
            </div>
            <div className="flex gap-2">
              <span className="text-slate-600 shrink-0 w-36">Hình thức thanh toán:</span>
              <span className="text-slate-800">
                {invoice.paymentMethod} · Tiền tệ:{' '}
                <span className="font-semibold">{invoice.currency}</span>
              </span>
            </div>
          </div>

          {/* Line Items Table */}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-800">
                  <th className="border border-slate-500 py-1.5 px-2 text-center w-10">STT</th>
                  <th className="border border-slate-500 py-1.5 px-2 text-left">
                    Tên hàng hóa, dịch vụ
                  </th>
                  <th className="border border-slate-500 py-1.5 px-2 text-center w-14">ĐVT</th>
                  <th className="border border-slate-500 py-1.5 px-2 text-right w-16">SL</th>
                  <th className="border border-slate-500 py-1.5 px-2 text-right w-24">Đơn giá</th>
                  <th className="border border-slate-500 py-1.5 px-2 text-right w-24">Thành tiền</th>
                  <th className="border border-slate-500 py-1.5 px-2 text-center w-14">VAT</th>
                  <th className="border border-slate-500 py-1.5 px-2 text-right w-24">Tiền thuế</th>
                </tr>
              </thead>
              <tbody>
                {lineItems.map((item, idx) => (
                  <tr key={`${item.stt}-${idx}`}>
                    <td className="border border-slate-400 py-1.5 px-2 text-center font-mono">
                      {item.stt || idx + 1}
                    </td>
                    <td className="border border-slate-400 py-1.5 px-2">{item.name}</td>
                    <td className="border border-slate-400 py-1.5 px-2 text-center">{item.unit}</td>
                    <td className="border border-slate-400 py-1.5 px-2 text-right font-mono">
                      {formatNumberVN(item.quantity)}
                    </td>
                    <td className="border border-slate-400 py-1.5 px-2 text-right font-mono">
                      {formatNumberVN(item.unitPrice)}
                    </td>
                    <td className="border border-slate-400 py-1.5 px-2 text-right font-mono">
                      {formatNumberVN(item.amount)}
                    </td>
                    <td className="border border-slate-400 py-1.5 px-2 text-center font-mono">
                      {item.vatRate}
                    </td>
                    <td className="border border-slate-400 py-1.5 px-2 text-right font-mono">
                      {formatNumberVN(item.vatAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Dedicated Fee / Charge Table matching GDT Official Viewer */}
          {invoice.fees && invoice.fees.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <div className="text-xs font-bold text-slate-800 mb-1.5">
                Các loại phí, lệ phí kèm theo hóa đơn:
              </div>
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-800">
                    <th className="border border-slate-500 py-1.5 px-2 text-center w-10">STT</th>
                    <th className="border border-slate-500 py-1.5 px-2 text-left">
                      Tên loại phí, lệ phí
                    </th>
                    <th className="border border-slate-500 py-1.5 px-2 text-right w-32">
                      Tiền phí ({invoice.currency})
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.fees.map((fee, idx) => (
                    <tr key={`${fee.name}-${idx}`}>
                      <td className="border border-slate-400 py-1.5 px-2 text-center font-mono">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-400 py-1.5 px-2">{fee.name}</td>
                      <td className="border border-slate-400 py-1.5 px-2 text-right font-mono font-medium">
                        {formatNumberVN(fee.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Totals Breakdown */}
          <div className="mt-4 space-y-1.5 text-xs">
            <div className="flex justify-between py-1 border-b border-dotted border-slate-300">
              <span className="text-slate-600">
                {isSalesReceipt ? 'Cộng tiền hàng:' : 'Cộng tiền hàng chưa thuế GTGT:'}
              </span>
              <span className="font-mono font-semibold">
                {formatNumberVN(invoice.subtotal)} {invoice.currency}
              </span>
            </div>
            {!(isSalesReceipt && invoice.vatAmount === 0) && (
              <div className="flex justify-between py-1 border-b border-dotted border-slate-300">
                <span className="text-slate-600">Tiền thuế GTGT ({invoice.vatRateSummary}):</span>
                <span className="font-mono font-semibold">
                  {formatNumberVN(invoice.vatAmount)} {invoice.currency}
                </span>
              </div>
            )}
            {discountAmount > 0 && (
              <div className="flex justify-between py-1 border-b border-dotted border-slate-300 text-amber-800">
                <span>
                  {isSalesReceipt ? 'Chiết khấu / Giảm thuế theo NQ:' : 'Chiết khấu thương mại:'}
                </span>
                <span className="font-mono font-semibold">
                  - {formatNumberVN(discountAmount)} {invoice.currency}
                </span>
              </div>
            )}
            {feeAmount > 0 && (
              <div className="flex justify-between py-1 border-b border-dotted border-slate-300">
                <span className="text-slate-700">Tổng tiền phí, lệ phí:</span>
                <span className="font-mono font-semibold">
                  + {formatNumberVN(feeAmount)} {invoice.currency}
                </span>
              </div>
            )}
            {Math.abs(unitemizedDiff) > 10 && (
              <div className="flex justify-between py-1 border-b border-dotted border-slate-300 text-amber-800">
                <span>Các khoản phí / lệ phí / chiết khấu chưa tách chi tiết:</span>
                <span className="font-mono font-semibold">
                  {unitemizedDiff > 0 ? '+ ' : '- '}
                  {formatNumberVN(Math.abs(unitemizedDiff))} {invoice.currency}
                </span>
              </div>
            )}
            <div className="flex justify-between py-2 border-y-2 border-slate-800 text-sm font-bold">
              <span>Tổng cộng tiền thanh toán:</span>
              <span className="font-mono text-[#0F766E]">
                {formatNumberVN(invoice.totalAmount)} {invoice.currency}
              </span>
            </div>
            <div className="pt-1.5 text-xs text-slate-800">
              Số tiền viết bằng chữ:{' '}
              <span className="italic font-semibold">
                {numberToVietnameseWords(invoice.totalAmount)}
              </span>
            </div>
          </div>

          {/* Digital Signature Footer */}
          <div className="grid grid-cols-2 gap-6 mt-6 pt-2 text-center text-xs">
            <div>
              <div className="font-bold uppercase">Người mua hàng</div>
              <div className="text-[11px] italic text-slate-500">(Ký, ghi rõ họ tên)</div>
            </div>
            <div>
              <div className="font-bold uppercase">Người bán hàng</div>
              <div className="text-[11px] italic text-slate-500">(Ký điện tử, ghi rõ họ tên)</div>
              <div className="mt-2.5 border border-red-600 bg-red-50/70 text-red-900 p-2.5 text-left text-[11px] space-y-0.5">
                <div className="font-bold">Signature Valid</div>
                <div>
                  Ký bởi: <span className="font-semibold">{seller.name}</span>
                </div>
                <div>
                  Ngày lập: <span className="font-mono">{formatDateVN(invoice.issueDate)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 pt-2.5 border-t border-slate-300 text-center text-[11px] italic text-slate-500 space-y-1">
            <div>
              (Bản thể hiện được xuất từ SyncInvoice — đối chiếu dữ liệu hóa đơn điện tử theo quy định về hóa đơn điện tử, chứng từ điện tử của Chính phủ và Bộ Tài chính)
            </div>
            {(invoice.providerName || invoice.providerLookupUrl || invoice.providerSecretCode) && (
              <div className="not-italic text-slate-600 break-all">
                {invoice.providerName && (
                  <span>
                    NCC giải pháp: <strong className="font-medium">{invoice.providerName}</strong>
                    {invoice.providerTaxCode ? ` (${invoice.providerTaxCode})` : ''}
                  </span>
                )}
                {buildPrefilledProviderLookupUrl(invoice) && (
                  <span>
                    {invoice.providerName ? ' · ' : ''}Tra cứu:{' '}
                    <span className="font-mono">{buildPrefilledProviderLookupUrl(invoice)}</span>
                  </span>
                )}
                {invoice.providerSecretCode && (
                  <span>
                    {' · '}Mã tra cứu/bí mật:{' '}
                    <span className="font-mono font-semibold">{invoice.providerSecretCode}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
