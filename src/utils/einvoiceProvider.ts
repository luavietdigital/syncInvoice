import { clampStr, FIELD_LIMITS, PATTERNS } from '../types';

export interface EInvoiceProviderKnownInfo {
  taxCode: string;
  name: string;
  shortName: string;
  defaultLookupUrl: string;
  domains: string[];
}

export interface ExtractedProviderMetadata {
  providerTaxCode: string;
  providerName: string;
  providerLookupUrl: string;
  providerSecretCode: string;
}

/**
 * Directory of major Vietnamese e-invoice service providers (Tổ chức cung cấp giải pháp / TVAN)
 * mapped by MST tổ chức cung cấp giải pháp (<MSTTCGP> / msttcgp) and lookup domains.
 */
export const KNOWN_EINVOICE_PROVIDERS: EInvoiceProviderKnownInfo[] = [
  {
    taxCode: '0101243150',
    name: 'MISA meInvoice (CTCP MISA)',
    shortName: 'MISA meInvoice',
    defaultLookupUrl: 'https://www.meinvoice.vn/tra-cuu/',
    domains: ['meinvoice.vn', 'misa.vn'],
  },
  {
    taxCode: '0100109106',
    name: 'Viettel S-Invoice (Tập đoàn Viettel)',
    shortName: 'Viettel S-Invoice',
    defaultLookupUrl: 'https://vinvoice.viettel.vn/utilities/invoice-search',
    domains: ['vinvoice.viettel.vn', 'sinvoice.viettel.vn', 'viettel.vn'],
  },
  {
    taxCode: '0106869738',
    name: 'VNPT-Invoice (VNPT-IT)',
    shortName: 'VNPT-Invoice',
    defaultLookupUrl: 'https://portaltool-admin.vnpt-invoice.com.vn/',
    domains: ['vnpt-invoice.com.vn', 'vnpt.vn'],
  },
  {
    taxCode: '0100684378',
    name: 'VNPT-Invoice (Tập đoàn VNPT)',
    shortName: 'VNPT-Invoice',
    defaultLookupUrl: 'https://portaltool-admin.vnpt-invoice.com.vn/',
    domains: ['vnpt-invoice.com.vn'],
  },
  {
    taxCode: '0101360697',
    name: 'Bkav eHoadon (CTCP Bkav)',
    shortName: 'Bkav eHoadon',
    defaultLookupUrl: 'https://tracuu.ehoadon.vn/',
    domains: ['ehoadon.vn', 'van.ehoadon.vn', 'tracuu.ehoadon.vn'],
  },
  {
    taxCode: '0105987432',
    name: 'Softdreams EasyInvoice',
    shortName: 'EasyInvoice',
    defaultLookupUrl: 'https://portal.easyinvoice.vn/',
    domains: ['easyinvoice.vn', 'easyinvoice.com.vn'],
  },
  {
    taxCode: '0313478926',
    name: 'Softdreams EasyInvoice (HCM)',
    shortName: 'EasyInvoice',
    defaultLookupUrl: 'https://portal.easyinvoice.vn/',
    domains: ['easyinvoice.vn', 'easyinvoice.com.vn'],
  },
  {
    taxCode: '0101300842',
    name: 'Thái Sơn E-Invoice (Einvoice.vn)',
    shortName: 'Thái Sơn E-Invoice',
    defaultLookupUrl: 'https://einvoice.vn/tra-cuu',
    domains: ['einvoice.vn', 'thaison.vn'],
  },
  {
    taxCode: '0309612872',
    name: 'Thái Sơn E-Invoice',
    shortName: 'Thái Sơn E-Invoice',
    defaultLookupUrl: 'https://einvoice.vn/tra-cuu',
    domains: ['einvoice.vn'],
  },
  {
    taxCode: '0104850868',
    name: 'FPT.eInvoice (FPT IS)',
    shortName: 'FPT.eInvoice',
    defaultLookupUrl: 'https://tracuuhoadon.fpt.com.vn/',
    domains: ['einvoice.fpt.com.vn', 'tracuuhoadon.fpt.com.vn'],
  },
  {
    taxCode: '0106110850',
    name: 'CyberBill (CyberLotus)',
    shortName: 'CyberBill',
    defaultLookupUrl: 'https://tracuu.cyberbill.vn/',
    domains: ['cyberbill.vn', 'cyberlotus.com'],
  },
  {
    taxCode: '0104918404',
    name: 'Hilo eInvoice (TVAN Hilo)',
    shortName: 'Hilo eInvoice',
    defaultLookupUrl: 'https://tracuu.hilo.com.vn/',
    domains: ['hilo.com.vn'],
  },
  {
    taxCode: '0107621417',
    name: 'M-Invoice (Hóa đơn điện tử M-Invoice)',
    shortName: 'M-Invoice',
    defaultLookupUrl: 'https://tracuuhoadon.minvoice.vn/',
    domains: ['minvoice.vn', 'minvoice.com.vn'],
  },
  {
    taxCode: '0302712571',
    name: 'Mắt Bão M-Invoice / MatBao.in',
    shortName: 'Mắt Bão Invoice',
    defaultLookupUrl: 'https://tracuu.matbao.in/',
    domains: ['matbao.in', 'matbao.net'],
  },
  {
    taxCode: '0312062479',
    name: 'Mắt Bão eInvoice',
    shortName: 'Mắt Bão Invoice',
    defaultLookupUrl: 'https://tracuu.matbao.in/',
    domains: ['matbao.in'],
  },
  {
    taxCode: '0100686209',
    name: 'MobiFone Invoice',
    shortName: 'MobiFone Invoice',
    defaultLookupUrl: 'https://tracuu.mobifoneinvoice.vn/',
    domains: ['mobifoneinvoice.vn'],
  },
  {
    taxCode: '0309532200',
    name: 'TS24 Tax24 / iXHD',
    shortName: 'TS24 iXHD',
    defaultLookupUrl: 'https://tracuu.tax24.com.vn/',
    domains: ['tax24.com.vn', 'ts24.com.vn'],
  },
  {
    taxCode: '0100727825',
    name: 'FAST e-Invoice',
    shortName: 'FAST e-Invoice',
    defaultLookupUrl: 'https://invoice.fast.com.vn/',
    domains: ['fast.com.vn', 'fasteinvoice.vn'],
  },
  {
    taxCode: '0102519041',
    name: 'EFY iHOADON',
    shortName: 'EFY iHOADON',
    defaultLookupUrl: 'https://ihoadon.vn/tra-cuu',
    domains: ['ihoadon.vn', 'efy.com.vn'],
  },
];

export function stripVietnameseAccents(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function normalizeWebHttpUrl(raw: string): string {
  const trimmed = raw.trim().replace(/[\s<>"']+$/g, '');
  if (!trimmed) return '';
  let candidate = trimmed;
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(candidate) && !/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  if (!/^https?:\/\/.+/i.test(candidate)) {
    return '';
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    const clamped = clampStr(parsed.toString(), FIELD_LIMITS.providerLookupUrlMax);
    return PATTERNS.providerLookupUrl.test(clamped) ? clamped : '';
  } catch {
    return '';
  }
}

export function findProviderByTaxCode(taxCode?: string): EInvoiceProviderKnownInfo | null {
  const clean = (taxCode || '').replace(/[^0-9-]/g, '').trim();
  if (!clean) return null;
  const base10 = clean.slice(0, 10);
  return (
    KNOWN_EINVOICE_PROVIDERS.find((p) => p.taxCode === clean || p.taxCode === base10) || null
  );
}

export function findProviderByUrlOrText(urlOrName?: string): EInvoiceProviderKnownInfo | null {
  const raw = (urlOrName || '').trim();
  if (!raw) return null;
  const lower = stripVietnameseAccents(raw);
  for (const p of KNOWN_EINVOICE_PROVIDERS) {
    if (p.domains.some((d) => lower.includes(d))) return p;
    if (lower.includes(stripVietnameseAccents(p.shortName))) return p;
  }
  if (lower.includes('meinvoice') || lower.includes('misa')) return KNOWN_EINVOICE_PROVIDERS[0];
  if (lower.includes('sinvoice') || lower.includes('vinvoice') || lower.includes('viettel')) {
    return KNOWN_EINVOICE_PROVIDERS[1];
  }
  if (lower.includes('vnpt')) return KNOWN_EINVOICE_PROVIDERS[2];
  if (lower.includes('ehoadon') || lower.includes('bkav')) return KNOWN_EINVOICE_PROVIDERS[4];
  if (lower.includes('easyinvoice') || lower.includes('softdreams')) return KNOWN_EINVOICE_PROVIDERS[5];
  if (lower.includes('thaison') || lower.includes('einvoice.vn')) return KNOWN_EINVOICE_PROVIDERS[7];
  if (lower.includes('fpt')) return KNOWN_EINVOICE_PROVIDERS[9];
  if (lower.includes('cyberbill') || lower.includes('cyberlotus')) return KNOWN_EINVOICE_PROVIDERS[10];
  if (lower.includes('hilo')) return KNOWN_EINVOICE_PROVIDERS[11];
  if (lower.includes('minvoice')) return KNOWN_EINVOICE_PROVIDERS[12];
  if (lower.includes('matbao')) return KNOWN_EINVOICE_PROVIDERS[13];
  if (lower.includes('mobifone')) return KNOWN_EINVOICE_PROVIDERS[15];
  if (lower.includes('tax24') || lower.includes('ts24')) return KNOWN_EINVOICE_PROVIDERS[16];
  if (lower.includes('fast')) return KNOWN_EINVOICE_PROVIDERS[17];
  if (lower.includes('efy') || lower.includes('ihoadon')) return KNOWN_EINVOICE_PROVIDERS[18];
  return null;
}

function extractSecretFromUrlQuery(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    const paramNames = [
      'sc',
      'code',
      'mtc',
      'secret',
      'secretCode',
      'secret_code',
      'reservationCode',
      'reservation_code',
      'fkey',
      'Fkey',
      'transactionId',
      'TransactionID',
      'maTraCuu',
      'matracuu',
      'maBiMat',
      'mabimat',
      'lookupCode',
    ];
    for (const key of paramNames) {
      const val = parsed.searchParams.get(key);
      if (val && val.trim().length >= 3 && val.trim().length <= 128) {
        return val.trim();
      }
    }
    // Check case-insensitive keys
    for (const [k, v] of parsed.searchParams.entries()) {
      const kl = k.toLowerCase();
      if (
        (kl === 'sc' ||
          kl === 'mtc' ||
          kl === 'fkey' ||
          kl === 'code' ||
          kl.includes('secret') ||
          kl.includes('reservation') ||
          kl.includes('tracuu') ||
          kl.includes('bimat') ||
          kl.includes('transaction')) &&
        v.trim().length >= 3 &&
        v.trim().length <= 128
      ) {
        return v.trim();
      }
    }
  } catch {
    // Ignore invalid URL
  }
  return '';
}

function extractInlineUrlAndCodeFromText(text: string): { url: string; code: string } {
  const urlMatch = text.match(/https?:\/\/[^\s"'<>|;,]+/i);
  const url = urlMatch ? normalizeWebHttpUrl(urlMatch[0]) : '';
  const codeMatch = text.match(
    /(?:m[aã]\s*(?:b[ií]\s*m[aậ]t|tra\s*c[uứ]u|nh[aậ]n(?:\s*h[oó]a\s*[đd][oơ]n)?|giao\s*d[iị]ch)|secret\s*code|reservation\s*code|fkey|mtc)\s*[:=]\s*([A-Za-z0-9._-]{3,80})/i
  );
  const code = codeMatch?.[1]?.trim() || '';
  return { url, code };
}

export interface KeyValueField {
  key: string;
  value: string;
}

/**
 * Extracts e-invoice service provider info (MST, provider name, lookup URL, secret code)
 * from normalized key/value pairs (XML <TTKhac>/<TTin> or GDT JSON ttkhac + direct tags).
 */
export function resolveProviderMetadataFromPairs(inputs: {
  directProviderTaxCode?: string;
  directProviderName?: string;
  directLookupUrl?: string;
  directSecretCode?: string;
  sellerWebsite?: string;
  pairs: KeyValueField[];
}): ExtractedProviderMetadata {
  let providerTaxCode = clampStr(
    (inputs.directProviderTaxCode || '').replace(/[^0-9-]/g, ''),
    FIELD_LIMITS.providerTaxCodeMax
  );
  let providerName = clampStr(inputs.directProviderName || '', FIELD_LIMITS.providerNameMax);
  let providerLookupUrl = normalizeWebHttpUrl(inputs.directLookupUrl || '');
  let providerSecretCode = clampStr(
    inputs.directSecretCode || '',
    FIELD_LIMITS.providerSecretCodeMax
  );

  let secretPriority = providerSecretCode ? 5 : 0;
  let urlPriority = providerLookupUrl ? 5 : 0;

  for (const pair of inputs.pairs) {
    const rawKey = pair.key.trim();
    const rawVal = pair.value.trim();
    if (!rawVal) continue;
    const keyNorm = stripVietnameseAccents(rawKey);
    const valNorm = stripVietnameseAccents(rawVal);

    // 1) Provider Tax Code inside ttkhac
    if (
      !providerTaxCode &&
      (keyNorm.includes('msttcgp') ||
        (keyNorm.includes('mst') &&
          (keyNorm.includes('cung cap') ||
            keyNorm.includes('giai phap') ||
            keyNorm.includes('tvan') ||
            keyNorm.includes('ncc'))))
    ) {
      const m = rawVal.match(/\b[0-9]{10}(?:-[0-9]{3})?\b/);
      if (m) {
        providerTaxCode = clampStr(m[0], FIELD_LIMITS.providerTaxCodeMax);
      }
    }

    // 2) Provider Name inside ttkhac
    if (
      !providerName &&
      (keyNorm.includes('to chuc cung cap') ||
        keyNorm.includes('nha cung cap giai phap') ||
        keyNorm.includes('don vi cung cap giai phap') ||
        keyNorm.includes('don vi cung cap hddt') ||
        keyNorm.includes('phan mem hoa don') ||
        keyNorm.includes('tttcgp') ||
        keyNorm.includes('tentcgp') ||
        keyNorm === 'tvan' ||
        keyNorm === 'ncc hddt')
    ) {
      const m = rawVal.match(/\b[0-9]{10}(?:-[0-9]{3})?\b/);
      if (m && !providerTaxCode) {
        providerTaxCode = clampStr(m[0], FIELD_LIMITS.providerTaxCodeMax);
      }
      providerName = clampStr(rawVal, FIELD_LIMITS.providerNameMax);
    }

    // 3) Lookup URL
    const looksLikeUrlKey =
      keyNorm.includes('tra cuu') ||
      keyNorm.includes('tracuu') ||
      keyNorm.includes('link') ||
      keyNorm.includes('url') ||
      keyNorm.includes('duong dan') ||
      keyNorm.includes('portal') ||
      keyNorm.includes('website') ||
      keyNorm.includes('lookup') ||
      keyNorm.includes('dia chi nhan') ||
      keyNorm.includes('truy cap');

    const looksLikeInvoiceDomain =
      valNorm.includes('tra-cuu') ||
      valNorm.includes('tracuu') ||
      valNorm.includes('meinvoice') ||
      valNorm.includes('sinvoice') ||
      valNorm.includes('vinvoice') ||
      valNorm.includes('vnpt-invoice') ||
      valNorm.includes('ehoadon') ||
      valNorm.includes('einvoice') ||
      valNorm.includes('easyinvoice') ||
      valNorm.includes('cyberbill') ||
      valNorm.includes('minvoice') ||
      valNorm.includes('hilo') ||
      valNorm.includes('matbao') ||
      valNorm.includes('ihoadon') ||
      valNorm.includes('tax24');

    const inline = extractInlineUrlAndCodeFromText(rawVal);
    if (inline.url && (looksLikeUrlKey || looksLikeInvoiceDomain)) {
      const p = looksLikeUrlKey ? 8 : 6;
      if (p > urlPriority) {
        providerLookupUrl = inline.url;
        urlPriority = p;
      }
      if (inline.code && secretPriority < 4) {
        providerSecretCode = clampStr(inline.code, FIELD_LIMITS.providerSecretCodeMax);
        secretPriority = 4;
      }
    } else if (looksLikeUrlKey && rawVal.includes('.') && !rawVal.includes(' ')) {
      const normalized = normalizeWebHttpUrl(rawVal);
      if (normalized && urlPriority < 7) {
        providerLookupUrl = normalized;
        urlPriority = 7;
      }
    }

    // 4) Secret / Lookup Code
    const isExcludedCodeKey =
      keyNorm.includes('mccqt') ||
      keyNorm.includes('co quan thue') ||
      keyNorm.includes('so tai khoan') ||
      keyNorm.includes('ngan hang') ||
      keyNorm.includes('dien thoai') ||
      keyNorm.includes('email') ||
      keyNorm.includes('dia chi') ||
      keyNorm.includes('so hop dong') ||
      keyNorm.includes('ty gia');

    if (!isExcludedCodeKey && !/^https?:\/\//i.test(rawVal) && rawVal.length <= 128) {
      let candidatePriority = 0;
      if (
        keyNorm.includes('ma bi mat') ||
        keyNorm.includes('mabimat') ||
        keyNorm.includes('secret') ||
        keyNorm.includes('reservation') ||
        keyNorm.includes('so bi mat')
      ) {
        candidatePriority = 10;
      } else if (
        keyNorm.includes('ma tra cuu') ||
        keyNorm.includes('matracuu') ||
        keyNorm.includes('lookupcode') ||
        keyNorm.includes('lookup_code') ||
        keyNorm.includes('keytra') ||
        keyNorm.includes('ma nhan hoa don') ||
        keyNorm.includes('ma nhan hd') ||
        keyNorm === 'mtc' ||
        keyNorm === 'fkey' ||
        keyNorm === 'invtoken'
      ) {
        candidatePriority = 9;
      } else if (
        keyNorm === 'transactionid' ||
        keyNorm === 'transaction_id' ||
        keyNorm === 'magiaodich' ||
        keyNorm.includes('ma giao dich')
      ) {
        candidatePriority = 7;
      } else if (
        (keyNorm.includes('tra cuu') || keyNorm.includes('bi mat')) &&
        /^[A-Za-z0-9._-]{4,80}$/.test(rawVal)
      ) {
        candidatePriority = 6;
      }

      if (candidatePriority > secretPriority) {
        providerSecretCode = clampStr(rawVal, FIELD_LIMITS.providerSecretCodeMax);
        secretPriority = candidatePriority;
      }
    }

    // Fallback inline secret extraction if value text contains "Mã tra cứu: ..." or "Mã bí mật: ..."
    if (inline.code && secretPriority < 5) {
      providerSecretCode = clampStr(inline.code, FIELD_LIMITS.providerSecretCodeMax);
      secretPriority = 5;
    }
  }

  // Fallback seller website if looks like invoice portal
  if (!providerLookupUrl && inputs.sellerWebsite) {
    const cleanSite = normalizeWebHttpUrl(inputs.sellerWebsite);
    if (cleanSite && findProviderByUrlOrText(cleanSite)) {
      providerLookupUrl = cleanSite;
    }
  }

  // Extract secret code from URL query params if not already present
  if (!providerSecretCode && providerLookupUrl) {
    const fromQuery = extractSecretFromUrlQuery(providerLookupUrl);
    if (fromQuery) {
      providerSecretCode = clampStr(fromQuery, FIELD_LIMITS.providerSecretCodeMax);
    }
  }

  // Resolve known provider by MST first, then by URL/name
  const known =
    findProviderByTaxCode(providerTaxCode) ||
    findProviderByUrlOrText(providerLookupUrl) ||
    findProviderByUrlOrText(providerName);

  if (known) {
    if (!providerTaxCode) providerTaxCode = known.taxCode;
    if (!providerName) providerName = known.name;
    if (!providerLookupUrl) providerLookupUrl = known.defaultLookupUrl;
  }

  return {
    providerTaxCode: clampStr(providerTaxCode, FIELD_LIMITS.providerTaxCodeMax),
    providerName: clampStr(providerName, FIELD_LIMITS.providerNameMax),
    providerLookupUrl: normalizeWebHttpUrl(providerLookupUrl),
    providerSecretCode: clampStr(providerSecretCode, FIELD_LIMITS.providerSecretCodeMax),
  };
}

/**
 * Builds a pre-filled portal URL for user convenience when opening the provider's lookup site.
 */
export function buildPrefilledProviderLookupUrl(opts: {
  providerTaxCode?: string;
  providerName?: string;
  providerLookupUrl?: string;
  providerSecretCode?: string;
}): string {
  const known =
    findProviderByTaxCode(opts.providerTaxCode) ||
    findProviderByUrlOrText(opts.providerLookupUrl) ||
    findProviderByUrlOrText(opts.providerName);

  const rawUrl = normalizeWebHttpUrl(opts.providerLookupUrl || known?.defaultLookupUrl || '');
  if (!rawUrl) return '';
  const code = (opts.providerSecretCode || '').trim();
  if (!code) return rawUrl;

  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    // MISA meInvoice supports ?sc=<code>
    if (host.includes('meinvoice.vn') && !u.searchParams.has('sc')) {
      u.searchParams.set('sc', code);
      return u.toString();
    }
    // Bkav eHoadon supports /TCHD?MTC=<code>
    if (host.includes('ehoadon.vn') && !u.searchParams.has('MTC') && !u.searchParams.has('mtc')) {
      if (!u.pathname.toUpperCase().includes('TCHD')) {
        u.pathname = '/TCHD';
      }
      u.searchParams.set('MTC', code);
      return u.toString();
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}
