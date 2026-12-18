import type { Invoice } from '../types';

function escapeXml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Generates a standards-compliant Vietnamese e-invoice XML string
 * containing header, seller/buyer info, line items, fees, and provider lookup metadata.
 */
export function buildInvoiceXmlString(inv: Invoice): string {
  const isPurchase = inv.direction === 'purchase';
  const seller = isPurchase
    ? { name: inv.partnerName, mst: inv.partnerTaxCode, addr: inv.partnerAddress }
    : { name: inv.companyName, mst: inv.companyTaxCode, addr: '' };
  const buyer = isPurchase
    ? { name: inv.companyName, mst: inv.companyTaxCode, addr: '' }
    : { name: inv.partnerName, mst: inv.partnerTaxCode, addr: inv.partnerAddress };

  const itemsXml = (inv.items.length > 0
    ? inv.items
    : [
        {
          stt: 1,
          name: 'Hàng hóa, dịch vụ theo hóa đơn',
          unit: 'Lần',
          quantity: 1,
          unitPrice: inv.subtotal,
          vatRate: inv.vatRateSummary,
          amount: inv.subtotal,
          vatAmount: inv.vatAmount,
        },
      ]
  )
    .map(
      (it) => `      <HHDVu>
        <STT>${it.stt}</STT>
        <THHDVu>${escapeXml(it.name)}</THHDVu>
        <DVTinh>${escapeXml(it.unit)}</DVTinh>
        <SLuong>${it.quantity}</SLuong>
        <DGia>${it.unitPrice}</DGia>
        <ThTien>${it.amount}</ThTien>
        <TSuat>${escapeXml(it.vatRate)}</TSuat>
      </HHDVu>`
    )
    .join('\n');

  const extraTtinNodes: string[] = [];
  if (inv.providerName) {
    extraTtinNodes.push(
      `        <TTin>\n          <TTruong>Tổ chức cung cấp giải pháp</TTruong>\n          <KDLieu>string</KDLieu>\n          <DLieu>${escapeXml(inv.providerName)}</DLieu>\n        </TTin>`
    );
  }
  if (inv.providerLookupUrl) {
    extraTtinNodes.push(
      `        <TTin>\n          <TTruong>Link tra cứu</TTruong>\n          <KDLieu>string</KDLieu>\n          <DLieu>${escapeXml(inv.providerLookupUrl)}</DLieu>\n        </TTin>`
    );
  }
  if (inv.providerSecretCode) {
    extraTtinNodes.push(
      `        <TTin>\n          <TTruong>Mã tra cứu</TTruong>\n          <KDLieu>string</KDLieu>\n          <DLieu>${escapeXml(inv.providerSecretCode)}</DLieu>\n        </TTin>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<HDon>
  <DLHDon>
    <TTChung>
      <PBan>2.0.1</PBan>
      <THDon>${inv.templateCode === '2' ? 'HÓA ĐƠN BÁN HÀNG' : 'HÓA ĐƠN GIÁ TRỊ GIA TĂNG'}</THDon>
      <KHMSHDon>${escapeXml(inv.templateCode)}</KHMSHDon>
      <KHHDon>${escapeXml(inv.serialNumber)}</KHHDon>
      <SHDon>${escapeXml(inv.invoiceNumber)}</SHDon>
      <NLap>${escapeXml(inv.issueDate)}</NLap>
      <DVTTe>${escapeXml(inv.currency)}</DVTTe>
      <HTTToan>${escapeXml(inv.paymentMethod)}</HTTToan>${
        inv.providerTaxCode ? `\n      <MSTTCGP>${escapeXml(inv.providerTaxCode)}</MSTTCGP>` : ''
      }${
        extraTtinNodes.length > 0
          ? `\n      <TTKhac>\n${extraTtinNodes.join('\n')}\n      </TTKhac>`
          : ''
      }
    </TTChung>
    <NDHDon>
      <NBan>
        <Ten>${escapeXml(seller.name)}</Ten>
        <MST>${escapeXml(seller.mst)}</MST>
        <DChi>${escapeXml(seller.addr)}</DChi>
      </NBan>
      <NMua>
        <Ten>${escapeXml(buyer.name)}</Ten>
        <MST>${escapeXml(buyer.mst)}</MST>
        <DChi>${escapeXml(buyer.addr)}</DChi>
      </NMua>
      <DSHHDVu>
${itemsXml}
      </DSHHDVu>
      <TToan>
        <TgTCThue>${inv.subtotal}</TgTCThue>
        <TgTThue>${inv.vatAmount}</TgTThue>${
          inv.discountAmount ? `\n        <TTCKTMai>${inv.discountAmount}</TTCKTMai>` : ''
        }${
          inv.fees && inv.fees.length > 0
            ? `\n        <DSLPhi>\n${inv.fees
                .map(
                  (f) =>
                    `          <LPhi>\n            <TLPhi>${escapeXml(f.name)}</TLPhi>\n            <TPhi>${f.amount}</TPhi>\n          </LPhi>`
                )
                .join('\n')}\n        </DSLPhi>`
            : ''
        }
        <TgTTTBSo>${inv.totalAmount}</TgTTTBSo>
      </TToan>
    </NDHDon>
  </DLHDon>
  <MCCQT>${escapeXml(inv.cqtCode)}</MCCQT>
</HDon>`;
}
