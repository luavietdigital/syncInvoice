import JSZip from 'jszip';
import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile, { type Row } from 'write-excel-file/browser';
import type { InvoiceInput } from '../firebase';
import {
  clampStr,
  INVOICE_STATUS_LABELS,
  PARTNER_TAX_STATUS_LABELS,
  type Company,
  type CqtStatus,
  type Invoice,
  type InvoiceDirection,
  type InvoiceFee,
  type InvoiceItem,
  type InvoiceStatus,
  type PartnerTaxStatus,
} from '../types';
import { roundMoney } from './formatters';
import { buildInvoiceXmlString } from './invoiceXml';
import {
  resolveProviderMetadataFromPairs,
  type ExtractedProviderMetadata,
  type KeyValueField,
} from './einvoiceProvider';

/**
 * Canonical deduplication key matching server.ts buildServerGdtDedupKey:
 * - Sales (within company): sales|TEMPLATE|SERIAL|NUMERIC_INVOICE_NO
 * - Purchase (within company): purchase|SELLER_MST|TEMPLATE|SERIAL|NUMERIC_INVOICE_NO
 */
export function buildInvoiceDedupKey(inv: {
  direction: InvoiceDirection;
  templateCode?: string;
  serialNumber?: string;
  invoiceNumber?: string;
  partnerTaxCode?: string;
}): string {
  const tpl = String(inv.templateCode || '1').trim().toUpperCase();
  const ser = String(inv.serialNumber || 'C26TAA')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  const numRaw = String(inv.invoiceNumber || '')
    .trim()
    .replace(/\s+/g, '');
  const num = /^\d+$/.test(numRaw) ? String(Number(numRaw)) : numRaw.toUpperCase();
  if (inv.direction === 'sales') {
    return `sales|${tpl}|${ser}|${num}`;
  }
  const sellerMst = String(inv.partnerTaxCode || '')
    .trim()
    .replace(/[^0-9-]/g, '');
  return `purchase|${sellerMst}|${tpl}|${ser}|${num}`;
}

export function normalizeCqtCode(cqtCode?: string): string {
  const cleaned = String(cqtCode || '').trim().toUpperCase();
  return cleaned.length >= 10 ? cleaned : '';
}

export function computeRiskFlags(
  inv: {
    invoiceStatus: InvoiceStatus;
    partnerTaxStatus: PartnerTaxStatus;
    subtotal: number;
    vatAmount: number;
    totalAmount: number;
    discountAmount?: number;
    feeAmount?: number;
    companyId: string;
    direction: InvoiceDirection;
    templateCode: string;
    serialNumber: string;
    invoiceNumber: string;
    partnerTaxCode: string;
    cqtCode?: string;
  },
  existingInvoices: Invoice[] = []
): string[] {
  const flags: string[] = [];

  if (inv.partnerTaxStatus === 'closed_risk') {
    flags.push('mst_risk');
  } else if (inv.partnerTaxStatus === 'suspended') {
    flags.push('mst_suspended');
  }

  if (inv.invoiceStatus === 'cancelled' || inv.invoiceStatus === 'being_replaced') {
    flags.push('cancelled_invoice');
  } else if (inv.invoiceStatus === 'adjusted' || inv.invoiceStatus === 'being_adjusted') {
    flags.push('adjusted_invoice');
  }

  const expectedTotal = roundMoney(
    inv.subtotal + inv.vatAmount + (inv.feeAmount || 0) - (inv.discountAmount || 0)
  );
  const diff = Math.abs(expectedTotal - roundMoney(inv.totalAmount));
  if (inv.totalAmount > 0 && diff > 10) {
    flags.push('amount_mismatch');
  }

  const targetKey = buildInvoiceDedupKey(inv);
  const targetCqt = normalizeCqtCode(inv.cqtCode);
  const isDuplicate = existingInvoices.some((other) => {
    if (other.companyId !== inv.companyId) return false;
    if (buildInvoiceDedupKey(other) === targetKey) return true;
    const otherCqt = normalizeCqtCode(other.cqtCode);
    return Boolean(targetCqt && otherCqt && targetCqt === otherCqt);
  });
  if (isDuplicate) {
    flags.push('duplicate_number');
  }

  return flags;
}

function getXmlText(parent: Element | Document | null, tagName: string): string {
  if (!parent) return '';
  const el = parent.getElementsByTagName(tagName)[0];
  return el?.textContent?.trim() || '';
}

function getXmlFirstNonEmpty(parent: Element | Document | null, tagNames: string[]): string {
  for (const tag of tagNames) {
    const v = getXmlText(parent, tag);
    if (v) return v;
  }
  return '';
}

function extractXmlProviderMetadata(doc: Document, nBan: Element | null): ExtractedProviderMetadata {
  const pairs: KeyValueField[] = [];
  const ttinNodes = Array.from(doc.getElementsByTagName('TTin'));
  for (const node of ttinNodes) {
    const key = getXmlFirstNonEmpty(node, ['TTruong', 'TenTruong', 'Ten', 'Key', 'Field']);
    const value = getXmlFirstNonEmpty(node, ['DLieu', 'GiaTri', 'Value']);
    if (value) {
      pairs.push({ key: key || 'TTKhac', value });
    }
  }

  return resolveProviderMetadataFromPairs({
    directProviderTaxCode: getXmlFirstNonEmpty(doc, [
      'MSTTCGP',
      'MstTcgp',
      'msttcgp',
      'MSTNCC',
      'MSTNhaCungCap',
    ]),
    directProviderName: getXmlFirstNonEmpty(doc, [
      'TTTCGP',
      'TenTCGP',
      'TenNCC',
      'NhaCungCap',
    ]),
    directLookupUrl: getXmlFirstNonEmpty(doc, [
      'LinkTraCuu',
      'UrlTraCuu',
      'DuongDanTraCuu',
      'PortalLink',
      'LookupUrl',
      'SearchUrl',
      'Link',
    ]),
    directSecretCode: getXmlFirstNonEmpty(doc, [
      'MaBiMat',
      'MaTraCuu',
      'SecretCode',
      'ReservationCode',
      'TransactionID',
      'Fkey',
      'fkey',
      'MTC',
      'KeyTraCuu',
      'LookupCode',
      'InvoiceCode',
    ]),
    sellerWebsite: getXmlFirstNonEmpty(nBan, ['Website', 'NBWebsite']) || getXmlText(doc, 'NBWebsite'),
    pairs,
  });
}

function extractGdtProviderMetadata(raw: Record<string, unknown>): ExtractedProviderMetadata {
  const pairs: KeyValueField[] = [];
  const rawLists = [raw.ttkhac, raw.cttkhac];
  for (const list of rawLists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const key = String(rec.ttruong ?? rec.TTruong ?? rec.ten ?? rec.key ?? '').trim();
      const valRaw = rec.dlieu ?? rec.DLieu ?? rec.giatri ?? rec.value ?? '';
      const value = String(valRaw ?? '').trim();
      if (value) {
        pairs.push({ key: key || 'ttkhac', value });
      }
    }
  }

  return resolveProviderMetadataFromPairs({
    directProviderTaxCode: String(raw.msttcgp ?? raw.mstTcgp ?? ''),
    directProviderName: String(raw.tttcgp ?? raw.tentcgp ?? ''),
    directLookupUrl: String(raw.linktracuu ?? raw.urltracuu ?? ''),
    directSecretCode: String(
      raw.mabimat ?? raw.matracuu ?? raw.secretCode ?? raw.reservationCode ?? raw.fkey ?? ''
    ),
    sellerWebsite: String(raw.nbwebsite ?? ''),
    pairs,
  });
}

function parseNumber(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val !== 'string') return 0;
  const trimmed = val.trim();
  if (!trimmed) return 0;
  const dotCount = (trimmed.match(/\./g) || []).length;
  const commaCount = (trimmed.match(/,/g) || []).length;
  let normalized = trimmed.replace(/\s+/g, '');
  if (dotCount > 1 && commaCount <= 1) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (commaCount > 1 && dotCount <= 1) {
    normalized = normalized.replace(/,/g, '');
  } else if (dotCount === 1 && commaCount === 1) {
    normalized =
      normalized.lastIndexOf(',') > normalized.lastIndexOf('.')
        ? normalized.replace(/\./g, '').replace(',', '.')
        : normalized.replace(/,/g, '');
  } else {
    normalized = normalized.replace(/,/g, '');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
}

function normalizeDate(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === 'number' && raw > 25000 && raw < 80000) {
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const str = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Parse a standard Vietnamese electronic invoice XML (<HDon><DLHDon>...)
 */
export function parseVietnameseXmlInvoice(
  xmlText: string,
  company: Company,
  fallbackDirection: InvoiceDirection,
  existingInvoices: Invoice[] = []
): InvoiceInput | null {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    return null;
  }

  const ttChung = doc.getElementsByTagName('TTChung')[0] || doc;
  const nBan = doc.getElementsByTagName('NBan')[0] || null;
  const nMua = doc.getElementsByTagName('NMua')[0] || null;
  const tToan = doc.getElementsByTagName('TToan')[0] || doc;

  const sellerTax = getXmlText(nBan, 'MST');
  const sellerName = getXmlText(nBan, 'Ten');
  const sellerAddr = getXmlText(nBan, 'DChi');

  const buyerTax = getXmlText(nMua, 'MST');
  const buyerName = getXmlText(nMua, 'Ten') || getXmlText(nMua, 'HVTNMHang');
  const buyerAddr = getXmlText(nMua, 'DChi');

  let direction: InvoiceDirection = fallbackDirection;
  const cleanCoMst = company.taxCode.replace(/[^0-9]/g, '');
  if (sellerTax && sellerTax.replace(/[^0-9]/g, '') === cleanCoMst) {
    direction = 'sales';
  } else if (buyerTax && buyerTax.replace(/[^0-9]/g, '') === cleanCoMst) {
    direction = 'purchase';
  }

  const templateCode = getXmlText(ttChung, 'KHMSHDon') || '1';
  const serialNumber = getXmlText(ttChung, 'KHHDon') || 'C26TAA';
  const invoiceNumber = (getXmlText(ttChung, 'SHDon') || '00000001').padStart(8, '0');
  const issueDate = normalizeDate(getXmlText(ttChung, 'NLap'));
  const paymentMethod = getXmlText(ttChung, 'HTTToan') || 'TM/CK';
  const currency = getXmlText(ttChung, 'DVTTe') || 'VND';
  const cqtCode = getXmlText(doc, 'MCCQT');

  const itemNodes = Array.from(doc.getElementsByTagName('HHDVu'));
  let xmlGoodsSubtotal = 0;
  let xmlItemDiscounts = 0;
  let xmlHasReductionNote = false;

  const items: InvoiceItem[] = itemNodes.slice(0, 50).map((node, idx) => {
    const tchat = Number(getXmlText(node, 'TChat') || '1');
    const name = clampStr(getXmlText(node, 'THHDVu') || `Hàng hóa #${idx + 1}`, 200);
    const lowerName = name.toLowerCase();
    const rawQty = parseNumber(getXmlText(node, 'SLuong'));
    const price = parseNumber(getXmlText(node, 'DGia'));
    const rawThTien = parseNumber(getXmlText(node, 'ThTien'));

    if (
      lowerName.includes('đã giảm') ||
      lowerName.includes('nghị quyết') ||
      lowerName.includes('nghi quyet') ||
      lowerName.includes('giảm thuế') ||
      lowerName.includes('20% mức tỷ lệ')
    ) {
      xmlHasReductionNote = true;
    }

    const isNote = tchat === 4;
    const isDiscountLine = tchat === 3;
    const qty = isNote ? rawQty : rawQty || (price > 0 || rawThTien > 0 ? 1 : 0);
    const amount = roundMoney(rawThTien !== 0 ? rawThTien : isNote ? 0 : qty * price);
    const vatRateRaw = getXmlText(node, 'TSuat');
    const vatRate = isNote ? '' : vatRateRaw || (templateCode === '2' ? 'KCT' : '8%');
    const vatPct = parseNumber(vatRate.replace('%', ''));
    const itemVat = isNote
      ? 0
      : roundMoney(parseNumber(getXmlText(node, 'TThue')) || (vatPct > 0 ? (amount * vatPct) / 100 : 0));

    if (isDiscountLine) {
      xmlItemDiscounts += Math.abs(amount);
    } else if (!isNote && tchat !== 2) {
      if (amount < 0 && (lowerName.includes('giảm') || lowerName.includes('chiết khấu'))) {
        xmlItemDiscounts += Math.abs(amount);
      } else {
        xmlGoodsSubtotal += amount;
      }
    }

    return {
      stt: Number(getXmlText(node, 'STT')) || idx + 1,
      name,
      unit: clampStr(getXmlText(node, 'DVTinh') || (isNote ? '' : 'Cái'), 30),
      quantity: qty,
      unitPrice: price,
      vatRate: clampStr(vatRate, 15),
      amount,
      vatAmount: itemVat,
    };
  });

  const explicitXmlSubtotal = roundMoney(parseNumber(getXmlText(tToan, 'TgTCThue')));
  const vatAmount = roundMoney(
    parseNumber(getXmlText(tToan, 'TgTThue')) ||
      items.reduce((sum, it) => sum + it.vatAmount, 0)
  );
  const explicitXmlDiscount = roundMoney(
    Math.abs(parseNumber(getXmlText(tToan, 'TTCKTMai'))) +
      Math.abs(parseNumber(getXmlText(tToan, 'TgTKhac'))) +
      Math.abs(parseNumber(getXmlText(tToan, 'TgTKCTThue')))
  );

  const feeNodes = Array.from(doc.getElementsByTagName('LPhi'));
  const fees: InvoiceFee[] = feeNodes
    .slice(0, 20)
    .map((node, idx) => ({
      name: clampStr(getXmlText(node, 'TLPhi') || `Phí, lệ phí #${idx + 1}`, 150),
      amount: roundMoney(parseNumber(getXmlText(node, 'TPhi'))),
    }))
    .filter((f) => f.amount !== 0);
  const feeFromSum = roundMoney(fees.reduce((sum, f) => sum + f.amount, 0));
  const feeAmount = roundMoney(parseNumber(getXmlText(tToan, 'TgTPhi')) || feeFromSum);

  const rawTotalAmount = roundMoney(parseNumber(getXmlText(tToan, 'TgTTTBSo')));
  let subtotal = explicitXmlSubtotal > 0 ? explicitXmlSubtotal : roundMoney(xmlGoodsSubtotal);
  let discountAmount = explicitXmlDiscount > 0 ? explicitXmlDiscount : roundMoney(xmlItemDiscounts);

  if (subtotal === 0 && rawTotalAmount > 0) {
    subtotal = roundMoney(Math.max(0, rawTotalAmount - vatAmount - feeAmount + discountAmount));
  }

  const totalAmount =
    rawTotalAmount > 0
      ? rawTotalAmount
      : roundMoney(subtotal + vatAmount + feeAmount - discountAmount);

  // Handle Hóa đơn bán hàng (mẫu số 2) / 20% VAT percentage reduction under Nghị quyết
  const potentialReduction = roundMoney(subtotal + vatAmount + feeAmount - totalAmount);
  if (
    discountAmount === 0 &&
    potentialReduction > 0 &&
    potentialReduction < subtotal &&
    (templateCode === '2' || xmlHasReductionNote)
  ) {
    discountAmount = potentialReduction;
  }

  const uniqueRates = Array.from(new Set(items.map((i) => i.vatRate).filter(Boolean)));
  const vatRateSummary =
    templateCode === '2' && vatAmount === 0
      ? 'KCT'
      : uniqueRates.length === 0
      ? vatAmount === 0
        ? 'KCT'
        : `${Math.round((vatAmount / Math.max(subtotal, 1)) * 100)}%`
      : uniqueRates.length === 1
      ? uniqueRates[0]
      : 'Nhiều thuế suất';

  const partnerTaxCode = direction === 'purchase' ? sellerTax : buyerTax;
  const partnerName =
    (direction === 'purchase' ? sellerName : buyerName) || 'Đối tác chưa rõ tên';
  const partnerAddress = direction === 'purchase' ? sellerAddr : buyerAddr;

  const cqtStatus: CqtStatus = cqtCode
    ? serialNumber.toUpperCase().includes('M')
      ? 'pos_cash_register'
      : 'coded'
    : 'uncoded';

  const providerMeta = extractXmlProviderMetadata(doc, nBan);

  const draft: InvoiceInput = {
    companyId: company.id,
    companyTaxCode: company.taxCode,
    companyName: company.name,
    direction,
    templateCode,
    serialNumber,
    invoiceNumber,
    issueDate,
    partnerTaxCode,
    partnerName,
    partnerAddress,
    partnerTaxStatus: 'active',
    invoiceStatus: 'new',
    cqtStatus,
    cqtCode,
    paymentMethod,
    currency,
    subtotal,
    vatAmount,
    totalAmount,
    discountAmount,
    feeAmount,
    fees,
    vatRateSummary,
    accountingStatus: 'unprocessed',
    riskFlags: [],
    items,
    source: 'xml_import',
    accountingNote: '',
    ...(providerMeta.providerTaxCode ? { providerTaxCode: providerMeta.providerTaxCode } : {}),
    ...(providerMeta.providerName ? { providerName: providerMeta.providerName } : {}),
    ...(providerMeta.providerLookupUrl
      ? { providerLookupUrl: providerMeta.providerLookupUrl }
      : {}),
    ...(providerMeta.providerSecretCode
      ? { providerSecretCode: providerMeta.providerSecretCode }
      : {}),
  };

  draft.riskFlags = computeRiskFlags(draft, existingInvoices);
  return draft;
}

function parseCsvToGrid(text: string): unknown[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === ';') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function gridToRecordObjects(grid: unknown[][]): Record<string, unknown>[] {
  if (grid.length < 2) return [];
  // Find header row (first row with >= 3 non-empty string cells containing known headers or first non-empty row)
  let headerIdx = 0;
  for (let i = 0; i < Math.min(grid.length, 15); i += 1) {
    const joined = grid[i].map((c) => String(c || '').toLowerCase()).join(' ');
    if (
      joined.includes('số hóa đơn') ||
      joined.includes('so hoa don') ||
      joined.includes('ký hiệu') ||
      joined.includes('tổng tiền')
    ) {
      headerIdx = i;
      break;
    }
  }
  const headers = grid[headerIdx].map((h, idx) => String(h || `col_${idx}`).trim());
  const records: Record<string, unknown>[] = [];
  for (let r = headerIdx + 1; r < grid.length; r += 1) {
    const line = grid[r];
    if (!line || line.every((c) => c === null || c === undefined || String(c).trim() === '')) {
      continue;
    }
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = line[idx] ?? '';
    });
    records.push(obj);
  }
  return records;
}

/**
 * Parse uploaded XML, ZIP (containing XML invoices), or Excel (.xlsx) / CSV spreadsheets
 */
export async function parseUploadedInvoiceFiles(
  files: FileList | File[],
  company: Company,
  fallbackDirection: InvoiceDirection,
  existingInvoices: Invoice[]
): Promise<{ invoices: InvoiceInput[]; skippedFiles: string[] }> {
  const invoices: InvoiceInput[] = [];
  const skippedFiles: string[] = [];

  for (const file of Array.from(files)) {
    const lower = file.name.toLowerCase();

    if (lower.endsWith('.xml')) {
      const text = await file.text();
      const parsed = parseVietnameseXmlInvoice(text, company, fallbackDirection, existingInvoices);
      if (parsed) {
        invoices.push(parsed);
      } else {
        skippedFiles.push(file.name);
      }
    } else if (lower.endsWith('.zip')) {
      try {
        const zip = await JSZip.loadAsync(file);
        let foundAny = false;
        const entries = Object.values(zip.files);
        for (const entry of entries) {
          if (!entry.dir && entry.name.toLowerCase().endsWith('.xml')) {
            const xmlText = await entry.async('string');
            const parsed = parseVietnameseXmlInvoice(
              xmlText,
              company,
              fallbackDirection,
              existingInvoices
            );
            if (parsed) {
              invoices.push(parsed);
              foundAny = true;
            }
          }
        }
        if (!foundAny) skippedFiles.push(file.name);
      } catch {
        skippedFiles.push(file.name);
      }
    } else if (lower.endsWith('.xlsx')) {
      try {
        const grid = await readSheet(file);
        const records = gridToRecordObjects(grid);
        const parsedRows = parseSpreadsheetRows(
          records,
          company,
          fallbackDirection,
          existingInvoices
        );
        if (parsedRows.length > 0) {
          invoices.push(...parsedRows);
        } else {
          skippedFiles.push(file.name);
        }
      } catch {
        skippedFiles.push(file.name);
      }
    } else if (lower.endsWith('.csv')) {
      try {
        const text = await file.text();
        const grid = parseCsvToGrid(text);
        const records = gridToRecordObjects(grid);
        const parsedRows = parseSpreadsheetRows(
          records,
          company,
          fallbackDirection,
          existingInvoices
        );
        if (parsedRows.length > 0) {
          invoices.push(...parsedRows);
        } else {
          skippedFiles.push(file.name);
        }
      } catch {
        skippedFiles.push(file.name);
      }
    } else {
      skippedFiles.push(file.name);
    }
  }

  return { invoices, skippedFiles };
}

function findColumnValue(row: Record<string, unknown>, keywords: string[]): unknown {
  const keys = Object.keys(row);
  for (const kw of keywords) {
    const match = keys.find((k) => k.toLowerCase().includes(kw));
    if (match && row[match] !== '' && row[match] !== undefined && row[match] !== null) {
      return row[match];
    }
  }
  return '';
}

function mapVietnameseInvoiceStatus(raw: string): InvoiceStatus {
  const s = raw.toLowerCase();
  if (s.includes('bị hủy') || s.includes('đã hủy') || s === 'cancelled') return 'cancelled';
  if (s.includes('bị thay thế')) return 'being_replaced';
  if (s.includes('bị điều chỉnh')) return 'being_adjusted';
  if (s.includes('thay thế')) return 'replaced';
  if (s.includes('điều chỉnh')) return 'adjusted';
  return 'new';
}

function parseSpreadsheetRows(
  rows: Record<string, unknown>[],
  company: Company,
  direction: InvoiceDirection,
  existingInvoices: Invoice[]
): InvoiceInput[] {
  const results: InvoiceInput[] = [];

  for (const row of rows) {
    const invoiceNumRaw = findColumnValue(row, ['số hóa đơn', 'so hoa don', 'shdon', 'invoice']);
    const serialRaw = findColumnValue(row, ['ký hiệu hóa đơn', 'ky hieu', 'khhdon', 'serial']);
    const partnerNameRaw = findColumnValue(row, [
      'tên người bán',
      'tên người mua',
      'tên đơn vị',
      'đối tác',
      'khách hàng',
      'nhà cung cấp',
      'partner',
    ]);
    const totalRaw = findColumnValue(row, [
      'tổng tiền thanh toán',
      'tổng thanh toán',
      'tong tien',
      'total',
    ]);

    if (!invoiceNumRaw && !partnerNameRaw && !totalRaw) continue;

    const templateCode =
      String(findColumnValue(row, ['mẫu số', 'mau so', 'khmshdon']) || '1').trim() || '1';
    const serialNumber = String(serialRaw || 'C26TAA').trim();
    const invoiceNumber = String(invoiceNumRaw || `${results.length + 1}`)
      .trim()
      .padStart(8, '0');
    const issueDate = normalizeDate(
      findColumnValue(row, ['ngày lập', 'ngay lap', 'ngày hóa đơn', 'tdlap', 'date'])
    );
    const partnerTaxCode = String(
      findColumnValue(row, ['mst người bán', 'mst người mua', 'mã số thuế', 'mst', 'tax']) || ''
    ).trim();
    const partnerName = String(partnerNameRaw || 'Đối tác chưa rõ tên').trim();
    const partnerAddress = String(
      findColumnValue(row, ['địa chỉ', 'dia chi', 'address']) || ''
    ).trim();

    const subtotal = parseNumber(
      findColumnValue(row, ['chưa thuế', 'tiền hàng', 'cộng tiền hàng', 'subtotal'])
    );
    const vatAmount = parseNumber(findColumnValue(row, ['tiền thuế', 'thuế gtgt', 'vat']));
    const discountAmount = Math.round(
      parseNumber(findColumnValue(row, ['chiết khấu', 'chiet khau', 'ttcktmai', 'discount']))
    );
    const feeAmount = Math.round(
      parseNumber(findColumnValue(row, ['tiền phí', 'phí, lệ phí', 'tổng tiền phí', 'tgtphi', 'fee']))
    );
    const totalAmount =
      parseNumber(totalRaw) || Math.round(subtotal + vatAmount + feeAmount - discountAmount);
    const statusText = String(findColumnValue(row, ['trạng thái', 'tình trạng', 'status']) || '');
    const invoiceStatus = mapVietnameseInvoiceStatus(statusText);
    const cqtCode = String(
      findColumnValue(row, ['mã cqt', 'mã cơ quan thuế', 'mccqt']) || ''
    ).trim();

    const draft: InvoiceInput = {
      companyId: company.id,
      companyTaxCode: company.taxCode,
      companyName: company.name,
      direction,
      templateCode,
      serialNumber,
      invoiceNumber,
      issueDate,
      partnerTaxCode,
      partnerName,
      partnerAddress,
      partnerTaxStatus: 'active',
      invoiceStatus,
      cqtStatus: cqtCode ? 'coded' : 'uncoded',
      cqtCode,
      paymentMethod: 'TM/CK',
      currency: 'VND',
      subtotal: subtotal || Math.max(0, totalAmount - vatAmount - feeAmount + discountAmount),
      vatAmount,
      totalAmount,
      discountAmount,
      feeAmount,
      fees: feeAmount > 0 ? [{ name: 'Phí, lệ phí (từ bảng kê)', amount: feeAmount }] : [],
      vatRateSummary:
        vatAmount === 0
          ? 'KCT'
          : `${Math.round((vatAmount / Math.max(subtotal || totalAmount - vatAmount, 1)) * 100)}%`,
      accountingStatus: 'unprocessed',
      riskFlags: [],
      items: [],
      source: 'excel_import',
      accountingNote: '',
    };
    draft.riskFlags = computeRiskFlags(draft, existingInvoices);
    results.push(draft);
  }

  return results;
}

function extractGdtFees(raw: Record<string, unknown>): { fees: InvoiceFee[]; feeAmount: number } {
  const fees: InvoiceFee[] = [];
  const rawFeeLists = [raw.thttlphi, raw.dslphi];

  for (const list of rawFeeLists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const amt = roundMoney(parseNumber(rec.tphi ?? rec.stien ?? rec.thtien ?? rec.tien));
      const label = clampStr(
        String(rec.tlphi ?? rec.ten ?? rec.lphi ?? 'Phí, lệ phí khác'),
        150
      );
      if (amt !== 0) {
        fees.push({ name: label || 'Phí, lệ phí khác', amount: amt });
      }
    }
    if (fees.length > 0) break;
  }

  // Some providers (e.g. water/utility/telecom) report fees inside ttkhac when thttlphi is empty
  if (fees.length === 0 && Array.isArray(raw.ttkhac)) {
    for (const entry of raw.ttkhac) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const fieldName = String(rec.ttruong ?? '').trim();
      const lower = fieldName.toLowerCase();
      if (
        lower.includes('phí') ||
        lower.includes('phi') ||
        lower.includes('lệ phí') ||
        lower.includes('bvmt') ||
        lower.includes('môi trường')
      ) {
        const amt = roundMoney(parseNumber(rec.dlieu));
        if (amt > 0) {
          fees.push({ name: clampStr(fieldName, 150), amount: amt });
        }
      }
    }
  }

  const feeSum = roundMoney(fees.reduce((sum, f) => sum + f.amount, 0));
  const explicitFee = roundMoney(parseNumber(raw.tgtphi ?? raw.tphi));
  const feeAmount = explicitFee > 0 ? explicitFee : feeSum;

  if (feeAmount > 0 && fees.length === 0) {
    fees.push({ name: 'Các khoản phí, lệ phí (Tổng cục Thuế)', amount: feeAmount });
  }

  return { fees: fees.slice(0, 20), feeAmount };
}

function extractGdtItemsDetailed(
  raw: Record<string, unknown>,
  templateCode: string
): {
  items: InvoiceItem[];
  goodsSubtotal: number;
  itemDiscountSum: number;
  hasReductionNote: boolean;
} {
  if (!Array.isArray(raw.hdhhdvu)) {
    return { items: [], goodsSubtotal: 0, itemDiscountSum: 0, hasReductionNote: false };
  }

  let goodsSubtotal = 0;
  let itemDiscountSum = 0;
  let hasReductionNote = false;

  const items: InvoiceItem[] = raw.hdhhdvu.slice(0, 50).map((entry, idx) => {
    const rec = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const tchat = Number(rec.tchat || 1);
    const name = clampStr(String(rec.ten || `Hàng hóa #${idx + 1}`), 200);
    const lowerName = name.toLowerCase();
    const rawQty = parseNumber(rec.sluong);
    const price = parseNumber(rec.dgia);
    const rawThtien = parseNumber(rec.thtien);

    if (
      lowerName.includes('đã giảm') ||
      lowerName.includes('nghị quyết') ||
      lowerName.includes('nghi quyet') ||
      lowerName.includes('giảm thuế') ||
      lowerName.includes('20% mức tỷ lệ')
    ) {
      hasReductionNote = true;
    }

    const isNote = tchat === 4;
    const isDiscountLine = tchat === 3;
    const qty = isNote ? rawQty : rawQty || (price > 0 || rawThtien > 0 ? 1 : 0);
    const amount = roundMoney(rawThtien !== 0 ? rawThtien : isNote ? 0 : qty * price);

    const tsuatRaw = rec.ltsuat ?? rec.tsuat;
    const vatRate = isNote
      ? ''
      : typeof tsuatRaw === 'number'
      ? tsuatRaw < 0
        ? 'KCT'
        : `${tsuatRaw}%`
      : clampStr(String(tsuatRaw || 'KCT'), 15);
    const vatPct = parseNumber(vatRate.replace('%', ''));
    const vatAmount =
      isNote || templateCode === '2'
        ? 0
        : roundMoney(parseNumber(rec.tthue) || (vatPct > 0 ? (amount * vatPct) / 100 : 0));

    if (isDiscountLine) {
      itemDiscountSum += Math.abs(amount);
    } else if (!isNote && tchat !== 2) {
      if (amount < 0 && (lowerName.includes('giảm') || lowerName.includes('chiết khấu'))) {
        itemDiscountSum += Math.abs(amount);
      } else {
        goodsSubtotal += amount;
      }
    }

    return {
      stt: Number(rec.stt) || idx + 1,
      name,
      unit: clampStr(String(rec.dvtinh || (isNote ? '' : 'Lần')), 30),
      quantity: qty,
      unitPrice: price,
      vatRate,
      amount,
      vatAmount,
    };
  });

  return {
    items,
    goodsSubtotal: roundMoney(goodsSubtotal),
    itemDiscountSum: roundMoney(itemDiscountSum),
    hasReductionNote,
  };
}

function extractGdtExtraDiscounts(raw: Record<string, unknown>): number {
  const ttcktmai = Math.abs(roundMoney(parseNumber(raw.ttcktmai)));
  const tgtkhac = Math.abs(roundMoney(parseNumber(raw.tgtkhac)));
  const tgtkcthue = Math.abs(roundMoney(parseNumber(raw.tgtkcthue)));
  const directSum = roundMoney(ttcktmai + tgtkhac + tgtkcthue);
  if (directSum > 0) return directSum;

  // Check ttkhac for explicit NQ tax reduction or discount amount fields
  if (Array.isArray(raw.ttkhac)) {
    for (const entry of raw.ttkhac) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const fieldName = String(rec.ttruong ?? '').trim().toLowerCase();
      if (
        (fieldName.includes('tiền giảm') ||
          fieldName.includes('tien giam') ||
          fieldName.includes('số tiền giảm') ||
          fieldName.includes('sotiengiam') ||
          fieldName.includes('chiết khấu') ||
          fieldName.includes('chiet khau')) &&
        !fieldName.includes('tỷ lệ') &&
        !fieldName.includes('%')
      ) {
        const amt = Math.abs(roundMoney(parseNumber(rec.dlieu)));
        if (amt > 0) return amt;
      }
    }
  }
  return 0;
}

function computeGdtAmounts(
  raw: Record<string, unknown>,
  templateCode: string,
  fallback?: { subtotal: number; vatAmount: number; totalAmount: number }
): {
  subtotal: number;
  vatAmount: number;
  totalAmount: number;
  discountAmount: number;
  feeAmount: number;
  fees: InvoiceFee[];
  items: InvoiceItem[];
} {
  const { fees, feeAmount } = extractGdtFees(raw);
  const { items, goodsSubtotal, itemDiscountSum, hasReductionNote } = extractGdtItemsDetailed(
    raw,
    templateCode
  );

  const explicitSubtotal = roundMoney(parseNumber(raw.tgtcthue));
  const vatAmount =
    raw.tgtthue !== undefined && raw.tgtthue !== null
      ? roundMoney(parseNumber(raw.tgtthue))
      : fallback?.vatAmount ?? 0;
  const rawTotal = roundMoney(parseNumber(raw.tgtttbso));
  const explicitDiscount = extractGdtExtraDiscounts(raw);

  let discountAmount = explicitDiscount > 0 ? explicitDiscount : itemDiscountSum;
  let subtotal =
    explicitSubtotal > 0
      ? explicitSubtotal
      : goodsSubtotal > 0
      ? goodsSubtotal
      : fallback?.subtotal ?? 0;

  const totalAmount =
    rawTotal > 0
      ? rawTotal
      : fallback?.totalAmount && fallback.totalAmount > 0
      ? fallback.totalAmount
      : roundMoney(subtotal + vatAmount + feeAmount - discountAmount);

  // On Hóa đơn bán hàng (mẫu số 2 - Hộ kinh doanh), GDT returns tgtcthue = null.
  // If line items aren't included yet in the list response, infer subtotal instead of leaving it 0 (which falsely shows entire total as Phí/CK).
  const isMissingTgtcthue = raw.tgtcthue === null || raw.tgtcthue === undefined || raw.tgtcthue === '';
  if (subtotal === 0 && totalAmount > 0 && (templateCode === '2' || isMissingTgtcthue)) {
    subtotal = roundMoney(Math.max(0, totalAmount - vatAmount - feeAmount + discountAmount));
  }

  // On Hóa đơn bán hàng (mẫu số 2) or invoices with a 20% VAT rate reduction note (Nghị quyết 101/110/142/204),
  // sum(items.thtien) is the full goods amount (e.g. 2.262.700) while tgtttbso is reduced (e.g. 2.253.649,2 -> reduction 9.050,8).
  const reductionDiff = roundMoney(subtotal + vatAmount + feeAmount - totalAmount);
  if (
    discountAmount === 0 &&
    reductionDiff > 0 &&
    reductionDiff < subtotal &&
    (templateCode === '2' || hasReductionNote)
  ) {
    discountAmount = reductionDiff;
  }

  return {
    subtotal,
    vatAmount,
    totalAmount,
    discountAmount,
    feeAmount,
    fees,
    items,
  };
}

/**
 * Convert raw GDT portal invoice rows (hoadondientu.gdt.gov.vn) into InvoiceInput records
 */
export function normalizeGdtPortalInvoices(
  datas: Array<Record<string, unknown>>,
  company: Company,
  direction: InvoiceDirection,
  existingInvoices: Invoice[]
): InvoiceInput[] {
  return datas.map((raw, idx) => {
    const statusCode = Number(raw.tthai);
    let invoiceStatus: InvoiceStatus = 'new';
    if (statusCode === 2) invoiceStatus = 'replaced';
    else if (statusCode === 3) invoiceStatus = 'adjusted';
    else if (statusCode === 4) invoiceStatus = 'being_replaced';
    else if (statusCode === 5) invoiceStatus = 'being_adjusted';
    else if (statusCode === 6) invoiceStatus = 'cancelled';

    const templateCode = String(raw.khmshdon || '1');
    const { subtotal, vatAmount, totalAmount, discountAmount, feeAmount, fees, items } =
      computeGdtAmounts(raw, templateCode);
    const cqtCode = String(raw.mhdon || '');
    const serialNumber = String(raw.khhdon || 'C26TAA');
    const providerMeta = extractGdtProviderMetadata(raw);

    const draft: InvoiceInput = {
      companyId: company.id,
      companyTaxCode: company.taxCode,
      companyName: company.name,
      direction,
      templateCode,
      serialNumber,
      invoiceNumber: String(raw.shdon || idx + 1).padStart(8, '0'),
      issueDate: normalizeDate(raw.tdlap),
      partnerTaxCode: String(direction === 'purchase' ? raw.nbmst || '' : raw.nmmst || ''),
      partnerName: String(
        direction === 'purchase'
          ? raw.nbten || 'Nhà cung cấp'
          : raw.nmten || raw.nmtnmua || 'Khách hàng'
      ),
      partnerAddress: String(direction === 'purchase' ? raw.nbdchi || '' : raw.nmdchi || ''),
      partnerTaxStatus: 'active',
      invoiceStatus,
      cqtStatus: cqtCode
        ? serialNumber.toUpperCase().includes('M')
          ? 'pos_cash_register'
          : 'coded'
        : 'uncoded',
      cqtCode,
      paymentMethod: String(raw.thtttoan || 'TM/CK'),
      currency: String(raw.dvtte || 'VND'),
      subtotal,
      vatAmount,
      totalAmount,
      discountAmount,
      feeAmount,
      fees,
      vatRateSummary:
        vatAmount === 0
          ? 'KCT'
          : `${Math.round((vatAmount / Math.max(subtotal, 1)) * 100)}%`,
      accountingStatus: 'unprocessed',
      riskFlags: [],
      items,
      source: 'gdt_sync',
      accountingNote: '',
      ...(providerMeta.providerTaxCode ? { providerTaxCode: providerMeta.providerTaxCode } : {}),
      ...(providerMeta.providerName ? { providerName: providerMeta.providerName } : {}),
      ...(providerMeta.providerLookupUrl
        ? { providerLookupUrl: providerMeta.providerLookupUrl }
        : {}),
      ...(providerMeta.providerSecretCode
        ? { providerSecretCode: providerMeta.providerSecretCode }
        : {}),
    };
    draft.riskFlags = computeRiskFlags(draft, existingInvoices);
    return draft;
  });
}

/**
 * Parse a single GDT /query/invoices/detail response to enrich an existing Invoice
 * with itemized fees (thttlphi / dslphi), line items (hdhhdvu), Hóa đơn bán hàng subtotal,
 * NQ tax reduction / discount, provider lookup metadata, and updated riskFlags.
 */
export function extractGdtInvoiceDetailPatch(
  detail: Record<string, unknown>,
  existing: Invoice
): {
  subtotal: number;
  vatAmount: number;
  totalAmount: number;
  discountAmount: number;
  feeAmount: number;
  fees: InvoiceFee[];
  items: InvoiceItem[];
  riskFlags: string[];
  cqtCode: string;
  providerTaxCode: string;
  providerName: string;
  providerLookupUrl: string;
  providerSecretCode: string;
} {
  const templateCode = String(detail.khmshdon || existing.templateCode || '1');
  const computed = computeGdtAmounts(detail, templateCode, {
    subtotal: existing.subtotal,
    vatAmount: existing.vatAmount,
    totalAmount: existing.totalAmount,
  });
  const cqtCode = String(detail.mhdon || existing.cqtCode || '');
  const nextItems = computed.items.length > 0 ? computed.items : existing.items;
  const extractedProvider = extractGdtProviderMetadata(detail);

  const riskFlags = computeRiskFlags(
    {
      ...existing,
      subtotal: computed.subtotal,
      vatAmount: computed.vatAmount,
      totalAmount: computed.totalAmount,
      discountAmount: computed.discountAmount,
      feeAmount: computed.feeAmount,
      cqtCode,
    },
    []
  );

  return {
    subtotal: computed.subtotal,
    vatAmount: computed.vatAmount,
    totalAmount: computed.totalAmount,
    discountAmount: computed.discountAmount,
    feeAmount: computed.feeAmount,
    fees: computed.fees,
    items: nextItems,
    riskFlags,
    cqtCode,
    providerTaxCode: extractedProvider.providerTaxCode || existing.providerTaxCode || '',
    providerName: extractedProvider.providerName || existing.providerName || '',
    providerLookupUrl: extractedProvider.providerLookupUrl || existing.providerLookupUrl || '',
    providerSecretCode: extractedProvider.providerSecretCode || existing.providerSecretCode || '',
  };
}

/**
 * Recompute subtotal and NQ/commercial discount from already-loaded invoice items
 * (fixes previously synced Hóa đơn bán hàng where tgtcthue was null and subtotal was saved as 0).
 */
export function recomputeInvoiceFromLocalItems(existing: Invoice): {
  subtotal: number;
  vatAmount: number;
  totalAmount: number;
  discountAmount: number;
  feeAmount: number;
  fees: InvoiceFee[];
  items: InvoiceItem[];
  riskFlags: string[];
  cqtCode: string;
} {
  let goodsSum = 0;
  let itemDiscount = 0;
  let hasReductionNote = false;

  for (const it of existing.items) {
    const lower = (it.name || '').toLowerCase();
    const isReduction =
      lower.includes('đã giảm') ||
      lower.includes('nghị quyết') ||
      lower.includes('nghi quyet') ||
      lower.includes('giảm thuế') ||
      lower.includes('20% mức tỷ lệ');
    if (isReduction) {
      hasReductionNote = true;
      if (it.amount !== 0) itemDiscount += Math.abs(it.amount);
      continue;
    }
    if (it.amount < 0 || lower.includes('chiết khấu')) {
      itemDiscount += Math.abs(it.amount);
    } else {
      goodsSum += it.amount;
    }
  }

  const feeAmount = roundMoney(existing.feeAmount || 0);
  const vatAmount = roundMoney(existing.vatAmount || 0);
  const totalAmount = roundMoney(existing.totalAmount || 0);
  const subtotal =
    goodsSum > 0
      ? roundMoney(goodsSum)
      : existing.subtotal > 0
      ? roundMoney(existing.subtotal)
      : roundMoney(Math.max(0, totalAmount - vatAmount - feeAmount + (existing.discountAmount || 0)));

  let discountAmount = roundMoney(existing.discountAmount || itemDiscount || 0);
  const diff = roundMoney(subtotal + vatAmount + feeAmount - totalAmount);
  if (
    discountAmount === 0 &&
    diff > 0 &&
    diff < subtotal &&
    (existing.templateCode === '2' || hasReductionNote || vatAmount === 0)
  ) {
    discountAmount = diff;
  }

  const riskFlags = computeRiskFlags(
    {
      ...existing,
      subtotal,
      vatAmount,
      totalAmount,
      discountAmount,
      feeAmount,
    },
    []
  );

  return {
    subtotal,
    vatAmount,
    totalAmount,
    discountAmount,
    feeAmount,
    fees: existing.fees || [],
    items: existing.items,
    riskFlags,
    cqtCode: existing.cqtCode,
  };
}

/**
 * Export Excel Tax Declaration Sheet (Bảng kê 01-1/GTGT, 01-2/GTGT, or MISA import format)
 */
export async function exportInvoicesToExcel(
  invoices: Invoice[],
  format: 'tax_bk_gtgt' | 'misa_import',
  filenamePrefix: string
): Promise<void> {
  const stamp = new Date().toISOString().slice(0, 10);

  if (format === 'tax_bk_gtgt') {
    const headerRow: Row = [
      { value: 'STT', fontWeight: 'bold' },
      { value: 'MST Doanh nghiệp', fontWeight: 'bold' },
      { value: 'Tên Doanh nghiệp', fontWeight: 'bold' },
      { value: 'Loại HĐ', fontWeight: 'bold' },
      { value: 'Mẫu số', fontWeight: 'bold' },
      { value: 'Ký hiệu', fontWeight: 'bold' },
      { value: 'Số hóa đơn', fontWeight: 'bold' },
      { value: 'Ngày lập', fontWeight: 'bold' },
      { value: 'MST Đối tác', fontWeight: 'bold' },
      { value: 'Tên Đối tác', fontWeight: 'bold' },
      { value: 'Tiền hàng chưa thuế', fontWeight: 'bold' },
      { value: 'Thuế suất', fontWeight: 'bold' },
      { value: 'Tiền thuế GTGT', fontWeight: 'bold' },
      { value: 'Tiền phí, lệ phí', fontWeight: 'bold' },
      { value: 'Chiết khấu TM', fontWeight: 'bold' },
      { value: 'Tổng thanh toán', fontWeight: 'bold' },
      { value: 'Trạng thái HĐ', fontWeight: 'bold' },
      { value: 'Tình trạng MST', fontWeight: 'bold' },
      { value: 'Mã CQT', fontWeight: 'bold' },
      { value: 'Ghi chú kế toán', fontWeight: 'bold' },
    ];
    const dataRows: Row[] = invoices.map((inv, idx) => [
      { type: Number, value: idx + 1 },
      { type: String, value: inv.companyTaxCode },
      { type: String, value: inv.companyName },
      { type: String, value: inv.direction === 'purchase' ? 'Mua vào' : 'Bán ra' },
      { type: String, value: inv.templateCode },
      { type: String, value: inv.serialNumber },
      { type: String, value: inv.invoiceNumber },
      { type: String, value: inv.issueDate },
      { type: String, value: inv.partnerTaxCode },
      { type: String, value: inv.partnerName },
      { type: Number, value: inv.subtotal, format: '#,##0' },
      { type: String, value: inv.vatRateSummary },
      { type: Number, value: inv.vatAmount, format: '#,##0' },
      { type: Number, value: inv.feeAmount || 0, format: '#,##0' },
      { type: Number, value: inv.discountAmount || 0, format: '#,##0' },
      { type: Number, value: inv.totalAmount, format: '#,##0' },
      { type: String, value: INVOICE_STATUS_LABELS[inv.invoiceStatus] },
      { type: String, value: PARTNER_TAX_STATUS_LABELS[inv.partnerTaxStatus] },
      { type: String, value: inv.cqtCode },
      { type: String, value: inv.accountingNote },
    ]);

    await writeXlsxFile([headerRow, ...dataRows], { sheet: 'BangKe_GTGT' }).toFile(
      `${filenamePrefix}_${stamp}.xlsx`
    );
    return;
  }

  const misaHeader: Row = [
    { value: 'Ngày hạch toán', fontWeight: 'bold' },
    { value: 'Ngày chứng từ', fontWeight: 'bold' },
    { value: 'Số hóa đơn', fontWeight: 'bold' },
    { value: 'Ký hiệu HĐ', fontWeight: 'bold' },
    { value: 'Mã đối tượng (MST)', fontWeight: 'bold' },
    { value: 'Tên đối tượng', fontWeight: 'bold' },
    { value: 'Diễn giải', fontWeight: 'bold' },
    { value: 'TK Nợ', fontWeight: 'bold' },
    { value: 'TK Có', fontWeight: 'bold' },
    { value: 'Thành tiền chưa thuế', fontWeight: 'bold' },
    { value: 'Thuế suất GTGT', fontWeight: 'bold' },
    { value: 'Tiền thuế GTGT', fontWeight: 'bold' },
    { value: 'TK Thuế', fontWeight: 'bold' },
    { value: 'Tổng tiền thanh toán', fontWeight: 'bold' },
    { value: 'Đơn vị (MST)', fontWeight: 'bold' },
  ];
  const misaRows: Row[] = invoices.map((inv) => [
    { type: String, value: inv.issueDate },
    { type: String, value: inv.issueDate },
    { type: String, value: inv.invoiceNumber },
    { type: String, value: `${inv.templateCode}${inv.serialNumber}` },
    { type: String, value: inv.partnerTaxCode },
    { type: String, value: inv.partnerName },
    {
      type: String,
      value:
        inv.items[0]?.name ||
        `${inv.direction === 'purchase' ? 'Mua hàng' : 'Bán hàng'} theo HĐ ${inv.invoiceNumber}`,
    },
    { type: String, value: inv.direction === 'purchase' ? '1561' : '131' },
    { type: String, value: inv.direction === 'purchase' ? '331' : '5111' },
    { type: Number, value: inv.subtotal, format: '#,##0' },
    { type: String, value: inv.vatRateSummary },
    { type: Number, value: inv.vatAmount, format: '#,##0' },
    { type: String, value: inv.direction === 'purchase' ? '1331' : '33311' },
    { type: Number, value: inv.totalAmount, format: '#,##0' },
    { type: String, value: inv.companyTaxCode },
  ]);

  await writeXlsxFile([misaHeader, ...misaRows], { sheet: 'MISA_Import' }).toFile(
    `${filenamePrefix}_${stamp}.xlsx`
  );
}

/**
 * Download a standards-compliant Vietnamese electronic invoice XML file
 */
export function downloadInvoiceXml(inv: Invoice): void {
  const xml = buildInvoiceXmlString(inv);

  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${inv.companyTaxCode}_${inv.templateCode}${inv.serialNumber}_${inv.invoiceNumber}.xml`;
  a.click();
  URL.revokeObjectURL(url);
}
