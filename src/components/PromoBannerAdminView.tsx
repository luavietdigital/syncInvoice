import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Rocket,
  Sparkles,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import {
  createPromoBanner,
  deletePromoBanner,
  deletePromoBannerAsset,
  extractPromoAssetId,
  getCachedPromoImageSrc,
  resolvePromoImageUrl,
  seedDefaultPromoBanners,
  togglePromoBannerActive,
  updatePromoBanner,
  uploadPromoBannerAsset,
  type PromoBannerInput,
} from '../firebase';
import {
  DEFAULT_PROMO_BANNERS,
  FIELD_LIMITS,
  PATTERNS,
  PROMO_SERVICE_LABELS,
  type DesktopRelease,
  type PromoBanner,
  type PromoDisplayMode,
  type PromoServiceCategory,
} from '../types';
import { DesktopReleaseManager } from './DesktopReleaseManager';
import { PromoBannerBar } from './PromoBannerBar';

interface PromoBannerAdminViewProps {
  uid: string;
  banners: PromoBanner[];
  loading: boolean;
  desktopReleases?: DesktopRelease[];
  releasesLoading?: boolean;
  onNotify: (msg: string) => void;
}

type ImageSourceTab = 'upload' | 'url';

interface UploadedImageMeta {
  fileName: string;
  width: number;
  height: number;
  sizeBytes: number;
}

const SERVICE_CATEGORIES: PromoServiceCategory[] = [
  'digital_signature',
  'e_invoice',
  'company_formation',
  'business_change',
  'suspension_dissolution',
  'general',
];

const EMPTY_FORM: PromoBannerInput = {
  serviceCategory: 'digital_signature',
  displayMode: 'text_strip',
  title: '',
  subtitle: '',
  ctaLabel: 'Nhắn Zalo tư vấn',
  linkUrl: 'https://zalo.me/0337339577',
  imageUrl: '',
  active: true,
  sortOrder: 1,
};

function formatFileSizeKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function PromoBannerAdminView({
  uid,
  banners,
  loading,
  desktopReleases = [],
  releasesLoading = false,
  onNotify,
}: PromoBannerAdminViewProps) {
  const [adminTab, setAdminTab] = useState<'banners' | 'releases'>('banners');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [initialEditingImageUrl, setInitialEditingImageUrl] = useState('');
  const [form, setForm] = useState<PromoBannerInput>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewImgError, setPreviewImgError] = useState(false);

  const [imageSourceTab, setImageSourceTab] = useState<ImageSourceTab>('upload');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [uploadedMeta, setUploadedMeta] = useState<UploadedImageMeta | null>(null);
  const [resolvedPreviewSrc, setResolvedPreviewSrc] = useState('');
  const [sessionUploadedRefs, setSessionUploadedRefs] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stats = useMemo(() => {
    const activeCount = banners.filter((b) => b.active).length;
    const imageCount = banners.filter((b) => b.displayMode === 'image_banner').length;
    return {
      total: banners.length,
      active: activeCount,
      paused: banners.length - activeCount,
      imageMode: imageCount,
    };
  }, [banners]);

  useEffect(() => {
    const trimmed = form.imageUrl.trim();
    if (!modalOpen || form.displayMode !== 'image_banner' || !trimmed) {
      setResolvedPreviewSrc('');
      return;
    }

    const immediate = getCachedPromoImageSrc(trimmed);
    if (immediate) {
      setResolvedPreviewSrc(immediate);
      return;
    }

    if (!trimmed.startsWith('asset://')) {
      setResolvedPreviewSrc(trimmed);
      return;
    }

    let cancelled = false;
    setResolvedPreviewSrc('');
    void resolvePromoImageUrl(trimmed).then((src) => {
      if (cancelled) return;
      if (src) {
        setResolvedPreviewSrc(src);
        setPreviewImgError(false);
      } else {
        setPreviewImgError(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [modalOpen, form.displayMode, form.imageUrl]);

  function openCreateModal() {
    setEditingId(null);
    setInitialEditingImageUrl('');
    setForm({
      ...EMPTY_FORM,
      sortOrder: banners.length + 1,
    });
    setImageSourceTab('upload');
    setUploadedMeta(null);
    setSessionUploadedRefs([]);
    setFormError(null);
    setPreviewImgError(false);
    setModalOpen(true);
  }

  function openEditModal(banner: PromoBanner) {
    setEditingId(banner.id);
    setInitialEditingImageUrl(banner.imageUrl || '');
    setForm({
      serviceCategory: banner.serviceCategory,
      displayMode: banner.displayMode,
      title: banner.title,
      subtitle: banner.subtitle,
      ctaLabel: banner.ctaLabel,
      linkUrl: banner.linkUrl,
      imageUrl: banner.imageUrl,
      active: banner.active,
      sortOrder: banner.sortOrder,
    });
    const isExternalUrl =
      Boolean(banner.imageUrl.trim()) && !extractPromoAssetId(banner.imageUrl);
    setImageSourceTab(isExternalUrl ? 'url' : 'upload');
    setUploadedMeta(null);
    setSessionUploadedRefs([]);
    setFormError(null);
    setPreviewImgError(false);
    setModalOpen(true);
  }

  function closeModalWithoutSaving() {
    if (uploadingImage || saving) return;
    const refsToCleanup = sessionUploadedRefs;
    setModalOpen(false);
    setSessionUploadedRefs([]);
    setUploadedMeta(null);
    if (refsToCleanup.length > 0) {
      refsToCleanup.forEach((ref) => {
        void deletePromoBannerAsset(ref);
      });
    }
  }

  async function processSelectedImageFile(file: File) {
    setFormError(null);
    setPreviewImgError(false);
    setUploadingImage(true);
    try {
      const uploaded = await uploadPromoBannerAsset(uid, file);
      setForm((prev) => ({
        ...prev,
        displayMode: 'image_banner',
        imageUrl: uploaded.assetRef,
      }));
      setResolvedPreviewSrc(uploaded.dataUrl);
      setUploadedMeta({
        fileName: uploaded.fileName,
        width: uploaded.width,
        height: uploaded.height,
        sizeBytes: uploaded.sizeBytes,
      });
      setSessionUploadedRefs((prev) => [...prev, uploaded.assetRef]);
      setImageSourceTab('upload');
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Không thể tải ảnh banner lên. Vui lòng thử lại với tệp PNG, JPG hoặc WEBP.'
      );
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    void processSelectedImageFile(file);
  }

  function handleDropFile(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDraggingFile(false);
    if (uploadingImage) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    void processSelectedImageFile(file);
  }

  function handleClearUploadedImage() {
    setForm((prev) => ({ ...prev, imageUrl: '' }));
    setUploadedMeta(null);
    setResolvedPreviewSrc('');
    setPreviewImgError(false);
  }

  async function handleSeedDefaults() {
    setSeeding(true);
    try {
      const count = await seedDefaultPromoBanners(uid, DEFAULT_PROMO_BANNERS);
      onNotify(`Đã khởi tạo ${count} mẫu dịch vụ Lửa Việt lên hệ thống. Bạn có thể chỉnh sửa tiêu đề, link hoặc ảnh bất cứ lúc nào.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể khởi tạo danh sách banner mặc định.');
    } finally {
      setSeeding(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (uploadingImage) {
      setFormError('Ảnh banner đang được tải lên, vui lòng đợi hoàn tất.');
      return;
    }

    const title = form.title.trim();
    const linkUrl = form.linkUrl.trim();
    const imageUrl = form.imageUrl.trim();

    if (title.length < 2) {
      setFormError('Vui lòng nhập tiêu đề quảng cáo (tối thiểu 2 ký tự).');
      return;
    }
    if (linkUrl && !PATTERNS.promoLinkUrl.test(linkUrl)) {
      setFormError('Link liên kết phải bắt đầu bằng https://, http:// hoặc tel: (ví dụ https://zalo.me/0337339577).');
      return;
    }
    if (form.displayMode === 'image_banner' && !imageUrl) {
      setFormError('Chế độ Ảnh banner cần tải ảnh từ máy tính hoặc dán đường dẫn URL ảnh.');
      return;
    }
    if (imageUrl && !PATTERNS.promoImageUrl.test(imageUrl)) {
      setFormError('Đường dẫn ảnh không hợp lệ (hỗ trợ ảnh tải từ máy tính hoặc URL https://...).');
      return;
    }

    setSaving(true);
    try {
      const payload: PromoBannerInput = {
        ...form,
        title,
        subtitle: form.subtitle.trim(),
        ctaLabel: form.ctaLabel.trim() || 'Liên hệ tư vấn',
        linkUrl,
        imageUrl: form.displayMode === 'image_banner' ? imageUrl : '',
      };
      if (editingId) {
        await updatePromoBanner(uid, editingId, payload);
        onNotify('Đã cập nhật banner — nội dung mới sẽ đồng bộ ngay đến máy kế toán.');
      } else {
        await createPromoBanner(uid, payload);
        onNotify('Đã thêm banner quảng cáo mới.');
      }

      // Clean up any replaced or unused session-uploaded assets
      const keptRef = payload.imageUrl;
      const unusedSessionRefs = sessionUploadedRefs.filter((ref) => ref !== keptRef);
      unusedSessionRefs.forEach((ref) => {
        void deletePromoBannerAsset(ref);
      });
      if (
        editingId &&
        initialEditingImageUrl &&
        initialEditingImageUrl !== keptRef &&
        extractPromoAssetId(initialEditingImageUrl)
      ) {
        void deletePromoBannerAsset(initialEditingImageUrl);
      }

      setSessionUploadedRefs([]);
      setUploadedMeta(null);
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Không thể lưu banner.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(banner: PromoBanner) {
    setBusyId(banner.id);
    try {
      await togglePromoBannerActive(uid, banner.id, !banner.active);
      onNotify(
        !banner.active
          ? `Đã bật hiển thị banner "${banner.title.slice(0, 40)}".`
          : `Đã tạm ẩn banner "${banner.title.slice(0, 40)}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể đổi trạng thái banner.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(banner: PromoBanner) {
    setBusyId(banner.id);
    try {
      await deletePromoBanner(banner.id, banner.imageUrl);
      setConfirmDeleteId(null);
      onNotify('Đã xóa banner khỏi hệ thống.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa banner.');
    } finally {
      setBusyId(null);
    }
  }

  const hasUploadedAsset = Boolean(extractPromoAssetId(form.imageUrl));

  return (
    <div className="space-y-6">
      {/* Top Admin Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setAdminTab('banners')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              adminTab === 'banners'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Quản trị Banner dịch vụ ({banners.length})
          </button>
          <button
            type="button"
            onClick={() => setAdminTab('releases')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              adminTab === 'releases'
                ? 'bg-white text-[#0F766E] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            Phát hành cập nhật Desktop (.exe) ({desktopReleases.length})
          </button>
        </div>
        <span className="text-xs text-slate-500 px-2">
          Chỉ tài khoản quản trị (<span className="font-mono">kdcd.viettel.bdh@gmail.com</span>) mới truy cập được mục này
        </span>
      </div>

      {adminTab === 'releases' ? (
        <DesktopReleaseManager
          uid={uid}
          releases={desktopReleases}
          loading={releasesLoading}
          onNotify={onNotify}
        />
      ) : (
        <>
      {/* Top KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4">
          <div className="text-xs text-slate-500">Tổng số tin / banner</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {stats.total}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Đang phát tới máy kế toán</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#0F766E] mt-1">
            {stats.active}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Đang tạm ẩn</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-700 mt-1">
            {stats.paused}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Chế độ ảnh Banner</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {stats.imageMode}
          </div>
        </div>
      </div>

      {/* Live Preview Container */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Xem trước thanh Banner hiển thị ở cạnh dưới phần mềm
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Hiển thị trên Tổng quan, Danh sách công ty, Đồng bộ, Cảnh báo rủi ro, Bảng kê — tự động ẩn ở Hóa đơn mua vào và Hóa đơn bán ra để ưu tiên không gian bảng dữ liệu.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {banners.length === 0 && (
              <button
                type="button"
                onClick={() => void handleSeedDefaults()}
                disabled={seeding}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F766E] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {seeding ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                Nạp 5 dịch vụ Lửa Việt mặc định
              </button>
            )}
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm banner mới
            </button>
          </div>
        </div>

        <PromoBannerBar banners={banners} isPreview onNotify={onNotify} />

        {banners.length === 0 && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2">
            Hiện chưa có bản ghi nào trên Firebase — phần xem trước phía trên đang chạy 5 mẫu mặc định. Bấm{' '}
            <strong>Nạp 5 dịch vụ Lửa Việt mặc định</strong> để lưu lên Firebase rồi tự do chỉnh sửa nội dung, link liên kết hoặc ảnh banner.
          </p>
        )}
      </div>

      {/* Banners Management Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Danh sách tin quảng cáo &amp; liên kết ({banners.length})
          </h3>
          <span className="text-xs text-slate-500">
            Cập nhật trực tiếp trên Firebase · Tự đồng bộ về máy kế toán
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : banners.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-slate-900">
              Chưa có banner nào được lưu trong cơ sở dữ liệu
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Bạn có thể nạp nhanh bộ 5 dịch vụ (Chữ ký số, Hóa đơn điện tử, Đăng ký DN, Thay đổi thông tin DN, Tạm ngưng / Giải thể) hoặc tạo mới từng banner theo ý muốn.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleSeedDefaults()}
                disabled={seeding}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {seeding ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                Khởi tạo 5 dịch vụ mặc định
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Tạo banner thủ công
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-3 font-semibold w-14 text-center">STT</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Nhóm dịch vụ &amp; Kiểu</th>
                  <th className="py-2.5 px-3 font-semibold">Nội dung hiển thị &amp; Link liên kết</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Trạng thái</th>
                  <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {banners.map((banner) => {
                  const isBusy = busyId === banner.id;
                  const isUploadedImg = Boolean(extractPromoAssetId(banner.imageUrl));
                  return (
                    <tr key={banner.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3 text-center font-mono tabular-nums text-slate-600">
                        {banner.sortOrder}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-900">
                          {PROMO_SERVICE_LABELS[banner.serviceCategory] || 'Dịch vụ doanh nghiệp'}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                          {banner.displayMode === 'image_banner' ? (
                            <>
                              <ImageIcon className="w-3 h-3" />
                              <span>{isUploadedImg ? 'Ảnh tải từ máy' : 'Ảnh từ URL'}</span>
                            </>
                          ) : (
                            <>
                              <Type className="w-3 h-3" />
                              <span>Thanh tin chữ</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 max-w-md">
                        <div className="font-medium text-slate-900 line-clamp-1">
                          {banner.title}
                        </div>
                        {banner.subtitle && (
                          <div className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                            {banner.subtitle}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-slate-700">
                            Nút: {banner.ctaLabel}
                          </span>
                          <span aria-hidden="true">·</span>
                          {banner.linkUrl ? (
                            <a
                              href={banner.linkUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#0F766E] hover:underline inline-flex items-center gap-1 truncate max-w-[260px]"
                            >
                              <span className="truncate">{banner.linkUrl}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ) : (
                            <span>Mặc định sao chép Zalo</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(banner)}
                          disabled={isBusy}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap disabled:opacity-50 ${
                            banner.active
                              ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                              : 'text-slate-600 bg-slate-50 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {banner.active ? 'Đang hiển thị' : 'Đang tạm ẩn'}
                        </button>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        {confirmDeleteId === banner.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDelete(banner)}
                              disabled={isBusy}
                              className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md"
                            >
                              Xác nhận xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-xs text-slate-600 hover:bg-slate-100 rounded-md"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(banner)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(banner.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md transition-colors"
                              aria-label="Xóa banner"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Banner Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {editingId ? 'Chỉnh sửa nội dung Banner' : 'Thêm Banner quảng cáo mới'}
              </h3>
              <button
                type="button"
                onClick={closeModalWithoutSaving}
                disabled={uploadingImage || saving}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg disabled:opacity-50"
                aria-label="Đóng biểu mẫu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
              {formError && (
                <div className="px-3.5 py-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Nhóm dịch vụ
                  </label>
                  <select
                    value={form.serviceCategory}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        serviceCategory: e.target.value as PromoServiceCategory,
                      }))
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                  >
                    {SERVICE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {PROMO_SERVICE_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Kiểu hiển thị
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['text_strip', 'Thanh tin chữ'],
                        ['image_banner', 'Ảnh banner'],
                      ] as Array<[PromoDisplayMode, string]>
                    ).map(([modeVal, label]) => (
                      <button
                        key={modeVal}
                        type="button"
                        onClick={() => {
                          setForm((prev) => ({ ...prev, displayMode: modeVal }));
                          setPreviewImgError(false);
                        }}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          form.displayMode === modeVal
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Tiêu đề quảng cáo <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.promoTitleMax}
                  value={form.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="Ví dụ: Chữ ký số Doanh nghiệp — Ưu đãi gia hạn nhanh cho khách hàng kế toán"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Mô tả ngắn (hiển thị dưới tiêu đề &amp; trong bảng dịch vụ)
                </label>
                <textarea
                  rows={2}
                  maxLength={FIELD_LIMITS.promoSubtitleMax}
                  value={form.subtitle}
                  onChange={(e) => setForm((prev) => ({ ...prev, subtitle: e.target.value }))}
                  placeholder="Ví dụ: Hỗ trợ cài đặt tận nơi, chiết khấu riêng dành cho kế toán dịch vụ..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
              </div>

              {form.displayMode === 'image_banner' && (
                <div className="space-y-2.5 p-3.5 bg-slate-50/70 border border-slate-200 rounded-xl">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-800">
                      Ảnh Banner ngang (khuyên dùng tỉ lệ ngang ~ 970×70 px)
                    </label>
                    <div className="inline-flex p-0.5 bg-slate-200/70 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setImageSourceTab('upload')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                          imageSourceTab === 'upload'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Upload className="w-3 h-3" />
                        Tải từ máy tính
                      </button>
                      <button
                        type="button"
                        onClick={() => setImageSourceTab('url')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                          imageSourceTab === 'url'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Link2 className="w-3 h-3" />
                        Dán link ảnh
                      </button>
                    </div>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleFileInputChange}
                    className="hidden"
                  />

                  {imageSourceTab === 'upload' ? (
                    <div className="space-y-2.5">
                      {hasUploadedAsset && resolvedPreviewSrc && !uploadingImage ? (
                        <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
                          <img
                            src={resolvedPreviewSrc}
                            alt="Xem trước ảnh banner đã tải lên"
                            className="max-h-[72px] w-full object-contain mx-auto rounded"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-[11px] text-slate-500">
                            <span className="truncate">
                              {uploadedMeta
                                ? `${uploadedMeta.fileName} · ${uploadedMeta.width}×${uploadedMeta.height} px · ${formatFileSizeKb(uploadedMeta.sizeBytes)}`
                                : 'Ảnh banner đã lưu trên Firebase'}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="px-2 py-1 text-[11px] font-medium text-[#0F766E] bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors whitespace-nowrap"
                              >
                                Đổi ảnh khác
                              </button>
                              <button
                                type="button"
                                onClick={handleClearUploadedImage}
                                className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors whitespace-nowrap"
                              >
                                Xóa ảnh
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div
                          onClick={() => {
                            if (!uploadingImage) fileInputRef.current?.click();
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (!uploadingImage) setIsDraggingFile(true);
                          }}
                          onDragLeave={() => setIsDraggingFile(false)}
                          onDrop={handleDropFile}
                          className={`border border-dashed rounded-lg px-4 py-5 text-center transition-colors cursor-pointer ${
                            isDraggingFile
                              ? 'border-[#0F766E] bg-teal-50/70'
                              : 'border-slate-300 bg-white hover:border-[#0F766E] hover:bg-slate-50'
                          }`}
                        >
                          {uploadingImage ? (
                            <div className="flex flex-col items-center gap-2 py-1">
                              <Loader2 className="w-5 h-5 text-[#0F766E] animate-spin" />
                              <div className="text-xs font-medium text-slate-800">
                                Đang tối ưu kích thước &amp; tải ảnh banner lên...
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col items-center gap-1.5">
                              <div className="w-9 h-9 rounded-lg bg-teal-50 text-[#0F766E] flex items-center justify-center">
                                <Upload className="w-4 h-4" />
                              </div>
                              <div className="text-xs font-medium text-slate-800">
                                Nhấp để chọn ảnh từ máy tính hoặc kéo thả tệp vào đây
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Hỗ trợ PNG, JPG, WEBP (tối đa 10 MB) · Tự động nén nhẹ để tải nhanh trên máy kế toán
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <input
                        type="url"
                        maxLength={FIELD_LIMITS.promoUrlMax}
                        value={hasUploadedAsset ? '' : form.imageUrl}
                        onChange={(e) => {
                          setForm((prev) => ({ ...prev, imageUrl: e.target.value }));
                          setUploadedMeta(null);
                          setPreviewImgError(false);
                        }}
                        placeholder="https://luavietdigital.vn/banners/uu-dai-cks.png"
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                      />
                      {!hasUploadedAsset && form.imageUrl.trim() && (
                        <div className="p-2 bg-white border border-slate-200 rounded-lg">
                          {!previewImgError && resolvedPreviewSrc ? (
                            <img
                              src={resolvedPreviewSrc}
                              alt="Xem trước ảnh banner"
                              referrerPolicy="no-referrer"
                              onError={() => setPreviewImgError(true)}
                              className="max-h-[68px] w-full object-contain mx-auto"
                            />
                          ) : (
                            <div className="text-xs text-amber-800 py-2 text-center">
                              Không tải được ảnh từ đường dẫn trên — khi hiển thị phần mềm sẽ tự chuyển sang dạng thanh tin chữ gọn.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Chữ trên nút bấm (CTA)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.promoCtaLabelMax}
                    value={form.ctaLabel}
                    onChange={(e) => setForm((prev) => ({ ...prev, ctaLabel: e.target.value }))}
                    placeholder="Nhắn Zalo tư vấn"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Thứ tự ưu tiên (nhỏ hiện trước)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={form.sortOrder}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        sortOrder: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Đường dẫn liên kết khi kế toán nhấp vào (Zalo / Website / Báo giá)
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.promoUrlMax}
                  value={form.linkUrl}
                  onChange={(e) => setForm((prev) => ({ ...prev, linkUrl: e.target.value }))}
                  placeholder="https://zalo.me/0337339577 hoặc https://luavietdigital.vn/chu-ky-so"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm((prev) => ({ ...prev, active: e.target.checked }))}
                  className="w-4 h-4 accent-[#0F766E] rounded"
                />
                <span>Bật hiển thị ngay sau khi lưu</span>
              </label>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeModalWithoutSaving}
                  disabled={uploadingImage || saving}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingImage}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  {editingId ? 'Lưu cập nhật' : 'Tạo banner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
