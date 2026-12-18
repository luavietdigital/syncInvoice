import type { Invoice } from '../types';

export const ARCHIVE_ROOT_DIRNAME = 'HoSo_HoaDon';

const WINDOWS_RESERVED_NAME_REGEX = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

/**
 * Sanitizes a single folder or filename segment so it is safe across Windows NTFS and POSIX
 * and never contains path traversal tokens or invalid filesystem characters.
 */
export function sanitizeArchiveSegment(
  raw: string,
  maxLen: number = 48,
  fallback: string = 'Khac'
): string {
  let clean = String(raw || '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');

  if (!clean || clean === '.' || clean === '..') {
    clean = fallback;
  }
  if (clean.length > maxLen) {
    clean = clean.slice(0, maxLen).trim().replace(/^[.\s]+|[.\s]+$/g, '');
  }
  if (!clean) clean = fallback;
  if (WINDOWS_RESERVED_NAME_REGEX.test(clean)) {
    clean = `_${clean}`;
  }
  return clean;
}

export function buildCompanyArchiveFolderName(
  companyTaxCode: string,
  companyName?: string
): string {
  const safeTax = sanitizeArchiveSegment(companyTaxCode || '0000000000', 20, '0000000000');
  const safeName = sanitizeArchiveSegment(companyName || 'Doanh nghiep', 44, 'Doanh nghiep');
  return sanitizeArchiveSegment(`${safeTax} - ${safeName}`, 68, safeTax);
}

export interface InvoiceArchiveLocation {
  companyFolder: string;
  yearFolder: string;
  monthFolder: string;
  directionFolder: string;
  folderSegments: [string, string, string, string];
  relativeFolderPath: string;
  baseFileName: string;
  xmlFileName: string;
  htmlFileName: string;
  pdfFileName: string;
  providerHtmlFileName: string;
  zipFileName: string;
  relativeXmlPath: string;
  relativeHtmlPath: string;
  relativePdfPath: string;
}

export function getInvoiceArchiveLocation(
  inv: Pick<
    Invoice,
    | 'companyTaxCode'
    | 'companyName'
    | 'issueDate'
    | 'direction'
    | 'templateCode'
    | 'serialNumber'
    | 'invoiceNumber'
    | 'partnerTaxCode'
    | 'partnerName'
  >,
  preferredCompanyName?: string
): InvoiceArchiveLocation {
  const companyFolder = buildCompanyArchiveFolderName(
    inv.companyTaxCode,
    preferredCompanyName || inv.companyName
  );

  const dateMatch = String(inv.issueDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const yearFolder = dateMatch ? dateMatch[1] : 'Khong_ro_nam';
  const monthFolder = dateMatch ? `Tháng ${dateMatch[2]}` : 'Khong_ro_thang';
  const directionFolder = inv.direction === 'purchase' ? 'Mua vào' : 'Bán ra';

  const safeDate = dateMatch ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}` : '0000-00-00';
  const safeTpl = sanitizeArchiveSegment(inv.templateCode || '1', 10, '1');
  const safeSerial = sanitizeArchiveSegment(inv.serialNumber || 'KYHIEU', 18, 'KYHIEU');
  const safeNum = sanitizeArchiveSegment(inv.invoiceNumber || '00000000', 20, '00000000');
  const safePartnerMst = sanitizeArchiveSegment(inv.partnerTaxCode || 'KL', 18, 'KL');
  const safePartnerName = sanitizeArchiveSegment(inv.partnerName || 'Doi tac', 26, 'Doi tac');

  const baseFileName = sanitizeArchiveSegment(
    `${safeDate}_${safeTpl}-${safeSerial}_${safeNum}_${safePartnerMst}_${safePartnerName}`,
    96,
    `${safeDate}_${safeNum}`
  );

  const xmlFileName = `${baseFileName}.xml`;
  const htmlFileName = `${baseFileName}.html`;
  const pdfFileName = `${baseFileName}.pdf`;
  const providerHtmlFileName = `${baseFileName}_NCC.html`;
  const zipFileName = `${baseFileName}.zip`;

  const relativeFolderPath = `${companyFolder}/${yearFolder}/${monthFolder}/${directionFolder}`;

  return {
    companyFolder,
    yearFolder,
    monthFolder,
    directionFolder,
    folderSegments: [companyFolder, yearFolder, monthFolder, directionFolder],
    relativeFolderPath,
    baseFileName,
    xmlFileName,
    htmlFileName,
    pdfFileName,
    providerHtmlFileName,
    zipFileName,
    relativeXmlPath: `${relativeFolderPath}/${xmlFileName}`,
    relativeHtmlPath: `${relativeFolderPath}/${htmlFileName}`,
    relativePdfPath: `${relativeFolderPath}/${pdfFileName}`,
  };
}
