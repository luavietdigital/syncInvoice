import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2, Lock, Search, X } from 'lucide-react';
import { auth, getApiAuthHeaders, sealCompanyGdtPassword, type CompanyInput } from '../firebase';
import { parseApiJson } from '../utils/apiResponse';
import {
  PATTERNS,
  PROVIDER_LABELS,
  sanitizeId,
  type Company,
  type ConnectionStatus,
  type FilingPeriod,
  type ProviderType,
} from '../types';

interface CompanyModalProps {
  open: boolean;
  editingCompany: Company | null;
  onClose: () => void;
  onSave: (data: CompanyInput, editingId?: string, preGeneratedId?: string) => Promise<void>;
}

export function CompanyModal({ open, editingCompany, onClose, onSave }: CompanyModalProps) {
  const [taxCode, setTaxCode] = useState('');
  const [name, setName] = useState('');
  const [shortName, setShortName] = useState('');
  const [address, setAddress] = useState('');
  const [taxOffice, setTaxOffice] = useState('');
  const [filingPeriod, setFilingPeriod] = useState<FilingPeriod>('quarterly');
  const [providerType, setProviderType] = useState<ProviderType>('gdt');
  const [gdtUsername, setGdtUsername] = useState('');
  const [gdtPassword, setGdtPassword] = useState('');
  const [showGdtPassword, setShowGdtPassword] = useState(false);
  const [clearSavedPassword, setClearSavedPassword] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('not_configured');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);
  const [assignedStaff, setAssignedStaff] = useState('');
  const [notes, setNotes] = useState('');

  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupFeedback, setLookupFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setLookupFeedback(null);
    setGdtPassword('');
    setShowGdtPassword(false);
    setClearSavedPassword(false);
    if (editingCompany) {
      setTaxCode(editingCompany.taxCode);
      setName(editingCompany.name);
      setShortName(editingCompany.shortName);
      setAddress(editingCompany.address);
      setTaxOffice(editingCompany.taxOffice);
      setFilingPeriod(editingCompany.filingPeriod);
      setProviderType(editingCompany.providerType);
      setGdtUsername(editingCompany.gdtUsername);
      setConnectionStatus(editingCompany.connectionStatus);
      setAutoSyncEnabled(editingCompany.autoSyncEnabled);
      setAssignedStaff(editingCompany.assignedStaff);
      setNotes(editingCompany.notes);
    } else {
      setTaxCode('');
      setName('');
      setShortName('');
      setAddress('');
      setTaxOffice('');
      setFilingPeriod('quarterly');
      setProviderType('gdt');
      setGdtUsername('');
      setConnectionStatus('connected');
      setAutoSyncEnabled(true);
      setAssignedStaff(auth.currentUser?.displayName || '');
      setNotes('');
    }
  }, [open, editingCompany]);

  if (!open) return null;

  async function handleLookupTaxCode() {
    const cleaned = taxCode.trim();
    if (!PATTERNS.taxCode.test(cleaned)) {
      setLookupFeedback('Nhập mã số thuế hợp lệ (10 số hoặc 10-3 số, ví dụ 4100542483).');
      return;
    }
    setLookupLoading(true);
    setLookupFeedback(null);
    try {
      const authHeaders = await getApiAuthHeaders();
      const res = await fetch('/api/taxpayer/lookup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({ taxCode: cleaned }),
      });
      const json = await parseApiJson<{
        found?: boolean;
        name?: string;
        shortName?: string;
        address?: string;
      }>(res, 'Không thể tra cứu tự động MST lúc này');
      if (!res.ok || !json.found) {
        setLookupFeedback(json.error || 'Không tìm thấy doanh nghiệp với MST này.');
        return;
      }
      if (json.name) setName(json.name);
      if (json.shortName) setShortName(json.shortName);
      if (json.address) setAddress(json.address);
      if (!gdtUsername) setGdtUsername(cleaned);
      setLookupFeedback('Đã điền tự động thông tin chính thức từ CSDL doanh nghiệp.');
    } catch (err) {
      setLookupFeedback(
        err instanceof Error ? err.message : 'Không thể tra cứu tự động lúc này. Vui lòng nhập thủ công.'
      );
    } finally {
      setLookupLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanedMst = taxCode.trim();
    if (!PATTERNS.taxCode.test(cleanedMst)) {
      setError('Mã số thuế phải gồm 10 chữ số (hoặc 10 số kèm -3 số chi nhánh).');
      return;
    }
    if (name.trim().length < 2) {
      setError('Vui lòng nhập tên đầy đủ của doanh nghiệp.');
      return;
    }

    setSaving(true);
    try {
      const targetCompanyId =
        editingCompany?.id || sanitizeId(`co_${cleanedMst}_${Date.now().toString(36)}`);

      let nextPasswordCipher: string | undefined = undefined;
      if (gdtPassword.length > 0) {
        nextPasswordCipher = await sealCompanyGdtPassword(targetCompanyId, gdtPassword);
      } else if (editingCompany && clearSavedPassword) {
        nextPasswordCipher = '';
      }

      const payload: CompanyInput = {
        taxCode: cleanedMst,
        name: name.trim(),
        shortName: shortName.trim() || name.trim().slice(0, 40),
        address: address.trim(),
        taxOffice: taxOffice.trim(),
        filingPeriod,
        providerType,
        gdtUsername: gdtUsername.trim() || cleanedMst,
        connectionStatus,
        autoSyncEnabled,
        assignedStaff: assignedStaff.trim(),
        lastSyncAt: editingCompany?.lastSyncAt || '',
        notes: notes.trim(),
      };
      if (nextPasswordCipher !== undefined) {
        payload.gdtPasswordCipher = nextPasswordCipher;
      }

      await onSave(payload, editingCompany?.id, editingCompany ? undefined : targetCompanyId);
      setGdtPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu thông tin công ty.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {editingCompany ? 'Chỉnh sửa doanh nghiệp khách hàng' : 'Thêm doanh nghiệp quản lý mới'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Nhập MST để tra cứu tự động tên &amp; địa chỉ doanh nghiệp từ CSDL quốc gia
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg transition-colors"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="px-4 py-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Mã số thuế (MST) *
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={taxCode}
                onChange={(e) => setTaxCode(e.target.value)}
                placeholder="Ví dụ: 4100542483 hoặc 0312345678-001"
                maxLength={14}
                required
                className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
              <button
                type="button"
                onClick={handleLookupTaxCode}
                disabled={lookupLoading}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {lookupLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                Tra cứu MST
              </button>
            </div>
            {lookupFeedback && (
              <p className="text-xs text-slate-600 mt-1.5">{lookupFeedback}</p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Tên đầy đủ doanh nghiệp *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Công ty TNHH..."
                maxLength={250}
                required
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Tên viết tắt
              </label>
              <input
                type="text"
                value={shortName}
                onChange={(e) => setShortName(e.target.value)}
                placeholder="Minh Khang GL"
                maxLength={80}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Địa chỉ trụ sở
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Số nhà, đường, quận/huyện, tỉnh/thành"
                maxLength={300}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Cơ quan thuế quản lý
              </label>
              <input
                type="text"
                value={taxOffice}
                onChange={(e) => setTaxOffice(e.target.value)}
                placeholder="Cục Thuế / Chi cục Thuế khu vực..."
                maxLength={150}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nguồn đồng bộ chính
              </label>
              <select
                value={providerType}
                onChange={(e) => setProviderType(e.target.value as ProviderType)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              >
                {(Object.keys(PROVIDER_LABELS) as ProviderType[]).map((key) => (
                  <option key={key} value={key}>
                    {PROVIDER_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Kỳ kê khai thuế GTGT
              </label>
              <select
                value={filingPeriod}
                onChange={(e) => setFilingPeriod(e.target.value as FilingPeriod)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              >
                <option value="quarterly">Kê khai theo Quý</option>
                <option value="monthly">Kê khai theo Tháng</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Kế toán phụ trách
              </label>
              <input
                type="text"
                value={assignedStaff}
                onChange={(e) => setAssignedStaff(e.target.value)}
                placeholder="Họ tên kế toán viên"
                maxLength={100}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Tài khoản Cổng HĐĐT (thường là MST)
              </label>
              <input
                type="text"
                value={gdtUsername}
                onChange={(e) => setGdtUsername(e.target.value)}
                placeholder="Để trống sẽ mặc định theo MST"
                maxLength={60}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Mật khẩu Cổng HĐĐT (hoadondientu.gdt.gov.vn)
                </label>
                {editingCompany?.gdtPasswordCipher && !clearSavedPassword && !gdtPassword && (
                  <button
                    type="button"
                    onClick={() => setClearSavedPassword(true)}
                    className="text-[11px] font-medium text-red-600 hover:text-red-700 whitespace-nowrap"
                  >
                    Xóa mật khẩu đã lưu
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  type={showGdtPassword ? 'text' : 'password'}
                  value={gdtPassword}
                  onChange={(e) => {
                    setGdtPassword(e.target.value);
                    if (clearSavedPassword) setClearSavedPassword(false);
                  }}
                  placeholder={
                    editingCompany?.gdtPasswordCipher && !clearSavedPassword
                      ? 'Để trống để giữ mật khẩu đã lưu, hoặc nhập mới'
                      : 'Nhập mật khẩu cổng thuế (không bắt buộc)'
                  }
                  autoComplete="new-password"
                  maxLength={200}
                  className="w-full pl-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
                />
                <button
                  type="button"
                  onClick={() => setShowGdtPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label={showGdtPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                >
                  {showGdtPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {editingCompany?.gdtPasswordCipher && !clearSavedPassword && !gdtPassword ? (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-emerald-700">
                  <Lock className="w-3 h-3 shrink-0" />
                  Đã lưu mật khẩu cổng thuế (mã hóa AES-256). Khi đồng bộ chỉ cần nhập Captcha.
                </p>
              ) : clearSavedPassword && !gdtPassword ? (
                <p className="mt-1 text-[11px] text-amber-700">
                  Mật khẩu cổng thuế đã lưu sẽ bị xóa sau khi bấm Lưu thay đổi.
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Được mã hóa AES-256 trước khi lưu; ở bước đăng nhập cổng thuế bạn chỉ cần nhập Captcha.
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Trạng thái kết nối
              </label>
              <select
                value={connectionStatus}
                onChange={(e) => setConnectionStatus(e.target.value as ConnectionStatus)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
              >
                <option value="connected">Sẵn sàng đồng bộ</option>
                <option value="token_expired">Cần cấp lại Token GDT</option>
                <option value="not_configured">Chưa cấu hình cổng</option>
                <option value="error">Đang gặp lỗi kết nối</option>
              </select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoSyncEnabled}
                  onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#0F766E] rounded"
                />
                Đưa vào danh sách đồng bộ hàng loạt
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Ghi chú nghiệp vụ
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Lưu ý về thuế suất, đặc thù ngành nghề hoặc hồ sơ chứng từ..."
              maxLength={500}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {editingCompany ? 'Lưu thay đổi' : 'Thêm doanh nghiệp'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
