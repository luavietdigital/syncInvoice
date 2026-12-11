import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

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

export class LocalDatabase {
  private readonly dataDir: string;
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

    this.state = this.loadFromDisk();
  }

  private resolveConfinedPath(fileName: string): string {
    const resolved = path.resolve(this.dataDir, fileName);
    const prefix = this.dataDir.endsWith(path.sep) ? this.dataDir : this.dataDir + path.sep;
    if (!resolved.startsWith(prefix)) {
      throw new Error('Invalid local storage file path.');
    }
    return resolved;
  }

  public getDataDir(): string {
    return this.dataDir;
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
    return {
      dataDir: this.dataDir,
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

    const beforeInv = this.state.invoices.length;
    const nextInvoices = this.state.invoices.filter((inv) => inv.companyId !== id);
    const invoicesDeleted = beforeInv - nextInvoices.length;

    const beforeLogs = this.state.syncLogs.length;
    const nextLogs = this.state.syncLogs.filter((log) => log.companyId !== id);
    const logsDeleted = beforeLogs - nextLogs.length;

    this.saveToDisk({
      ...this.state,
      companies: nextCompanies,
      invoices: nextInvoices,
      syncLogs: nextLogs,
    });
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
    for (const item of records) {
      assertSafeId(item.id);
      if (!map.has(item.id) && map.size >= MAX_INVOICES) {
        throw new Error(`Số lượng hóa đơn vượt quá giới hạn lưu trữ cục bộ (${MAX_INVOICES}).`);
      }
      const existing = map.get(item.id);
      map.set(item.id, {
        ...(existing || {}),
        ...item.data,
        id: item.id,
        ownerId: 'local_accountant',
        createdAtMs: existing ? Number(existing.createdAtMs) || now : now,
        updatedAtMs: now,
      });
      written += 1;
    }

    this.saveToDisk({ ...this.state, invoices: Array.from(map.values()) });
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
    const nextInvoices = this.state.invoices.map((inv) => {
      const id = typeof inv.id === 'string' ? inv.id : '';
      const patch = patchMap.get(id);
      if (!patch) return inv;
      updated += 1;
      return {
        ...inv,
        ...patch,
        id,
        ownerId: 'local_accountant',
        updatedAtMs: now,
      };
    });
    this.saveToDisk({ ...this.state, invoices: nextInvoices });
    return updated;
  }

  public batchDeleteInvoices(ids: string[]): number {
    if (ids.length === 0) return 0;
    const idSet = new Set<string>();
    for (const id of ids) {
      assertSafeId(id);
      idSet.add(id);
    }
    const before = this.state.invoices.length;
    const nextInvoices = this.state.invoices.filter(
      (inv) => !(typeof inv.id === 'string' && idSet.has(inv.id))
    );
    const deleted = before - nextInvoices.length;
    if (deleted > 0) {
      this.saveToDisk({ ...this.state, invoices: nextInvoices });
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

    const beforeInv = this.state.invoices.length;
    const nextInvoices = companyId
      ? this.state.invoices.filter((inv) => inv.companyId !== companyId)
      : [];
    const invoicesDeleted = beforeInv - nextInvoices.length;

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
