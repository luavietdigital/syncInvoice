import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { getDesktopBridge, type UpdateProgressEvent } from '../desktopMode';
import type { DesktopRelease } from '../types';

interface DesktopUpdateModalProps {
  open: boolean;
  release: DesktopRelease | null;
  currentVersion: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseFeatureLines(notes: string): string[] {
  return (notes || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•+\u2022]+\s*/, '').trim())
    .filter(Boolean);
}

export function DesktopUpdateModal({
  open,
  release,
  currentVersion,
  onClose,
  onNotify,
}: DesktopUpdateModalProps) {
  const bridge = getDesktopBridge();
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setInstalling(false);
      setProgress(null);
      setErrorMsg(null);
      return;
    }
    setErrorMsg(null);
    setProgress(null);
    const unsub = bridge?.onUpdateProgress?.((ev) => {
      setProgress(ev);
      if (ev.status === 'cancelled') {
        setInstalling(false);
      } else if (ev.status === 'error' && ev.error) {
        setErrorMsg(ev.error);
        setInstalling(false);
      }
    });
    return () => {
      unsub?.();
    };
  }, [open, bridge]);

  const featureLines = useMemo(
    () => (release ? parseFeatureLines(release.releaseNotes) : []),
    [release]
  );

  if (!open || !release) return null;

  async function handleStartUpdate() {
    if (!release || !bridge?.downloadAndInstallUpdate) return;
    setErrorMsg(null);
    setInstalling(true);
    setProgress({
      status: 'downloading',
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
    });
    try {
      const res = await bridge.downloadAndInstallUpdate({
        version: release.version,
        downloadUrl: release.downloadUrl,
        sha256: release.sha256 || '',
      });
      if (!res.ok) {
        setErrorMsg(
          res.error || 'Không thể tải hoặc khởi chạy bộ cài đặt mới.'
        );
        setInstalling(false);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Đã xảy ra lỗi khi tải bản cập nhật.'
      );
      setInstalling(false);
    }
  }

  async function handleDismissOrCancel() {
    if (installing && bridge?.cancelUpdateDownload) {
      await bridge.cancelUpdateDownload();
      setInstalling(false);
      onNotify('Đã hủy tải bản cập nhật.');
      return;
    }
    onClose();
  }

  const statusLabel =
    progress?.status === 'verifying'
      ? 'Đang kiểm tra chữ ký & mã toàn vẹn tệp cài đặt...'
      : progress?.status === 'launching'
      ? 'Đang mở trình cài đặt phiên bản mới...'
      : 'Đang tải bộ cài đặt từ GitHub Releases...';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50/60">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
              <Sparkles className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-slate-900">
                  Đã có bản cập nhật mới — v{release.version}
                </h3>
                {release.mandatory && (
                  <span className="px-2 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                    Khuyên cập nhật ngay
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Phiên bản đang cài:{' '}
                <span className="font-mono font-semibold text-slate-800">
                  v{currentVersion}
                </span>{' '}
                → Phiên bản mới:{' '}
                <span className="font-mono font-semibold text-[#0F766E]">
                  v{release.version}
                </span>
              </p>
            </div>
          </div>

          {!installing && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg shrink-0"
              aria-label="Đóng thông báo cập nhật"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          <div>
            <div className="text-xs font-semibold text-slate-900">
              {release.title}
            </div>
            <div className="text-[11px] font-medium text-slate-500 mt-2 mb-1.5">
              Điểm mới trong phiên bản này:
            </div>
            <ul className="space-y-1.5 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700">
              {featureLines.map((line, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#0F766E] shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-3 bg-teal-50/60 border border-teal-200/80 rounded-lg flex items-start gap-2.5 text-xs text-teal-900">
            <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
            <span>
              Toàn bộ dữ liệu công ty, hóa đơn và thư mục{' '}
              <span className="font-mono">data\HoSo_HoaDon</span> trên máy của
              bạn được giữ nguyên hoàn toàn khi nâng cấp phiên bản.
            </span>
          </div>

          {installing && progress && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-800 flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F766E]" />
                  {statusLabel}
                </span>
                <span className="font-mono tabular-nums font-semibold text-[#0F766E]">
                  {progress.percent}%
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0F766E] transition-all duration-150"
                  style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                />
              </div>
              {progress.totalBytes > 0 && (
                <div className="text-[11px] font-mono tabular-nums text-slate-500 text-right">
                  {formatMb(progress.downloadedBytes)} / {formatMb(progress.totalBytes)}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {release.downloadUrl.startsWith('https://') && (
                <div>
                  <a
                    href={release.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-medium text-[#0F766E] hover:underline"
                  >
                    Tải bộ cài trực tiếp trên trình duyệt
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/60 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleDismissOrCancel()}
            className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap"
          >
            {installing ? 'Hủy tải xuống' : 'Để sau'}
          </button>

          {bridge?.downloadAndInstallUpdate ? (
            <button
              type="button"
              onClick={() => void handleStartUpdate()}
              disabled={installing}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {installing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {installing ? 'Đang cập nhật...' : 'Đồng ý cập nhật ngay'}
            </button>
          ) : (
            <a
              href={release.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Tải bộ cài mới
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
