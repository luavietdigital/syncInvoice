import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Database,
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type { Company, Invoice } from '../types';
import {
  formatCompactVnd,
  formatNumberVN,
  formatTimestampVN,
  formatVnd,
} from '../utils/formatters';
import { exportInvoicesToExcel } from '../utils/invoiceParser';

interface OverviewViewProps {
  companies: Company[];
  invoices: Invoice[];
  selectedCompanyId: string;
  loading: boolean;
  seeding: boolean;
  onSeedDemoData: () => void;
  onAddCompany: () => void;
  onSelectCompanyAndOpenInvoices: (companyId: string) => void;
  onNavigate: (section: 'companies' | 'purchase' | 'sales' | 'sync_center' | 'risk_audit') => void;
}

export function OverviewView({
  companies,
  invoices,
  selectedCompanyId,
  loading,
  seeding,
  onSeedDemoData,
  onAddCompany,
  onSelectCompanyAndOpenInvoices,
  onNavigate,
}: OverviewViewProps) {
  const scopedInvoices = useMemo(
    () =>
      selectedCompanyId === 'ALL'
        ? invoices
        : invoices.filter((i) => i.companyId === selectedCompanyId),
    [invoices, selectedCompanyId]
  );

  const summary = useMemo(() => {
    let purchaseCount = 0;
    let purchaseVat = 0;
    let purchaseSubtotal = 0;
    let salesCount = 0;
    let salesVat = 0;
    let salesSubtotal = 0;
    let riskCount = 0;
    let unprocessedCount = 0;

    for (const inv of scopedInvoices) {
      const validForTax =
        inv.invoiceStatus !== 'cancelled' && inv.accountingStatus !== 'excluded';
      if (inv.direction === 'purchase') {
        purchaseCount += 1;
        if (validForTax) {
          purchaseVat += inv.vatAmount;
          purchaseSubtotal += inv.subtotal;
        }
      } else {
        salesCount += 1;
        if (validForTax) {
          salesVat += inv.vatAmount;
          salesSubtotal += inv.subtotal;
        }
      }
      if (inv.riskFlags.length > 0) riskCount += 1;
      if (inv.accountingStatus === 'unprocessed') unprocessedCount += 1;
    }

    return {
      purchaseCount,
      purchaseVat,
      purchaseSubtotal,
      salesCount,
      salesVat,
      salesSubtotal,
      netVat: salesVat - purchaseVat,
      riskCount,
      unprocessedCount,
    };
  }, [scopedInvoices]);

  const companyMatrix = useMemo(() => {
    return companies.map((co) => {
      const list = invoices.filter((i) => i.companyId === co.id);
      let inCount = 0;
      let outCount = 0;
      let inVat = 0;
      let outVat = 0;
      let risks = 0;
      let unbooked = 0;
      for (const inv of list) {
        const valid = inv.invoiceStatus !== 'cancelled' && inv.accountingStatus !== 'excluded';
        if (inv.direction === 'purchase') {
          inCount += 1;
          if (valid) inVat += inv.vatAmount;
        } else {
          outCount += 1;
          if (valid) outVat += inv.vatAmount;
        }
        if (inv.riskFlags.length > 0) risks += 1;
        if (inv.accountingStatus === 'unprocessed') unbooked += 1;
      }
      return {
        company: co,
        inCount,
        outCount,
        inVat,
        outVat,
        netVat: outVat - inVat,
        risks,
        unbooked,
      };
    });
  }, [companies, invoices]);

  if (!loading && companies.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 max-w-2xl mx-auto mt-6">
        <h2 className="text-lg font-semibold text-slate-900">
          Bắt đầu quản lý hóa đơn cho danh mục khách hàng của bạn
        </h2>
        <p className="text-sm text-slate-600 mt-2 leading-relaxed">
          Phần mềm giúp kế toán dịch vụ tập trung toàn bộ hóa đơn mua vào, bán ra, kiểm tra rủi ro MST nhà cung cấp và xuất bảng kê GTGT / mẫu nhập liệu MISA cho hàng chục doanh nghiệp trên một màn hình duy nhất.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onAddCompany}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Thêm doanh nghiệp đầu tiên
          </button>
          <button
            type="button"
            onClick={onSeedDemoData}
            disabled={seeding}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
          >
            {seeding ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Database className="w-4 h-4" />
            )}
            Tạo bộ dữ liệu mẫu (4 công ty &amp; 9 hóa đơn)
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 4-Column Executive KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Hóa đơn đầu vào (Mua vào)</div>
          <div className="text-2xl font-semibold font-mono text-slate-900 mt-1.5">
            {formatNumberVN(summary.purchaseCount)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Thuế GTGT khấu trừ:{' '}
            <span className="font-mono font-medium text-slate-800">
              {formatCompactVnd(summary.purchaseVat)}
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Hóa đơn đầu ra (Bán ra)</div>
          <div className="text-2xl font-semibold font-mono text-slate-900 mt-1.5">
            {formatNumberVN(summary.salesCount)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Thuế GTGT đầu ra:{' '}
            <span className="font-mono font-medium text-slate-800">
              {formatCompactVnd(summary.salesVat)}
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">
            {summary.netVat >= 0 ? 'Ước tính GTGT phải nộp' : 'Ước tính GTGT còn khấu trừ'}
          </div>
          <div
            className={`text-2xl font-semibold font-mono mt-1.5 ${
              summary.netVat >= 0 ? 'text-slate-900' : 'text-[#0F766E]'
            }`}
          >
            {formatCompactVnd(Math.abs(summary.netVat))}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Tổng hợp {selectedCompanyId === 'ALL' ? `${companies.length} doanh nghiệp` : '1 doanh nghiệp'}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Cần xử lý &amp; Cảnh báo rủi ro</div>
          <div className="flex items-baseline gap-3 mt-1.5">
            <span className="text-2xl font-semibold font-mono text-red-600">
              {formatNumberVN(summary.riskCount)}
            </span>
            <span className="text-xs text-slate-500">
              cảnh báo · <span className="font-mono font-medium text-slate-800">{summary.unprocessedCount}</span> chưa hạch toán
            </span>
          </div>
          {summary.riskCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('risk_audit')}
              className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700"
            >
              Rà soát ngay
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Multi-Company Portfolio Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Bảng tổng hợp tình hình hóa đơn theo doanh nghiệp ({companies.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Theo dõi nhanh số lượng hóa đơn đầu vào/đầu ra, chênh lệch VAT và cảnh báo rủi ro của từng khách hàng
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('sync_center')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Đồng bộ / Nhập XML
            </button>
            <button
              type="button"
              onClick={onAddCompany}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm công ty
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-4 font-semibold whitespace-nowrap">MST / Doanh nghiệp</th>
                <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Kỳ / Phụ trách</th>
                <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">HĐ Mua vào</th>
                <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">HĐ Bán ra</th>
                <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Chênh lệch GTGT</th>
                <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Chưa hạch toán</th>
                <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Cảnh báo</th>
                <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Đồng bộ gần nhất</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {companyMatrix.map((row) => (
                <tr
                  key={row.company.id}
                  onClick={() => onSelectCompanyAndOpenInvoices(row.company.id)}
                  className="cursor-pointer hover:bg-slate-50 transition-colors"
                >
                  <td className="py-3 px-4 max-w-[260px]">
                    <div className="font-medium text-slate-900 truncate">
                      {row.company.shortName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {row.company.taxCode}
                    </div>
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap text-slate-600">
                    <div>{row.company.filingPeriod === 'monthly' ? 'Tháng' : 'Quý'}</div>
                    <div className="text-[11px] text-slate-400">
                      {row.company.assignedStaff || '—'}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono whitespace-nowrap">
                    <div className="font-medium text-slate-900">{row.inCount}</div>
                    <div className="text-[11px] text-slate-500">
                      VAT {formatCompactVnd(row.inVat)}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono whitespace-nowrap">
                    <div className="font-medium text-slate-900">{row.outCount}</div>
                    <div className="text-[11px] text-slate-500">
                      VAT {formatCompactVnd(row.outVat)}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-medium whitespace-nowrap">
                    <span className={row.netVat > 0 ? 'text-slate-900' : 'text-[#0F766E]'}>
                      {row.netVat > 0 ? '+' : ''}
                      {formatCompactVnd(row.netVat)}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-700">
                    {row.unbooked}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {row.risks > 0 ? (
                      <span className="inline-flex items-center gap-1 text-red-600 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {row.risks} rủi ro
                      </span>
                    ) : (
                      <span className="text-emerald-700">Ổn định</span>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {formatTimestampVN(row.company.lastSyncAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface ReportsViewProps {
  companies: Company[];
  invoices: Invoice[];
  selectedCompanyId: string;
  onNotify: (msg: string) => void;
}

export function ReportsView({
  companies,
  invoices,
  selectedCompanyId,
  onNotify,
}: ReportsViewProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const scoped = useMemo(() => {
    return invoices.filter((inv) => {
      if (selectedCompanyId !== 'ALL' && inv.companyId !== selectedCompanyId) return false;
      if (dateFrom && inv.issueDate < dateFrom) return false;
      if (dateTo && inv.issueDate > dateTo) return false;
      return inv.invoiceStatus !== 'cancelled' && inv.accountingStatus !== 'excluded';
    });
  }, [invoices, selectedCompanyId, dateFrom, dateTo]);

  const purchaseList = useMemo(() => scoped.filter((i) => i.direction === 'purchase'), [scoped]);
  const salesList = useMemo(() => scoped.filter((i) => i.direction === 'sales'), [scoped]);

  const purchaseTotal = purchaseList.reduce((s, i) => s + i.subtotal, 0);
  const purchaseVat = purchaseList.reduce((s, i) => s + i.vatAmount, 0);
  const salesTotal = salesList.reduce((s, i) => s + i.subtotal, 0);
  const salesVat = salesList.reduce((s, i) => s + i.vatAmount, 0);
  const netVat = salesVat - purchaseVat;

  const activeCompany = companies.find((c) => c.id === selectedCompanyId);
  const prefix = activeCompany ? activeCompany.taxCode : 'TatCaDoanhNghiep';

  return (
    <div className="space-y-6">
      {/* Period Selector */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Đối chiếu thuế GTGT &amp; Xuất dữ liệu phần mềm kế toán
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Phạm vi hiện tại:{' '}
            <span className="font-medium text-slate-800">
              {activeCompany ? `${activeCompany.taxCode} — ${activeCompany.name}` : `Tất cả ${companies.length} doanh nghiệp`}
            </span>{' '}
            (tự động loại trừ hóa đơn đã hủy và hóa đơn loại trừ kê khai)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Kỳ từ ngày"
            className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
          />
          <span className="text-xs text-slate-400">—</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Kỳ đến ngày"
            className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      {/* VAT Summary Sheet */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
          Tổng hợp chỉ tiêu tờ khai 01/GTGT (ước tính từ hóa đơn hợp lệ)
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          <div className="px-5 py-3.5 flex items-center justify-between">
            <div>
              <div className="font-medium text-slate-900">1. Hàng hóa, dịch vụ mua vào trong kỳ</div>
              <div className="text-xs text-slate-500">{purchaseList.length} hóa đơn hợp lệ</div>
            </div>
            <div className="text-right font-mono">
              <div className="text-slate-900 font-medium">{formatVnd(purchaseTotal)}</div>
              <div className="text-xs text-slate-500">Thuế GTGT: {formatVnd(purchaseVat)}</div>
            </div>
          </div>
          <div className="px-5 py-3.5 flex items-center justify-between">
            <div>
              <div className="font-medium text-slate-900">2. Hàng hóa, dịch vụ bán ra trong kỳ</div>
              <div className="text-xs text-slate-500">{salesList.length} hóa đơn hợp lệ</div>
            </div>
            <div className="text-right font-mono">
              <div className="text-slate-900 font-medium">{formatVnd(salesTotal)}</div>
              <div className="text-xs text-slate-500">Thuế GTGT: {formatVnd(salesVat)}</div>
            </div>
          </div>
          <div className="px-5 py-4 flex items-center justify-between bg-slate-50/60">
            <div className="font-semibold text-slate-900">
              {netVat >= 0
                ? '3. Thuế GTGT phải nộp dự kiến (Đầu ra − Đầu vào)'
                : '3. Thuế GTGT còn được khấu trừ chuyển kỳ sau'}
            </div>
            <div
              className={`text-lg font-semibold font-mono ${
                netVat >= 0 ? 'text-slate-900' : 'text-[#0F766E]'
              }`}
            >
              {formatVnd(Math.abs(netVat))}
            </div>
          </div>
        </div>
      </div>

      {/* Export Templates Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Bảng kê 01-2/GTGT (Mua vào)</h4>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Xuất đầy đủ cột ký hiệu, số HĐ, MST người bán, tiền hàng, thuế suất và tình trạng MST cho {purchaseList.length} hóa đơn mua vào.
            </p>
          </div>
          <button
            type="button"
            disabled={purchaseList.length === 0}
            onClick={() => {
              exportInvoicesToExcel(purchaseList, 'tax_bk_gtgt', `${prefix}_01_2_GTGT_MuaVao`);
              onNotify('Đã xuất Excel Bảng kê 01-2/GTGT (Mua vào).');
            }}
            className="mt-4 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Tải Bảng kê Mua vào (.xlsx)
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Bảng kê 01-1/GTGT (Bán ra)</h4>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Xuất bảng kê hóa đơn đầu ra đã loại trừ hóa đơn hủy, sẵn sàng đối chiếu HTKK cho {salesList.length} hóa đơn bán ra.
            </p>
          </div>
          <button
            type="button"
            disabled={salesList.length === 0}
            onClick={() => {
              exportInvoicesToExcel(salesList, 'tax_bk_gtgt', `${prefix}_01_1_GTGT_BanRa`);
              onNotify('Đã xuất Excel Bảng kê 01-1/GTGT (Bán ra).');
            }}
            className="mt-4 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Tải Bảng kê Bán ra (.xlsx)
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Mẫu nhập liệu MISA SME / AMIS</h4>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Tự động định khoản gợi ý (TK 1561/331/1331 và 131/5111/33311) cho toàn bộ {scoped.length} hóa đơn hợp lệ trong phạm vi chọn.
            </p>
          </div>
          <button
            type="button"
            disabled={scoped.length === 0}
            onClick={() => {
              exportInvoicesToExcel(scoped, 'misa_import', `${prefix}_MISA_Import`);
              onNotify('Đã xuất file Excel mẫu nhập liệu MISA.');
            }}
            className="mt-4 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            Tải mẫu nhập MISA (.xlsx)
          </button>
        </div>
      </div>
    </div>
  );
}
