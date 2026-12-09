import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  downloadLocalBackupJson,
  fetchLocalDbStats,
  getDesktopBridge,
  restoreLocalBackupFromFile,
  type LocalDbStats,
} from '../desktopMode';

interface LocalDataModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onDataRestored: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function LocalDataModal({
  open,
  onClose,
  onNotify,
  onDataRestored,
}: LocalDataModalProps) {
  const [stats, setStats] = useState<LocalDbStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<'backup' | 'restore' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    void fetchLocalDbStats()
      .then((res) => setStats(res))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Không thể đọc thông tin kho dữ liệu.');
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const bridge = getDesktopBridge();

  async function handleOpenFolder() {
    if (!bridge?.openDataFolder) return;
    const ok = await bridge.openDataFolder();
    if (!ok) {
      onNotify('Không thể mở thư mục dữ liệu lúc này.');
    }
  }

  async function handleBackup() {
    setBusyAction('backup');
    setError(null);
    try {
      const fileName = await downloadLocalBackupJson();
      onNotify(`Đã xuất tệp sao lưu: ${fileName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất tệp sao lưu.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyAction('restore');
    setError(null);
    try {
      const res = await restoreLocalBackupFromFile(file);
      await onDataRestored();
      const refreshed = await fetchLocalDbStats();
      setStats(refreshed);
      onNotify(
        `Đã khôi phục ${res.companiesRestored} doanh nghiệp và ${res.invoicesRestored} hóa đơn từ tệp sao lưu.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể khôi phục tệp sao lưu.');
    } finally {
      setBusyAction(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Dữ liệu cục bộ trên máy tính
              </h3>
              <p className="text-[11px] text-slate-500">
                Lưu trữ 100% tại máy tính kế toán · Không tải dữ liệu hóa đơn lên máy chủ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="px-3.5 py-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          <div className="p-3.5 bg-teal-50/60 border border-teal-200/80 rounded-lg flex items-start gap-2.5 text-xs text-teal-900">
            <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
            <span>
              Toàn bộ danh sách công ty, hóa đơn mua vào/bán ra và mật khẩu cổng thuế (mã hóa AES-256 bằng khóa riêng của máy này) được lưu riêng trên ổ cứng máy tính của bạn.
            </span>
          </div>

          {loading ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
              Đang kiểm tra kho dữ liệu...
            </div>
          ) : stats ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Doanh nghiệp</div>
                  <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                    {stats.companyCount}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Hóa đơn đã lưu</div>
                  <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                    {stats.invoiceCount}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] text-slate-500">Dung lượng tệp</div>
                  <div className="text-base font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                    {formatBytes(stats.dbSizeBytes)}
                  </div>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                <div className="text-[11px] font-medium text-slate-600">
                  Thư mục lưu dữ liệu trên máy:
                </div>
                <div className="text-xs font-mono text-slate-800 break-all">
                  {stats.dataDir}
                </div>
              </div>
            </div>
          ) : null}

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleRestoreFile}
            className="hidden"
          />

          <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            {bridge?.openDataFolder && (
              <button
                type="button"
                onClick={() => void handleOpenFolder()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Mở thư mục
              </button>
            )}

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {busyAction === 'restore' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Khôi phục (.json)
              </button>

              <button
                type="button"
                onClick={() => void handleBackup()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {busyAction === 'backup' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                Sao lưu dữ liệu
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
