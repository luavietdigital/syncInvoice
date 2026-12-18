import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Building2,
  Edit3,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { deleteCompany } from '../firebase';
import { PROVIDER_LABELS, type Company, type Invoice } from '../types';
import { formatNumberVN, formatTimestampVN } from '../utils/formatters';

interface CompaniesViewProps {
  uid: string;
  companies: Company[];
  invoices: Invoice[];
  loading: boolean;
  onAddCompany: () => void;
  onEditCompany: (company: Company) => void;
  onOpenCompanyWorkspace: (companyId: string) => void;
  onOpenCompanyArchive?: (companyId: string) => void;
  onSyncCompany: (companyId: string) => void;
  onCompanyDeleted: (companyId: string, deletedSyncedData: boolean) => void;
  onNotify: (msg: string) => void;
}

export function CompaniesView({
  uid,
  companies,
  invoices,
  loading,
  onAddCompany,
  onEditCompany,
  onOpenCompanyWorkspace,
  onOpenCompanyArchive,
  onSyncCompany,
  onCompanyDeleted,
  onNotify,
}: CompaniesViewProps) {
  const [search, setSearch] = useState('');
  const [periodFilter, setPeriodFilter] = useState<'all' | 'monthly' | 'quarterly'>('all');
  const [deleteTarget, setDeleteTarget] = useState<Company | null>(null);
  const [deleteSyncedData, setDeleteSyncedData] = useState(true);
  const [deleting, setDeleting] = useState(false);

  const invoiceStatsByCompany = useMemo(() => {
    const map = new Map<string, { purchase: number; sales: number; risks: number }>();
    for (const inv of invoices) {
      const curr = map.get(inv.companyId) || { purchase: 0, sales: 0, risks: 0 };
      if (inv.direction === 'purchase') curr.purchase += 1;
      else curr.sales += 1;
      if (inv.riskFlags.length > 0) curr.risks += 1;
      map.set(inv.companyId, curr);
    }
    return map;
  }, [invoices]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return companies.filter((c) => {
      if (periodFilter !== 'all' && c.filingPeriod !== periodFilter) return false;
      if (!q) return true;
      return (
        c.taxCode.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.shortName.toLowerCase().includes(q) ||
        c.assignedStaff.toLowerCase().includes(q)
      );
    });
  }, [companies, search, periodFilter]);

  const deleteTargetStats = useMemo(() => {
    if (!deleteTarget) return { purchase: 0, sales: 0, risks: 0, total: 0 };
    const stats = invoiceStatsByCompany.get(deleteTarget.id) || {
      purchase: 0,
      sales: 0,
      risks: 0,
    };
    return { ...stats, total: stats.purchase + stats.sales };
  }, [deleteTarget, invoiceStatsByCompany]);

  function openDeleteModal(company: Company) {
    setDeleteTarget(company);
    setDeleteSyncedData(true);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    const company = deleteTarget;
    setDeleting(true);
    try {
      const result = await deleteCompany(company.id, {
        uid,
        deleteSyncedData,
      });
      onCompanyDeleted(company.id, deleteSyncedData);
      setDeleteTarget(null);
      if (deleteSyncedData) {
        const detailParts: string[] = [];
        if (result.invoicesDeleted > 0) {
          detailParts.push(`${formatNumberVN(result.invoicesDeleted)} hóa đơn`);
        }
        if (result.logsDeleted > 0) {
          detailParts.push(`${formatNumberVN(result.logsDeleted)} nhật ký đồng bộ`);
        }
        onNotify(
          detailParts.length > 0
            ? `Đã xóa doanh nghiệp ${company.shortName} (${company.taxCode}) cùng ${detailParts.join(' và ')}.`
            : `Đã xóa doanh nghiệp ${company.shortName} (${company.taxCode}) và toàn bộ dữ liệu đồng bộ liên quan.`
        );
      } else {
        onNotify(
          `Đã xóa doanh nghiệp ${company.shortName} (${company.taxCode}) khỏi danh sách (dữ liệu hóa đơn đã đồng bộ vẫn được giữ lại).`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa doanh nghiệp.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm theo MST, tên công ty hoặc kế toán phụ trách..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['all', 'Tất cả'],
                ['monthly', 'Kê khai Tháng'],
                ['quarterly', 'Kê khai Quý'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setPeriodFilter(val)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  periodFilter === val
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onAddCompany}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Thêm doanh nghiệp
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <Building2 className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900">
              Chưa có doanh nghiệp khách hàng nào
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Thêm doanh nghiệp bằng Mã số thuế (hỗ trợ tự động tra cứu tên &amp; địa chỉ) để bắt đầu đồng bộ hóa đơn mua vào và bán ra.
            </p>
            <button
              type="button"
              onClick={onAddCompany}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg"
            >
              <Plus className="w-4 h-4" />
              Thêm doanh nghiệp đầu tiên
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">Mã số thuế</th>
                  <th className="py-3 px-4 font-semibold">Tên doanh nghiệp</th>
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">Nguồn đồng bộ</th>
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">Kỳ / Phụ trách</th>
                  <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">
                    HĐ Vào / Ra
                  </th>
                  <th className="py-3 px-4 font-semibold whitespace-nowrap">Trạng thái kết nối</th>
                  <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((co) => {
                  const stats = invoiceStatsByCompany.get(co.id) || {
                    purchase: 0,
                    sales: 0,
                    risks: 0,
                  };
                  return (
                    <tr key={co.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {co.taxCode}
                      </td>
                      <td className="py-3 px-4 max-w-[300px]">
                        <div className="font-medium text-slate-900 truncate">{co.name}</div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {co.taxOffice || co.address || 'Chưa cập nhật địa chỉ'}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-700">
                        <div>{PROVIDER_LABELS[co.providerType]}</div>
                        <div className="text-[11px] text-slate-500">
                          {co.gdtPasswordCipher ? (
                            <span className="text-emerald-700 font-medium">
                              Đã lưu MK cổng thuế
                            </span>
                          ) : co.autoSyncEnabled ? (
                            'Đồng bộ hàng loạt: Bật'
                          ) : (
                            'Đồng bộ thủ công'
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-slate-900">
                          {co.filingPeriod === 'monthly' ? 'Theo Tháng' : 'Theo Quý'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {co.assignedStaff || 'Chưa phân công'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono whitespace-nowrap">
                        <div className="text-slate-900">
                          {stats.purchase} <span className="text-slate-400">/</span> {stats.sales}
                        </div>
                        {stats.risks > 0 && (
                          <div className="text-[11px] text-red-600 font-sans">
                            {stats.risks} cảnh báo
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div
                          className={`font-medium ${
                            co.connectionStatus === 'connected'
                              ? 'text-emerald-700'
                              : co.connectionStatus === 'token_expired'
                              ? 'text-amber-700'
                              : co.connectionStatus === 'error'
                              ? 'text-red-600'
                              : 'text-slate-500'
                          }`}
                        >
                          {co.connectionStatus === 'connected'
                            ? 'Sẵn sàng đồng bộ'
                            : co.connectionStatus === 'token_expired'
                            ? 'Hết hạn Token'
                            : co.connectionStatus === 'error'
                            ? 'Lỗi kết nối'
                            : 'Chưa cấu hình'}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {formatTimestampVN(co.lastSyncAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenCompanyWorkspace(co.id)}
                            title="Mở danh sách hóa đơn"
                            className="p-1.5 text-slate-600 hover:text-[#0F766E] hover:bg-slate-100 rounded-md transition-colors"
                          >
                            <FolderOpen className="w-4 h-4" />
                          </button>
                          {onOpenCompanyArchive && (
                            <button
                              type="button"
                              onClick={() => onOpenCompanyArchive(co.id)}
                              title="Kho tệp hóa đơn (MST - Tên công ty)"
                              className="p-1.5 text-slate-600 hover:text-[#0F766E] hover:bg-slate-100 rounded-md transition-colors"
                            >
                              <Archive className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onSyncCompany(co.id)}
                            title="Đồng bộ hóa đơn"
                            className="p-1.5 text-slate-600 hover:text-[#0F766E] hover:bg-slate-100 rounded-md transition-colors"
                          >
                            <RefreshCw className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditCompany(co)}
                            title="Chỉnh sửa thông tin"
                            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openDeleteModal(co)}
                            title="Xóa doanh nghiệp"
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Delete Company Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-company-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-red-50 text-red-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="delete-company-modal-title"
                  className="text-sm font-semibold text-slate-900"
                >
                  Xóa doanh nghiệp khỏi danh sách
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Bạn đang xóa{' '}
                  <span className="font-semibold text-slate-900">{deleteTarget.name}</span>{' '}
                  (<span className="font-mono">{deleteTarget.taxCode}</span>).
                </p>
                {deleteTargetStats.total > 0 && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 mt-2">
                    Công ty này hiện có{' '}
                    <span className="font-semibold">
                      {formatNumberVN(deleteTargetStats.total)} hóa đơn
                    </span>{' '}
                    đã đồng bộ ({formatNumberVN(deleteTargetStats.purchase)} mua vào ·{' '}
                    {formatNumberVN(deleteTargetStats.sales)} bán ra). Bạn có muốn xóa luôn dữ
                    liệu đồng bộ này không?
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <label
                className={`flex items-start gap-2.5 p-3 border rounded-lg cursor-pointer transition-colors ${
                  deleteSyncedData
                    ? 'border-red-300 bg-red-50/40'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="deleteCompanyScope"
                  checked={deleteSyncedData}
                  onChange={() => setDeleteSyncedData(true)}
                  disabled={deleting}
                  className="mt-0.5 accent-red-600"
                />
                <div className="text-xs">
                  <div className="font-medium text-slate-900">
                    Xóa doanh nghiệp và xóa luôn toàn bộ dữ liệu đã đồng bộ
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    Xóa hồ sơ công ty kèm toàn bộ hóa đơn mua vào, bán ra và lịch sử đồng bộ của
                    doanh nghiệp này (không thể hoàn tác).
                  </div>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 p-3 border rounded-lg cursor-pointer transition-colors ${
                  !deleteSyncedData
                    ? 'border-slate-400 bg-slate-50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="deleteCompanyScope"
                  checked={!deleteSyncedData}
                  onChange={() => setDeleteSyncedData(false)}
                  disabled={deleting}
                  className="mt-0.5 accent-[#0F766E]"
                />
                <div className="text-xs">
                  <div className="font-medium text-slate-900">
                    Chỉ xóa doanh nghiệp, giữ lại dữ liệu đã đồng bộ
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    Xóa công ty khỏi danh mục quản lý nhưng vẫn lưu giữ các hóa đơn và lịch sử
                    đồng bộ hiện có để tra cứu hoặc xuất bảng kê.
                  </div>
                </div>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-60"
              >
                {deleting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                {deleting
                  ? 'Đang xóa...'
                  : deleteSyncedData
                  ? 'Xóa công ty & dữ liệu'
                  : 'Chỉ xóa công ty'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
