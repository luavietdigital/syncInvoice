import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Invoice, InvoiceDirection, InvoiceFee, InvoiceItem, InvoiceStatus, CqtStatus, PartnerTaxStatus, AccountingStatus } from './src/types.ts';
import {
  ARCHIVE_ROOT_DIRNAME,
  buildCompanyArchiveFolderName,
  getInvoiceArchiveLocation,
} from './src/utils/invoiceArchiveLayout.ts';
import { buildInvoicePrintHtml } from './src/utils/invoicePrint.ts';
import { buildInvoiceXmlString } from './src/utils/invoiceXml.ts';

export interface LocalStoreData {
  schemaVersion: number;
  updatedAt: string;
  companies: Record<string, unknown>[];
  invoices: Record<string, unknown>[];
  syncLogs: Record<string, unknown>[];
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const DB_FILENAME = 'syncinvoice-db.json';
const DB_BACKUP_FILENAME = 'syncinvoice-db.bak.json';
const DB_TEMP_FILENAME = 'syncinvoice-db.tmp.json';
const MACHINE_KEY_FILENAME = '.machine-key';

const MAX_COMPANIES = 500;
const MAX_INVOICES = 100_000;
const MAX_SYNC_LOGS = 2_000;

function createEmptyStore(): LocalStoreData {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    companies: [],
    invoices: [],
    syncLogs: [],
  };
}

const SAFE_ARCHIVE_READ_EXTS = new Set(['.xml', '.html', '.pdf', '.zip']);

export interface ArchivedInvoiceFileEntry {
  relativePath: string;
  dataRelativePath: string;
  fileName: string;
  ext: string;
  sizeBytes: number;
  updatedAtMs: number;
  companyFolder: string;
  taxCode: string;
  companyName: string;
  year: string;
  month: string;
  direction: string;
}

export class LocalDatabase {
  private readonly dataDir: string;
  private readonly archiveRootDir: string;
  private readonly dbFilePath: string;
  private readonly backupFilePath: string;
  private readonly tempFilePath: string;
  private readonly machineKeyPath: string;
  private state: LocalStoreData;

  constructor(rawDataDir: string) {
    this.dataDir = path.resolve(rawDataDir);
    fs.mkdirSync(this.dataDir, { recursive: true });

    this.dbFilePath = this.resolveConfinedPath(DB_FILENAME);
    this.backupFilePath = this.resolveConfinedPath(DB_BACKUP_FILENAME);
    this.tempFilePath = this.resolveConfinedPath(DB_TEMP_FILENAME);
    this.machineKeyPath = this.resolveConfinedPath(MACHINE_KEY_FILENAME);
    this.archiveRootDir = this.resolveConfinedPath(ARCHIVE_ROOT_DIRNAME);
    fs.mkdirSync(this.archiveRootDir, { recursive: true });

    this.state = this.loadFromDisk();

    if (this.state.invoices.length > 0 && !this.hasAnyArchiveFiles()) {
      this.syncInvoicesToArchive(this.state.invoices);
    }
  }

  private resolveConfinedPath(fileName: string): string {
    const resolved = path.resolve(this.dataDir, fileName);
    const prefix = this.dataDir.endsWith(path.sep) ? this.dataDir : this.dataDir + path.sep;
    if (!resolved.startsWith(prefix)) {
      throw new Error('Invalid local storage file path.');
    }
    return resolved;
  }

  private resolveConfinedArchivePath(relativePath: string): string {
    const cleanRel = String(relativePath || '')
      .trim()
      .replace(/^[/\\]+/, '');
    if (!cleanRel || cleanRel.includes('\0')) {
      throw new Error('Đường dẫn tệp lưu trữ không hợp lệ.');
    }
    const baseResolved = path.resolve(this.archiveRootDir);
    const prefix = baseResolved.endsWith(path.sep) ? baseResolved : baseResolved + path.sep;
    const resolved = path.resolve(baseResolved, cleanRel);
    if (!resolved.startsWith(prefix)) {
      throw new Error('Đường dẫn tệp lưu trữ vượt ra ngoài thư mục cho phép.');
    }
    return resolved;
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  public getArchiveRootDir(): string {
    return this.archiveRootDir;
  }

  public getOrCreateMachineKey(): Buffer {
    try {
      if (fs.existsSync(this.machineKeyPath)) {
        const hex = fs.readFileSync(this.machineKeyPath, 'utf8').trim();
        if (/^[0-9a-f]{64}$/i.test(hex)) {
          return Buffer.from(hex, 'hex');
        }
      }
    } catch {
      // Regenerate below if unreadable
    }
    const freshKey = crypto.randomBytes(32);
    fs.writeFileSync(this.machineKeyPath, freshKey.toString('hex'), {
      encoding: 'utf8',
      mode: 0o600,
    });
    return freshKey;
  }

  private loadFromDisk(): LocalStoreData {
    const candidates = [this.dbFilePath, this.backupFilePath];
    for (const filePath of candidates) {
      try {
        if (!fs.existsSync(filePath)) continue;
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<LocalStoreData>;
        if (
          parsed &&
          Array.isArray(parsed.companies) &&
          Array.isArray(parsed.invoices) &&
          Array.isArray(parsed.syncLogs)
        ) {
          return {
            schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1,
            updatedAt:
              typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
            companies: parsed.companies.filter(isPlainRecord),
            invoices: parsed.invoices.filter(isPlainRecord),
            syncLogs: parsed.syncLogs.filter(isPlainRecord),
          };
        }
      } catch {
        // Try backup file on corruption
      }
    }
    const empty = createEmptyStore();
    this.saveToDisk(empty);
    return empty;
  }

  private saveToDisk(nextState: LocalStoreData): void {
    nextState.updatedAt = new Date().toISOString();
    const serialized = JSON.stringify(nextState, null, 2);
    fs.writeFileSync(this.tempFilePath, serialized, { encoding: 'utf8', mode: 0o600 });
    if (fs.existsSync(this.dbFilePath)) {
      try {
        fs.copyFileSync(this.dbFilePath, this.backupFilePath);
      } catch {
        // Non-fatal backup copy warning
      }
    }
    fs.renameSync(this.tempFilePath, this.dbFilePath);
    this.state = nextState;
  }

  public getStats() {
    let dbSizeBytes = 0;
    try {
      dbSizeBytes = fs.statSync(this.dbFilePath).size;
    } catch {
      dbSizeBytes = 0;
    }
    const { totalFiles } = this.countArchiveFilesQuick();
    return {
      dataDir: this.dataDir,
      archiveDir: this.archiveRootDir,
      archiveFileCount: totalFiles,
      dbFilePath: this.dbFilePath,
      dbSizeBytes,
      updatedAt: this.state.updatedAt,
      companyCount: this.state.companies.length,
      invoiceCount: this.state.invoices.length,
      syncLogCount: this.state.syncLogs.length,
    };
  }

  public getBootstrap() {
    return {
      companies: this.getCompanies(),
      invoices: this.getInvoices(),
      syncLogs: this.getSyncLogs(),
      stats: this.getStats(),
    };
  }

  // ==================== STRUCTURED INVOICE FILE ARCHIVING ====================

  private getCompanyNameLookup(): Map<string, string> {
    const map = new Map<string, string>();
    for (const c of this.state.companies) {
      const id = typeof c.id === 'string' ? c.id : '';
      const name =
        (typeof c.name === 'string' && c.name.trim()) ||
        (typeof c.shortName === 'string' && c.shortName.trim()) ||
        '';
      if (id && name) map.set(id, name);
    }
    return map;
  }

  private recordToArchiveInvoice(
    raw: Record<string, unknown>,
    companyLookup: Map<string, string>
  ): Invoice {
    const companyId = typeof raw.companyId === 'string' ? raw.companyId : '';
    const companyTaxCode = typeof raw.companyTaxCode === 'string' ? raw.companyTaxCode : '';
    const rawCompanyName = typeof raw.companyName === 'string' ? raw.companyName : '';
    const companyName = companyLookup.get(companyId) || rawCompanyName || companyTaxCode;
    const rawItems = Array.isArray(raw.items) ? raw.items : [];
    const items: InvoiceItem[] = rawItems
      .filter((it): it is Record<string, unknown> => isPlainRecord(it))
      .map((it, idx) => ({
        stt: Number(it.stt) || idx + 1,
        name: typeof it.name === 'string' ? it.name : 'Hàng hóa, dịch vụ',
        unit: typeof it.unit === 'string' ? it.unit : '',
        quantity: Number.isFinite(Number(it.quantity)) ? Number(it.quantity) : 0,
        unitPrice: Number.isFinite(Number(it.unitPrice)) ? Number(it.unitPrice) : 0,
        vatRate: typeof it.vatRate === 'string' ? it.vatRate : 'KCT',
        amount: Number.isFinite(Number(it.amount)) ? Number(it.amount) : 0,
        vatAmount: Number.isFinite(Number(it.vatAmount)) ? Number(it.vatAmount) : 0,
      }));
    const rawFees = Array.isArray(raw.fees) ? raw.fees : [];
    const fees: InvoiceFee[] = rawFees
      .filter((f): f is Record<string, unknown> => isPlainRecord(f))
      .map((f) => ({
        name: typeof f.name === 'string' ? f.name : 'Phí, lệ phí khác',
        amount: Number.isFinite(Number(f.amount)) ? Number(f.amount) : 0,
      }));

    return {
      id: typeof raw.id === 'string' ? raw.id : '',
      ownerId: typeof raw.ownerId === 'string' ? raw.ownerId : 'local_accountant',
      companyId,
      companyTaxCode,
      companyName,
      direction: (raw.direction === 'sales' ? 'sales' : 'purchase') as InvoiceDirection,
      templateCode: typeof raw.templateCode === 'string' ? raw.templateCode : '1',
      serialNumber: typeof raw.serialNumber === 'string' ? raw.serialNumber : 'C26TAA',
      invoiceNumber: typeof raw.invoiceNumber === 'string' ? raw.invoiceNumber : '00000000',
      issueDate: typeof raw.issueDate === 'string' ? raw.issueDate : '',
      partnerTaxCode: typeof raw.partnerTaxCode === 'string' ? raw.partnerTaxCode : '',
      partnerName: typeof raw.partnerName === 'string' ? raw.partnerName : 'Đối tác',
      partnerAddress: typeof raw.partnerAddress === 'string' ? raw.partnerAddress : '',
      partnerTaxStatus: (typeof raw.partnerTaxStatus === 'string'
        ? raw.partnerTaxStatus
        : 'active') as PartnerTaxStatus,
      invoiceStatus: (typeof raw.invoiceStatus === 'string'
        ? raw.invoiceStatus
        : 'new') as InvoiceStatus,
      cqtStatus: (typeof raw.cqtStatus === 'string' ? raw.cqtStatus : 'granted') as CqtStatus,
      cqtCode: typeof raw.cqtCode === 'string' ? raw.cqtCode : '',
      paymentMethod: typeof raw.paymentMethod === 'string' ? raw.paymentMethod : 'TM/CK',
      currency: typeof raw.currency === 'string' ? raw.currency : 'VND',
      subtotal: Number(raw.subtotal) || 0,
      vatAmount: Number(raw.vatAmount) || 0,
      totalAmount: Number(raw.totalAmount) || 0,
      discountAmount: Number(raw.discountAmount) || 0,
      feeAmount: Number(raw.feeAmount) || 0,
      fees,
      vatRateSummary: typeof raw.vatRateSummary === 'string' ? raw.vatRateSummary : '8%',
      accountingStatus: (typeof raw.accountingStatus === 'string'
        ? raw.accountingStatus
        : 'unprocessed') as AccountingStatus,
      riskFlags: Array.isArray(raw.riskFlags)
        ? raw.riskFlags.filter((x): x is string => typeof x === 'string')
        : [],
      items,
      source: (typeof raw.source === 'string' ? raw.source : 'gdt_portal') as Invoice['source'],
      accountingNote: typeof raw.accountingNote === 'string' ? raw.accountingNote : '',
      providerTaxCode: typeof raw.providerTaxCode === 'string' ? raw.providerTaxCode : '',
      providerName: typeof raw.providerName === 'string' ? raw.providerName : '',
      providerLookupUrl: typeof raw.providerLookupUrl === 'string' ? raw.providerLookupUrl : '',
      providerSecretCode: typeof raw.providerSecretCode === 'string' ? raw.providerSecretCode : '',
    };
  }

  private hasAnyArchiveFiles(): boolean {
    try {
      const entries = fs.readdirSync(this.archiveRootDir, { withFileTypes: true });
      return entries.some((entry) => entry.isDirectory() || entry.isFile());
    } catch {
      return false;
    }
  }

  private countArchiveFilesQuick(): { totalFiles: number } {
    let totalFiles = 0;
    const walk = (dirPath: string, depth: number) => {
      if (depth > 6 || totalFiles > 50_000) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          walk(path.join(dirPath, entry.name), depth + 1);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (SAFE_ARCHIVE_READ_EXTS.has(ext)) {
            totalFiles += 1;
          }
        }
      }
    };
    walk(this.archiveRootDir, 0);
    return { totalFiles };
  }

  public syncInvoicesToArchive(records: Record<string, unknown>[]): { writtenFiles: number } {
    if (!records || records.length === 0) return { writtenFiles: 0 };
    const companyLookup = this.getCompanyNameLookup();
    let writtenFiles = 0;

    for (const raw of records) {
      try {
        const inv = this.recordToArchiveInvoice(raw, companyLookup);
        const loc = getInvoiceArchiveLocation(inv, inv.companyName);
        const folderAbs = this.resolveConfinedArchivePath(loc.relativeFolderPath);
        fs.mkdirSync(folderAbs, { recursive: true });

        const htmlAbs = this.resolveConfinedArchivePath(loc.relativeHtmlPath);
        fs.writeFileSync(htmlAbs, buildInvoicePrintHtml(inv), 'utf8');
        writtenFiles += 1;

        const xmlAbs = this.resolveConfinedArchivePath(loc.relativeXmlPath);
        let preserveSignedXml = false;
        if (fs.existsSync(xmlAbs)) {
          try {
            const existingHead = fs.readFileSync(xmlAbs, 'utf8');
            if (existingHead.includes('<DSCKS') || existingHead.includes('<Signature')) {
              preserveSignedXml = true;
            }
          } catch {
            preserveSignedXml = false;
          }
        }
        if (!preserveSignedXml) {
          fs.writeFileSync(xmlAbs, buildInvoiceXmlString(inv), 'utf8');
          writtenFiles += 1;
        }
      } catch {
        // Never break core invoice DB mutations due to a filesystem warning
      }
    }

    return { writtenFiles };
  }

  public rebuildAllArchiveFiles(): {
    invoiceCount: number;
    writtenFiles: number;
    archiveDir: string;
  } {
    const { writtenFiles } = this.syncInvoicesToArchive(this.state.invoices);
    return {
      invoiceCount: this.state.invoices.length,
      writtenFiles,
      archiveDir: this.archiveRootDir,
    };
  }

  public saveProviderArtifactForInvoice(
    invoiceId: string,
    kind: 'pdf' | 'html' | 'zip',
    payload: Buffer | string
  ): string | null {
    assertSafeId(invoiceId);
    const raw = this.state.invoices.find((inv) => inv.id === invoiceId);
    if (!raw) return null;
    const companyLookup = this.getCompanyNameLookup();
    const inv = this.recordToArchiveInvoice(raw, companyLookup);
    const loc = getInvoiceArchiveLocation(inv, inv.companyName);

    const folderAbs = this.resolveConfinedArchivePath(loc.relativeFolderPath);
    fs.mkdirSync(folderAbs, { recursive: true });

    const targetFileName =
      kind === 'pdf'
        ? loc.pdfFileName
        : kind === 'html'
        ? loc.providerHtmlFileName
        : loc.zipFileName;
    const relInsideArchive = `${loc.relativeFolderPath}/${targetFileName}`;
    const targetAbs = this.resolveConfinedArchivePath(relInsideArchive);
    if (typeof payload === 'string') {
      fs.writeFileSync(targetAbs, payload, 'utf8');
    } else {
      fs.writeFileSync(targetAbs, payload);
    }
    return `${ARCHIVE_ROOT_DIRNAME}/${relInsideArchive}`;
  }

  public saveOriginalXmlForInvoice(invoiceId: string, xmlText: string): string | null {
    assertSafeId(invoiceId);
    const raw = this.state.invoices.find((inv) => inv.id === invoiceId);
    if (!raw) return null;
    const companyLookup = this.getCompanyNameLookup();
    const inv = this.recordToArchiveInvoice(raw, companyLookup);
    const loc = getInvoiceArchiveLocation(inv, inv.companyName);

    const folderAbs = this.resolveConfinedArchivePath(loc.relativeFolderPath);
    fs.mkdirSync(folderAbs, { recursive: true });
    const targetAbs = this.resolveConfinedArchivePath(loc.relativeXmlPath);
    fs.writeFileSync(targetAbs, xmlText, 'utf8');
    return `${ARCHIVE_ROOT_DIRNAME}/${loc.relativeXmlPath}`;
  }

  private pruneEmptyParentsUpToArchiveRoot(startDir: string): void {
    const rootResolved = path.resolve(this.archiveRootDir);
    let current = path.resolve(startDir);
    for (let i = 0; i < 6; i += 1) {
      if (current === rootResolved || !current.startsWith(rootResolved + path.sep)) break;
      try {
        const items = fs.readdirSync(current);
        if (items.length > 0) break;
        fs.rmdirSync(current);
        current = path.dirname(current);
      } catch {
        break;
      }
    }
  }

  private deleteArchivedFilesForInvoices(records: Record<string, unknown>[]): void {
    if (!records || records.length === 0) return;
    const companyLookup = this.getCompanyNameLookup();
    for (const raw of records) {
      try {
        const inv = this.recordToArchiveInvoice(raw, companyLookup);
        const loc = getInvoiceArchiveLocation(inv, inv.companyName);
        const candidateRelPaths = [
          loc.relativeXmlPath,
          loc.relativeHtmlPath,
          loc.relativePdfPath,
          `${loc.relativeFolderPath}/${loc.providerHtmlFileName}`,
          `${loc.relativeFolderPath}/${loc.zipFileName}`,
        ];
        for (const rel of candidateRelPaths) {
          const absPath = this.resolveConfinedArchivePath(rel);
          if (fs.existsSync(absPath)) {
            const st = fs.lstatSync(absPath);
            if (!st.isSymbolicLink() && st.isFile()) {
              fs.unlinkSync(absPath);
            }
          }
        }
        const folderAbs = this.resolveConfinedArchivePath(loc.relativeFolderPath);
        this.pruneEmptyParentsUpToArchiveRoot(folderAbs);
      } catch {
        // Non-fatal archive cleanup
      }
    }
  }

  public getCompanyArchiveRelativeFolder(companyId: string): string | null {
    assertSafeId(companyId);
    const company = this.state.companies.find((c) => c.id === companyId);
    if (!company) return null;
    const taxCode = typeof company.taxCode === 'string' ? company.taxCode : '';
    const name =
      (typeof company.name === 'string' && company.name) ||
      (typeof company.shortName === 'string' && company.shortName) ||
      '';
    const folderName = buildCompanyArchiveFolderName(taxCode, name);
    const folderAbs = this.resolveConfinedArchivePath(folderName);
    fs.mkdirSync(folderAbs, { recursive: true });
    return `${ARCHIVE_ROOT_DIRNAME}/${folderName}`;
  }

  public listArchivedFiles(filters?: {
    companyFolder?: string;
    year?: string;
    month?: string;
    direction?: string;
    ext?: string;
    search?: string;
  }) {
    const allEntries: ArchivedInvoiceFileEntry[] = [];
    const companyCounts = new Map<string, number>();
    const yearsSet = new Set<string>();
    const monthsSet = new Set<string>();

    const walk = (dirPath: string, depth: number) => {
      if (depth > 6 || allEntries.length >= 25_000) return;
      let dirItems: fs.Dirent[];
      try {
        dirItems = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of dirItems) {
        if (entry.isSymbolicLink()) continue;
        const abs = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          walk(abs, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        const extRaw = path.extname(entry.name).toLowerCase();
        if (!SAFE_ARCHIVE_READ_EXTS.has(extRaw)) continue;
        const ext = extRaw.slice(1);
        const relOs = path.relative(this.archiveRootDir, abs);
        const relSlash = relOs.split(path.sep).join('/');
        const parts = relSlash.split('/');

        const companyFolder = parts.length >= 2 ? parts[0] : 'Khác';
        const year = parts.length >= 3 ? parts[1] : '';
        const month = parts.length >= 4 ? parts[2] : '';
        const direction = parts.length >= 5 ? parts[3] : '';
        const dashIdx = companyFolder.indexOf(' - ');
        const taxCode = dashIdx > 0 ? companyFolder.slice(0, dashIdx).trim() : '';
        const companyName = dashIdx > 0 ? companyFolder.slice(dashIdx + 3).trim() : companyFolder;

        let stat: fs.Stats;
        try {
          stat = fs.lstatSync(abs);
          if (stat.isSymbolicLink()) continue;
        } catch {
          continue;
        }

        companyCounts.set(companyFolder, (companyCounts.get(companyFolder) || 0) + 1);
        if (year) yearsSet.add(year);
        if (month) monthsSet.add(month);

        allEntries.push({
          relativePath: relSlash,
          dataRelativePath: `${ARCHIVE_ROOT_DIRNAME}/${relSlash}`,
          fileName: entry.name,
          ext,
          sizeBytes: stat.size,
          updatedAtMs: stat.mtimeMs,
          companyFolder,
          taxCode,
          companyName,
          year,
          month,
          direction,
        });
      }
    };

    walk(this.archiveRootDir, 0);

    const fCompany = (filters?.companyFolder || '').trim();
    const fYear = (filters?.year || '').trim();
    const fMonth = (filters?.month || '').trim();
    const fDirection = (filters?.direction || '').trim();
    const fExt = (filters?.ext || '').trim().toLowerCase().replace(/^\./, '');
    const fSearch = (filters?.search || '').trim().toLowerCase();

    const filtered = allEntries
      .filter((item) => {
        if (fCompany && item.companyFolder !== fCompany) return false;
        if (fYear && item.year !== fYear) return false;
        if (fMonth && item.month !== fMonth) return false;
        if (fDirection && item.direction !== fDirection) return false;
        if (fExt && item.ext !== fExt) return false;
        if (fSearch) {
          const hay = `${item.fileName} ${item.companyFolder} ${item.year} ${item.month} ${item.direction}`.toLowerCase();
          if (!hay.includes(fSearch)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const nameCmp = b.fileName.localeCompare(a.fileName);
        if (nameCmp !== 0) return nameCmp;
        return b.updatedAtMs - a.updatedAtMs;
      });

    return {
      archiveDir: this.archiveRootDir,
      totalStoredFiles: allEntries.length,
      totalMatched: filtered.length,
      truncated: filtered.length > 1500,
      items: filtered.slice(0, 1500),
      facets: {
        companies: Array.from(companyCounts.entries())
          .map(([folder, fileCount]) => ({ folder, fileCount }))
          .sort((a, b) => a.folder.localeCompare(b.folder, 'vi')),
        years: Array.from(yearsSet).sort((a, b) => b.localeCompare(a)),
        months: Array.from(monthsSet).sort((a, b) => a.localeCompare(b, 'vi')),
      },
    };
  }

  public readArchivedFile(relativePath: string): {
    fileName: string;
    ext: string;
    buffer: Buffer;
  } {
    const absPath = this.resolveConfinedArchivePath(relativePath);
    if (!fs.existsSync(absPath)) {
      throw new Error('Không tìm thấy tệp hóa đơn tại thư mục lưu trữ.');
    }
    const stat = fs.lstatSync(absPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error('Tệp yêu cầu không hợp lệ.');
    }
    const ext = path.extname(absPath).toLowerCase();
    if (!SAFE_ARCHIVE_READ_EXTS.has(ext)) {
      throw new Error('Định dạng tệp không được phép truy cập.');
    }
    return {
      fileName: path.basename(absPath),
      ext: ext.slice(1),
      buffer: fs.readFileSync(absPath),
    };
  }

  // ==================== COMPANIES ====================

  public getCompanies(): Record<string, unknown>[] {
    return [...this.state.companies].sort((a, b) => {
      const ta = Number(a.updatedAtMs) || 0;
      const tb = Number(b.updatedAtMs) || 0;
      return tb - ta;
    });
  }

  public upsertCompany(id: string, record: Record<string, unknown>): Record<string, unknown> {
    assertSafeId(id);
    const now = Date.now();
    const idx = this.state.companies.findIndex((c) => c.id === id);
    if (idx === -1 && this.state.companies.length >= MAX_COMPANIES) {
      throw new Error(`Số lượng công ty vượt quá giới hạn (${MAX_COMPANIES}).`);
    }
    const existing = idx >= 0 ? this.state.companies[idx] : null;
    const saved: Record<string, unknown> = {
      ...(existing || {}),
      ...record,
      id,
      ownerId: 'local_accountant',
      createdAtMs: existing ? Number(existing.createdAtMs) || now : now,
      updatedAtMs: now,
    };
    const nextCompanies = [...this.state.companies];
    if (idx >= 0) {
      nextCompanies[idx] = saved;
    } else {
      nextCompanies.push(saved);
    }
    this.saveToDisk({ ...this.state, companies: nextCompanies });
    return saved;
  }

  public patchCompany(id: string, patch: Record<string, unknown>): Record<string, unknown> {
    assertSafeId(id);
    const idx = this.state.companies.findIndex((c) => c.id === id);
    if (idx < 0) {
      throw new Error('Không tìm thấy doanh nghiệp cần cập nhật.');
    }
    const saved: Record<string, unknown> = {
      ...this.state.companies[idx],
      ...patch,
      id,
      ownerId: 'local_accountant',
      updatedAtMs: Date.now(),
    };
    const nextCompanies = [...this.state.companies];
    nextCompanies[idx] = saved;
    this.saveToDisk({ ...this.state, companies: nextCompanies });
    return saved;
  }

  public deleteCompany(
    id: string,
    deleteSyncedData: boolean = false
  ): { invoicesDeleted: number; logsDeleted: number } {
    assertSafeId(id);
    const nextCompanies = this.state.companies.filter((c) => c.id !== id);
    if (!deleteSyncedData) {
      this.saveToDisk({ ...this.state, companies: nextCompanies });
      return { invoicesDeleted: 0, logsDeleted: 0 };
    }

    const removedInvoices = this.state.invoices.filter((inv) => inv.companyId === id);
    const nextInvoices = this.state.invoices.filter((inv) => inv.companyId !== id);
    const invoicesDeleted = removedInvoices.length;

    const beforeLogs = this.state.syncLogs.length;
    const nextLogs = this.state.syncLogs.filter((log) => log.companyId !== id);
    const logsDeleted = beforeLogs - nextLogs.length;

    this.saveToDisk({
      ...this.state,
      companies: nextCompanies,
      invoices: nextInvoices,
      syncLogs: nextLogs,
    });
    this.deleteArchivedFilesForInvoices(removedInvoices);
    return { invoicesDeleted, logsDeleted };
  }

  // ==================== INVOICES ====================

  public getInvoices(companyId?: string): Record<string, unknown>[] {
    const base =
      companyId && companyId !== 'ALL'
        ? this.state.invoices.filter((inv) => inv.companyId === companyId)
        : [...this.state.invoices];

    return base.sort((a, b) => {
      const da = typeof a.issueDate === 'string' ? a.issueDate : '';
      const db = typeof b.issueDate === 'string' ? b.issueDate : '';
      const dateCmp = db.localeCompare(da);
      if (dateCmp !== 0) return dateCmp;
      const na = typeof a.invoiceNumber === 'string' ? a.invoiceNumber : '';
      const nb = typeof b.invoiceNumber === 'string' ? b.invoiceNumber : '';
      return nb.localeCompare(na);
    });
  }

  public batchUpsertInvoices(records: Array<{ id: string; data: Record<string, unknown> }>): number {
    if (records.length === 0) return 0;
    const now = Date.now();
    const map = new Map<string, Record<string, unknown>>();
    for (const inv of this.state.invoices) {
      if (typeof inv.id === 'string') {
        map.set(inv.id, inv);
      }
    }

    let written = 0;
    const touched: Record<string, unknown>[] = [];
    for (const item of records) {
      assertSafeId(item.id);
      if (!map.has(item.id) && map.size >= MAX_INVOICES) {
        throw new Error(`Số lượng hóa đơn vượt quá giới hạn lưu trữ cục bộ (${MAX_INVOICES}).`);
      }
      const existing = map.get(item.id);
      const nextRecord: Record<string, unknown> = {
        ...(existing || {}),
        ...item.data,
        id: item.id,
        ownerId: 'local_accountant',
        createdAtMs: existing ? Number(existing.createdAtMs) || now : now,
        updatedAtMs: now,
      };
      map.set(item.id, nextRecord);
      touched.push(nextRecord);
      written += 1;
    }

    this.saveToDisk({ ...this.state, invoices: Array.from(map.values()) });
    this.syncInvoicesToArchive(touched);
    return written;
  }

  public patchInvoice(id: string, patch: Record<string, unknown>): Record<string, unknown> {
    assertSafeId(id);
    const idx = this.state.invoices.findIndex((inv) => inv.id === id);
    if (idx < 0) {
      throw new Error('Không tìm thấy hóa đơn cần cập nhật.');
    }
    const saved: Record<string, unknown> = {
      ...this.state.invoices[idx],
      ...patch,
      id,
      ownerId: 'local_accountant',
      updatedAtMs: Date.now(),
    };
    const nextInvoices = [...this.state.invoices];
    nextInvoices[idx] = saved;
    this.saveToDisk({ ...this.state, invoices: nextInvoices });
    this.syncInvoicesToArchive([saved]);
    return saved;
  }

  public batchPatchInvoices(
    items: Array<{ id: string; patch: Record<string, unknown> }>
  ): number {
    if (items.length === 0) return 0;
    const now = Date.now();
    const patchMap = new Map<string, Record<string, unknown>>();
    for (const it of items) {
      assertSafeId(it.id);
      patchMap.set(it.id, it.patch);
    }
    let updated = 0;
    const touched: Record<string, unknown>[] = [];
    const nextInvoices = this.state.invoices.map((inv) => {
      const id = typeof inv.id === 'string' ? inv.id : '';
      const patch = patchMap.get(id);
      if (!patch) return inv;
      updated += 1;
      const nextRecord = {
        ...inv,
        ...patch,
        id,
        ownerId: 'local_accountant',
        updatedAtMs: now,
      };
      touched.push(nextRecord);
      return nextRecord;
    });
    this.saveToDisk({ ...this.state, invoices: nextInvoices });
    if (touched.length > 0) {
      this.syncInvoicesToArchive(touched);
    }
    return updated;
  }

  public batchDeleteInvoices(ids: string[]): number {
    if (ids.length === 0) return 0;
    const idSet = new Set<string>();
    for (const id of ids) {
      assertSafeId(id);
      idSet.add(id);
    }
    const removed = this.state.invoices.filter(
      (inv) => typeof inv.id === 'string' && idSet.has(inv.id)
    );
    const nextInvoices = this.state.invoices.filter(
      (inv) => !(typeof inv.id === 'string' && idSet.has(inv.id))
    );
    const deleted = removed.length;
    if (deleted > 0) {
      this.saveToDisk({ ...this.state, invoices: nextInvoices });
      this.deleteArchivedFilesForInvoices(removed);
    }
    return deleted;
  }

  // ==================== SYNC LOGS ====================

  public getSyncLogs(): Record<string, unknown>[] {
    return [...this.state.syncLogs]
      .sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0))
      .slice(0, 120);
  }

  public addSyncLog(id: string, data: Record<string, unknown>): Record<string, unknown> {
    assertSafeId(id);
    const now = Date.now();
    const saved: Record<string, unknown> = {
      ...data,
      id,
      ownerId: 'local_accountant',
      createdAtMs: now,
    };
    const nextLogs = [saved, ...this.state.syncLogs].slice(0, MAX_SYNC_LOGS);
    this.saveToDisk({ ...this.state, syncLogs: nextLogs });
    return saved;
  }

  // ==================== CLEAR SYNCED DATA ====================

  public clearSyncedData(companyId?: string): { invoicesDeleted: number; logsDeleted: number } {
    if (companyId) assertSafeId(companyId);

    const removedInvoices = companyId
      ? this.state.invoices.filter((inv) => inv.companyId === companyId)
      : [...this.state.invoices];
    const nextInvoices = companyId
      ? this.state.invoices.filter((inv) => inv.companyId !== companyId)
      : [];
    const invoicesDeleted = removedInvoices.length;

    const beforeLogs = this.state.syncLogs.length;
    const nextLogs = companyId
      ? this.state.syncLogs.filter((log) => log.companyId !== companyId)
      : [];
    const logsDeleted = beforeLogs - nextLogs.length;

    const now = Date.now();
    const nextCompanies = this.state.companies.map((co) => {
      if (companyId && co.id !== companyId) return co;
      return {
        ...co,
        connectionStatus: 'not_configured',
        lastSyncAt: '',
        updatedAtMs: now,
      };
    });

    this.saveToDisk({
      ...this.state,
      companies: nextCompanies,
      invoices: nextInvoices,
      syncLogs: nextLogs,
    });
    this.deleteArchivedFilesForInvoices(removedInvoices);

    return { invoicesDeleted, logsDeleted };
  }

  // ==================== BACKUP & RESTORE ====================

  public exportBackup(): LocalStoreData {
    return {
      schemaVersion: this.state.schemaVersion,
      updatedAt: new Date().toISOString(),
      companies: this.state.companies,
      invoices: this.state.invoices,
      syncLogs: this.state.syncLogs,
    };
  }

  public restoreBackup(payload: unknown): {
    companiesRestored: number;
    invoicesRestored: number;
    logsRestored: number;
  } {
    if (!isPlainRecord(payload)) {
      throw new Error('Tệp sao lưu không đúng định dạng JSON của SyncInvoice.');
    }
    const companiesRaw = payload.companies;
    const invoicesRaw = payload.invoices;
    const syncLogsRaw = payload.syncLogs;

    if (!Array.isArray(companiesRaw) || !Array.isArray(invoicesRaw)) {
      throw new Error('Tệp sao lưu thiếu danh sách công ty hoặc hóa đơn.');
    }
    if (companiesRaw.length > MAX_COMPANIES || invoicesRaw.length > MAX_INVOICES) {
      throw new Error('Tệp sao lưu vượt quá giới hạn dung lượng cho phép.');
    }

    const now = Date.now();
    const companies = companiesRaw
      .filter((item): item is Record<string, unknown> => isPlainRecord(item) && typeof item.id === 'string' && SAFE_ID_REGEX.test(item.id))
      .map((item) => ({
        ...item,
        ownerId: 'local_accountant',
        updatedAtMs: Number(item.updatedAtMs) || now,
        createdAtMs: Number(item.createdAtMs) || now,
      }));

    const invoices = invoicesRaw
      .filter((item): item is Record<string, unknown> => isPlainRecord(item) && typeof item.id === 'string' && SAFE_ID_REGEX.test(item.id))
      .map((item) => ({
        ...item,
        ownerId: 'local_accountant',
        updatedAtMs: Number(item.updatedAtMs) || now,
        createdAtMs: Number(item.createdAtMs) || now,
      }));

    const syncLogs = (Array.isArray(syncLogsRaw) ? syncLogsRaw : [])
      .slice(0, MAX_SYNC_LOGS)
      .filter((item): item is Record<string, unknown> => isPlainRecord(item) && typeof item.id === 'string' && SAFE_ID_REGEX.test(item.id))
      .map((item) => ({
        ...item,
        ownerId: 'local_accountant',
        createdAtMs: Number(item.createdAtMs) || now,
      }));

    this.saveToDisk({
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      companies,
      invoices,
      syncLogs,
    });
    this.syncInvoicesToArchive(invoices);

    return {
      companiesRestored: companies.length,
      invoicesRestored: invoices.length,
      logsRestored: syncLogs.length,
    };
  }
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function assertSafeId(id: string): void {
  if (typeof id !== 'string' || !SAFE_ID_REGEX.test(id)) {
    throw new Error('Mã định danh bản ghi không hợp lệ.');
  }
}
