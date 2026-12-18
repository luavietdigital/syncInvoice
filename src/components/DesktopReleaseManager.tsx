import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  Rocket,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  createDesktopRelease,
  deleteDesktopRelease,
  toggleDesktopReleaseActive,
  updateDesktopRelease,
  type DesktopReleaseInput,
} from '../firebase';
import { FIELD_LIMITS, PATTERNS, type DesktopRelease } from '../types';

interface DesktopReleaseManagerProps {
  uid: string;
  releases: DesktopRelease[];
  loading: boolean;
  onNotify: (msg: string) => void;
}

const GITHUB_RELEASE_BASE =
  'https://github.com/luavietdigital/syncInvoice/releases/download';

function buildGithubExeUrl(version: string): string {
  const clean = version.trim().replace(/^v/i, '');
  if (!clean) return '';
  return `${GITHUB_RELEASE_BASE}/v${clean}/SyncInvoice-Setup-${clean}.exe`;
}

const EMPTY_FORM: DesktopReleaseInput = {
  version: '',
  title: '',
  releaseNotes: '',
  downloadUrl: '',
  sha256: '',
  mandatory: false,
  active: true,
};

function parseNotesPreview(notes: string): string[] {
  return (notes || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•+\u2022]+\s*/, '').trim())
    .filter(Boolean);
}

export function DesktopReleaseManager({
  uid,
  releases,
  loading,
  onNotify,
}: DesktopReleaseManagerProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<DesktopReleaseInput>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const latestActive = useMemo(
    () => releases.find((r) => r.active) || null,
    [releases]
  );

  const previewLines = useMemo(
    () => parseNotesPreview(form.releaseNotes),
    [form.releaseNotes]
  );

  function suggestNextVersion(): string {
    const latest = releases[0]?.version || '1.0.0';
    const parts = latest.split('.').map((n) => Number.parseInt(n, 10) || 0);
    if (parts.length === 3) {
      return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
    }
    return '1.0.1';
  }

  function openCreateModal() {
    const nextVer = suggestNextVersion();
    setEditingId(null);
    setForm({
      version: nextVer,
      title: `SyncInvoice v${nextVer} — Nâng cấp tính năng & tối ưu hiệu năng`,
      releaseNotes:
        '- Bổ sung tính năng mới và tối ưu tốc độ đồng bộ hóa đơn\n- Cải thiện độ ổn định khi lưu hồ sơ hóa đơn theo thư mục công ty',
      downloadUrl: buildGithubExeUrl(nextVer),
      sha256: '',
      mandatory: false,
      active: true,
    });
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(release: DesktopRelease) {
    setEditingId(release.id);
    setForm({
      version: release.version,
      title: release.title,
      releaseNotes: release.releaseNotes,
      downloadUrl: release.downloadUrl,
      sha256: release.sha256 || '',
      mandatory: release.mandatory,
      active: release.active,
    });
    setFormError(null);
    setModalOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const version = form.version.trim().replace(/^v/i, '');
    const title = form.title.trim();
    const releaseNotes = form.releaseNotes.trim();
    const downloadUrl = form.downloadUrl.trim();
    const sha256 = form.sha256.trim().toLowerCase();

    if (!PATTERNS.releaseVersion.test(version)) {
      setFormError('Số phiên bản phải đúng định dạng X.Y.Z (ví dụ: 1.0.1 hoặc 1.2.0).');
      return;
    }
    if (title.length < 2) {
      setFormError('Vui lòng nhập tiêu đề bản cập nhật (tối thiểu 2 ký tự).');
      return;
    }
    if (!releaseNotes) {
      setFormError('Vui lòng liệt kê các tính năng mới hoặc nội dung điều chỉnh.');
      return;
    }
    if (!PATTERNS.releaseDownloadUrl.test(downloadUrl)) {
      setFormError('Đường dẫn tải bộ cài phải bắt đầu bằng https://');
      return;
    }
    if (
      !downloadUrl
        .toLowerCase()
        .startsWith('https://github.com/luavietdigital/syncinvoice/releases/')
    ) {
      setFormError(
        'Đường dẫn tải tự động phải nằm trong https://github.com/luavietdigital/syncInvoice/releases/ để bảo mật máy kế toán.'
      );
      return;
    }
    if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) {
      setFormError('Mã SHA-256 không hợp lệ (cần đúng 64 ký tự hex hoặc để trống).');
      return;
    }

    setSaving(true);
    try {
      const payload: DesktopReleaseInput = {
        version,
        title,
        releaseNotes,
        downloadUrl,
        sha256,
        mandatory: form.mandatory,
        active: form.active,
      };
      if (editingId) {
        await updateDesktopRelease(uid, editingId, payload);
        onNotify(`Đã cập nhật thông báo phiên bản v${version}.`);
      } else {
        await createDesktopRelease(uid, payload);
        onNotify(
          form.active
            ? `Đã phát thông báo cập nhật v${version} tới toàn bộ máy tính đang cài SyncInvoice.`
            : `Đã lưu bản nháp v${version}.`
        );
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Không thể lưu thông báo cập nhật.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(release: DesktopRelease) {
    setBusyId(release.id);
    try {
      await toggleDesktopReleaseActive(uid, release.id, !release.active);
      onNotify(
        !release.active
          ? `Đã bật phát thông báo cập nhật v${release.version}.`
          : `Đã tạm dừng thông báo cập nhật v${release.version}.`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Không thể thay đổi trạng thái phát hành.'
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(release: DesktopRelease) {
    setBusyId(release.id);
    try {
      await deleteDesktopRelease(release.id);
      setConfirmDeleteId(null);
      onNotify(`Đã xóa bản ghi phát hành v${release.version}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa bản ghi.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI & Quick Guide */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-4">
          <div className="text-xs text-slate-500">Phiên bản đang phát thông báo</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-[#0F766E] mt-1">
            {latestActive ? `v${latestActive.version}` : 'Chưa phát'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Tổng số phiên bản đã đăng</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {releases.length}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Kho tải bộ cài (.exe)</div>
          <a
            href="https://github.com/luavietdigital/syncInvoice/releases"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 hover:text-[#0F766E] mt-1"
          >
            GitHub Releases (Public)
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* How Release & Notify Works Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Rocket className="w-4 h-4 text-[#0F766E]" />
            <span>Quy trình 2 bước gửi bản cập nhật đến máy tính kế toán</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            <strong>Bước 1:</strong> Nâng số phiên bản trong <span className="font-mono">package.json</span> và chạy GitHub Action (tự động tạo Release kèm file <span className="font-mono">.exe</span> và <span className="font-mono">.sha256</span>).{' '}
            <strong>Bước 2:</strong> Bấm <strong>Thông báo phiên bản mới</strong> tại đây để liệt kê tính năng mới — mọi máy tính đang cài bản cũ sẽ hiện hộp thoại mời cập nhật tự động.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Thông báo phiên bản mới
        </button>
      </div>

      {/* Releases History Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Lịch sử thông báo cập nhật Desktop ({releases.length})
          </h3>
          <span className="text-xs text-slate-500">
            Tự động đẩy theo thời gian thực qua Firebase
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2].map((n) => (
              <div key={n} className="h-14 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : releases.length === 0 ? (
          <div className="py-12 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-slate-900">
              Chưa có thông báo cập nhật nào được phát hành
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Khi hoàn thiện phiên bản mới (ví dụ v1.0.1), hãy tạo thông báo tại đây để phần mềm cài đặt trên máy tính người dùng tự động hiển thị danh sách tính năng mới và tải cài đặt.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Tạo thông báo đầu tiên
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Phiên bản</th>
                  <th className="py-2.5 px-4 font-semibold">Nội dung tính năng mới &amp; Liên kết bộ cài</th>
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Trạng thái phát</th>
                  <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {releases.map((rel) => {
                  const isBusy = busyId === rel.id;
                  const notes = parseNotesPreview(rel.releaseNotes);
                  return (
                    <tr key={rel.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-mono font-bold text-sm text-slate-900">
                          v{rel.version}
                        </div>
                        {rel.mandatory && (
                          <span className="inline-block mt-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                            Khuyên cập nhật
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 max-w-xl">
                        <div className="font-semibold text-slate-900">{rel.title}</div>
                        <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-600">
                          {notes.slice(0, 4).map((line, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <span className="text-[#0F766E] font-bold">•</span>
                              <span>{line}</span>
                            </li>
                          ))}
                          {notes.length > 4 && (
                            <li className="text-slate-400 italic">
                              +{notes.length - 4} mục khác...
                            </li>
                          )}
                        </ul>
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px]">
                          <a
                            href={rel.downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0F766E] hover:underline font-mono truncate max-w-[360px]"
                          >
                            <Download className="w-3 h-3 shrink-0" />
                            <span className="truncate">{rel.downloadUrl}</span>
                          </a>
                          {rel.sha256 ? (
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(rel.sha256).catch(() => {});
                                onNotify('Đã sao chép mã SHA-256.');
                              }}
                              className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 font-mono"
                              title="Sao chép SHA-256"
                            >
                              <ShieldCheck className="w-3 h-3 text-[#0F766E]" />
                              SHA-256: {rel.sha256.slice(0, 10)}...
                              <Copy className="w-3 h-3" />
                            </button>
                          ) : (
                            <span className="text-slate-400">Chưa gắn SHA-256</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(rel)}
                          disabled={isBusy}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap disabled:opacity-50 ${
                            rel.active
                              ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                              : 'text-slate-600 bg-slate-50 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {rel.active ? 'Đang phát thông báo' : 'Đang tạm tắt'}
                        </button>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {confirmDeleteId === rel.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDelete(rel)}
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
                              onClick={() => openEditModal(rel)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(rel.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md transition-colors"
                              aria-label="Xóa thông báo phiên bản"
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

      {/* Create / Edit Release Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#0F766E]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingId
                    ? 'Chỉnh sửa thông báo cập nhật Desktop'
                    : 'Phát hành thông báo cập nhật mới cho máy tính'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !saving && setModalOpen(false)}
                disabled={saving}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Số phiên bản mới <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.releaseVersionMax}
                    value={form.version}
                    onChange={(e) => {
                      const nextV = e.target.value;
                      setForm((prev) => ({ ...prev, version: nextV }));
                    }}
                    placeholder="1.0.1"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Tiêu đề thông báo <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.releaseTitleMax}
                    value={form.title}
                    onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="SyncInvoice v1.0.1 — Bổ sung tính năng tải PDF & sắp xếp hồ sơ"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                  />
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-medium text-slate-700">
                    Đường dẫn tải bộ cài Windows (.exe) từ GitHub Releases{' '}
                    <span className="text-red-600">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const generated = buildGithubExeUrl(form.version || '1.0.1');
                      if (generated) {
                        setForm((prev) => ({ ...prev, downloadUrl: generated }));
                      }
                    }}
                    className="text-[11px] font-medium text-[#0F766E] hover:underline"
                  >
                    Điền nhanh theo phiên bản v{form.version || '1.0.1'}
                  </button>
                </div>
                <input
                  type="url"
                  required
                  maxLength={FIELD_LIMITS.releaseUrlMax}
                  value={form.downloadUrl}
                  onChange={(e) => setForm((prev) => ({ ...prev, downloadUrl: e.target.value }))}
                  placeholder="https://github.com/luavietdigital/syncInvoice/releases/download/v1.0.1/SyncInvoice-Setup-1.0.1.exe"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Định dạng chuẩn khi chạy GitHub Action:{' '}
                  <span className="font-mono">
                    https://github.com/luavietdigital/syncInvoice/releases/download/v&lt;PhiênBản&gt;/SyncInvoice-Setup-&lt;PhiênBản&gt;.exe
                  </span>
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Mã kiểm tra SHA-256 (tùy chọn — khuyên dán từ tệp .sha256 trên GitHub Release)
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.releaseSha256Max}
                  value={form.sha256}
                  onChange={(e) => setForm((prev) => ({ ...prev, sha256: e.target.value }))}
                  placeholder="64 ký tự hex (để trống nếu chưa gắn mã kiểm tra)"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-medium text-slate-700">
                    Danh sách tính năng mới &amp; thay đổi (mỗi dòng 1 ý){' '}
                    <span className="text-red-600">*</span>
                  </label>
                </div>
                <textarea
                  rows={4}
                  required
                  maxLength={FIELD_LIMITS.releaseNotesMax}
                  value={form.releaseNotes}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, releaseNotes: e.target.value }))
                  }
                  placeholder="- Tự động lưu thư mục data ngay tại thư mục cài đặt&#10;- Bổ sung tải bản thể hiện hóa đơn từ MISA, Viettel, VNPT&#10;- Sắp xếp hóa đơn khoa học theo từng công ty"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
              </div>

              {/* Live Desktop Prompt Preview */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="text-[11px] font-semibold text-slate-500">
                  Xem trước hiển thị trên máy tính người dùng:
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-900">
                      Đã có bản cập nhật mới — v{form.version || '1.0.1'}
                    </span>
                    {form.mandatory && (
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                        Khuyên cập nhật ngay
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-medium text-slate-800">
                    {form.title || 'Tiêu đề bản cập nhật'}
                  </div>
                  <ul className="space-y-1 text-[11px] text-slate-600">
                    {previewLines.length > 0 ? (
                      previewLines.map((line, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <CheckCircle2 className="w-3 h-3 text-[#0F766E] shrink-0 mt-0.5" />
                          <span>{line}</span>
                        </li>
                      ))
                    ) : (
                      <li className="text-slate-400 italic">Chưa nhập nội dung tính năng mới...</li>
                    )}
                  </ul>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, active: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[#0F766E] rounded"
                  />
                  <span>
                    Bật phát thông báo ngay tới các máy tính đang cài SyncInvoice phiên bản cũ hơn
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.mandatory}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, mandatory: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[#0F766E] rounded"
                  />
                  <span>Đánh dấu là bản cập nhật khuyên cài đặt ngay (có sửa lỗi quan trọng)</span>
                </label>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => !saving && setModalOpen(false)}
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Rocket className="w-3.5 h-3.5" />
                  )}
                  {editingId ? 'Lưu chỉnh sửa' : 'Phát thông báo cập nhật'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
