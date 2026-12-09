import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LayoutGrid,
  Phone,
  X,
} from 'lucide-react';
import {
  DEFAULT_PROMO_BANNERS,
  PROMO_SERVICE_LABELS,
  type PromoBanner,
} from '../types';
import { getCachedPromoImageSrc, resolvePromoImageUrl } from '../firebase';

interface PromoBannerBarProps {
  banners: PromoBanner[];
  isPreview?: boolean;
  onNotify?: (msg: string) => void;
}

function getSafeHref(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('tel:')
  ) {
    return trimmed;
  }
  return '';
}

export function PromoBannerBar({
  banners,
  isPreview = false,
  onNotify,
}: PromoBannerBarProps) {
  const effectiveBanners = useMemo<PromoBanner[]>(() => {
    const activeOnes = banners.filter((b) => b.active);
    if (activeOnes.length > 0) return activeOnes;
    return DEFAULT_PROMO_BANNERS.map((d, idx) => ({
      ...d,
      id: `default_${idx + 1}`,
      updatedBy: 'default',
    }));
  }, [banners]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [resolvedImages, setResolvedImages] = useState<Record<string, string>>({});
  const [directoryOpen, setDirectoryOpen] = useState(false);

  const safeIndex = currentIndex % Math.max(effectiveBanners.length, 1);
  const current = effectiveBanners[safeIndex] || effectiveBanners[0];
  const currentRawImageUrl = current?.imageUrl?.trim() || '';

  useEffect(() => {
    if (effectiveBanners.length <= 1 || paused) return;
    const timer = window.setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % effectiveBanners.length);
    }, 9000);
    return () => window.clearInterval(timer);
  }, [effectiveBanners.length, paused]);

  useEffect(() => {
    if (!current || current.displayMode !== 'image_banner' || !currentRawImageUrl) return;
    if (!currentRawImageUrl.startsWith('asset://')) return;
    const cached = getCachedPromoImageSrc(currentRawImageUrl);
    if (cached) {
      setResolvedImages((prev) =>
        prev[currentRawImageUrl] === cached
          ? prev
          : { ...prev, [currentRawImageUrl]: cached }
      );
      return;
    }

    let cancelled = false;
    void resolvePromoImageUrl(currentRawImageUrl).then((src) => {
      if (cancelled || !src) return;
      setResolvedImages((prev) => ({ ...prev, [currentRawImageUrl]: src }));
    });
    return () => {
      cancelled = true;
    };
  }, [current, currentRawImageUrl]);

  if (!current) return null;

  const safeHref = getSafeHref(current.linkUrl);
  const resolvedImgSrc =
    current.displayMode === 'image_banner' && currentRawImageUrl
      ? resolvedImages[currentRawImageUrl] || getCachedPromoImageSrc(currentRawImageUrl)
      : '';
  const showImageMode =
    current.displayMode === 'image_banner' &&
    Boolean(resolvedImgSrc) &&
    !failedImages[current.id];

  function handlePrev() {
    setCurrentIndex(
      (prev) => (prev - 1 + effectiveBanners.length) % effectiveBanners.length
    );
  }

  function handleNext() {
    setCurrentIndex((prev) => (prev + 1) % effectiveBanners.length);
  }

  function handleCopyZalo() {
    void navigator.clipboard?.writeText('0337339577').catch(() => {});
    onNotify?.('Đã sao chép số Zalo tư vấn dịch vụ: 0337.339.577');
  }

  return (
    <>
      <section
        aria-label="Thông tin dịch vụ hỗ trợ doanh nghiệp"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        className={
          isPreview
            ? 'bg-white border border-slate-200 rounded-xl overflow-hidden min-h-[76px] flex items-center'
            : 'bg-white border-t border-slate-200 shrink-0 lg:sticky lg:bottom-0 lg:z-20 lg:h-[76px] flex items-center'
        }
      >
        <div
          className={
            isPreview
              ? 'w-full px-4 py-2'
              : 'max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-2 lg:py-0'
          }
        >
          {showImageMode ? (
            <div className="flex flex-col sm:flex-row items-center gap-3">
              <div className="flex-1 min-w-0 w-full">
                {safeHref ? (
                  <a
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block rounded-lg overflow-hidden border border-slate-200 hover:border-[#0F766E] transition-colors bg-slate-50"
                    title={current.title}
                  >
                    <img
                      src={resolvedImgSrc}
                      alt={current.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedImages((prev) => ({ ...prev, [current.id]: true }))
                      }
                      className="w-full max-h-[56px] object-contain mx-auto"
                    />
                  </a>
                ) : (
                  <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
                    <img
                      src={resolvedImgSrc}
                      alt={current.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedImages((prev) => ({ ...prev, [current.id]: true }))
                      }
                      className="w-full max-h-[56px] object-contain mx-auto"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {effectiveBanners.length > 1 && (
                  <div className="flex items-center gap-1 mr-1">
                    <button
                      type="button"
                      onClick={handlePrev}
                      aria-label="Banner trước"
                      className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 min-w-[28px] text-center">
                      {safeIndex + 1}/{effectiveBanners.length}
                    </span>
                    <button
                      type="button"
                      onClick={handleNext}
                      aria-label="Banner tiếp theo"
                      className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setDirectoryOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <LayoutGrid className="w-3.5 h-3.5 text-slate-500" />
                  Dịch vụ DN
                </button>

                {safeHref && (
                  <a
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>{current.ctaLabel || 'Xem chi tiết'}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/assets/aistudio/luaviet_logo4_157f0a9a.jpeg"
                  alt="Dịch vụ Lửa Việt"
                  className="w-8 h-8 rounded-lg object-cover shrink-0 border border-slate-200"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 leading-tight">
                    <span className="font-semibold text-[#0F766E]">Dịch vụ Lửa Việt</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">
                      {PROMO_SERVICE_LABELS[current.serviceCategory] || 'Dịch vụ doanh nghiệp'}
                    </span>
                  </div>
                  <div className="text-xs sm:text-[13px] font-semibold text-slate-900 truncate mt-0.5">
                    {current.title}
                  </div>
                  {current.subtitle && (
                    <div className="hidden md:block text-[11px] text-slate-500 truncate">
                      {current.subtitle}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 shrink-0">
                {effectiveBanners.length > 1 && (
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={handlePrev}
                      aria-label="Tin trước"
                      className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 min-w-[28px] text-center">
                      {safeIndex + 1}/{effectiveBanners.length}
                    </span>
                    <button
                      type="button"
                      onClick={handleNext}
                      aria-label="Tin tiếp theo"
                      className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setDirectoryOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <LayoutGrid className="w-3.5 h-3.5 text-slate-500" />
                  Bảng dịch vụ
                </button>

                {safeHref ? (
                  <a
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>{current.ctaLabel || 'Liên hệ tư vấn'}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={handleCopyZalo}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Phone className="w-3 h-3" />
                    <span>{current.ctaLabel || 'Zalo: 0337.339.577'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Services Directory Modal (quick reference for accounting service providers) */}
      {directoryOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/assets/aistudio/luaviet_logo4_157f0a9a.jpeg"
                  alt="Dịch vụ Lửa Việt"
                  className="w-8 h-8 rounded-lg object-cover shrink-0 border border-slate-200"
                />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 truncate">
                    Dịch vụ hỗ trợ doanh nghiệp — Lửa Việt
                  </h2>
                  <p className="text-xs text-slate-500 truncate">
                    Hỗ trợ nhanh cho kế toán dịch vụ &amp; doanh nghiệp khách hàng · Zalo 0337.339.577
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDirectoryOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg transition-colors"
                aria-label="Đóng danh mục dịch vụ"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
              {effectiveBanners.map((item, idx) => {
                const href = getSafeHref(item.linkUrl);
                return (
                  <div
                    key={item.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-[11px] font-medium text-[#0F766E]">
                        {String(idx + 1).padStart(2, '0')}.{' '}
                        {PROMO_SERVICE_LABELS[item.serviceCategory] || 'Dịch vụ doanh nghiệp'}
                      </div>
                      <div className="text-sm font-semibold text-slate-900">{item.title}</div>
                      {item.subtitle && (
                        <p className="text-xs text-slate-600 leading-relaxed">{item.subtitle}</p>
                      )}
                    </div>
                    <div className="shrink-0">
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap"
                        >
                          <span>{item.ctaLabel || 'Liên hệ'}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={handleCopyZalo}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F766E] bg-white hover:bg-teal-50 border border-teal-200 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Phone className="w-3 h-3" />
                          <span>0337.339.577</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>Liên hệ trực tiếp để nhận chính sách chiết khấu dành riêng cho kế toán dịch vụ.</span>
              <button
                type="button"
                onClick={handleCopyZalo}
                className="font-mono font-semibold text-[#0F766E] hover:underline whitespace-nowrap"
              >
                Sao chép Zalo: 0337.339.577
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
