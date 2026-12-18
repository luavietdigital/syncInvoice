import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  emitLocalDataChange,
  getDesktopLocalToken,
  isDesktopLocalMode,
  localApiFetch,
  onLocalDataChange,
} from './desktopMode';
import { fetchApiJsonWithWarmupRetry } from './utils/apiResponse';
import {
  clampStr,
  compareSemver,
  FIELD_LIMITS,
  PATTERNS,
  sanitizeId,
  type AccountingStatus,
  type Company,
  type ConnectionStatus,
  type DesktopRelease,
  type Invoice,
  type PartnerTaxStatus,
  type PromoBanner,
  type SyncLog,
  type UserProfile,
} from './types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export async function getApiAuthHeaders(): Promise<Record<string, string>> {
  if (isDesktopLocalMode()) {
    return {
      'X-SyncInvoice-Local-Token': getDesktopLocalToken(),
    };
  }
  const idToken = await auth.currentUser?.getIdToken();
  return {
    Authorization: `Bearer ${idToken || ''}`,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connection check required by Firebase Integration guidelines
async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const profilePayload = {
      uid: user.uid,
      email: clampStr(user.email || 'user@example.com', 254),
      displayName: clampStr(user.displayName || user.email?.split('@')[0] || 'Kế toán viên', 120),
      firmName: 'Đại lý Thuế & Kế toán Dịch vụ',
      role: 'accountant' as const,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, profilePayload);
    return {
      uid: profilePayload.uid,
      email: profilePayload.email,
      displayName: profilePayload.displayName,
      firmName: profilePayload.firmName,
      role: profilePayload.role,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserFirmProfile(
  uid: string,
  displayName: string,
  firmName: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: clampStr(displayName || 'Kế toán viên', 120),
      firmName: clampStr(firmName, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ==================== SUBSCRIPTIONS ====================

export function subscribeCompanies(
  uid: string,
  onData: (companies: Company[]) => void,
  onErr: (err: Error) => void
): Unsubscribe {
  if (isDesktopLocalMode()) {
    let active = true;
    const load = () => {
      void localApiFetch<{ companies: Company[] }>('/api/local/companies', { method: 'GET' })
        .then((res) => {
          if (active) onData(res.companies || []);
        })
        .catch((err) => {
          if (active) onErr(err instanceof Error ? err : new Error('Không thể đọc danh sách công ty cục bộ.'));
        });
    };
    load();
    const unsub = onLocalDataChange('companies', load);
    return () => {
      active = false;
      unsub();
    };
  }

  const path = 'companies';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(150));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: Company[] = snapshot.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Company, 'id'>),
        }))
        .sort((a, b) => {
          const ta = a.updatedAt?.toMillis?.() ?? 0;
          const tb = b.updatedAt?.toMillis?.() ?? 0;
          return tb - ta;
        });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onErr(e as Error);
      }
    }
  );
}

function sortInvoicesNewestFirst(list: Invoice[]): Invoice[] {
  return list.sort((a, b) => {
    const dateCmp = b.issueDate.localeCompare(a.issueDate);
    if (dateCmp !== 0) return dateCmp;
    return b.invoiceNumber.localeCompare(a.invoiceNumber);
  });
}

export interface FetchInvoicesResult {
  invoices: Invoice[];
  truncated: boolean;
}

/**
 * Paginated one-time fetch of ALL invoices owned by the user across all companies.
 * Avoids the silent cutoff caused by a single limit(400) query ordered by document ID.
 */
export async function fetchAllInvoices(
  uid: string,
  maxDocs = 5000
): Promise<FetchInvoicesResult> {
  if (isDesktopLocalMode()) {
    const res = await localApiFetch<{ invoices: Invoice[]; truncated?: boolean }>(
      '/api/local/invoices',
      { method: 'GET' }
    );
    return {
      invoices: sortInvoicesNewestFirst(res.invoices || []),
      truncated: Boolean(res.truncated),
    };
  }

  const path = 'invoices';
  const PAGE_SIZE = 500;
  const collected: Invoice[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  let truncated = false;

  try {
    while (collected.length < maxDocs) {
      const remaining = Math.min(PAGE_SIZE, maxDocs - collected.length);
      const q: Query<DocumentData> = lastDoc
        ? query(
            collection(db, path),
            where('ownerId', '==', uid),
            startAfter(lastDoc),
            limit(remaining)
          )
        : query(collection(db, path), where('ownerId', '==', uid), limit(remaining));

      const snapshot: QuerySnapshot<DocumentData> = await getDocs(q);
      for (const d of snapshot.docs) {
        collected.push({
          id: d.id,
          ...(d.data() as Omit<Invoice, 'id'>),
        });
      }

      if (snapshot.docs.length < remaining) {
        break;
      }
      lastDoc = snapshot.docs[snapshot.docs.length - 1];
      if (collected.length >= maxDocs) {
        truncated = true;
      }
    }
    return {
      invoices: sortInvoicesNewestFirst(collected),
      truncated,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Paginated fetch scoped strictly to a single company so no other company's invoices
 * can ever crowd out its records. Automatically falls back to owner-filtered pagination
 * if Firestore ever reports a missing index.
 */
export async function fetchCompanyInvoices(
  uid: string,
  companyId: string,
  maxDocs = 3000
): Promise<Invoice[]> {
  if (isDesktopLocalMode()) {
    const res = await localApiFetch<{ invoices: Invoice[] }>(
      `/api/local/invoices?companyId=${encodeURIComponent(companyId)}`,
      { method: 'GET' }
    );
    return sortInvoicesNewestFirst(res.invoices || []);
  }

  const path = 'invoices';
  const PAGE_SIZE = 500;
  const collected: Invoice[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;

  try {
    while (collected.length < maxDocs) {
      const remaining = Math.min(PAGE_SIZE, maxDocs - collected.length);
      const q: Query<DocumentData> = lastDoc
        ? query(
            collection(db, path),
            where('ownerId', '==', uid),
            where('companyId', '==', companyId),
            startAfter(lastDoc),
            limit(remaining)
          )
        : query(
            collection(db, path),
            where('ownerId', '==', uid),
            where('companyId', '==', companyId),
            limit(remaining)
          );

      const snapshot: QuerySnapshot<DocumentData> = await getDocs(q);
      for (const d of snapshot.docs) {
        collected.push({
          id: d.id,
          ...(d.data() as Omit<Invoice, 'id'>),
        });
      }

      if (snapshot.docs.length < remaining) {
        break;
      }
      lastDoc = snapshot.docs[snapshot.docs.length - 1];
    }
    return sortInvoicesNewestFirst(collected);
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('failed-precondition') || msg.includes('index')) {
      const all = await fetchAllInvoices(uid, 5000);
      return all.invoices.filter((inv) => inv.companyId === companyId);
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeSyncLogs(
  uid: string,
  onData: (logs: SyncLog[]) => void,
  onErr: (err: Error) => void
): Unsubscribe {
  if (isDesktopLocalMode()) {
    let active = true;
    const load = () => {
      void localApiFetch<{ syncLogs: SyncLog[] }>('/api/local/sync-logs', { method: 'GET' })
        .then((res) => {
          if (active) onData(res.syncLogs || []);
        })
        .catch((err) => {
          if (active) onErr(err instanceof Error ? err : new Error('Không thể đọc nhật ký đồng bộ cục bộ.'));
        });
    };
    load();
    const unsub = onLocalDataChange('syncLogs', load);
    return () => {
      active = false;
      unsub();
    };
  }

  const path = 'syncLogs';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(80));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: SyncLog[] = snapshot.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<SyncLog, 'id'>),
        }))
        .sort((a, b) => {
          const ta = a.createdAt?.toMillis?.() ?? 0;
          const tb = b.createdAt?.toMillis?.() ?? 0;
          return tb - ta;
        });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onErr(e as Error);
      }
    }
  );
}

// ==================== COMPANY MUTATIONS ====================

export type CompanyInput = Omit<Company, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export async function sealCompanyGdtPassword(
  companyId: string,
  password: string
): Promise<string> {
  const { res, json } = await fetchApiJsonWithWarmupRetry<{ cipher?: string }>(
    async () => {
      const authHeaders = await getApiAuthHeaders();
      return fetch('/api/gdt/seal-credential', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ companyId, password }),
      });
    },
    'Không thể mã hóa mật khẩu cổng thuế'
  );
  if (!res.ok || !json.cipher || !PATTERNS.gdtPasswordCipher.test(json.cipher)) {
    throw new Error(json.error || 'Không thể mã hóa mật khẩu cổng thuế. Vui lòng thử lại.');
  }
  return json.cipher;
}

export async function createCompany(uid: string, input: CompanyInput, customId?: string): Promise<string> {
  const taxCode = clampStr(input.taxCode, FIELD_LIMITS.taxCodeMax);
  if (!PATTERNS.taxCode.test(taxCode)) {
    throw new Error('Mã số thuế không hợp lệ (cần 10 số hoặc 10-3 số, ví dụ 4100542483).');
  }
  const id = sanitizeId(customId || `co_${taxCode}_${Date.now().toString(36)}`);
  const path = `companies/${id}`;
  const rawCipher = clampStr(input.gdtPasswordCipher || '', FIELD_LIMITS.gdtPasswordCipherMax);
  const safeCipher = PATTERNS.gdtPasswordCipher.test(rawCipher) ? rawCipher : '';
  const basePayload: Record<string, unknown> = {
    ownerId: uid,
    taxCode,
    name: clampStr(input.name, FIELD_LIMITS.nameMax),
    shortName: clampStr(input.shortName || input.name, FIELD_LIMITS.shortNameMax),
    address: clampStr(input.address, FIELD_LIMITS.addressMax),
    taxOffice: clampStr(input.taxOffice, FIELD_LIMITS.taxOfficeMax),
    filingPeriod: input.filingPeriod,
    gdtUsername: clampStr(input.gdtUsername || taxCode, FIELD_LIMITS.gdtUsernameMax),
    providerType: input.providerType,
    connectionStatus: input.connectionStatus,
    autoSyncEnabled: Boolean(input.autoSyncEnabled),
    assignedStaff: clampStr(input.assignedStaff, FIELD_LIMITS.assignedStaffMax),
    lastSyncAt: clampStr(input.lastSyncAt, FIELD_LIMITS.lastSyncAtMax),
    notes: clampStr(input.notes, FIELD_LIMITS.notesMax),
  };
  if (safeCipher) {
    basePayload.gdtPasswordCipher = safeCipher;
  }

  if (isDesktopLocalMode()) {
    await localApiFetch('/api/local/companies', {
      method: 'POST',
      body: JSON.stringify({ id, data: basePayload }),
    });
    emitLocalDataChange('companies');
    return id;
  }

  const payload: Record<string, unknown> = {
    ...basePayload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'companies', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ==================== PROMO BANNERS (REMOTE-MANAGED) ====================

const PROMO_CACHE_KEY = 'syncinvoice_promo_banners_v1';
const PROMO_ASSET_PREFIX = 'asset://';
const PROMO_ASSET_CACHE_PREFIX = 'syncinvoice_promo_asset_v1_';
const MAX_RAW_BANNER_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_BANNER_IMAGE_WIDTH = 1200;
const MAX_BANNER_IMAGE_HEIGHT = 180;
const MAX_ASSET_DATA_URL_LEN = 240_000;
const MAX_ASSET_BYTES = 185_000;

const promoAssetMemoryCache = new Map<string, string>();
const promoAssetInFlight = new Map<string, Promise<string>>();

export type PromoBannerInput = Omit<
  PromoBanner,
  'id' | 'updatedBy' | 'createdAt' | 'updatedAt'
>;

export interface UploadedPromoAsset {
  assetRef: string;
  assetId: string;
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  fileName: string;
}

export function extractPromoAssetId(imageUrl: string): string | null {
  const trimmed = (imageUrl || '').trim();
  if (!trimmed.startsWith(PROMO_ASSET_PREFIX)) return null;
  const assetId = trimmed.slice(PROMO_ASSET_PREFIX.length);
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(assetId)) return null;
  return assetId;
}

function readAssetFromCache(assetId: string): string | null {
  const inMem = promoAssetMemoryCache.get(assetId);
  if (inMem) return inMem;
  try {
    const stored = window.localStorage.getItem(PROMO_ASSET_CACHE_PREFIX + assetId);
    if (stored && stored.startsWith('data:image/')) {
      promoAssetMemoryCache.set(assetId, stored);
      return stored;
    }
  } catch {
    // Ignore localStorage access errors
  }
  return null;
}

function writeAssetToCache(assetId: string, dataUrl: string): void {
  promoAssetMemoryCache.set(assetId, dataUrl);
  try {
    window.localStorage.setItem(PROMO_ASSET_CACHE_PREFIX + assetId, dataUrl);
  } catch {
    // Ignore quota exceeded errors; memory cache still serves current session
  }
}

function removeAssetFromCache(assetId: string): void {
  promoAssetMemoryCache.delete(assetId);
  try {
    window.localStorage.removeItem(PROMO_ASSET_CACHE_PREFIX + assetId);
  } catch {
    // Ignore localStorage access errors
  }
}

export function getCachedPromoImageSrc(imageUrl: string): string {
  const trimmed = (imageUrl || '').trim();
  if (!trimmed) return '';
  const assetId = extractPromoAssetId(trimmed);
  if (!assetId) {
    return trimmed.startsWith(PROMO_ASSET_PREFIX) ? '' : trimmed;
  }
  return readAssetFromCache(assetId) || '';
}

export async function resolvePromoImageUrl(imageUrl: string): Promise<string> {
  const trimmed = (imageUrl || '').trim();
  if (!trimmed) return '';
  const assetId = extractPromoAssetId(trimmed);
  if (!assetId) {
    return trimmed.startsWith(PROMO_ASSET_PREFIX) ? '' : trimmed;
  }

  const cached = readAssetFromCache(assetId);
  if (cached) return cached;

  const existingPromise = promoAssetInFlight.get(assetId);
  if (existingPromise) return existingPromise;

  const loader = (async () => {
    try {
      const snap = await getDoc(doc(db, 'promoBannerAssets', assetId));
      if (!snap.exists()) return '';
      const dataUrl = snap.data()?.dataUrl;
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
        writeAssetToCache(assetId, dataUrl);
        return dataUrl;
      }
      return '';
    } catch {
      return '';
    } finally {
      promoAssetInFlight.delete(assetId);
    }
  })();

  promoAssetInFlight.set(assetId, loader);
  return loader;
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1).replace(/=+$/, '');
  return Math.max(1, Math.floor((b64.length * 3) / 4));
}

function isSupportedDataUrlPrefix(dataUrl: string): boolean {
  return (
    dataUrl.startsWith('data:image/png;base64,') ||
    dataUrl.startsWith('data:image/jpeg;base64,') ||
    dataUrl.startsWith('data:image/webp;base64,')
  );
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Không thể đọc tệp ảnh này. Vui lòng chọn tệp PNG, JPG hoặc WEBP hợp lệ.'));
    };
    img.src = objectUrl;
  });
}

export async function compressBannerImageFile(file: File): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  fileName: string;
}> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    throw new Error('Chỉ hỗ trợ tệp ảnh PNG, JPG hoặc WEBP.');
  }
  if (file.size > MAX_RAW_BANNER_UPLOAD_BYTES) {
    throw new Error('Tệp ảnh gốc quá lớn (tối đa 10 MB). Vui lòng chọn ảnh nhẹ hơn.');
  }

  const img = await loadImageFromFile(file);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  if (!naturalWidth || !naturalHeight) {
    throw new Error('Không xác định được kích thước ảnh.');
  }

  const initialRatio = Math.min(
    1,
    MAX_BANNER_IMAGE_WIDTH / naturalWidth,
    MAX_BANNER_IMAGE_HEIGHT / naturalHeight
  );

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ xử lý ảnh Canvas.');
  }

  const renderCanvas = (width: number, height: number, fillWhite: boolean) => {
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    if (fillWhite) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
  };

  const fitsLimits = (url: string): boolean => {
    if (!isSupportedDataUrlPrefix(url)) return false;
    return url.length <= MAX_ASSET_DATA_URL_LEN && estimateBase64Bytes(url) <= MAX_ASSET_BYTES;
  };

  const scaleSteps = [1, 0.85, 0.7, 0.55];
  let bestCandidate: { dataUrl: string; width: number; height: number; sizeBytes: number } | null = null;

  for (const step of scaleSteps) {
    const width = Math.max(1, Math.min(2400, Math.round(naturalWidth * initialRatio * step)));
    const height = Math.max(1, Math.min(600, Math.round(naturalHeight * initialRatio * step)));

    // 1) Preserve lossless PNG if source is PNG and already compact
    if (file.type === 'image/png' && step === 1) {
      renderCanvas(width, height, false);
      const pngUrl = canvas.toDataURL('image/png');
      if (fitsLimits(pngUrl)) {
        bestCandidate = {
          dataUrl: pngUrl,
          width,
          height,
          sizeBytes: estimateBase64Bytes(pngUrl),
        };
        break;
      }
    }

    // 2) Try WebP (crisp banner text + transparency + tiny size)
    renderCanvas(width, height, false);
    for (const quality of [0.88, 0.8, 0.7, 0.58]) {
      const webpUrl = canvas.toDataURL('image/webp', quality);
      if (webpUrl.startsWith('data:image/webp;base64,') && fitsLimits(webpUrl)) {
        bestCandidate = {
          dataUrl: webpUrl,
          width,
          height,
          sizeBytes: estimateBase64Bytes(webpUrl),
        };
        break;
      }
    }
    if (bestCandidate) break;

    // 3) Fallback to JPEG on white canvas background
    renderCanvas(width, height, true);
    for (const quality of [0.86, 0.78, 0.68, 0.56]) {
      const jpegUrl = canvas.toDataURL('image/jpeg', quality);
      if (jpegUrl.startsWith('data:image/jpeg;base64,') && fitsLimits(jpegUrl)) {
        bestCandidate = {
          dataUrl: jpegUrl,
          width,
          height,
          sizeBytes: estimateBase64Bytes(jpegUrl),
        };
        break;
      }
    }
    if (bestCandidate) break;
  }

  if (!bestCandidate) {
    throw new Error('Không thể nén ảnh xuống dưới 185 KB. Vui lòng dùng ảnh banner gọn hơn.');
  }

  const safeFileName = clampStr(file.name || 'banner.webp', 140) || 'banner.webp';
  return {
    ...bestCandidate,
    fileName: safeFileName,
  };
}

export async function uploadPromoBannerAsset(
  uid: string,
  file: File
): Promise<UploadedPromoAsset> {
  const compressed = await compressBannerImageFile(file);
  const rand = Math.random().toString(36).slice(2, 7);
  const assetId = sanitizeId(`pimg_${Date.now().toString(36)}_${rand}`);
  const path = `promoBannerAssets/${assetId}`;

  try {
    await setDoc(doc(db, 'promoBannerAssets', assetId), {
      dataUrl: compressed.dataUrl,
      fileName: compressed.fileName,
      width: compressed.width,
      height: compressed.height,
      sizeBytes: compressed.sizeBytes,
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    writeAssetToCache(assetId, compressed.dataUrl);
    return {
      assetRef: `${PROMO_ASSET_PREFIX}${assetId}`,
      assetId,
      ...compressed,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deletePromoBannerAsset(imageUrl: string): Promise<void> {
  const assetId = extractPromoAssetId(imageUrl);
  if (!assetId) return;
  removeAssetFromCache(assetId);
  try {
    await deleteDoc(doc(db, 'promoBannerAssets', assetId));
  } catch {
    // Best-effort cleanup; ignore if already deleted
  }
}

export function loadCachedPromoBanners(): PromoBanner[] {
  try {
    const raw = window.localStorage.getItem(PROMO_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PromoBanner[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedPromoBanners(list: PromoBanner[]): void {
  try {
    window.localStorage.setItem(
      PROMO_CACHE_KEY,
      JSON.stringify(
        list.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest)
      )
    );
  } catch {
    // Ignore storage quota errors
  }
}

function sortPromoBanners(list: PromoBanner[]): PromoBanner[] {
  return [...list].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const ta = a.updatedAt?.toMillis?.() ?? 0;
    const tb = b.updatedAt?.toMillis?.() ?? 0;
    return tb - ta;
  });
}

function buildSafePromoPayload(uid: string, input: PromoBannerInput) {
  const title = clampStr(input.title, FIELD_LIMITS.promoTitleMax);
  if (title.length < 2) {
    throw new Error('Tiêu đề banner cần tối thiểu 2 ký tự.');
  }
  const ctaLabel = clampStr(input.ctaLabel || 'Liên hệ tư vấn', FIELD_LIMITS.promoCtaLabelMax);
  const linkUrl = clampStr(input.linkUrl, FIELD_LIMITS.promoUrlMax);
  if (!PATTERNS.promoLinkUrl.test(linkUrl)) {
    throw new Error('Link liên kết phải bắt đầu bằng https://, http:// hoặc tel: (hoặc để trống).');
  }
  const imageUrl = clampStr(input.imageUrl, FIELD_LIMITS.promoUrlMax);
  if (!PATTERNS.promoImageUrl.test(imageUrl)) {
    throw new Error('Đường dẫn ảnh không hợp lệ (hỗ trợ ảnh tải từ máy tính hoặc URL https://...).');
  }
  const sortOrder = Number.isFinite(input.sortOrder)
    ? Math.max(0, Math.min(999, Math.round(input.sortOrder)))
    : 1;

  return {
    serviceCategory: input.serviceCategory,
    displayMode: input.displayMode,
    title,
    subtitle: clampStr(input.subtitle, FIELD_LIMITS.promoSubtitleMax),
    ctaLabel,
    linkUrl,
    imageUrl,
    active: Boolean(input.active),
    sortOrder,
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
}

export function subscribeActivePromoBanners(
  onData: (banners: PromoBanner[]) => void,
  onErr?: (err: Error) => void
): Unsubscribe {
  const path = 'promoBanners';
  const q = query(collection(db, path), where('active', '==', true), limit(20));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = sortPromoBanners(
        snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PromoBanner, 'id'>),
        }))
      );
      saveCachedPromoBanners(list);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onErr?.(e as Error);
      }
    }
  );
}

export function subscribeAllPromoBanners(
  onData: (banners: PromoBanner[]) => void,
  onErr: (err: Error) => void
): Unsubscribe {
  const path = 'promoBanners';
  const q = query(collection(db, path), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = sortPromoBanners(
        snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PromoBanner, 'id'>),
        }))
      );
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onErr(e as Error);
      }
    }
  );
}

export async function createPromoBanner(
  uid: string,
  input: PromoBannerInput,
  customId?: string
): Promise<string> {
  const id = sanitizeId(customId || `promo_${input.serviceCategory}_${Date.now().toString(36)}`);
  const path = `promoBanners/${id}`;
  const payload = {
    ...buildSafePromoPayload(uid, input),
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'promoBanners', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePromoBanner(
  uid: string,
  bannerId: string,
  input: PromoBannerInput
): Promise<void> {
  const path = `promoBanners/${bannerId}`;
  const payload = buildSafePromoPayload(uid, input);
  try {
    await updateDoc(doc(db, 'promoBanners', bannerId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function togglePromoBannerActive(
  uid: string,
  bannerId: string,
  active: boolean
): Promise<void> {
  const path = `promoBanners/${bannerId}`;
  try {
    await updateDoc(doc(db, 'promoBanners', bannerId), {
      active: Boolean(active),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePromoBanner(bannerId: string, imageUrl?: string): Promise<void> {
  const path = `promoBanners/${bannerId}`;
  try {
    await deleteDoc(doc(db, 'promoBanners', bannerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  if (imageUrl) {
    await deletePromoBannerAsset(imageUrl);
  }
}

export async function seedDefaultPromoBanners(
  uid: string,
  defaults: PromoBannerInput[]
): Promise<number> {
  if (defaults.length === 0) return 0;
  const batch = writeBatch(db);
  const stamp = Date.now().toString(36);
  defaults.slice(0, 10).forEach((item, idx) => {
    const id = sanitizeId(`promo_${item.serviceCategory}_${stamp}_${idx + 1}`);
    batch.set(doc(db, 'promoBanners', id), {
      ...buildSafePromoPayload(uid, item),
      createdAt: serverTimestamp(),
    });
  });
  try {
    await batch.commit();
    return Math.min(defaults.length, 10);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'promoBanners');
  }
}

export async function updateCompany(
  companyId: string,
  input: Omit<CompanyInput, 'lastSyncAt'>
): Promise<void> {
  const taxCode = clampStr(input.taxCode, FIELD_LIMITS.taxCodeMax);
  if (!PATTERNS.taxCode.test(taxCode)) {
    throw new Error('Mã số thuế không hợp lệ.');
  }
  const path = `companies/${companyId}`;
  const basePatch: Record<string, unknown> = {
    taxCode,
    name: clampStr(input.name, FIELD_LIMITS.nameMax),
    shortName: clampStr(input.shortName || input.name, FIELD_LIMITS.shortNameMax),
    address: clampStr(input.address, FIELD_LIMITS.addressMax),
    taxOffice: clampStr(input.taxOffice, FIELD_LIMITS.taxOfficeMax),
    filingPeriod: input.filingPeriod,
    gdtUsername: clampStr(input.gdtUsername || taxCode, FIELD_LIMITS.gdtUsernameMax),
    providerType: input.providerType,
    connectionStatus: input.connectionStatus,
    autoSyncEnabled: Boolean(input.autoSyncEnabled),
    assignedStaff: clampStr(input.assignedStaff, FIELD_LIMITS.assignedStaffMax),
    notes: clampStr(input.notes, FIELD_LIMITS.notesMax),
  };
  if (input.gdtPasswordCipher !== undefined) {
    const rawCipher = clampStr(input.gdtPasswordCipher, FIELD_LIMITS.gdtPasswordCipherMax);
    if (!PATTERNS.gdtPasswordCipher.test(rawCipher)) {
      throw new Error('Định dạng mật khẩu mã hóa không hợp lệ.');
    }
    basePatch.gdtPasswordCipher = rawCipher;
  }

  if (isDesktopLocalMode()) {
    await localApiFetch(`/api/local/companies/${encodeURIComponent(companyId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ patch: basePatch }),
    });
    emitLocalDataChange('companies');
    return;
  }

  try {
    await updateDoc(doc(db, 'companies', companyId), {
      ...basePatch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCompanyGdtCredentials(
  companyId: string,
  gdtUsername: string,
  gdtPasswordCipher: string
): Promise<void> {
  const path = `companies/${companyId}`;
  const rawCipher = clampStr(gdtPasswordCipher, FIELD_LIMITS.gdtPasswordCipherMax);
  if (!PATTERNS.gdtPasswordCipher.test(rawCipher)) {
    throw new Error('Định dạng mật khẩu mã hóa không hợp lệ.');
  }
  const patch = {
    gdtUsername: clampStr(gdtUsername, FIELD_LIMITS.gdtUsernameMax),
    gdtPasswordCipher: rawCipher,
  };
  if (isDesktopLocalMode()) {
    await localApiFetch(`/api/local/companies/${encodeURIComponent(companyId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ patch }),
    });
    emitLocalDataChange('companies');
    return;
  }

  try {
    await updateDoc(doc(db, 'companies', companyId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function touchCompanySyncStatus(
  companyId: string,
  connectionStatus: ConnectionStatus,
  lastSyncAt: string
): Promise<void> {
  const path = `companies/${companyId}`;
  const patch = {
    connectionStatus,
    lastSyncAt: clampStr(lastSyncAt, FIELD_LIMITS.lastSyncAtMax),
  };
  if (isDesktopLocalMode()) {
    await localApiFetch(`/api/local/companies/${encodeURIComponent(companyId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ patch }),
    });
    emitLocalDataChange('companies');
    return;
  }

  try {
    await updateDoc(doc(db, 'companies', companyId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCompany(
  companyId: string,
  options?: { uid?: string; deleteSyncedData?: boolean }
): Promise<{ invoicesDeleted: number; logsDeleted: number }> {
  const deleteSyncedData = Boolean(options?.deleteSyncedData);
  if (isDesktopLocalMode()) {
    const res = await localApiFetch<{
      ok?: boolean;
      invoicesDeleted?: number;
      logsDeleted?: number;
    }>(
      `/api/local/companies/${encodeURIComponent(companyId)}?deleteSyncedData=${
        deleteSyncedData ? '1' : '0'
      }`,
      {
        method: 'DELETE',
      }
    );
    emitLocalDataChange(deleteSyncedData ? 'all' : 'companies');
    return {
      invoicesDeleted: Number(res.invoicesDeleted) || 0,
      logsDeleted: Number(res.logsDeleted) || 0,
    };
  }

  let invoicesDeleted = 0;
  let logsDeleted = 0;
  if (deleteSyncedData && options?.uid) {
    invoicesDeleted = await deleteCollectionDocsByOwner('invoices', options.uid, companyId);
    logsDeleted = await deleteCollectionDocsByOwner('syncLogs', options.uid, companyId);
  }

  const path = `companies/${companyId}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId));
    return { invoicesDeleted, logsDeleted };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==================== INVOICE MUTATIONS ====================

export type InvoiceInput = Omit<Invoice, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

function roundMoney2(val: unknown): number {
  return typeof val === 'number' && Number.isFinite(val) ? Math.round(val * 100) / 100 : 0;
}

function buildSafeInvoiceData(uid: string, input: InvoiceInput) {
  const safeIssueDate = PATTERNS.issueDate.test(input.issueDate)
    ? input.issueDate
    : new Date().toISOString().slice(0, 10);

  return {
    ownerId: uid,
    companyId: sanitizeId(input.companyId),
    companyTaxCode: clampStr(input.companyTaxCode, FIELD_LIMITS.taxCodeMax),
    companyName: clampStr(input.companyName, FIELD_LIMITS.nameMax),
    direction: input.direction,
    templateCode: clampStr(input.templateCode || '1', FIELD_LIMITS.templateCodeMax),
    serialNumber: clampStr(input.serialNumber || 'C26TAA', FIELD_LIMITS.serialNumberMax),
    invoiceNumber: clampStr(input.invoiceNumber || '00000001', FIELD_LIMITS.invoiceNumberMax),
    issueDate: safeIssueDate,
    partnerTaxCode: clampStr(input.partnerTaxCode, FIELD_LIMITS.partnerTaxCodeMax),
    partnerName: clampStr(input.partnerName || 'Khách lẻ / Đối tác', FIELD_LIMITS.nameMax),
    partnerAddress: clampStr(input.partnerAddress, FIELD_LIMITS.addressMax),
    partnerTaxStatus: input.partnerTaxStatus,
    invoiceStatus: input.invoiceStatus,
    cqtStatus: input.cqtStatus,
    cqtCode: clampStr(input.cqtCode, FIELD_LIMITS.cqtCodeMax),
    paymentMethod: clampStr(input.paymentMethod || 'TM/CK', FIELD_LIMITS.paymentMethodMax),
    currency: clampStr(input.currency || 'VND', FIELD_LIMITS.currencyMax),
    subtotal: roundMoney2(input.subtotal),
    vatAmount: roundMoney2(input.vatAmount),
    totalAmount: roundMoney2(input.totalAmount),
    discountAmount: roundMoney2(input.discountAmount),
    feeAmount: roundMoney2(input.feeAmount),
    fees: (input.fees || [])
      .slice(0, FIELD_LIMITS.feesMax)
      .map((f) => ({
        name: clampStr(f.name || 'Phí, lệ phí khác', 150),
        amount: roundMoney2(f.amount),
      })),
    vatRateSummary: clampStr(input.vatRateSummary || '8%', FIELD_LIMITS.vatRateSummaryMax),
    accountingStatus: input.accountingStatus,
    riskFlags: (input.riskFlags || []).slice(0, FIELD_LIMITS.riskFlagsMax).map((f) => clampStr(f, 40)),
    items: (input.items || []).slice(0, FIELD_LIMITS.itemsMax).map((it, idx) => ({
      stt: Number(it.stt) || idx + 1,
      name: clampStr(it.name || 'Hàng hóa dịch vụ', 200),
      unit: clampStr(it.unit || '', 30),
      quantity: Number.isFinite(it.quantity) ? it.quantity : 0,
      unitPrice: Number.isFinite(it.unitPrice) ? it.unitPrice : 0,
      vatRate: clampStr(it.vatRate || 'KCT', 15),
      amount: roundMoney2(it.amount),
      vatAmount: roundMoney2(it.vatAmount),
    })),
    source: input.source,
    accountingNote: clampStr(input.accountingNote, FIELD_LIMITS.notesMax),
    ...(input.providerTaxCode
      ? { providerTaxCode: clampStr(input.providerTaxCode, FIELD_LIMITS.providerTaxCodeMax) }
      : {}),
    ...(input.providerName
      ? { providerName: clampStr(input.providerName, FIELD_LIMITS.providerNameMax) }
      : {}),
    ...(input.providerLookupUrl && PATTERNS.providerLookupUrl.test(input.providerLookupUrl)
      ? { providerLookupUrl: clampStr(input.providerLookupUrl, FIELD_LIMITS.providerLookupUrlMax) }
      : {}),
    ...(input.providerSecretCode
      ? { providerSecretCode: clampStr(input.providerSecretCode, FIELD_LIMITS.providerSecretCodeMax) }
      : {}),
  };
}

function buildSafeInvoicePayload(uid: string, input: InvoiceInput) {
  return {
    ...buildSafeInvoiceData(uid, input),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function createInvoice(uid: string, input: InvoiceInput, customId?: string): Promise<string> {
  const id = sanitizeId(
    customId ||
      `inv_${input.companyTaxCode}_${input.direction}_${input.serialNumber}_${input.invoiceNumber}_${Date.now().toString(36)}`
  );
  if (isDesktopLocalMode()) {
    await localApiFetch('/api/local/invoices/batch', {
      method: 'POST',
      body: JSON.stringify({
        records: [{ id, data: buildSafeInvoiceData(uid, input) }],
      }),
    });
    return id;
  }

  const path = `invoices/${id}`;
  try {
    await setDoc(doc(db, 'invoices', id), buildSafeInvoicePayload(uid, input));
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function batchCreateInvoices(uid: string, inputs: InvoiceInput[]): Promise<number> {
  if (inputs.length === 0) return 0;

  if (isDesktopLocalMode()) {
    const batchStamp = Date.now().toString(36);
    const records = inputs.map((item, idx) => ({
      id: sanitizeId(
        `inv_${item.companyTaxCode}_${item.direction}_${item.serialNumber}_${item.invoiceNumber}_${batchStamp}_${idx.toString(36)}`
      ),
      data: buildSafeInvoiceData(uid, item),
    }));
    const res = await localApiFetch<{ written: number }>('/api/local/invoices/batch', {
      method: 'POST',
      body: JSON.stringify({ records }),
    });
    return res.written;
  }

  const CHUNK_SIZE = 150;
  let created = 0;

  for (let i = 0; i < inputs.length; i += CHUNK_SIZE) {
    const chunk = inputs.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    const batchStamp = Date.now().toString(36);
    chunk.forEach((item, idx) => {
      const id = sanitizeId(
        `inv_${item.companyTaxCode}_${item.direction}_${item.serialNumber}_${item.invoiceNumber}_${batchStamp}_${(i + idx).toString(36)}`
      );
      batch.set(doc(db, 'invoices', id), buildSafeInvoicePayload(uid, item));
    });
    try {
      await batch.commit();
      created += chunk.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'invoices');
    }
  }
  return created;
}

export async function updateInvoiceAccounting(
  invoiceId: string,
  updates: {
    accountingStatus: AccountingStatus;
    accountingNote: string;
    partnerTaxStatus: PartnerTaxStatus;
    riskFlags: string[];
  }
): Promise<void> {
  const patch = {
    accountingStatus: updates.accountingStatus,
    accountingNote: clampStr(updates.accountingNote, FIELD_LIMITS.notesMax),
    partnerTaxStatus: updates.partnerTaxStatus,
    riskFlags: updates.riskFlags.slice(0, FIELD_LIMITS.riskFlagsMax).map((f) => clampStr(f, 40)),
  };
  if (isDesktopLocalMode()) {
    await localApiFetch(`/api/local/invoices/${encodeURIComponent(invoiceId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ patch }),
    });
    return;
  }

  const path = `invoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateInvoiceDetailEnrichment(
  invoiceId: string,
  updates: {
    subtotal: number;
    vatAmount: number;
    totalAmount: number;
    discountAmount: number;
    feeAmount: number;
    fees: Array<{ name: string; amount: number }>;
    items: Invoice['items'];
    riskFlags: string[];
    cqtCode: string;
    providerTaxCode?: string;
    providerName?: string;
    providerLookupUrl?: string;
    providerSecretCode?: string;
  }
): Promise<void> {
  const safeLookupUrl = clampStr(updates.providerLookupUrl || '', FIELD_LIMITS.providerLookupUrlMax);
  const patch: Record<string, unknown> = {
    subtotal: roundMoney2(updates.subtotal),
    vatAmount: roundMoney2(updates.vatAmount),
    totalAmount: roundMoney2(updates.totalAmount),
    discountAmount: roundMoney2(updates.discountAmount),
    feeAmount: roundMoney2(updates.feeAmount),
    fees: updates.fees.slice(0, FIELD_LIMITS.feesMax).map((f) => ({
      name: clampStr(f.name || 'Phí, lệ phí khác', 150),
      amount: roundMoney2(f.amount),
    })),
    items: updates.items.slice(0, FIELD_LIMITS.itemsMax).map((it, idx) => ({
      stt: Number(it.stt) || idx + 1,
      name: clampStr(it.name || 'Hàng hóa dịch vụ', 200),
      unit: clampStr(it.unit || '', 30),
      quantity: Number.isFinite(it.quantity) ? it.quantity : 0,
      unitPrice: Number.isFinite(it.unitPrice) ? it.unitPrice : 0,
      vatRate: clampStr(it.vatRate || 'KCT', 15),
      amount: roundMoney2(it.amount),
      vatAmount: roundMoney2(it.vatAmount),
    })),
    riskFlags: updates.riskFlags.slice(0, FIELD_LIMITS.riskFlagsMax).map((f) => clampStr(f, 40)),
    cqtCode: clampStr(updates.cqtCode, FIELD_LIMITS.cqtCodeMax),
  };

  if (updates.providerTaxCode !== undefined) {
    patch.providerTaxCode = clampStr(updates.providerTaxCode, FIELD_LIMITS.providerTaxCodeMax);
  }
  if (updates.providerName !== undefined) {
    patch.providerName = clampStr(updates.providerName, FIELD_LIMITS.providerNameMax);
  }
  if (updates.providerLookupUrl !== undefined) {
    patch.providerLookupUrl = PATTERNS.providerLookupUrl.test(safeLookupUrl) ? safeLookupUrl : '';
  }
  if (updates.providerSecretCode !== undefined) {
    patch.providerSecretCode = clampStr(
      updates.providerSecretCode,
      FIELD_LIMITS.providerSecretCodeMax
    );
  }

  if (isDesktopLocalMode()) {
    await localApiFetch(`/api/local/invoices/${encodeURIComponent(invoiceId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ patch }),
    });
    return;
  }

  const path = `invoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateInvoiceProviderInfo(
  invoiceId: string,
  updates: {
    providerTaxCode: string;
    providerName: string;
    providerLookupUrl: string;
    providerSecretCode: string;
  }
): Promise<void> {
  const safeUrl = clampStr(updates.providerLookupUrl, FIELD_LIMITS.providerLookupUrlMax);
  if (safeUrl && !PATTERNS.providerLookupUrl.test(safeUrl)) {
    throw new Error('Link tra cứu phải bắt đầu bằng https:// hoặc http://.');
  }
  const patch = {
    providerTaxCode: clampStr(updates.providerTaxCode, FIELD_LIMITS.providerTaxCodeMax),
    providerName: clampStr(updates.providerName, FIELD_LIMITS.providerNameMax),
    providerLookupUrl: safeUrl,
    providerSecretCode: clampStr(updates.providerSecretCode, FIELD_LIMITS.providerSecretCodeMax),
  };

  if (isDesktopLocalMode()) {
    await localApiFetch(`/api/local/invoices/${encodeURIComponent(invoiceId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ patch }),
    });
    return;
  }

  const path = `invoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function batchUpdateAccountingStatus(
  invoices: Invoice[],
  newStatus: AccountingStatus
): Promise<void> {
  if (invoices.length === 0) return;
  if (isDesktopLocalMode()) {
    const items = invoices.slice(0, 500).map((inv) => ({
      id: inv.id,
      patch: {
        accountingStatus: newStatus,
        accountingNote: inv.accountingNote,
        partnerTaxStatus: inv.partnerTaxStatus,
        riskFlags: inv.riskFlags,
      },
    }));
    await localApiFetch('/api/local/invoices/batch-patch', {
      method: 'POST',
      body: JSON.stringify({ items }),
    });
    return;
  }

  const batch = writeBatch(db);
  invoices.slice(0, 100).forEach((inv) => {
    batch.update(doc(db, 'invoices', inv.id), {
      accountingStatus: newStatus,
      accountingNote: inv.accountingNote,
      partnerTaxStatus: inv.partnerTaxStatus,
      riskFlags: inv.riskFlags,
      updatedAt: serverTimestamp(),
    });
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'invoices');
  }
}

export async function deleteInvoice(invoiceId: string): Promise<void> {
  if (isDesktopLocalMode()) {
    await localApiFetch('/api/local/invoices/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ ids: [invoiceId] }),
    });
    return;
  }

  const path = `invoices/${invoiceId}`;
  try {
    await deleteDoc(doc(db, 'invoices', invoiceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchDeleteInvoices(invoiceIds: string[]): Promise<number> {
  if (invoiceIds.length === 0) return 0;
  if (isDesktopLocalMode()) {
    const res = await localApiFetch<{ deleted: number }>('/api/local/invoices/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ ids: invoiceIds }),
    });
    return res.deleted;
  }

  const CHUNK_SIZE = 150;
  let deleted = 0;

  for (let i = 0; i < invoiceIds.length; i += CHUNK_SIZE) {
    const chunk = invoiceIds.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((id) => {
      batch.delete(doc(db, 'invoices', id));
    });
    try {
      await batch.commit();
      deleted += chunk.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'invoices');
    }
  }
  return deleted;
}

async function deleteCollectionDocsByOwner(
  collectionName: 'invoices' | 'syncLogs',
  uid: string,
  companyId?: string
): Promise<number> {
  const PAGE_SIZE = 300;
  const BATCH_SIZE = 150;
  let totalDeleted = 0;
  let useOwnerFallback = false;
  let fallbackCursor: QueryDocumentSnapshot<DocumentData> | null = null;

  // Paginated drain loop until zero matching documents remain
  for (let round = 0; round < 50; round += 1) {
    let docsToDelete: QueryDocumentSnapshot<DocumentData>[] = [];
    let scannedCount = 0;

    if (!useOwnerFallback) {
      try {
        const q: Query<DocumentData> = companyId
          ? query(
              collection(db, collectionName),
              where('ownerId', '==', uid),
              where('companyId', '==', companyId),
              limit(PAGE_SIZE)
            )
          : query(collection(db, collectionName), where('ownerId', '==', uid), limit(PAGE_SIZE));
        const snap: QuerySnapshot<DocumentData> = await getDocs(q);
        docsToDelete = snap.docs;
        scannedCount = snap.docs.length;
      } catch (error) {
        const msg = error instanceof Error ? error.message.toLowerCase() : '';
        if (companyId && (msg.includes('failed-precondition') || msg.includes('index'))) {
          useOwnerFallback = true;
        } else {
          handleFirestoreError(error, OperationType.DELETE, collectionName);
        }
      }
    }

    if (useOwnerFallback && companyId) {
      try {
        const fallbackQuery: Query<DocumentData> = fallbackCursor
          ? query(
              collection(db, collectionName),
              where('ownerId', '==', uid),
              startAfter(fallbackCursor),
              limit(500)
            )
          : query(collection(db, collectionName), where('ownerId', '==', uid), limit(500));
        const fallbackSnap: QuerySnapshot<DocumentData> = await getDocs(fallbackQuery);
        scannedCount = fallbackSnap.docs.length;
        if (scannedCount > 0) {
          fallbackCursor = fallbackSnap.docs[scannedCount - 1];
        }
        docsToDelete = fallbackSnap.docs.filter((d) => d.data().companyId === companyId);
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, collectionName);
      }
    }

    if (docsToDelete.length > 0) {
      for (let i = 0; i < docsToDelete.length; i += BATCH_SIZE) {
        const chunk = docsToDelete.slice(i, i + BATCH_SIZE);
        const batch = writeBatch(db);
        chunk.forEach((d) => batch.delete(d.ref));
        try {
          await batch.commit();
          totalDeleted += chunk.length;
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, collectionName);
        }
      }
    }

    if (useOwnerFallback) {
      if (scannedCount < 500) break;
    } else if (scannedCount < PAGE_SIZE) {
      break;
    }
  }

  return totalDeleted;
}

/**
 * Deletes all synced invoices and sync audit logs for either a specific company or all companies
 * owned by the signed-in user, resetting lastSyncAt while keeping company records intact.
 */
export async function clearSyncedData(
  uid: string,
  companies: Company[],
  companyId?: string
): Promise<{ invoicesDeleted: number; logsDeleted: number }> {
  if (isDesktopLocalMode()) {
    const res = await localApiFetch<{ invoicesDeleted: number; logsDeleted: number }>(
      '/api/local/clear-synced',
      {
        method: 'POST',
        body: JSON.stringify({ companyId: companyId || '' }),
      }
    );
    emitLocalDataChange('all');
    return res;
  }

  const invoicesDeleted = await deleteCollectionDocsByOwner('invoices', uid, companyId);
  const logsDeleted = await deleteCollectionDocsByOwner('syncLogs', uid, companyId);

  const targets = companyId ? companies.filter((c) => c.id === companyId) : companies;
  for (const co of targets) {
    try {
      await touchCompanySyncStatus(co.id, 'not_configured', '');
    } catch {
      // Non-blocking status reset
    }
  }

  return { invoicesDeleted, logsDeleted };
}

// ==================== SYNC LOG MUTATIONS ====================

export type SyncLogInput = Omit<SyncLog, 'id' | 'ownerId' | 'createdAt'>;

export async function createSyncLog(uid: string, input: SyncLogInput): Promise<string> {
  const id = sanitizeId(`log_${input.companyId}_${Date.now().toString(36)}`);
  const baseData = {
    ownerId: uid,
    companyId: sanitizeId(input.companyId || 'ALL'),
    companyName: clampStr(input.companyName, FIELD_LIMITS.nameMax),
    companyTaxCode: clampStr(input.companyTaxCode, FIELD_LIMITS.partnerTaxCodeMax),
    syncType: input.syncType,
    direction: input.direction,
    dateFrom: clampStr(input.dateFrom, 15),
    dateTo: clampStr(input.dateTo, 15),
    status: input.status,
    totalFetched: Math.max(0, Math.round(input.totalFetched)),
    newCount: Math.max(0, Math.round(input.newCount)),
    updatedCount: Math.max(0, Math.round(input.updatedCount)),
    riskCount: Math.max(0, Math.round(input.riskCount)),
    message: clampStr(input.message, FIELD_LIMITS.messageMax),
  };

  if (isDesktopLocalMode()) {
    await localApiFetch('/api/local/sync-logs', {
      method: 'POST',
      body: JSON.stringify({ id, data: baseData }),
    });
    emitLocalDataChange('syncLogs');
    return id;
  }

  const path = `syncLogs/${id}`;
  try {
    await setDoc(doc(db, 'syncLogs', id), {
      ...baseData,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ==================== DESKTOP RELEASE ANNOUNCEMENTS ====================

export type DesktopReleaseInput = Omit<
  DesktopRelease,
  'id' | 'updatedBy' | 'publishedAt' | 'createdAt' | 'updatedAt'
>;

function sortDesktopReleases(list: DesktopRelease[]): DesktopRelease[] {
  return [...list].sort((a, b) => {
    const semCmp = compareSemver(b.version, a.version);
    if (semCmp !== 0) return semCmp;
    const ta = b.publishedAt?.toMillis?.() ?? b.updatedAt?.toMillis?.() ?? 0;
    const tb = a.publishedAt?.toMillis?.() ?? a.updatedAt?.toMillis?.() ?? 0;
    return ta - tb;
  });
}

function buildSafeDesktopReleasePayload(uid: string, input: DesktopReleaseInput) {
  const version = clampStr(input.version.replace(/^v/i, ''), FIELD_LIMITS.releaseVersionMax);
  if (!PATTERNS.releaseVersion.test(version)) {
    throw new Error('Số phiên bản phải đúng định dạng (ví dụ: 1.0.1 hoặc 1.2.0).');
  }
  const title = clampStr(input.title, FIELD_LIMITS.releaseTitleMax);
  if (title.length < 2) {
    throw new Error('Tiêu đề thông báo cần tối thiểu 2 ký tự.');
  }
  const releaseNotes = clampStr(input.releaseNotes, FIELD_LIMITS.releaseNotesMax);
  if (!releaseNotes) {
    throw new Error('Vui lòng liệt kê ít nhất một tính năng mới hoặc nội dung thay đổi.');
  }
  const downloadUrl = clampStr(input.downloadUrl, FIELD_LIMITS.releaseUrlMax);
  if (!PATTERNS.releaseDownloadUrl.test(downloadUrl) || downloadUrl.length < 10) {
    throw new Error('Đường dẫn tải bộ cài .exe phải bắt đầu bằng https://');
  }
  const sha256 = clampStr(input.sha256, FIELD_LIMITS.releaseSha256Max).toLowerCase();
  if (!PATTERNS.releaseSha256.test(sha256)) {
    throw new Error('Mã SHA-256 phải gồm đúng 64 ký tự hex (hoặc để trống).');
  }

  return {
    version,
    title,
    releaseNotes,
    downloadUrl,
    sha256,
    mandatory: Boolean(input.mandatory),
    active: Boolean(input.active),
    updatedBy: uid,
    publishedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export function subscribeActiveDesktopReleases(
  onData: (releases: DesktopRelease[]) => void,
  onErr?: (err: Error) => void
): Unsubscribe {
  const path = 'desktopReleases';
  const q = query(collection(db, path), where('active', '==', true), limit(5));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = sortDesktopReleases(
        snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DesktopRelease, 'id'>),
        }))
      );
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onErr?.(e as Error);
      }
    }
  );
}

export async function fetchLatestActiveDesktopRelease(): Promise<DesktopRelease | null> {
  const path = 'desktopReleases';
  try {
    const q = query(collection(db, path), where('active', '==', true), limit(5));
    const snapshot = await getDocs(q);
    const list = sortDesktopReleases(
      snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<DesktopRelease, 'id'>),
      }))
    );
    return list[0] || null;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeAllDesktopReleases(
  onData: (releases: DesktopRelease[]) => void,
  onErr: (err: Error) => void
): Unsubscribe {
  const path = 'desktopReleases';
  const q = query(collection(db, path), limit(25));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = sortDesktopReleases(
        snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DesktopRelease, 'id'>),
        }))
      );
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onErr(e as Error);
      }
    }
  );
}

export async function createDesktopRelease(
  uid: string,
  input: DesktopReleaseInput,
  customId?: string
): Promise<string> {
  const payload = buildSafeDesktopReleasePayload(uid, input);
  const id = sanitizeId(
    customId || `rel_${payload.version.replace(/\./g, '_')}_${Date.now().toString(36)}`
  );
  const path = `desktopReleases/${id}`;
  try {
    await setDoc(doc(db, 'desktopReleases', id), {
      ...payload,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateDesktopRelease(
  uid: string,
  releaseId: string,
  input: DesktopReleaseInput
): Promise<void> {
  const safeId = sanitizeId(releaseId);
  const path = `desktopReleases/${safeId}`;
  const payload = buildSafeDesktopReleasePayload(uid, input);
  try {
    await updateDoc(doc(db, 'desktopReleases', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleDesktopReleaseActive(
  uid: string,
  releaseId: string,
  active: boolean
): Promise<void> {
  const safeId = sanitizeId(releaseId);
  const path = `desktopReleases/${safeId}`;
  try {
    await updateDoc(doc(db, 'desktopReleases', safeId), {
      active: Boolean(active),
      publishedAt: serverTimestamp(),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDesktopRelease(releaseId: string): Promise<void> {
  const safeId = sanitizeId(releaseId);
  const path = `desktopReleases/${safeId}`;
  try {
    await deleteDoc(doc(db, 'desktopReleases', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
