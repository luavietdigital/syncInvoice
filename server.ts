import crypto from 'crypto';
import dns from 'dns';
import express from 'express';
import fs from 'fs';
import http from 'http';
import net, { type AddressInfo } from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { LocalDatabase } from './localDb.ts';
import {
  buildPrefilledProviderLookupUrl,
  findProviderByTaxCode,
  findProviderByUrlOrText,
  normalizeWebHttpUrl,
} from './src/utils/einvoiceProvider.ts';

dotenv.config();
try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore if unsupported by runtime
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TAX_CODE_REGEX = /^[0-9]{10}(-[0-9]{3})?$/;
const GDT_DATE_REGEX = /^[0-9]{2}\/[0-9]{2}\/[0-9]{4}$/;

const COMPANY_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const GDT_CIPHER_REGEX = /^v1:([A-Za-z0-9_-]+):([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/;

export interface StartServerOptions {
  port?: number;
  host?: string;
  desktopMode?: boolean;
  localToken?: string;
  dataDir?: string;
  staticDir?: string;
  fetchImpl?: typeof fetch;
}

interface FirebaseAppletConfig {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
  appId?: string;
}

function loadFirebaseConfig(baseDir: string = __dirname): FirebaseAppletConfig {
  const candidates = [
    path.resolve(baseDir, 'firebase-applet-config.json'),
    path.resolve(baseDir, '..', 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    try {
      if (fs.existsSync(configPath)) {
        return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
      }
    } catch {
      // Try next candidate
    }
  }
  return {};
}

const firebaseAppletConfig = loadFirebaseConfig();

function verifyTimingSafeToken(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const bufA = Buffer.from(provided, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function startServer(options: StartServerOptions = {}): Promise<{
  server: http.Server;
  port: number;
  dataDir?: string;
}> {
  const upstreamFetch: typeof fetch = options.fetchImpl ?? globalThis.fetch;
  const isDesktopMode =
    options.desktopMode ?? process.env.SYNCINVOICE_DESKTOP_MODE === '1';
  const port = options.port ?? (isDesktopMode ? 0 : Number(process.env.PORT) || 3000);
  const host = options.host ?? (isDesktopMode ? '127.0.0.1' : '0.0.0.0');
  const desktopLocalToken = isDesktopMode
    ? options.localToken ||
      process.env.SYNCINVOICE_LOCAL_TOKEN?.trim() ||
      crypto.randomBytes(32).toString('hex')
    : '';

  const localDb = isDesktopMode
    ? new LocalDatabase(
        options.dataDir ||
          process.env.SYNCINVOICE_DATA_DIR ||
          path.resolve(__dirname, '.local-data')
      )
    : null;

  // Derive 32-byte AES-256-GCM key on the server only
  // Desktop mode: unique per-PC 256-bit machine key stored locally with 0600 permissions
  // Web mode: prefers process.env.GDT_CREDENTIAL_SECRET
  let cachedGdtKey: Buffer | null = null;
  function getGdtEncryptionKey(): Buffer {
    if (cachedGdtKey) return cachedGdtKey;
    if (isDesktopMode && localDb) {
      cachedGdtKey = localDb.getOrCreateMachineKey();
      return cachedGdtKey;
    }
    const envSecret = process.env.GDT_CREDENTIAL_SECRET?.trim();
    const seed =
      envSecret && envSecret.length >= 16
        ? envSecret
        : [
            firebaseAppletConfig.projectId || 'syncinvoice',
            firebaseAppletConfig.firestoreDatabaseId || 'default',
            firebaseAppletConfig.appId || 'applet',
          ].join(':');
    cachedGdtKey = crypto.scryptSync(seed, 'syncinvoice-gdt-cred-v1', 32);
    return cachedGdtKey;
  }

  function sealGdtPassword(password: string, authUid: string, companyId: string): string {
    const key = getGdtEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(`${authUid}:${companyId}`, 'utf8'));
    const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
  }

  function unsealGdtPassword(
    cipherText: string,
    authUid: string,
    companyId: string
  ): string | null {
    const match = GDT_CIPHER_REGEX.exec(cipherText.trim());
    if (!match) return null;
    try {
      const iv = Buffer.from(match[1], 'base64url');
      const tag = Buffer.from(match[2], 'base64url');
      const encrypted = Buffer.from(match[3], 'base64url');
      if (iv.length !== 12 || tag.length !== 16 || encrypted.length === 0) return null;
      const key = getGdtEncryptionKey();
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.from(`${authUid}:${companyId}`, 'utf8'));
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      return null;
    }
  }

  // Verify either per-session Desktop Local Token (Desktop mode) or Firebase ID Token (Web mode)
  async function requireFirebaseAuth(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ): Promise<void> {
    if (isDesktopMode) {
      const rawToken = req.headers['x-syncinvoice-local-token'];
      const providedToken = typeof rawToken === 'string' ? rawToken.trim() : '';
      if (!verifyTimingSafeToken(providedToken, desktopLocalToken)) {
        res.status(401).json({ error: 'Phiên nội bộ ứng dụng không hợp lệ.' });
        return;
      }
      (req as express.Request & { authUid?: string }).authUid = 'local_accountant';
      next();
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Vui lòng đăng nhập để sử dụng tính năng kết nối.' });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken || idToken.length > 4096) {
      res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ.' });
      return;
    }

    const apiKey = firebaseAppletConfig.apiKey;
    if (!apiKey) {
      res.status(503).json({ error: 'Chưa cấu hình khóa xác thực Firebase.' });
      return;
    }

    try {
      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
          signal: AbortSignal.timeout(6000),
        }
      );

      if (!verifyRes.ok) {
        res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
        return;
      }

      const verifyJson = (await verifyRes.json()) as {
        users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
      };
      const user = verifyJson.users?.[0];
      if (!user?.localId || !user.emailVerified) {
        res.status(403).json({ error: 'Tài khoản chưa được xác thực email.' });
        return;
      }

      (req as express.Request & { authUid?: string }).authUid = user.localId;
      next();
    } catch {
      res.status(502).json({ error: 'Không thể xác thực phiên đăng nhập lúc này.' });
    }
  }

  const app = express();
  app.use(express.json({ limit: isDesktopMode ? '20mb' : '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: isDesktopMode ? 'desktop_local' : 'web_cloud' });
  });

  app.get('/Huong_Dan_Su_Dung_SyncInvoice.docx', (_req, res) => {
    const manualCandidates = [
      path.resolve(__dirname, 'public', 'Huong_Dan_Su_Dung_SyncInvoice.docx'),
      path.resolve(__dirname, 'dist', 'Huong_Dan_Su_Dung_SyncInvoice.docx'),
      path.resolve(__dirname, '..', 'dist', 'Huong_Dan_Su_Dung_SyncInvoice.docx'),
      path.resolve(__dirname, '..', 'public', 'Huong_Dan_Su_Dung_SyncInvoice.docx'),
    ];
    const foundPath = manualCandidates.find((p) => fs.existsSync(p));
    if (!foundPath) {
      res.status(404).json({ error: 'Không tìm thấy tệp tài liệu hướng dẫn.' });
      return;
    }
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="Huong_Dan_Su_Dung_SyncInvoice.docx"'
    );
    res.sendFile(foundPath);
  });

  // ==================== DESKTOP 100% LOCAL STORAGE ROUTES ====================
  // Mounted ONLY when running inside Desktop Mode (strictly loopback + per-session token)
  if (isDesktopMode && localDb) {
    app.get('/api/local/bootstrap', requireFirebaseAuth, (_req, res) => {
      res.json(localDb.getBootstrap());
    });

    app.get('/api/local/stats', requireFirebaseAuth, (_req, res) => {
      res.json(localDb.getStats());
    });

    app.get('/api/local/companies', requireFirebaseAuth, (_req, res) => {
      res.json({ companies: localDb.getCompanies() });
    });

    app.post('/api/local/companies', requireFirebaseAuth, (req, res) => {
      try {
        const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
        const data = req.body?.data;
        if (!id || !data || typeof data !== 'object' || Array.isArray(data)) {
          res.status(400).json({ error: 'Dữ liệu doanh nghiệp không hợp lệ.' });
          return;
        }
        const saved = localDb.upsertCompany(id, data as Record<string, unknown>);
        res.json({ company: saved });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể lưu thông tin doanh nghiệp.',
        });
      }
    });

    app.patch('/api/local/companies/:id', requireFirebaseAuth, (req, res) => {
      try {
        const id = req.params.id?.trim() || '';
        const patch = req.body?.patch;
        if (!id || !patch || typeof patch !== 'object' || Array.isArray(patch)) {
          res.status(400).json({ error: 'Dữ liệu cập nhật doanh nghiệp không hợp lệ.' });
          return;
        }
        const saved = localDb.patchCompany(id, patch as Record<string, unknown>);
        res.json({ company: saved });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể cập nhật doanh nghiệp.',
        });
      }
    });

    app.delete('/api/local/companies/:id', requireFirebaseAuth, (req, res) => {
      try {
        const id = req.params.id?.trim() || '';
        const deleteSyncedData =
          req.query.deleteSyncedData === '1' ||
          req.query.deleteSyncedData === 'true' ||
          req.body?.deleteSyncedData === true;
        const result = localDb.deleteCompany(id, deleteSyncedData);
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể xóa doanh nghiệp.',
        });
      }
    });

    app.get('/api/local/invoices', requireFirebaseAuth, (req, res) => {
      const companyId =
        typeof req.query.companyId === 'string' ? req.query.companyId.trim() : undefined;
      res.json({ invoices: localDb.getInvoices(companyId), truncated: false });
    });

    app.post('/api/local/invoices/batch', requireFirebaseAuth, (req, res) => {
      try {
        const records = req.body?.records;
        if (!Array.isArray(records)) {
          res.status(400).json({ error: 'Danh sách hóa đơn không hợp lệ.' });
          return;
        }
        const valid = records.filter(
          (r): r is { id: string; data: Record<string, unknown> } =>
            Boolean(r) &&
            typeof r === 'object' &&
            typeof r.id === 'string' &&
            Boolean(r.data) &&
            typeof r.data === 'object' &&
            !Array.isArray(r.data)
        );
        const written = localDb.batchUpsertInvoices(valid);
        res.json({ written });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể lưu hóa đơn cục bộ.',
        });
      }
    });

    app.patch('/api/local/invoices/:id', requireFirebaseAuth, (req, res) => {
      try {
        const id = req.params.id?.trim() || '';
        const patch = req.body?.patch;
        if (!id || !patch || typeof patch !== 'object' || Array.isArray(patch)) {
          res.status(400).json({ error: 'Dữ liệu cập nhật hóa đơn không hợp lệ.' });
          return;
        }
        const saved = localDb.patchInvoice(id, patch as Record<string, unknown>);
        res.json({ invoice: saved });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể cập nhật hóa đơn.',
        });
      }
    });

    app.post('/api/local/invoices/batch-patch', requireFirebaseAuth, (req, res) => {
      try {
        const items = req.body?.items;
        if (!Array.isArray(items)) {
          res.status(400).json({ error: 'Danh sách cập nhật không hợp lệ.' });
          return;
        }
        const valid = items.filter(
          (it): it is { id: string; patch: Record<string, unknown> } =>
            Boolean(it) &&
            typeof it === 'object' &&
            typeof it.id === 'string' &&
            Boolean(it.patch) &&
            typeof it.patch === 'object' &&
            !Array.isArray(it.patch)
        );
        const updated = localDb.batchPatchInvoices(valid);
        res.json({ updated });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể cập nhật hàng loạt hóa đơn.',
        });
      }
    });

    app.post('/api/local/invoices/batch-delete', requireFirebaseAuth, (req, res) => {
      try {
        const ids = req.body?.ids;
        if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) {
          res.status(400).json({ error: 'Danh sách mã hóa đơn cần xóa không hợp lệ.' });
          return;
        }
        const deleted = localDb.batchDeleteInvoices(ids as string[]);
        res.json({ deleted });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể xóa hóa đơn.',
        });
      }
    });

    app.get('/api/local/sync-logs', requireFirebaseAuth, (_req, res) => {
      res.json({ syncLogs: localDb.getSyncLogs() });
    });

    app.post('/api/local/sync-logs', requireFirebaseAuth, (req, res) => {
      try {
        const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
        const data = req.body?.data;
        if (!id || !data || typeof data !== 'object' || Array.isArray(data)) {
          res.status(400).json({ error: 'Dữ liệu nhật ký đồng bộ không hợp lệ.' });
          return;
        }
        const saved = localDb.addSyncLog(id, data as Record<string, unknown>);
        res.json({ syncLog: saved });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể ghi nhật ký đồng bộ.',
        });
      }
    });

    app.post('/api/local/clear-synced', requireFirebaseAuth, (req, res) => {
      try {
        const companyId =
          typeof req.body?.companyId === 'string' && req.body.companyId.trim()
            ? req.body.companyId.trim()
            : undefined;
        const result = localDb.clearSyncedData(companyId);
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể xóa dữ liệu đồng bộ.',
        });
      }
    });

    app.get('/api/local/backup', requireFirebaseAuth, (_req, res) => {
      res.json(localDb.exportBackup());
    });

    app.post('/api/local/restore', requireFirebaseAuth, (req, res) => {
      try {
        const result = localDb.restoreBackup(req.body);
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể khôi phục tệp sao lưu.',
        });
      }
    });

    app.get('/api/local/archive/list', requireFirebaseAuth, (req, res) => {
      try {
        const companyFolder =
          typeof req.query?.companyFolder === 'string' ? req.query.companyFolder : undefined;
        const year = typeof req.query?.year === 'string' ? req.query.year : undefined;
        const month = typeof req.query?.month === 'string' ? req.query.month : undefined;
        const direction =
          typeof req.query?.direction === 'string' ? req.query.direction : undefined;
        const ext = typeof req.query?.ext === 'string' ? req.query.ext : undefined;
        const search = typeof req.query?.search === 'string' ? req.query.search : undefined;
        res.json(
          localDb.listArchivedFiles({
            companyFolder,
            year,
            month,
            direction,
            ext,
            search,
          })
        );
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể đọc danh sách tệp lưu trữ.',
        });
      }
    });

    app.post('/api/local/archive/rebuild', requireFirebaseAuth, (_req, res) => {
      try {
        res.json(localDb.rebuildAllArchiveFiles());
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Không thể đồng bộ lại kho tệp hóa đơn.',
        });
      }
    });

    app.get('/api/local/archive/company-folder', requireFirebaseAuth, (req, res) => {
      try {
        const companyId =
          typeof req.query?.companyId === 'string' ? req.query.companyId.trim() : '';
        if (!companyId) {
          res.status(400).json({ error: 'Thiếu mã công ty (companyId).' });
          return;
        }
        const relativePath = localDb.getCompanyArchiveRelativeFolder(companyId);
        if (!relativePath) {
          res.status(404).json({ error: 'Không tìm thấy doanh nghiệp.' });
          return;
        }
        res.json({ relativePath });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể xác định thư mục công ty.',
        });
      }
    });

    app.get('/api/local/archive/file', requireFirebaseAuth, (req, res) => {
      try {
        const rawPath = typeof req.query?.path === 'string' ? req.query.path : '';
        if (!rawPath.trim()) {
          res.status(400).json({ error: 'Thiếu đường dẫn tệp cần tải.' });
          return;
        }
        const fileData = localDb.readArchivedFile(rawPath);
        const contentTypes: Record<string, string> = {
          xml: 'application/xml; charset=utf-8',
          html: 'text/html; charset=utf-8',
          pdf: 'application/pdf',
          zip: 'application/zip',
        };
        const safeAsciiName = fileData.fileName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '_');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Type', contentTypes[fileData.ext] || 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodeURIComponent(fileData.fileName)}`
        );
        res.send(fileData.buffer);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể đọc tệp hóa đơn.',
        });
      }
    });

    app.post('/api/local/archive/save-xml', requireFirebaseAuth, (req, res) => {
      try {
        const invoiceId =
          typeof req.body?.invoiceId === 'string' ? req.body.invoiceId.trim() : '';
        const xmlText = typeof req.body?.xmlText === 'string' ? req.body.xmlText : '';
        if (!invoiceId || !xmlText) {
          res.status(400).json({ error: 'Thiếu mã hóa đơn hoặc nội dung XML.' });
          return;
        }
        if (Buffer.byteLength(xmlText, 'utf8') > 5 * 1024 * 1024) {
          res.status(400).json({ error: 'Tệp XML vượt quá giới hạn 5 MB.' });
          return;
        }
        const savedRelPath = localDb.saveOriginalXmlForInvoice(invoiceId, xmlText);
        if (!savedRelPath) {
          res.status(404).json({ error: 'Không tìm thấy hóa đơn để lưu XML.' });
          return;
        }
        res.json({ ok: true, relativePath: savedRelPath });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Không thể lưu tệp XML vào kho lưu trữ.',
        });
      }
    });
  }

  // Strictly allowlisted Vietnamese Taxpayer Lookup (VietQR Business Registry)
  app.post('/api/taxpayer/lookup', requireFirebaseAuth, async (req, res) => {
    const rawTaxCode = typeof req.body?.taxCode === 'string' ? req.body.taxCode.trim() : '';
    if (!TAX_CODE_REGEX.test(rawTaxCode)) {
      res.status(400).json({ error: 'Mã số thuế không hợp lệ (cần 10 số hoặc 10-3 số).' });
      return;
    }

    try {
      // Strictly hardcoded allowlisted host and sanitized path segment
      const upstreamUrl = `https://api.vietqr.io/v2/business/${encodeURIComponent(rawTaxCode)}`;
      const upstream = await upstreamFetch(upstreamUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });

      if (!upstream.ok) {
        res.status(502).json({ error: 'Không thể kết nối CSDL tra cứu MST lúc này.' });
        return;
      }

      const payload = (await upstream.json()) as {
        code?: string;
        desc?: string;
        data?: {
          id?: string;
          name?: string;
          shortName?: string;
          internationalName?: string;
          address?: string;
        };
      };

      if (payload.code !== '00' || !payload.data) {
        res.status(404).json({
          found: false,
          taxCode: rawTaxCode,
          error: payload.desc || 'Không tìm thấy doanh nghiệp với mã số thuế này.',
        });
        return;
      }

      res.json({
        found: true,
        taxCode: payload.data.id || rawTaxCode,
        name: payload.data.name || '',
        shortName: payload.data.shortName || payload.data.name?.slice(0, 40) || '',
        address: payload.data.address || '',
        status: 'active',
      });
    } catch {
      res.status(504).json({
        error: 'Hết thời gian chờ tra cứu MST. Bạn có thể nhập thủ công thông tin doanh nghiệp.',
      });
    }
  });

  function normalizeGdtToken(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/^Bearer\s+/i, '').trim();
  }

  function extractSafeNetErrorCode(err: unknown): string {
    if (!err || typeof err !== 'object') return '';
    const e = err as { code?: unknown; name?: unknown; cause?: { code?: unknown } };
    const code =
      (typeof e.cause?.code === 'string' && e.cause.code) ||
      (typeof e.code === 'string' && e.code) ||
      (typeof e.name === 'string' && e.name !== 'Error' ? e.name : '');
    return code.replace(/[^A-Za-z0-9_:-]/g, '').slice(0, 40);
  }

  const GDT_BASE = 'https://hoadondientu.gdt.gov.vn/api';
  function buildGdtHeaders(
    endPoint: string = '/',
    gdtToken?: string,
    includeJsonContentType: boolean = false
  ): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'vi',
      'request-id': crypto.randomUUID(),
      'End-Point': endPoint,
      Origin: 'https://hoadondientu.gdt.gov.vn',
      Referer: 'https://hoadondientu.gdt.gov.vn/',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };
    if (includeJsonContentType) {
      headers['Content-Type'] = 'application/json';
    }
    if (gdtToken) {
      headers.Authorization = `Bearer ${gdtToken}`;
    }
    return headers;
  }

  function parseDmyDate(dmy: string): Date {
    const [dd, mm, yyyy] = dmy.split('/').map(Number);
    return new Date(Date.UTC(yyyy, mm - 1, dd));
  }

  function formatDmyUtc(d: Date): string {
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = d.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  // GDT API caps each query window at ~1 month; split wider ranges into <=30-day windows
  function splitGdtDateRange(fromStr: string, toStr: string): Array<{ from: string; to: string }> {
    const start = parseDmyDate(fromStr);
    const end = parseDmyDate(toStr);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
      return [];
    }
    const windows: Array<{ from: string; to: string }> = [];
    let cursor = new Date(start.getTime());
    while (cursor <= end && windows.length < 12) {
      const winEnd = new Date(cursor.getTime() + 29 * 86400 * 1000);
      const boundedEnd = winEnd > end ? end : winEnd;
      windows.push({ from: formatDmyUtc(cursor), to: formatDmyUtc(boundedEnd) });
      cursor = new Date(boundedEnd.getTime() + 86400 * 1000);
    }
    return windows;
  }

  async function safeParseUpstreamJson<T>(
    upstream: globalThis.Response
  ): Promise<{ ok: boolean; data: T | null; isHtml: boolean }> {
    const text = await upstream.text().catch(() => '');
    const trimmed = text.trim();
    if (!trimmed) {
      return { ok: false, data: null, isHtml: false };
    }
    try {
      return { ok: true, data: JSON.parse(trimmed) as T, isHtml: false };
    } catch {
      const isHtml =
        trimmed.startsWith('<!') ||
        trimmed.toLowerCase().startsWith('<html') ||
        trimmed.toLowerCase().includes('<body');
      return { ok: false, data: null, isHtml };
    }
  }

  function sleepMs(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  class UnsafeProviderUrlError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'UnsafeProviderUrlError';
    }
  }

  function isBlockedIpv4Tuple(a: number, b: number, c: number, _d: number): boolean {
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
  }

  function isBlockedIpAddress(rawIp: string): boolean {
    const ip = rawIp.split('%')[0].trim().toLowerCase();
    if (!ip) return true;
    if (net.isIPv4(ip)) {
      const parts = ip.split('.').map(Number);
      return parts.length !== 4 || isBlockedIpv4Tuple(parts[0], parts[1], parts[2], parts[3]);
    }
    if (net.isIPv6(ip)) {
      if (ip === '::' || ip === '::1') return true;
      const mappedMatch = ip.match(/^::ffff:([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)$/);
      if (mappedMatch) {
        return isBlockedIpAddress(mappedMatch[1]);
      }
      const mappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (mappedHex) {
        const hi = parseInt(mappedHex[1], 16);
        const lo = parseInt(mappedHex[2], 16);
        return isBlockedIpv4Tuple((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
      }
      if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
      if (
        ip.startsWith('fe8') ||
        ip.startsWith('fe9') ||
        ip.startsWith('fea') ||
        ip.startsWith('feb')
      ) {
        return true;
      }
      if (ip.startsWith('ff') || ip.startsWith('100:')) return true;
      return false;
    }
    return true;
  }

  async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new UnsafeProviderUrlError('Đường dẫn tra cứu không hợp lệ.');
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new UnsafeProviderUrlError('Chỉ hỗ trợ giao thức HTTP hoặc HTTPS cho đường dẫn tra cứu.');
    }
    if (parsed.username || parsed.password) {
      throw new UnsafeProviderUrlError('Đường dẫn tra cứu không được chứa thông tin đăng nhập.');
    }
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
      throw new UnsafeProviderUrlError('Cổng kết nối trong đường dẫn tra cứu không được hỗ trợ.');
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (
      !hostname ||
      hostname.length > 253 ||
      !hostname.includes('.') ||
      net.isIP(hostname) !== 0 ||
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.localdomain') ||
      hostname.endsWith('.lan') ||
      hostname.endsWith('.home') ||
      hostname.endsWith('.corp') ||
      hostname.endsWith('.arpa')
    ) {
      throw new UnsafeProviderUrlError(
        'Đường dẫn tra cứu không hợp lệ hoặc trỏ tới địa chỉ nội bộ bị chặn.'
      );
    }

    const resolved = await dns.promises
      .lookup(hostname, { all: true })
      .catch(() => [] as dns.LookupAddress[]);
    if (!Array.isArray(resolved) || resolved.length === 0) {
      throw new Error(`DNS lookup failed for ${hostname}`);
    }
    for (const entry of resolved) {
      if (isBlockedIpAddress(entry.address)) {
        throw new UnsafeProviderUrlError(
          'Đường dẫn tra cứu trỏ tới dải địa chỉ mạng nội bộ không được phép truy cập.'
        );
      }
    }
    return parsed;
  }

  async function safeFetchWithRedirects(
    initialUrl: string,
    timeoutMs = 12000
  ): Promise<{ response: globalThis.Response; finalUrl: string }> {
    let currentUrl = initialUrl;
    for (let hop = 0; hop < 4; hop += 1) {
      const safeParsed = await assertSafePublicUrl(currentUrl);
      const response = await upstreamFetch(safeParsed.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/pdf,application/zip,text/html,application/xhtml+xml,*/*;q=0.8',
          'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error('Redirect without Location header');
        }
        currentUrl = new URL(location, safeParsed.toString()).toString();
        continue;
      }

      return { response, finalUrl: safeParsed.toString() };
    }
    throw new Error('Too many redirects from provider portal');
  }

  async function readBoundedResponseBuffer(
    response: globalThis.Response,
    maxBytes = 10 * 1024 * 1024
  ): Promise<Buffer> {
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new Error('Tệp bản thể hiện vượt quá giới hạn 10MB.');
    }
    if (!response.body) {
      const arr = await response.arrayBuffer();
      if (arr.byteLength > maxBytes) {
        throw new Error('Tệp bản thể hiện vượt quá giới hạn 10MB.');
      }
      return Buffer.from(arr);
    }
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error('Tệp bản thể hiện vượt quá giới hạn 10MB.');
        }
        chunks.push(Buffer.from(value));
      }
    }
    return Buffer.concat(chunks);
  }

  function sanitizeFetchedInvoiceHtml(rawHtml: string, baseUrl: string): string {
    let baseTag = '';
    try {
      const safeOrigin = new URL(baseUrl).origin;
      baseTag = `<base href="${safeOrigin.replace(/"/g, '&quot;')}/">`;
    } catch {
      baseTag = '';
    }
    let clean = rawHtml
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, '$1=$2#$2');

    if (baseTag && !/<base\b/i.test(clean)) {
      if (/<head\b[^>]*>/i.test(clean)) {
        clean = clean.replace(/<head\b([^>]*)>/i, `<head$1>${baseTag}`);
      } else {
        clean = `${baseTag}${clean}`;
      }
    }
    return clean;
  }

  function looksLikeRenderedInvoiceHtml(html: string): boolean {
    const lower = html.toLowerCase();
    if (
      lower.includes('g-recaptcha') ||
      lower.includes('recaptcha') ||
      lower.includes('hcaptcha') ||
      lower.includes('captcha') ||
      lower.includes('nhập mã xác thực') ||
      lower.includes('nhập mã bảo vệ') ||
      lower.includes('nhập mã kiểm tra')
    ) {
      return false;
    }
    const plain = html
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

    if (plain.length < 350) return false;

    const hasTitle = plain.includes('hóa đơn') || plain.includes('hoá đơn');
    if (!hasTitle) return false;

    let cueCount = 0;
    if (plain.includes('ký hiệu') || plain.includes('mẫu số')) cueCount += 1;
    if (plain.includes('mã số thuế') || plain.includes('mst:')) cueCount += 1;
    if (plain.includes('tổng tiền') || plain.includes('cộng tiền')) cueCount += 1;
    if (plain.includes('đơn vị bán') || plain.includes('người bán')) cueCount += 1;
    return cueCount >= 3;
  }

  function parseRetryAfterMs(res: globalThis.Response, fallbackMs: number): number {
    const header = res.headers.get('retry-after');
    if (header) {
      const secs = Number(header.trim());
      if (Number.isFinite(secs) && secs > 0) {
        return Math.min(8000, Math.max(1000, Math.round(secs * 1000)));
      }
    }
    return fallbackMs;
  }

  async function fetchGdtWithRetry(
    url: string,
    init: Omit<RequestInit, 'signal'>,
    opts: {
      timeoutMs: number;
      deadlineMs?: number;
      maxRetries?: number;
    }
  ): Promise<globalThis.Response> {
    const maxRetries = opts.maxRetries ?? 2;
    let lastRes: globalThis.Response | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const remainingMs = opts.deadlineMs ? opts.deadlineMs - Date.now() : opts.timeoutMs;
      if (opts.deadlineMs && remainingMs <= 1200) {
        break;
      }
      const effectiveTimeout = opts.deadlineMs
        ? Math.min(opts.timeoutMs, Math.max(2500, remainingMs))
        : opts.timeoutMs;

      const res = await upstreamFetch(url, {
        ...init,
        signal: AbortSignal.timeout(effectiveTimeout),
      });
      lastRes = res;

      const shouldRetry =
        attempt < maxRetries &&
        (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504);

      if (!shouldRetry) {
        return res;
      }

      // Drain body before retrying so underlying socket can be reused cleanly
      await res.text().catch(() => '');
      const baseWait = res.status === 429 ? 1600 * (attempt + 1) : 900 * (attempt + 1);
      const jitter = Math.floor(Math.random() * 350);
      const waitMs = parseRetryAfterMs(res, baseWait) + jitter;

      if (opts.deadlineMs && Date.now() + waitMs + 1800 >= opts.deadlineMs) {
        return res;
      }
      await sleepMs(waitMs);
    }

    if (lastRes) {
      return lastRes;
    }
    throw new Error('GDT request deadline exceeded');
  }

  async function fetchGdtPages(
    baseEndpoint: string,
    searchQuery: string,
    gdtToken: string,
    deadlineMs?: number
  ): Promise<{
    datas: Array<Record<string, unknown>>;
    unauthorized?: boolean;
    rateLimited?: boolean;
    error?: string;
  }> {
    const collected: Array<Record<string, unknown>> = [];
    let state: string | null = null;

    for (let page = 0; page < 8; page += 1) {
      if (deadlineMs && Date.now() >= deadlineMs) {
        break;
      }
      if (page > 0) {
        await sleepMs(260);
      }
      const remainingMs = deadlineMs ? Math.max(3000, deadlineMs - Date.now()) : 12000;
      const pageTimeoutMs = Math.min(10000, remainingMs);

      const statePart: string = state ? `&state=${encodeURIComponent(state)}` : '';
      const url: string = `${baseEndpoint}?sort=tdlap:desc&size=50${statePart}&search=${encodeURIComponent(searchQuery)}`;
      const upstream: globalThis.Response = await fetchGdtWithRetry(
        url,
        {
          method: 'GET',
          headers: buildGdtHeaders('/tra-cuu/tra-cuu-hoa-don', gdtToken),
        },
        {
          timeoutMs: pageTimeoutMs,
          deadlineMs,
          maxRetries: 2,
        }
      );

      if (upstream.status === 401) {
        return { datas: collected, unauthorized: true };
      }

      if (upstream.status === 429) {
        await upstream.text().catch(() => '');
        return {
          datas: collected,
          rateLimited: true,
          error: 'Cổng Thuế trả về mã lỗi HTTP 429 (đang giới hạn tốc độ truy vấn).',
        };
      }

      const parsed: {
        ok: boolean;
        data: {
          datas?: Array<Record<string, unknown>>;
          state?: string | null;
          message?: string;
        } | null;
        isHtml: boolean;
      } = await safeParseUpstreamJson<{
        datas?: Array<Record<string, unknown>>;
        state?: string | null;
        message?: string;
      }>(upstream);

      if (!upstream.ok) {
        return {
          datas: collected,
          error:
            parsed.data?.message ||
            (parsed.isHtml
              ? `Cổng Tổng cục Thuế đang bận hoặc bảo trì (HTTP ${upstream.status}). Vui lòng thử lại sau ít giây.`
              : `Cổng Thuế trả về mã lỗi HTTP ${upstream.status}.`),
        };
      }

      if (!parsed.ok || !parsed.data) {
        return {
          datas: collected,
          error: parsed.isHtml
            ? 'Cổng Tổng cục Thuế tạm trả về trang thông báo thay vì dữ liệu hóa đơn. Vui lòng thử lại sau ít giây.'
            : 'Dữ liệu phản hồi từ Cổng Tổng cục Thuế không hợp lệ.',
        };
      }

      const payload = parsed.data;
      if (Array.isArray(payload.datas) && payload.datas.length > 0) {
        collected.push(...payload.datas);
      }
      if (!payload.state || !payload.datas || payload.datas.length < 50) {
        break;
      }
      state = payload.state;
    }

    return { datas: collected };
  }

  // Strictly allowlisted GDT Portal Captcha proxy (port 443 /api/captcha)
  app.post('/api/gdt/captcha', requireFirebaseAuth, async (_req, res) => {
    try {
      const upstream = await fetchGdtWithRetry(
        `${GDT_BASE}/captcha`,
        {
          method: 'GET',
          headers: buildGdtHeaders('/'),
        },
        { timeoutMs: 12000, maxRetries: 1 }
      );

      if (upstream.status === 429) {
        res.status(429).json({
          reachable: false,
          retryAfterMs: 4000,
          error: 'Cổng Tổng cục Thuế đang giới hạn tốc độ tải Captcha (HTTP 429). Vui lòng chờ vài giây rồi thử lại.',
        });
        return;
      }

      if (!upstream.ok) {
        res.status(502).json({
          reachable: false,
          error: `Cổng Tổng cục Thuế phản hồi mã ${upstream.status}. Vui lòng thử lại sau ít giây.`,
        });
        return;
      }

      const parsed = await safeParseUpstreamJson<{ key?: string; content?: string }>(upstream);
      const data = parsed.data;
      if (!parsed.ok || !data?.key || !data?.content) {
        res.status(502).json({
          reachable: false,
          error: 'Không nhận được mã Captcha hợp lệ từ Tổng cục Thuế.',
        });
        return;
      }

      res.json({
        reachable: true,
        key: data.key,
        svgContent: data.content,
      });
    } catch (err) {
      const code = extractSafeNetErrorCode(err);
      res.status(503).json({
        reachable: false,
        error: `Không kết nối được tới hoadondientu.gdt.gov.vn/api/captcha lúc này${
          code ? ` (${code})` : ''
        }. Hãy thử tải lại Captcha hoặc nhập file XML / ZIP / Excel.`,
      });
    }
  });

  // Seal a company's GDT portal password using server-side AES-256-GCM bound to (authUid, companyId)
  app.post('/api/gdt/seal-credential', requireFirebaseAuth, (req, res) => {
    const authUid = (req as express.Request & { authUid?: string }).authUid || '';
    const companyId = typeof req.body?.companyId === 'string' ? req.body.companyId.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!authUid || !COMPANY_ID_REGEX.test(companyId)) {
      res.status(400).json({ error: 'Mã định danh doanh nghiệp không hợp lệ.' });
      return;
    }
    if (!password || password.length > 200) {
      res.status(400).json({ error: 'Mật khẩu cổng thuế phải từ 1 đến 200 ký tự.' });
      return;
    }

    try {
      const cipher = sealGdtPassword(password, authUid, companyId);
      res.json({ cipher });
    } catch {
      res.status(500).json({ error: 'Không thể mã hóa mật khẩu cổng thuế lúc này.' });
    }
  });

  // Strictly allowlisted GDT Portal Authentication proxy (supports plaintext or server-sealed company password; credentials never logged)
  app.post('/api/gdt/authenticate', requireFirebaseAuth, async (req, res) => {
    const authUid = (req as express.Request & { authUid?: string }).authUid || '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const manualPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const companyId = typeof req.body?.companyId === 'string' ? req.body.companyId.trim() : '';
    const encryptedPassword =
      typeof req.body?.encryptedPassword === 'string' ? req.body.encryptedPassword.trim() : '';
    const ckey = typeof req.body?.ckey === 'string' ? req.body.ckey.trim() : '';
    const cvalue = typeof req.body?.cvalue === 'string' ? req.body.cvalue.trim() : '';

    let resolvedPassword = manualPassword;
    if (!resolvedPassword && encryptedPassword) {
      if (!authUid || !COMPANY_ID_REGEX.test(companyId)) {
        res.status(400).json({ error: 'Thiếu mã doanh nghiệp để sử dụng mật khẩu đã lưu.' });
        return;
      }
      const unsealed = unsealGdtPassword(encryptedPassword, authUid, companyId);
      if (!unsealed) {
        res.status(400).json({
          error:
            'Không thể giải mã mật khẩu cổng thuế đã lưu. Vui lòng nhập lại mật khẩu cổng thuế cho công ty này.',
        });
        return;
      }
      resolvedPassword = unsealed;
    }

    if (!username || !resolvedPassword || !ckey || !cvalue) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ MST, mật khẩu và mã Captcha.' });
      return;
    }

    try {
      const upstream = await upstreamFetch(`${GDT_BASE}/security-taxpayer/authenticate`, {
        method: 'POST',
        headers: buildGdtHeaders('/', undefined, true),
        body: JSON.stringify({ username, password: resolvedPassword, ckey, cvalue }),
        signal: AbortSignal.timeout(15000),
      });

      const json = (await upstream.json().catch(() => ({}))) as {
        token?: string;
        message?: string;
      };
      if (!upstream.ok || !json.token) {
        res.status(401).json({
          error:
            json.message ||
            'Đăng nhập Cổng Hóa đơn điện tử thất bại. Vui lòng kiểm tra lại MST, mật khẩu hoặc mã Captcha.',
        });
        return;
      }

      // Immediately fetch taxpayer profile to confirm active session
      let profile: { username?: string; name?: string } | null = null;
      try {
        const profRes = await upstreamFetch(`${GDT_BASE}/security-taxpayer/profile`, {
          method: 'GET',
          headers: buildGdtHeaders('/', json.token),
          signal: AbortSignal.timeout(8000),
        });
        if (profRes.ok) {
          const profJson = (await profRes.json().catch(() => ({}))) as {
            username?: string;
            name?: string;
          };
          profile = { username: profJson.username || username, name: profJson.name || '' };
        }
      } catch {
        // Optional profile lookup
      }

      res.json({ token: json.token, profile });
    } catch (err) {
      const code = extractSafeNetErrorCode(err);
      res.status(503).json({
        error: `Không thể kết nối Cổng Tổng cục Thuế lúc này${code ? ` (${code})` : ''}. Vui lòng thử lại.`,
      });
    }
  });

  // Strictly allowlisted GDT Token verification via official profile endpoint
  app.post('/api/gdt/profile', requireFirebaseAuth, async (req, res) => {
    const gdtToken = normalizeGdtToken(req.body?.gdtToken);
    if (!gdtToken || gdtToken.length > 4096) {
      res.status(400).json({ error: 'Token không hợp lệ.' });
      return;
    }
    try {
      const upstream = await upstreamFetch(`${GDT_BASE}/security-taxpayer/profile`, {
        method: 'GET',
        headers: buildGdtHeaders('/', gdtToken),
        signal: AbortSignal.timeout(10000),
      });
      if (upstream.status === 401) {
        res.status(401).json({ error: 'Token GDT đã hết hạn hoặc không hợp lệ.' });
        return;
      }
      if (!upstream.ok) {
        res.status(502).json({ error: `Không thể xác minh Token (HTTP ${upstream.status}).` });
        return;
      }
      const data = (await upstream.json()) as { username?: string; name?: string };
      res.json({ valid: true, username: data.username || '', name: data.name || '' });
    } catch {
      res.status(503).json({ error: 'Không thể kết nối Cổng Tổng cục Thuế lúc này.' });
    }
  });

  function buildServerGdtDedupKey(
    row: Record<string, unknown>,
    direction: 'purchase' | 'sales'
  ): string {
    const tpl = String(row.khmshdon ?? '1').trim().toUpperCase();
    const ser = String(row.khhdon ?? 'C26TAA')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '');
    const numRaw = String(row.shdon ?? '')
      .trim()
      .replace(/\s+/g, '');
    const num = /^\d+$/.test(numRaw) ? String(Number(numRaw)) : numRaw.toUpperCase();
    if (direction === 'sales') {
      return `sales|${tpl}|${ser}|${num}`;
    }
    const sellerMst = String(row.nbmst ?? '')
      .trim()
      .replace(/[^0-9-]/g, '');
    return `purchase|${sellerMst}|${tpl}|${ser}|${num}`;
  }

  // Strictly allowlisted GDT Portal Invoice Query proxy (supports regular + SCO POS invoices, >30-day windows, and server-side deduplication)
  app.post('/api/gdt/query-invoices', requireFirebaseAuth, async (req, res) => {
    const gdtToken = normalizeGdtToken(req.body?.gdtToken);
    const direction = req.body?.direction === 'sales' ? 'sales' : 'purchase';
    const dateFrom = typeof req.body?.dateFrom === 'string' ? req.body.dateFrom.trim() : '';
    const dateTo = typeof req.body?.dateTo === 'string' ? req.body.dateTo.trim() : '';
    const includeSco = req.body?.includeSco !== false;
    const skipExisting = req.body?.skipExisting !== false;

    const existingKeySet = new Set<string>();
    if (skipExisting && Array.isArray(req.body?.existingKeys)) {
      for (const item of req.body.existingKeys.slice(0, 10000)) {
        if (typeof item === 'string' && item.length > 0 && item.length <= 120) {
          existingKeySet.add(item);
        }
      }
    }

    const existingCqtSet = new Set<string>();
    if (skipExisting && Array.isArray(req.body?.existingCqtCodes)) {
      for (const item of req.body.existingCqtCodes.slice(0, 10000)) {
        if (typeof item === 'string' && item.length >= 10 && item.length <= 80) {
          existingCqtSet.add(item.trim().toUpperCase());
        }
      }
    }

    if (!gdtToken || gdtToken.length > 4096) {
      res.status(400).json({ error: 'Thiếu Token đăng nhập Cổng Tổng cục Thuế.' });
      return;
    }
    if (!GDT_DATE_REGEX.test(dateFrom) || !GDT_DATE_REGEX.test(dateTo)) {
      res.status(400).json({ error: 'Định dạng ngày phải là dd/MM/yyyy.' });
      return;
    }

    const windows = splitGdtDateRange(dateFrom, dateTo);
    if (windows.length === 0) {
      res.status(400).json({ error: 'Khoảng thời gian Từ ngày – Đến ngày không hợp lệ.' });
      return;
    }

    const regularEndpoint =
      direction === 'sales'
        ? `${GDT_BASE}/query/invoices/sold`
        : `${GDT_BASE}/query/invoices/purchase`;
    const scoEndpoint =
      direction === 'sales'
        ? `${GDT_BASE}/sco-query/invoices/sold`
        : `${GDT_BASE}/sco-query/invoices/purchase`;

    const seenInRun = new Set<string>();
    const newRows: Array<Record<string, unknown>> = [];
    let totalFound = 0;
    let skippedDuplicates = 0;

    const addRows = (rows: Array<Record<string, unknown>>) => {
      for (const row of rows) {
        const canonicalKey = buildServerGdtDedupKey(row, direction);
        const cqtCode = String(row.mhdon ?? '')
          .trim()
          .toUpperCase();
        const runKey = String(row.id || canonicalKey);

        // Deduplicate within the same GDT query run (overlapping windows / regular vs SCO)
        if (seenInRun.has(runKey) || seenInRun.has(canonicalKey)) {
          continue;
        }
        seenInRun.add(runKey);
        seenInRun.add(canonicalKey);
        totalFound += 1;

        // Skip invoices already synced previously so 2nd sync does not return duplicates
        if (
          skipExisting &&
          (existingKeySet.has(canonicalKey) ||
            (cqtCode.length >= 10 && existingCqtSet.has(cqtCode)))
        ) {
          skippedDuplicates += 1;
          continue;
        }

        newRows.push(row);
      }
    };

    const requestStartedAt = Date.now();
    const LIST_DEADLINE_MS = requestStartedAt + 18000;
    const DETAIL_DEADLINE_MS = 23000;

    try {
      let firstQueryError: string | undefined;
      let hitRateLimit = false;

      // Execute GDT list queries sequentially with gentle pacing (250ms) to avoid triggering
      // hoadondientu.gdt.gov.vn WAF HTTP 429 burst rate limits.
      const runListQuery = async (
        kind: 'regular' | 'sco',
        endpoint: string,
        queryStr: string,
        isFirst: boolean
      ): Promise<'ok' | 'unauthorized' | 'rate_limited'> => {
        if (Date.now() >= LIST_DEADLINE_MS) {
          return 'ok';
        }
        if (!isFirst) {
          await sleepMs(250);
        }
        try {
          const result = await fetchGdtPages(endpoint, queryStr, gdtToken, LIST_DEADLINE_MS);
          if (kind === 'regular' && result.unauthorized) {
            return 'unauthorized';
          }
          if (result.rateLimited) {
            hitRateLimit = true;
            if (!firstQueryError && result.error) {
              firstQueryError = result.error;
            }
            if (result.datas.length > 0) {
              addRows(result.datas);
            }
            return 'rate_limited';
          }
          if (kind === 'regular' && result.error && !firstQueryError) {
            firstQueryError = result.error;
          }
          if (!result.unauthorized) {
            addRows(result.datas);
          }
          return 'ok';
        } catch {
          return 'ok';
        }
      };

      let queryIndex = 0;
      for (const win of windows) {
        if (Date.now() >= LIST_DEADLINE_MS || hitRateLimit) {
          break;
        }
        const dateFilter = `tdlap=ge=${win.from}T00:00:00;tdlap=le=${win.to}T23:59:59`;

        const windowPlans: Array<{ kind: 'regular' | 'sco'; endpoint: string; queryStr: string }> =
          direction === 'purchase'
            ? [
                { kind: 'regular', endpoint: regularEndpoint, queryStr: `${dateFilter};ttxly==5` },
                { kind: 'regular', endpoint: regularEndpoint, queryStr: `${dateFilter};ttxly==6` },
                ...(includeSco
                  ? [{ kind: 'sco' as const, endpoint: scoEndpoint, queryStr: `${dateFilter};ttxly==8` }]
                  : []),
              ]
            : [
                { kind: 'regular', endpoint: regularEndpoint, queryStr: dateFilter },
                ...(includeSco
                  ? [{ kind: 'sco' as const, endpoint: scoEndpoint, queryStr: dateFilter }]
                  : []),
              ];

        for (const plan of windowPlans) {
          const status = await runListQuery(
            plan.kind,
            plan.endpoint,
            plan.queryStr,
            queryIndex === 0
          );
          queryIndex += 1;
          if (status === 'unauthorized') {
            res.status(401).json({ error: 'Token GDT đã hết hạn. Vui lòng đăng nhập lại Cổng Thuế.' });
            return;
          }
          if (status === 'rate_limited') {
            break;
          }
        }
      }

      if (hitRateLimit && totalFound === 0) {
        res.status(429).json({
          retryAfterMs: 4500,
          error:
            firstQueryError ||
            'Cổng Thuế trả về mã lỗi HTTP 429 (đang giới hạn tốc độ truy vấn). Hệ thống sẽ tự động tạm nghỉ và thử lại.',
        });
        return;
      }

      if (firstQueryError && totalFound === 0) {
        res.status(502).json({ error: firstQueryError });
        return;
      }

      let detailRateLimited = hitRateLimit;

      const fetchSingleInvoiceDetail = async (
        nbmst: string,
        khhdon: string,
        shdon: string,
        khmshdon: string,
        token: string,
        trySco: boolean,
        preferSco: boolean
      ): Promise<Record<string, unknown> | null> => {
        const cleanShdon = /^\d+$/.test(shdon) ? String(Number(shdon)) : shdon;
        const shdonVariants =
          cleanShdon !== shdon ? [cleanShdon, shdon] : [cleanShdon];
        const bases = trySco
          ? preferSco
            ? [`${GDT_BASE}/sco-query/invoices/detail`, `${GDT_BASE}/query/invoices/detail`]
            : [`${GDT_BASE}/query/invoices/detail`, `${GDT_BASE}/sco-query/invoices/detail`]
          : [`${GDT_BASE}/query/invoices/detail`];

        for (const base of bases) {
          for (const numVal of shdonVariants) {
            if (detailRateLimited || Date.now() - requestStartedAt > DETAIL_DEADLINE_MS) {
              return null;
            }
            const qs = `nbmst=${encodeURIComponent(nbmst)}&khhdon=${encodeURIComponent(khhdon)}&shdon=${encodeURIComponent(numVal)}&khmshdon=${encodeURIComponent(khmshdon)}`;
            try {
              const dRes = await upstreamFetch(`${base}?${qs}`, {
                method: 'GET',
                headers: buildGdtHeaders('/tra-cuu/tra-cuu-hoa-don', token),
                signal: AbortSignal.timeout(5000),
              });
              if (dRes.status === 429) {
                detailRateLimited = true;
                await dRes.text().catch(() => '');
                return null;
              }
              if (!dRes.ok) continue;
              const detail = (await dRes.json().catch(() => null)) as Record<string, unknown> | null;
              if (detail && typeof detail === 'object' && (detail.shdon || detail.hdhhdvu || detail.thttlphi)) {
                return detail;
              }
            } catch {
              // Try next variant/base
            }
          }
        }
        return null;
      };

      // Enrich invoices that contain fees, discounts, Hóa đơn bán hàng (mẫu 2 where tgtcthue is null/0),
      // or a subtotal+VAT != total discrepancy by querying GDT's official /detail endpoint
      // using low concurrency (max 2) + gentle pacing so GDT WAF does not return HTTP 429.
      const rowsNeedingDetail = detailRateLimited
        ? []
        : newRows
            .filter((row) => {
              const sub = Number(row.tgtcthue) || 0;
              const vat = Number(row.tgtthue) || 0;
              const fee = Number(row.tgtphi) || 0;
              const disc = Number(row.ttcktmai) || 0;
              const tot = Number(row.tgtttbso) || 0;
              const isSalesReceiptTemplate = String(row.khmshdon ?? '') === '2';
              const hasNamedFees =
                Array.isArray(row.thttlphi) &&
                row.thttlphi.length > 0 &&
                row.thttlphi.every(
                  (x) =>
                    x &&
                    typeof x === 'object' &&
                    typeof (x as Record<string, unknown>).tlphi === 'string' &&
                    String((x as Record<string, unknown>).tlphi).trim().length > 0
                );
              const hasItems = Array.isArray(row.hdhhdvu) && row.hdhhdvu.length > 0;
              const hasMismatch = tot > 0 && Math.abs(sub + vat - tot) > 10;
              const missingSubtotal = tot > 0 && sub === 0;
              return (
                (hasMismatch || missingSubtotal || isSalesReceiptTemplate || fee > 0 || disc > 0) &&
                (!hasNamedFees || !hasItems)
              );
            })
            .slice(0, 20);

      let cursor = 0;
      const workerCount = Math.min(2, rowsNeedingDetail.length);
      const enrichWorker = async () => {
        while (cursor < rowsNeedingDetail.length) {
          if (detailRateLimited || Date.now() - requestStartedAt > DETAIL_DEADLINE_MS) {
            break;
          }
          const row = rowsNeedingDetail[cursor];
          cursor += 1;
          const nbmst = String(row.nbmst ?? '').trim();
          const khhdon = String(row.khhdon ?? '').trim();
          const shdon = String(row.shdon ?? '').trim();
          const khmshdon = String(row.khmshdon ?? '').trim();
          if (!nbmst || !khhdon || !shdon || !khmshdon) continue;

          if (cursor > 1) {
            await sleepMs(220);
          }

          const preferSco = Number(row.ttxly) === 8;
          const detail = await fetchSingleInvoiceDetail(
            nbmst,
            khhdon,
            shdon,
            khmshdon,
            gdtToken,
            includeSco,
            preferSco
          );
          if (!detail) continue;

          if (Array.isArray(detail.thttlphi) && detail.thttlphi.length > 0) {
            row.thttlphi = detail.thttlphi;
          }
          if (Array.isArray(detail.dslphi) && detail.dslphi.length > 0) {
            row.dslphi = detail.dslphi;
          }
          if (detail.tgtphi !== undefined && detail.tgtphi !== null) {
            row.tgtphi = detail.tgtphi;
          }
          if (detail.ttcktmai !== undefined && detail.ttcktmai !== null) {
            row.ttcktmai = detail.ttcktmai;
          }
          if (detail.tgtkhac !== undefined && detail.tgtkhac !== null) {
            row.tgtkhac = detail.tgtkhac;
          }
          if (detail.tgtkcthue !== undefined && detail.tgtkcthue !== null) {
            row.tgtkcthue = detail.tgtkcthue;
          }
          if (detail.tgtcthue !== undefined && detail.tgtcthue !== null) {
            row.tgtcthue = detail.tgtcthue;
          }
          if (detail.tgtthue !== undefined && detail.tgtthue !== null) {
            row.tgtthue = detail.tgtthue;
          }
          if (detail.tgtttbso !== undefined && detail.tgtttbso !== null) {
            row.tgtttbso = detail.tgtttbso;
          }
          if (Array.isArray(detail.hdhhdvu) && detail.hdhhdvu.length > 0) {
            row.hdhhdvu = detail.hdhhdvu;
          }
          if (Array.isArray(detail.ttkhac) && detail.ttkhac.length > 0) {
            row.ttkhac = detail.ttkhac;
          }
          if (typeof detail.msttcgp === 'string' && detail.msttcgp.trim()) {
            row.msttcgp = detail.msttcgp;
          }
          if (typeof detail.nbwebsite === 'string' && detail.nbwebsite.trim()) {
            row.nbwebsite = detail.nbwebsite;
          }
        }
      };

      if (workerCount > 0) {
        await Promise.all(Array.from({ length: workerCount }, () => enrichWorker()));
      }

      res.json({
        datas: newRows,
        totalFound,
        skippedDuplicates,
        partialRateLimited: hitRateLimit || detailRateLimited,
      });
    } catch {
      res.status(503).json({
        error: 'Không thể hoàn tất truy vấn từ Cổng Hóa đơn điện tử Tổng cục Thuế lúc này.',
      });
    }
  });

  // Strictly allowlisted single-invoice detail lookup from GDT (/query/invoices/detail & /sco-query/invoices/detail)
  app.post('/api/gdt/invoice-detail', requireFirebaseAuth, async (req, res) => {
    const gdtToken = normalizeGdtToken(req.body?.gdtToken);
    const nbmst = typeof req.body?.nbmst === 'string' ? req.body.nbmst.trim() : '';
    const khhdon = typeof req.body?.khhdon === 'string' ? req.body.khhdon.trim() : '';
    const shdon = typeof req.body?.shdon === 'string' ? req.body.shdon.trim() : '';
    const khmshdon = typeof req.body?.khmshdon === 'string' ? req.body.khmshdon.trim() : '1';

    if (!gdtToken || gdtToken.length > 4096) {
      res.status(400).json({ error: 'Chưa có phiên đăng nhập Cổng Tổng cục Thuế.' });
      return;
    }
    if (!nbmst || !khhdon || !shdon) {
      res.status(400).json({ error: 'Thiếu thông tin MST người bán, ký hiệu hoặc số hóa đơn.' });
      return;
    }

    const cleanShdon = /^\d+$/.test(shdon) ? String(Number(shdon)) : shdon;
    const shdonVariants = cleanShdon !== shdon ? [cleanShdon, shdon] : [cleanShdon];
    const bases = [
      `${GDT_BASE}/query/invoices/detail`,
      `${GDT_BASE}/sco-query/invoices/detail`,
    ];

    try {
      let unauthorized = false;
      for (const base of bases) {
        for (const numVal of shdonVariants) {
          const qs = `nbmst=${encodeURIComponent(nbmst)}&khhdon=${encodeURIComponent(khhdon)}&shdon=${encodeURIComponent(numVal)}&khmshdon=${encodeURIComponent(khmshdon)}`;
          const upstream = await upstreamFetch(`${base}?${qs}`, {
            method: 'GET',
            headers: buildGdtHeaders('/tra-cuu/tra-cuu-hoa-don', gdtToken),
            signal: AbortSignal.timeout(10000),
          });
          if (upstream.status === 401) {
            unauthorized = true;
            continue;
          }
          if (!upstream.ok) continue;
          const detail = (await upstream.json().catch(() => null)) as Record<string, unknown> | null;
          if (detail && typeof detail === 'object' && (detail.shdon || detail.hdhhdvu || detail.thttlphi)) {
            res.json({ detail });
            return;
          }
        }
      }

      if (unauthorized) {
        res.status(401).json({ error: 'Phiên đăng nhập Cổng Thuế đã hết hạn. Vui lòng đăng nhập lại.' });
        return;
      }
      res.status(404).json({
        error: 'Không tìm thấy chi tiết hóa đơn này trên Cổng Tổng cục Thuế.',
      });
    } catch {
      res.status(503).json({
        error: 'Không thể tải chi tiết hóa đơn từ Cổng Tổng cục Thuế lúc này.',
      });
    }
  });

  // SSRF-hardened proxy attempting to download original e-invoice representation (PDF/ZIP/HTML) from provider portal
  app.post('/api/provider/fetch-representation', requireFirebaseAuth, async (req, res) => {
    const rawInvoiceId = typeof req.body?.invoiceId === 'string' ? req.body.invoiceId.trim() : '';
    const safeInvoiceId = /^[a-zA-Z0-9_-]{1,128}$/.test(rawInvoiceId) ? rawInvoiceId : '';
    const rawLookupUrl = typeof req.body?.lookupUrl === 'string' ? req.body.lookupUrl.trim() : '';
    const secretCode =
      typeof req.body?.secretCode === 'string' ? req.body.secretCode.trim().slice(0, 128) : '';
    const providerTaxCode =
      typeof req.body?.providerTaxCode === 'string'
        ? req.body.providerTaxCode.replace(/[^0-9-]/g, '').slice(0, 20)
        : '';
    const rawProviderName =
      typeof req.body?.providerName === 'string'
        ? req.body.providerName.trim().slice(0, 150)
        : '';
    const sellerTaxCode =
      typeof req.body?.sellerTaxCode === 'string'
        ? req.body.sellerTaxCode.replace(/[^0-9-]/g, '').slice(0, 20)
        : '';
    const invoiceNumber =
      typeof req.body?.invoiceNumber === 'string'
        ? req.body.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30)
        : 'HoaDon';
    const serialNumber =
      typeof req.body?.serialNumber === 'string'
        ? req.body.serialNumber.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30)
        : '';

    if (rawLookupUrl.length > 500) {
      res.status(400).json({ error: 'Đường dẫn tra cứu vượt quá 500 ký tự.' });
      return;
    }

    if (rawLookupUrl) {
      try {
        await assertSafePublicUrl(rawLookupUrl);
      } catch (err) {
        if (err instanceof UnsafeProviderUrlError) {
          res.status(400).json({ error: err.message });
          return;
        }
        // DNS transient failure continues below to portal_required fallback
      }
    }

    const cleanLookupUrl = normalizeWebHttpUrl(rawLookupUrl);
    const known =
      findProviderByTaxCode(providerTaxCode) ||
      findProviderByUrlOrText(cleanLookupUrl) ||
      findProviderByUrlOrText(rawProviderName);

    const resolvedProviderName = rawProviderName || known?.name || 'Nhà cung cấp HĐĐT';
    const portalUrl = buildPrefilledProviderLookupUrl({
      providerTaxCode,
      providerName: resolvedProviderName,
      providerLookupUrl: cleanLookupUrl,
      providerSecretCode: secretCode,
    });

    if (!cleanLookupUrl && !portalUrl && !secretCode) {
      res.status(400).json({
        error: 'Hóa đơn chưa có thông tin nhà cung cấp, link tra cứu hoặc mã bí mật.',
      });
      return;
    }

    const safeFileBase = [serialNumber, invoiceNumber].filter(Boolean).join('_') || 'HoaDon';
    const candidateUrls: Array<{ url: string; strictBinary: boolean }> = [];

    const isMisa =
      known?.taxCode === '0101243150' ||
      cleanLookupUrl.toLowerCase().includes('meinvoice.vn') ||
      resolvedProviderName.toLowerCase().includes('meinvoice') ||
      resolvedProviderName.toLowerCase().includes('misa');

    if (isMisa && /^[A-Za-z0-9._-]{3,128}$/.test(secretCode)) {
      let misaOrigin = 'https://www.meinvoice.vn';
      try {
        if (cleanLookupUrl) {
          const parsedMisa = new URL(cleanLookupUrl);
          if (
            parsedMisa.hostname.toLowerCase() === 'meinvoice.vn' ||
            parsedMisa.hostname.toLowerCase().endsWith('.meinvoice.vn')
          ) {
            misaOrigin = parsedMisa.origin;
          }
        }
      } catch {
        // Use default origin
      }
      candidateUrls.push({
        url: `${misaOrigin}/tra-cuu/DownloadHandler.ashx?Type=pdf&Code=${encodeURIComponent(secretCode)}`,
        strictBinary: true,
      });
    }

    if (portalUrl) {
      candidateUrls.push({ url: portalUrl, strictBinary: false });
    }
    if (cleanLookupUrl && cleanLookupUrl !== portalUrl) {
      candidateUrls.push({ url: cleanLookupUrl, strictBinary: false });
    }

    const inspectBinaryBuffer = (
      buf: Buffer,
      contentTypeHeader: string
    ): { mimeType: string; ext: string } | null => {
      if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') {
        return { mimeType: 'application/pdf', ext: 'pdf' };
      }
      if (
        buf.length >= 4 &&
        buf[0] === 0x50 &&
        buf[1] === 0x4b &&
        buf[2] === 0x03 &&
        buf[3] === 0x04 &&
        (contentTypeHeader.includes('zip') || contentTypeHeader.includes('octet-stream'))
      ) {
        return { mimeType: 'application/zip', ext: 'zip' };
      }
      return null;
    };

    try {
      for (const candidate of candidateUrls) {
        try {
          const { response, finalUrl } = await safeFetchWithRedirects(candidate.url, 12000);
          if (!response.ok) continue;

          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          const buf = await readBoundedResponseBuffer(response, 10 * 1024 * 1024);

          const detectedBinary = inspectBinaryBuffer(buf, contentType);
          if (detectedBinary) {
            const archivedRelPath =
              isDesktopMode && localDb && safeInvoiceId && (detectedBinary.ext === 'pdf' || detectedBinary.ext === 'zip')
                ? localDb.saveProviderArtifactForInvoice(safeInvoiceId, detectedBinary.ext, buf)
                : null;
            res.json({
              status: 'file',
              fileName: `BanTheHien_${safeFileBase}.${detectedBinary.ext}`,
              mimeType: detectedBinary.mimeType,
              base64: buf.toString('base64'),
              providerName: resolvedProviderName,
              portalUrl: portalUrl || finalUrl,
              archivedRelPath,
            });
            return;
          }

          if (candidate.strictBinary) {
            continue;
          }

          if (
            contentType.includes('text/html') ||
            contentType.includes('application/xhtml') ||
            buf.subarray(0, 200).toString('utf8').trim().startsWith('<')
          ) {
            const html = buf.subarray(0, 2 * 1024 * 1024).toString('utf8');

            // 1) Embedded data URI PDF inside viewer HTML
            const embeddedPdfMatch = html.match(
              /data:application\/pdf;base64,([A-Za-z0-9+/=]{100,})/i
            );
            if (embeddedPdfMatch?.[1]) {
              const decodedPdf = Buffer.from(embeddedPdfMatch[1], 'base64');
              if (decodedPdf.subarray(0, 5).toString('latin1') === '%PDF-') {
                const archivedRelPath =
                  isDesktopMode && localDb && safeInvoiceId
                    ? localDb.saveProviderArtifactForInvoice(safeInvoiceId, 'pdf', decodedPdf)
                    : null;
                res.json({
                  status: 'file',
                  fileName: `BanTheHien_${safeFileBase}.pdf`,
                  mimeType: 'application/pdf',
                  base64: decodedPdf.toString('base64'),
                  providerName: resolvedProviderName,
                  portalUrl: portalUrl || finalUrl,
                  archivedRelPath,
                });
                return;
              }
            }

            // 2) Direct PDF handler link / iframe inside non-captcha page
            const directPdfLinkMatch = html.match(
              /["']((?:https?:\/\/|\/)[^"'\s<>]*(?:DownloadHandler\.ashx|DownloadPDF|ExportPDF|\.pdf)(?:\?[^"'\s<>]*)?)["']/i
            );
            if (directPdfLinkMatch?.[1]) {
              try {
                const subUrl = new URL(directPdfLinkMatch[1], finalUrl).toString();
                const { response: subRes } = await safeFetchWithRedirects(subUrl, 10000);
                if (subRes.ok) {
                  const subBuf = await readBoundedResponseBuffer(subRes, 10 * 1024 * 1024);
                  const subType = (subRes.headers.get('content-type') || '').toLowerCase();
                  const subBin = inspectBinaryBuffer(subBuf, subType);
                  if (subBin) {
                    const archivedRelPath =
                      isDesktopMode && localDb && safeInvoiceId && (subBin.ext === 'pdf' || subBin.ext === 'zip')
                        ? localDb.saveProviderArtifactForInvoice(safeInvoiceId, subBin.ext, subBuf)
                        : null;
                    res.json({
                      status: 'file',
                      fileName: `BanTheHien_${safeFileBase}.${subBin.ext}`,
                      mimeType: subBin.mimeType,
                      base64: subBuf.toString('base64'),
                      providerName: resolvedProviderName,
                      portalUrl: portalUrl || finalUrl,
                      archivedRelPath,
                    });
                    return;
                  }
                }
              } catch (subErr) {
                if (subErr instanceof UnsafeProviderUrlError) {
                  throw subErr;
                }
              }
            }

            // 3) Actual rendered e-invoice HTML (not captcha/login/SPA shell)
            if (looksLikeRenderedInvoiceHtml(html)) {
              const sanitizedHtml = sanitizeFetchedInvoiceHtml(html, finalUrl);
              const archivedRelPath =
                isDesktopMode && localDb && safeInvoiceId
                  ? localDb.saveProviderArtifactForInvoice(safeInvoiceId, 'html', sanitizedHtml)
                  : null;
              res.json({
                status: 'html_viewer',
                fileName: `BanTheHien_NCC_${safeFileBase}.html`,
                html: sanitizedHtml,
                providerName: resolvedProviderName,
                portalUrl: portalUrl || finalUrl,
                archivedRelPath,
              });
              return;
            }
          }
        } catch (err) {
          if (err instanceof UnsafeProviderUrlError) {
            res.status(400).json({ error: err.message });
            return;
          }
          // Network/timeout on one candidate falls through to next / portal_required
        }
      }

      res.json({
        status: 'portal_required',
        portalUrl: portalUrl || cleanLookupUrl,
        providerName: resolvedProviderName,
        secretCode,
        sellerTaxCode,
        message:
          'Cổng tra cứu của nhà cung cấp yêu cầu xác nhận Captcha hoặc nhập mã trực tiếp trên trình duyệt. Hãy mở cổng tra cứu bên dưới và dán Mã bí mật.',
      });
    } catch (err) {
      if (err instanceof UnsafeProviderUrlError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.json({
        status: 'portal_required',
        portalUrl: portalUrl || cleanLookupUrl,
        providerName: resolvedProviderName,
        secretCode,
        sellerTaxCode,
        message:
          'Chưa thể tải tệp tự động từ cổng nhà cung cấp lúc này. Bạn có thể mở cổng tra cứu trực tiếp bên dưới.',
      });
    }
  });

  // Guarantee all /api/* 404s and middleware errors return JSON (never fall through to HTML index.html)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Không tìm thấy endpoint API yêu cầu.' });
  });

  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const errObj = err as { status?: number; statusCode?: number; type?: string };
      if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
        res.status(413).json({
          error: 'Dữ liệu gửi lên vượt quá giới hạn cho phép. Vui lòng thu hẹp khoảng ngày đồng bộ.',
        });
        return;
      }
      if (errObj?.type === 'entity.parse.failed' || errObj?.status === 400) {
        res.status(400).json({ error: 'Dữ liệu JSON gửi lên không hợp lệ.' });
        return;
      }
      const status =
        typeof errObj?.statusCode === 'number' && errObj.statusCode >= 400
          ? errObj.statusCode
          : 500;
      res.status(status).json({
        error: 'Đã xảy ra lỗi xử lý trên máy chủ. Vui lòng thử lại sau ít giây.',
      });
    }
  );

  const distPath =
    options.staticDir ||
    process.env.SYNCINVOICE_STATIC_DIR ||
    path.resolve(__dirname, 'dist');
  const hasBuiltDist = fs.existsSync(path.join(distPath, 'index.html'));
  const serveStatic =
    isDesktopMode ||
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event === 'start' && hasBuiltDist);

  if (!serveStatic) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => {
      const addr = server.address() as AddressInfo | null;
      const boundPort = addr?.port ?? port;
      console.log(
        `SyncInvoice server listening on http://${host}:${boundPort} (${
          isDesktopMode ? 'desktop_local' : 'web_cloud'
        })`
      );
      resolve({
        server,
        port: boundPort,
        dataDir: localDb?.getDataDir(),
      });
    });
    server.on('error', reject);
  });
}

if (process.env.SYNCINVOICE_EMBEDDED !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start SyncInvoice server:', err);
    process.exit(1);
  });
}
