import { parseApiJson } from './utils/apiResponse';

export interface DesktopBridge {
  isDesktop: boolean;
  localToken: string;
  platform: string;
  appVersion: string;
  dataDir?: string;
  openDataFolder?: () => Promise<boolean>;
}

export interface LocalDbStats {
  dataDir: string;
  dbFilePath: string;
  dbSizeBytes: number;
  updatedAt: string;
  companyCount: number;
  invoiceCount: number;
  syncLogCount: number;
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
