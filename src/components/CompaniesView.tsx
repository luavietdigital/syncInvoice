import React, { useMemo, useState } from 'react';
import {
  Building2,
  Edit3,
  FolderOpen,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { deleteCompany } from '../firebase';
import { PROVIDER_LABELS, type Company, type Invoice } from '../types';
import { formatTimestampVN } from '../utils/formatters';

interface CompaniesViewProps {
  companies: Company[];
  invoices: Invoice[];
  loading: boolean;
  onAddCompany: () => void;
  onEditCompany: (company: Company) => void;
  onOpenCompanyWorkspace: (companyId: string) => void;
  onSyncCompany: (companyId: string) => void;
  onNotify: (msg: string) => void;
}

export function CompaniesView({
  companies,
  invoices,
  loading,
  onAddCompany,
  onEditCompany,
  onOpenCompanyWorkspace,
  onSyncCompany,
  onNotify,
}: CompaniesViewProps) {
  const [search, setSearch] = useState('');
  const [periodFilter, setPeriodFilter] = useState<'all' | 'monthly' | 'quarterly'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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

  async function handleConfirmDelete(company: Company) {
    try {
      await deleteCompany(company.id);
      setConfirmDeleteId(null);
      onNotify(`Đã xóa doanh nghiệp ${company.shortName} (${company.taxCode}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa doanh nghiệp.');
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
                        {confirmDeleteId === co.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleConfirmDelete(co)}
                              className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 hover:bg-red-700 rounded"
                            >
                              Xác nhận xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200 rounded"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onOpenCompanyWorkspace(co.id)}
                              title="Mở danh sách hóa đơn"
                              className="p-1.5 text-slate-600 hover:text-[#0F766E] hover:bg-slate-100 rounded-md transition-colors"
                            >
                              <FolderOpen className="w-4 h-4" />
                            </button>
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
                              onClick={() => setConfirmDeleteId(co.id)}
                              title="Xóa doanh nghiệp"
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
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
    </div>
  );
}
