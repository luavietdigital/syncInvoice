import { INVOICE_STATUS_LABELS, type Invoice } from '../types';
import { formatDateVN, formatNumberVN, numberToVietnameseWords, roundMoney } from './formatters';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseIssueDateParts(isoDate: string): { day: string; month: string; year: string } {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return { day: '...', month: '...', year: '....' };
  return { day: m[3], month: m[2], year: m[1] };
}

/**
 * Generates a self-contained, A4 print-ready Vietnamese e-invoice representation HTML document.
 */
export function buildInvoicePrintHtml(inv: Invoice): string {
  const isPurchase = inv.direction === 'purchase';
  const seller = isPurchase
    ? {
        name: inv.partnerName,
        taxCode: inv.partnerTaxCode || '—',
        address: inv.partnerAddress || '—',
      }
    : {
        name: inv.companyName,
        taxCode: inv.companyTaxCode,
        address: '—',
      };

  const buyer = isPurchase
    ? {
        name: inv.companyName,
        taxCode: inv.companyTaxCode,
        address: '—',
      }
    : {
        name: inv.partnerName,
        taxCode: inv.partnerTaxCode || '—',
        address: inv.partnerAddress || '—',
      };

  const { day, month, year } = parseIssueDateParts(inv.issueDate);
  const isSalesReceipt = inv.templateCode === '2';
  const feeAmount = inv.feeAmount || 0;
  const discountAmount = inv.discountAmount || 0;
  const accounted = roundMoney(inv.subtotal + inv.vatAmount + feeAmount - discountAmount);
  const unitemizedDiff = roundMoney(inv.totalAmount - accounted);

  const lineItems =
    inv.items.length > 0
      ? inv.items
      : [
          {
            stt: 1,
            name: 'Hàng hóa, dịch vụ theo hóa đơn điện tử (đồng bộ tóm tắt từ Cổng Thuế)',
            unit: 'Lần',
            quantity: 1,
            unitPrice: inv.subtotal,
            vatRate: inv.vatRateSummary,
            amount: inv.subtotal,
            vatAmount: inv.vatAmount,
          },
        ];

  const rowsHtml = lineItems
    .map(
      (item, idx) => `
      <tr>
        <td class="center mono">${escapeHtml(item.stt || idx + 1)}</td>
        <td>${escapeHtml(item.name)}</td>
        <td class="center">${escapeHtml(item.unit)}</td>
        <td class="right mono">${escapeHtml(formatNumberVN(item.quantity))}</td>
        <td class="right mono">${escapeHtml(formatNumberVN(item.unitPrice))}</td>
        <td class="right mono">${escapeHtml(formatNumberVN(item.amount))}</td>
        <td class="center mono">${escapeHtml(item.vatRate)}</td>
        <td class="right mono">${escapeHtml(formatNumberVN(item.vatAmount))}</td>
      </tr>`
    )
    .join('');

  const feeTableHtml =
    inv.fees && inv.fees.length > 0
      ? `
    <div style="margin-top:12px;">
      <div style="font-weight:700;font-size:12.5px;margin-bottom:4px;color:#1e293b;">Các loại phí, lệ phí kèm theo hóa đơn:</div>
      <table class="items" style="margin-top:0;">
        <thead>
          <tr>
            <th style="width:42px;">STT</th>
            <th>Tên loại phí, lệ phí</th>
            <th style="width:130px;">Tiền phí</th>
          </tr>
        </thead>
        <tbody>
          ${inv.fees
            .map(
              (f, idx) => `
          <tr>
            <td class="center mono">${idx + 1}</td>
            <td>${escapeHtml(f.name)}</td>
            <td class="right mono">${escapeHtml(formatNumberVN(f.amount))}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>`
      : '';

  const feeTotalRowHtml =
    feeAmount > 0
      ? `
      <tr>
        <td class="label-col">Tổng tiền phí, lệ phí:</td>
        <td class="value-col mono">+ ${escapeHtml(formatNumberVN(feeAmount))} ${escapeHtml(inv.currency)}</td>
      </tr>`
      : '';

  const discountRowHtml =
    discountAmount > 0
      ? `
      <tr>
        <td class="label-col">${isSalesReceipt ? 'Chiết khấu / Giảm thuế theo NQ:' : 'Chiết khấu thương mại:'}</td>
        <td class="value-col mono">- ${escapeHtml(formatNumberVN(discountAmount))} ${escapeHtml(inv.currency)}</td>
      </tr>`
      : '';

  const diffRowHtml =
    Math.abs(unitemizedDiff) > 10
      ? `
      <tr>
        <td class="label-col">Các khoản phí / lệ phí / chiết khấu khác:</td>
        <td class="value-col mono">${unitemizedDiff > 0 ? '+' : '-'} ${escapeHtml(formatNumberVN(Math.abs(unitemizedDiff)))} ${escapeHtml(inv.currency)}</td>
      </tr>`
      : '';

  return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>Bản thể hiện HĐ ${escapeHtml(inv.templateCode)}/${escapeHtml(inv.serialNumber)} - Số ${escapeHtml(inv.invoiceNumber)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Times New Roman", Georgia, serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 16px;
      font-size: 13px;
      line-height: 1.45;
    }
    .toolbar {
      max-width: 794px;
      margin: 0 auto 14px auto;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .toolbar button {
      background: #0f766e;
      color: #fff;
      border: none;
      padding: 8px 16px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .sheet {
      max-width: 794px;
      margin: 0 auto;
      border: 1.5px solid #1e293b;
      padding: 20px 24px;
      background: #fff;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 1.5px solid #1e293b;
      padding-bottom: 12px;
      margin-bottom: 12px;
      gap: 16px;
    }
    .title-block {
      flex: 1;
      text-align: center;
    }
    .title-main {
      font-size: 20px;
      font-weight: 700;
      color: #991b1b;
      letter-spacing: 0.4px;
      margin: 0;
    }
    .title-sub {
      font-size: 12.5px;
      font-style: italic;
      margin: 2px 0 4px 0;
      color: #334155;
    }
    .date-line {
      font-size: 13px;
      margin: 4px 0 0 0;
    }
    .cqt-line {
      font-size: 11.5px;
      margin-top: 4px;
      color: #334155;
      word-break: break-all;
    }
    .meta-box {
      min-width: 190px;
      font-size: 12.5px;
    }
    .meta-box div { margin-bottom: 3px; }
    .mono {
      font-family: "Courier New", ui-monospace, monospace;
      font-variant-numeric: tabular-nums;
    }
    .party-block {
      border-bottom: 1px solid #cbd5e1;
      padding: 8px 0;
      font-size: 13px;
    }
    .party-row { margin-bottom: 3px; }
    .party-label { display: inline-block; min-width: 150px; color: #334155; }
    .party-val { font-weight: 600; }
    table.items {
      width: 100%;
      border-collapse: collapse;
      margin-top: 12px;
      font-size: 12.5px;
    }
    table.items th, table.items td {
      border: 1px solid #475569;
      padding: 6px 7px;
      vertical-align: top;
    }
    table.items th {
      background: #f1f5f9;
      font-weight: 700;
      text-align: center;
    }
    .center { text-align: center; }
    .right { text-align: right; }
    table.totals {
      width: 100%;
      border-collapse: collapse;
      margin-top: 10px;
      font-size: 13px;
    }
    table.totals td {
      padding: 4px 6px;
      border-bottom: 1px dotted #cbd5e1;
    }
    .label-col { text-align: right; color: #334155; width: 68%; }
    .value-col { text-align: right; font-weight: 600; width: 32%; }
    .grand-row td {
      border-top: 1.5px solid #1e293b;
      border-bottom: 1.5px solid #1e293b;
      font-size: 14.5px;
      font-weight: 700;
      padding: 7px 6px;
    }
    .words-line {
      margin-top: 10px;
      font-size: 13px;
    }
    .signatures {
      display: flex;
      justify-content: space-between;
      margin-top: 22px;
      gap: 24px;
      text-align: center;
    }
    .sig-col { flex: 1; }
    .sig-title { font-weight: 700; text-transform: uppercase; font-size: 12.5px; }
    .sig-sub { font-size: 11.5px; font-style: italic; color: #475569; margin-bottom: 10px; }
    .sig-box {
      border: 1.5px solid #dc2626;
      background: #fef2f2;
      color: #991b1b;
      padding: 8px 10px;
      text-align: left;
      font-size: 11.5px;
      margin-top: 8px;
    }
    .footer-note {
      margin-top: 20px;
      padding-top: 8px;
      border-top: 1px solid #cbd5e1;
      text-align: center;
      font-size: 11px;
      font-style: italic;
      color: #475569;
    }
    @media print {
      body { padding: 0; }
      .toolbar { display: none !important; }
      .sheet { border: 1.5px solid #000; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="window.print()">In / Lưu thành PDF</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div class="title-block">
        <h1 class="title-main">${isSalesReceipt ? 'HÓA ĐƠN BÁN HÀNG' : 'HÓA ĐƠN GIÁ TRỊ GIA TĂNG'}</h1>
        <div class="title-sub">(Bản thể hiện của hóa đơn điện tử — theo quy định về hóa đơn điện tử, chứng từ điện tử của Chính phủ và Bộ Tài chính)</div>
        <div class="date-line">Ngày ${escapeHtml(day)} tháng ${escapeHtml(month)} năm ${escapeHtml(year)}</div>
        ${
          inv.cqtCode
            ? `<div class="cqt-line">Mã của cơ quan thuế: <strong class="mono">${escapeHtml(inv.cqtCode)}</strong></div>`
            : ''
        }
      </div>
      <div class="meta-box">
        <div>Mẫu số: <strong class="mono">${escapeHtml(inv.templateCode)}</strong></div>
        <div>Ký hiệu: <strong class="mono">${escapeHtml(inv.serialNumber)}</strong></div>
        <div>Số: <strong class="mono" style="color:#991b1b;font-size:15px;">${escapeHtml(inv.invoiceNumber)}</strong></div>
        <div>Trạng thái: <strong>${escapeHtml(INVOICE_STATUS_LABELS[inv.invoiceStatus])}</strong></div>
      </div>
    </div>

    <div class="party-block">
      <div class="party-row"><span class="party-label">Đơn vị bán hàng:</span><span class="party-val">${escapeHtml(seller.name)}</span></div>
      <div class="party-row"><span class="party-label">Mã số thuế:</span><span class="party-val mono">${escapeHtml(seller.taxCode)}</span></div>
      <div class="party-row"><span class="party-label">Địa chỉ:</span><span>${escapeHtml(seller.address)}</span></div>
    </div>

    <div class="party-block">
      <div class="party-row"><span class="party-label">Đơn vị mua hàng:</span><span class="party-val">${escapeHtml(buyer.name)}</span></div>
      <div class="party-row"><span class="party-label">Mã số thuế:</span><span class="party-val mono">${escapeHtml(buyer.taxCode)}</span></div>
      <div class="party-row"><span class="party-label">Địa chỉ:</span><span>${escapeHtml(buyer.address)}</span></div>
      <div class="party-row"><span class="party-label">Hình thức thanh toán:</span><span>${escapeHtml(inv.paymentMethod)} &nbsp;|&nbsp; Đơn vị tiền tệ: <strong>${escapeHtml(inv.currency)}</strong></span></div>
    </div>

    <table class="items">
      <thead>
        <tr>
          <th style="width:42px;">STT</th>
          <th>Tên hàng hóa, dịch vụ</th>
          <th style="width:60px;">ĐVT</th>
          <th style="width:65px;">Số lượng</th>
          <th style="width:95px;">Đơn giá</th>
          <th style="width:105px;">Thành tiền</th>
          <th style="width:60px;">Thuế suất</th>
          <th style="width:95px;">Tiền thuế</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    ${feeTableHtml}

    <table class="totals">
      <tr>
        <td class="label-col">${isSalesReceipt ? 'Cộng tiền hàng:' : 'Cộng tiền hàng chưa thuế GTGT:'}</td>
        <td class="value-col mono">${escapeHtml(formatNumberVN(inv.subtotal))} ${escapeHtml(inv.currency)}</td>
      </tr>
      ${
        isSalesReceipt && inv.vatAmount === 0
          ? ''
          : `<tr>
        <td class="label-col">Tiền thuế GTGT (${escapeHtml(inv.vatRateSummary)}):</td>
        <td class="value-col mono">${escapeHtml(formatNumberVN(inv.vatAmount))} ${escapeHtml(inv.currency)}</td>
      </tr>`
      }
      ${discountRowHtml}
      ${feeTotalRowHtml}
      ${diffRowHtml}
      <tr class="grand-row">
        <td class="label-col">Tổng cộng tiền thanh toán:</td>
        <td class="value-col mono" style="color:#0f766e;">${escapeHtml(formatNumberVN(inv.totalAmount))} ${escapeHtml(inv.currency)}</td>
      </tr>
    </table>

    <div class="words-line">
      Số tiền viết bằng chữ: <em><strong>${escapeHtml(numberToVietnameseWords(inv.totalAmount))}</strong></em>
    </div>

    <div class="signatures">
      <div class="sig-col">
        <div class="sig-title">Người mua hàng</div>
        <div class="sig-sub">(Ký, ghi rõ họ tên)</div>
      </div>
      <div class="sig-col">
        <div class="sig-title">Người bán hàng</div>
        <div class="sig-sub">(Ký điện tử, ghi rõ họ tên)</div>
        <div class="sig-box">
          <div><strong>Signature Valid</strong></div>
          <div>Ký bởi: <strong>${escapeHtml(seller.name)}</strong></div>
          <div>Ngày lập: <span class="mono">${escapeHtml(formatDateVN(inv.issueDate))}</span></div>
        </div>
      </div>
    </div>

    <div class="footer-note">
      (Bản thể hiện được xuất từ phần mềm SyncInvoice — đối chiếu dữ liệu hóa đơn điện tử hợp pháp theo quy định về hóa đơn điện tử, chứng từ điện tử của Chính phủ và Bộ Tài chính)
    </div>
  </div>
</body>
</html>`;
}

/**
 * Triggers native browser Print / Save as PDF via an isolated hidden iframe so
 * only the formatted A4 invoice representation prints (never the app sidebar or backdrop).
 */
export function printInvoiceRepresentation(inv: Invoice): boolean {
  try {
    const html = buildInvoicePrintHtml(inv);
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    document.body.appendChild(iframe);

    const frameWin = iframe.contentWindow;
    const frameDoc = iframe.contentDocument || frameWin?.document;
    if (!frameWin || !frameDoc) {
      iframe.remove();
      return false;
    }

    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();

    const cleanup = () => {
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    };

    frameWin.addEventListener('afterprint', cleanup, { once: true });

    window.setTimeout(() => {
      try {
        frameWin.focus();
        frameWin.print();
      } catch {
        // Fallback to main window print (uses @media print styles in index.css)
        window.print();
      } finally {
        window.setTimeout(cleanup, 4000);
      }
    }, 150);

    return true;
  } catch {
    return false;
  }
}

/**
 * Downloads the standalone A4 HTML representation file (guaranteed to work even inside
 * strict sandboxed iframes where browser print popups are restricted).
 */
export function downloadInvoiceRepresentationHtml(inv: Invoice): void {
  const html = buildInvoicePrintHtml(inv);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `BanTheHien_${inv.companyTaxCode}_${inv.templateCode}${inv.serialNumber}_${inv.invoiceNumber}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
