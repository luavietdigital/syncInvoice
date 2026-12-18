import { parseApiJson } from './utils/apiResponse';

export interface UpdateProgressEvent {
  status: 'downloading' | 'verifying' | 'launching' | 'cancelled' | 'error';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  error?: string;
}

export interface DesktopBridge {
  isDesktop: boolean;
  localToken: string;
  platform: string;
  appVersion: string;
  dataDir?: string;
  openDataFolder?: (subPath?: string) => Promise<boolean>;
  openArchiveItem?: (relPath: string, revealOnly?: boolean) => Promise<boolean>;
  downloadAndInstallUpdate?: (payload: {
    version: string;
    downloadUrl: string;
    sha256?: string;
  }) => Promise<{ ok: boolean; error?: string; filePath?: string; sha256?: string }>;
  cancelUpdateDownload?: () => Promise<boolean>;
  onUpdateProgress?: (cb: (event: UpdateProgressEvent) => void) => () => void;
}

export interface LocalDbStats {
  dataDir: string;
  dbFilePath: string;
  dbSizeBytes: number;
  updatedAt: string;
  companyCount: number;
  invoiceCount: number;
  syncLogCount: number;
  archiveDir?: string;
  archiveFileCount?: number;
}

export interface ArchivedInvoiceFile {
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

export interface ArchiveListResponse {
  archiveDir: string;
  totalStoredFiles: number;
  totalMatched: number;
  truncated: boolean;
  items: ArchivedInvoiceFile[];
  facets: {
    companies: Array<{ folder: string; fileCount: number }>;
    years: string[];
    months: string[];
  };
}

export interface ArchiveListFilters {
  companyFolder?: string;
  year?: string;
  month?: string;
  direction?: string;
  ext?: string;
  search?: string;
}

declare global {
  interface Window {
    syncInvoiceDesktop?: DesktopBridge;
  }
}

export const LOCAL_ACCOUNTANT_UID = 'local_accountant';

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.syncInvoiceDesktop;
  if (!bridge || !bridge.isDesktop || !bridge.localToken) return null;
  return bridge;
}

export function isDesktopLocalMode(): boolean {
  return getDesktopBridge() !== null;
}

export function getDesktopLocalToken(): string {
  return getDesktopBridge()?.localToken || '';
}

export async function localApiFetch<T>(
  endpoint: string,
  init?: RequestInit
): Promise<T> {
  const token = getDesktopLocalToken();
  const res = await fetch(endpoint, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-SyncInvoice-Local-Token': token,
      ...(init?.headers || {}),
    },
  });
  const json = await parseApiJson<Record<string, unknown>>(
    res,
    'Không thể kết nối kho dữ liệu cục bộ trên máy tính'
  );
  if (!res.ok) {
    throw new Error(json.error || 'Không thể kết nối kho dữ liệu cục bộ trên máy tính.');
  }
  return json as T;
}

// Lightweight reactive event bus so local mutations immediately notify subscribers
type LocalChannel = 'companies' | 'syncLogs' | 'all';
const listeners = new Map<LocalChannel, Set<() => void>>();

export function onLocalDataChange(channel: LocalChannel, cb: () => void): () => void {
  let set = listeners.get(channel);
  if (!set) {
    set = new Set();
    listeners.set(channel, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
  };
}

export function emitLocalDataChange(channel: LocalChannel): void {
  listeners.get(channel)?.forEach((cb) => cb());
  if (channel === 'all') {
    listeners.get('companies')?.forEach((cb) => cb());
    listeners.get('syncLogs')?.forEach((cb) => cb());
  }
}

export async function fetchLocalDbStats(): Promise<LocalDbStats> {
  return localApiFetch<LocalDbStats>('/api/local/stats', { method: 'GET' });
}

export async function fetchLocalArchiveList(
  filters?: ArchiveListFilters
): Promise<ArchiveListResponse> {
  const params = new URLSearchParams();
  if (filters?.companyFolder) params.set('companyFolder', filters.companyFolder);
  if (filters?.year) params.set('year', filters.year);
  if (filters?.month) params.set('month', filters.month);
  if (filters?.direction) params.set('direction', filters.direction);
  if (filters?.ext) params.set('ext', filters.ext);
  if (filters?.search) params.set('search', filters.search);
  const qs = params.toString();
  return localApiFetch<ArchiveListResponse>(
    `/api/local/archive/list${qs ? `?${qs}` : ''}`,
    { method: 'GET' }
  );
}

export async function rebuildLocalArchive(): Promise<{
  invoiceCount: number;
  writtenFiles: number;
  archiveDir: string;
}> {
  return localApiFetch('/api/local/archive/rebuild', { method: 'POST' });
}

export async function openCompanyArchiveFolder(companyId: string): Promise<boolean> {
  const bridge = getDesktopBridge();
  if (!bridge?.openDataFolder) return false;
  const res = await localApiFetch<{ relativePath: string }>(
    `/api/local/archive/company-folder?companyId=${encodeURIComponent(companyId)}`,
    { method: 'GET' }
  );
  if (!res.relativePath) return false;
  return bridge.openDataFolder(res.relativePath);
}

export async function downloadLocalArchiveFile(
  relativePath: string,
  fallbackFileName?: string
): Promise<void> {
  const token = getDesktopLocalToken();
  const res = await fetch(
    `/api/local/archive/file?path=${encodeURIComponent(relativePath)}`,
    {
      method: 'GET',
      headers: {
        'X-SyncInvoice-Local-Token': token,
      },
    }
  );
  if (!res.ok) {
    const err = await parseApiJson<Record<string, unknown>>(
      res,
      'Không thể tải tệp từ kho lưu trữ.'
    );
    throw new Error(
      typeof err.error === 'string' ? err.error : 'Không thể tải tệp từ kho lưu trữ.'
    );
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download =
    fallbackFileName || relativePath.split('/').pop() || 'HoaDon_SyncInvoice';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(blobUrl);
}

export async function saveOriginalXmlToArchive(
  invoiceId: string,
  xmlText: string
): Promise<string | null> {
  if (!isDesktopLocalMode()) return null;
  const res = await localApiFetch<{ ok: boolean; relativePath: string }>(
    '/api/local/archive/save-xml',
    {
      method: 'POST',
      body: JSON.stringify({ invoiceId, xmlText }),
    }
  );
  return res.relativePath || null;
}

export async function downloadLocalBackupJson(): Promise<string> {
  const data = await localApiFetch<Record<string, unknown>>('/api/local/backup', {
    method: 'GET',
  });
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '_',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
  ].join('');
  const fileName = `SyncInvoice_SaoLuu_${stamp}.json`;
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return fileName;
}

export async function restoreLocalBackupFromFile(file: File): Promise<{
  companiesRestored: number;
  invoicesRestored: number;
  logsRestored: number;
}> {
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('Tệp sao lưu quá lớn (tối đa 20 MB).');
  }
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Tệp không phải định dạng JSON hợp lệ.');
  }
  const res = await localApiFetch<{
    companiesRestored: number;
    invoicesRestored: number;
    logsRestored: number;
  }>('/api/local/restore', {
    method: 'POST',
    body: JSON.stringify(parsed),
  });
  emitLocalDataChange('all');
  return res;
}
