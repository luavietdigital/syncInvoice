import JSZip from 'jszip';
import type { Company, Invoice } from '../types';
import {
  ARCHIVE_ROOT_DIRNAME,
  getInvoiceArchiveLocation,
  sanitizeArchiveSegment,
} from './invoiceArchiveLayout';
import { buildInvoicePrintHtml } from './invoicePrint';
import { buildInvoiceXmlString } from './invoiceXml';

export interface StructuredZipExportResult {
  fileName: string;
  invoiceCount: number;
  fileCount: number;
}

/**
 * Exports a collection of invoices into a cleanly organized ZIP archive:
 * HoSo_HoaDon/<MST - Tên công ty>/<Năm>/Tháng <MM>/<Mua vào | Bán ra>/<file>.(xml|html)
 */
export async function exportStructuredInvoicesZip(
  invoices: Invoice[],
  companies: Company[],
  options?: {
    zipLabel?: string;
    includeHtml?: boolean;
    includeXml?: boolean;
  }
): Promise<StructuredZipExportResult> {
  if (invoices.length === 0) {
    throw new Error('Không có hóa đơn nào phù hợp để xuất gói lưu trữ.');
  }

  const companyNameMap = new Map<string, string>();
  for (const co of companies) {
    companyNameMap.set(co.id, co.name || co.shortName || '');
  }

  const includeXml = options?.includeXml ?? true;
  const includeHtml = options?.includeHtml ?? true;

  const zip = new JSZip();
  const rootFolder = zip.folder(ARCHIVE_ROOT_DIRNAME) || zip;
  let fileCount = 0;

  for (const inv of invoices) {
    const preferredName = companyNameMap.get(inv.companyId) || inv.companyName;
    const loc = getInvoiceArchiveLocation(inv, preferredName);
    if (includeXml) {
      rootFolder.file(loc.relativeXmlPath, buildInvoiceXmlString(inv));
      fileCount += 1;
    }
    if (includeHtml) {
      rootFolder.file(loc.relativeHtmlPath, buildInvoicePrintHtml(inv));
      fileCount += 1;
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const labelPart = options?.zipLabel
    ? `_${sanitizeArchiveSegment(options.zipLabel, 40, 'TatCa')}`
    : '';
  const fileName = `HoSo_HoaDon${labelPart}_${stamp}.zip`;

  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);

  return {
    fileName,
    invoiceCount: invoices.length,
    fileCount,
  };
}
