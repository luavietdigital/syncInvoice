import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { batchDeleteInvoices, batchUpdateAccountingStatus } from '../firebase';
import {
  ACCOUNTING_STATUS_LABELS,
  INVOICE_STATUS_LABELS,
  RISK_FLAG_LABELS,
  type AccountingStatus,
  type Company,
  type Invoice,
} from '../types';
import { formatDateVN, formatNumberVN, formatVnd, roundMoney } from '../utils/formatters';
import {
  buildInvoiceDedupKey,
  exportInvoicesToExcel,
  normalizeCqtCode,
} from '../utils/invoiceParser';

interface InvoiceTableViewProps {
  mode: 'purchase' | 'sales' | 'risk_audit';
  invoices: Invoice[];
  companies: Company[];
  selectedCompanyId: string;
  loading: boolean;
  onSelectInvoice: (inv: Invoice) => void;
  onNavigateToSync: () => void;
  onNotify: (msg: string) => void;
  onInvoicesBulkUpdated?: (ids: string[], newStatus: AccountingStatus) => void;
  onInvoicesBulkDeleted?: (ids: string[]) => void;
}

export function InvoiceTableView({
  mode,
  invoices,
  companies,
  selectedCompanyId,
  loading,
  onSelectInvoice,
  onNavigateToSync,
  onNotify,
  onInvoicesBulkUpdated,
  onInvoicesBulkDeleted,
}: InvoiceTableViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'unprocessed' | 'booked' | 'risk'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [dedupBusy, setDedupBusy] = useState(false);

  const companyNameMap = useMemo(() => {
    const map = new Map<string, string>();
    companies.forEach((c) => map.set(c.id, c.shortName || c.name));
    return map;
  }, [companies]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (selectedCompanyId !== 'ALL' && inv.companyId !== selectedCompanyId) return false;
      if (mode === 'purchase' && inv.direction !== 'purchase') return false;
      if (mode === 'sales' && inv.direction !== 'sales') return false;
      if (mode === 'risk_audit' && inv.riskFlags.length === 0 && inv.invoiceStatus === 'new') {
        return false;
      }

      if (dateFrom && inv.issueDate < dateFrom) return false;
      if (dateTo && inv.issueDate > dateTo) return false;

      if (statusFilter === 'unprocessed' && inv.accountingStatus !== 'unprocessed') return false;
      if (statusFilter === 'booked' && inv.accountingStatus !== 'booked') return false;
      if (statusFilter === 'risk' && inv.riskFlags.length === 0) return false;

      if (q) {
        const haystack = [
          inv.invoiceNumber,
          inv.serialNumber,
          inv.partnerName,
          inv.partnerTaxCode,
          inv.companyName,
          inv.companyTaxCode,
          inv.cqtCode,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [invoices, selectedCompanyId, mode, dateFrom, dateTo, statusFilter, searchQuery]);

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, inv) => {
        if (inv.invoiceStatus !== 'cancelled' && inv.accountingStatus !== 'excluded') {
          acc.subtotal += inv.subtotal;
          acc.vat += inv.vatAmount;
          acc.total += inv.totalAmount;
        }
        if (inv.riskFlags.length > 0) acc.risks += 1;
        return acc;
      },
      { subtotal: 0, vat: 0, total: 0, risks: 0 }
    );
  }, [filtered]);

  const allSelected =
    filtered.length > 0 && filtered.every((inv) => selectedIds.includes(inv.id));

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((i) => i.id));
    }
  }

  function toggleSelectRow(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  // Identify extra duplicate copies within the filtered set (keeps 1 canonical copy per invoice)
  const duplicateIds = useMemo(() => {
    const score = (inv: Invoice) =>
      (inv.accountingStatus === 'booked' ? 4 : 0) +
      (inv.accountingNote ? 2 : 0) +
      (inv.items.length > 0 ? 1 : 0);

    const bestByKey = new Map<string, Invoice>();
    const bestByCqt = new Map<string, Invoice>();
    const extras = new Set<string>();

    for (const inv of filtered) {
      const key = `${inv.companyId}|${buildInvoiceDedupKey(inv)}`;
      const cqt = normalizeCqtCode(inv.cqtCode);
      const cqtKey = cqt ? `${inv.companyId}|${cqt}` : '';

      const existing = bestByKey.get(key) || (cqtKey ? bestByCqt.get(cqtKey) : undefined);
      if (!existing) {
        bestByKey.set(key, inv);
        if (cqtKey) bestByCqt.set(cqtKey, inv);
      } else if (score(inv) > score(existing)) {
        extras.add(existing.id);
        bestByKey.set(key, inv);
        if (cqtKey) bestByCqt.set(cqtKey, inv);
      } else {
        extras.add(inv.id);
      }
    }
    return Array.from(extras);
  }, [filtered]);

  async function handleRemoveDuplicates() {
    if (duplicateIds.length === 0) return;
    setDedupBusy(true);
    try {
      const removed = await batchDeleteInvoices(duplicateIds);
      onInvoicesBulkDeleted?.(duplicateIds);
      setSelectedIds((prev) => prev.filter((id) => !duplicateIds.includes(id)));
      onNotify(`Đã dọn sạch ${removed} hóa đơn bị trùng lặp (giữ lại 1 bản gốc cho mỗi hóa đơn).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa hóa đơn trùng.');
    } finally {
      setDedupBusy(false);
    }
  }

  async function handleBulkBook() {
    const targets = filtered.filter((i) => selectedIds.includes(i.id));
    if (targets.length === 0) return;
    setBulkBusy(true);
    try {
      await batchUpdateAccountingStatus(targets, 'booked');
      onInvoicesBulkUpdated?.(
        targets.slice(0, 100).map((t) => t.id),
        'booked'
      );
      setSelectedIds([]);
      onNotify(`Đã đánh dấu "Đã hạch toán" cho ${Math.min(targets.length, 100)} hóa đơn.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cập nhật hàng loạt thất bại.');
    } finally {
      setBulkBusy(false);
    }
  }

  const titleText =
    mode === 'purchase'
      ? 'Hóa đơn đầu vào (Mua vào)'
      : mode === 'sales'
      ? 'Hóa đơn đầu ra (Bán ra)'
      : 'Kiểm soát rủi ro & hóa đơn bất thường';

  return (
    <div className="space-y-5">
      {/* Summary Strip (Flat hairline dividers, no card sandwiches) */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4">
          <div className="text-xs text-slate-500">{titleText}</div>
          <div className="text-xl font-semibold font-mono text-slate-900 mt-1">
            {formatNumberVN(filtered.length)} <span className="text-xs font-sans font-normal text-slate-500">hóa đơn</span>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Tiền hàng chưa thuế (hợp lệ)</div>
          <div className="text-xl font-semibold font-mono text-slate-900 mt-1">
            {formatVnd(totals.subtotal)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Tổng thuế GTGT</div>
          <div className="text-xl font-semibold font-mono text-[#0F766E] mt-1">
            {formatVnd(totals.vat)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Tổng thanh toán / Cảnh báo</div>
          <div className="text-xl font-semibold font-mono text-slate-900 mt-1">
            {formatVnd(totals.total)}
          </div>
          {totals.risks > 0 && (
            <div className="text-xs text-red-600 mt-0.5 font-medium">
              {totals.risks} hóa đơn có cờ cảnh báo rủi ro
            </div>
          )}
        </div>
      </div>

      {/* Filter & Export Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo số HĐ, ký hiệu, MST, tên đối tác hoặc công ty..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E]"
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="Từ ngày"
              className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
            <span className="text-xs text-slate-400">—</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="Đến ngày"
              className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
            />
          </div>

          {mode !== 'risk_audit' && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', 'Tất cả'],
                  ['unprocessed', 'Chưa hạch toán'],
                  ['booked', 'Đã hạch toán'],
                  ['risk', 'Có rủi ro'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setStatusFilter(val)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    statusFilter === val
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            {selectedIds.length > 0 ? (
              <>
                <span className="font-medium text-slate-900">
                  Đang chọn {selectedIds.length} hóa đơn
                </span>
                <button
                  type="button"
                  onClick={handleBulkBook}
                  disabled={bulkBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-md transition-colors whitespace-nowrap"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Đánh dấu đã hạch toán
                </button>
              </>
            ) : (
              <span>Nhấp vào một dòng để xem chi tiết hàng hóa, tải XML hoặc tải bản thể hiện từ NCC</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (filtered.length === 0) return;
                exportInvoicesToExcel(
                  filtered,
                  'tax_bk_gtgt',
                  mode === 'purchase' ? 'BangKe_MuaVao_01_2_GTGT' : 'BangKe_BanRa_01_1_GTGT'
                );
                onNotify('Đã xuất file Excel Bảng kê GTGT.');
              }}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              Xuất Bảng kê GTGT
            </button>
            <button
              type="button"
              onClick={() => {
                if (filtered.length === 0) return;
                exportInvoicesToExcel(
                  filtered,
                  'misa_import',
                  mode === 'purchase' ? 'MISA_MuaVao' : 'MISA_BanRa'
                );
                onNotify('Đã xuất file Excel mẫu nhập liệu MISA.');
              }}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              Xuất mẫu MISA
            </button>
          </div>
        </div>
      </div>

      {/* Duplicate Cleanup Banner (rendered only when pre-existing duplicates are detected) */}
      {duplicateIds.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Phát hiện <span className="font-mono font-semibold">{duplicateIds.length}</span> hóa đơn bị trùng lặp từ các lần đồng bộ trước.
            </span>
          </div>
          <button
            type="button"
            onClick={handleRemoveDuplicates}
            disabled={dedupBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {dedupBusy ? 'Đang dọn trùng...' : `Xóa ${duplicateIds.length} bản trùng`}
          </button>
        </div>
      )}

      {/* High-Density Data Grid */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-14 px-6 text-center">
            <p className="text-sm font-medium text-slate-900">
              {mode === 'risk_audit'
                ? 'Không có hóa đơn rủi ro hoặc bất thường nào trong phạm vi lọc'
                : 'Chưa có hóa đơn nào phù hợp điều kiện lọc'}
            </p>
            <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto">
              Bạn có thể đồng bộ trực tiếp từ Cổng Hóa đơn điện tử Tổng cục Thuế hoặc kéo thả file XML / ZIP / Excel bảng kê để nạp nhanh vào danh sách.
            </p>
            <button
              type="button"
              onClick={onNavigateToSync}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#115E59] rounded-lg transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Đi tới Trung tâm Đồng bộ
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-3 w-10">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      aria-label="Chọn tất cả hóa đơn"
                      className="w-3.5 h-3.5 accent-[#0F766E] rounded"
                    />
                  </th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Ký hiệu / Số HĐ</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Ngày lập</th>
                  {selectedCompanyId === 'ALL' && (
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Doanh nghiệp QL</th>
                  )}
                  <th className="py-2.5 px-3 font-semibold">
                    {mode === 'sales' ? 'Khách hàng (Người mua)' : 'Nhà cung cấp / Đối tác'}
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Tiền hàng</th>
                  <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Thuế GTGT</th>
                  <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Phí / CK</th>
                  <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Tổng tiền</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Trạng thái &amp; Rủi ro</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Hạch toán</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((inv) => {
                  const hasRisk = inv.riskFlags.length > 0;
                  const isCancelled = inv.invoiceStatus === 'cancelled';
                  return (
                    <tr
                      key={inv.id}
                      onClick={() => onSelectInvoice(inv)}
                      className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                        hasRisk ? 'bg-red-50/25' : ''
                      }`}
                    >
                      <td
                        className="py-2.5 px-3"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectRow(inv.id);
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(inv.id)}
                          onChange={() => {}}
                          aria-label={`Chọn hóa đơn ${inv.invoiceNumber}`}
                          className="w-3.5 h-3.5 accent-[#0F766E] rounded"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                        <div className="font-medium text-slate-900">{inv.invoiceNumber}</div>
                        <div className="text-[11px] text-slate-500">
                          {inv.templateCode}/{inv.serialNumber}
                          {mode === 'risk_audit' && (
                            <span> · {inv.direction === 'purchase' ? 'Mua vào' : 'Bán ra'}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {formatDateVN(inv.issueDate)}
                      </td>
                      {selectedCompanyId === 'ALL' && (
                        <td className="py-2.5 px-3 max-w-[180px]">
                          <div className="font-medium text-slate-800 truncate">
                            {companyNameMap.get(inv.companyId) || inv.companyName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {inv.companyTaxCode}
                          </div>
                        </td>
                      )}
                      <td className="py-2.5 px-3 max-w-[260px]">
                        <div className="font-medium text-slate-900 truncate">{inv.partnerName}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <span className="font-mono">{inv.partnerTaxCode || 'Khách lẻ'}</span>
                          {inv.partnerTaxStatus === 'closed_risk' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-red-600 font-medium">MST rủi ro</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-700 whitespace-nowrap">
                        {formatNumberVN(inv.subtotal)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-700 whitespace-nowrap">
                        <div>{formatNumberVN(inv.vatAmount)}</div>
                        <div className="text-[10px] text-slate-400">{inv.vatRateSummary}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                        {(() => {
                          const fee = inv.feeAmount || 0;
                          const disc = inv.discountAmount || 0;
                          const unitemized = roundMoney(
                            inv.totalAmount - (inv.subtotal + inv.vatAmount + fee - disc)
                          );
                          if (fee === 0 && disc === 0 && Math.abs(unitemized) <= 10) {
                            return <span className="text-slate-300">—</span>;
                          }
                          const feeTooltip =
                            inv.fees && inv.fees.length > 0
                              ? inv.fees
                                  .map((f) => `${f.name}: ${formatNumberVN(f.amount)}`)
                                  .join(' | ')
                              : 'Các khoản phí, lệ phí';
                          return (
                            <div className="space-y-0.5">
                              {fee > 0 && (
                                <div className="text-slate-700" title={feeTooltip}>
                                  +{formatNumberVN(fee)}
                                </div>
                              )}
                              {disc > 0 && (
                                <div
                                  className="text-amber-700"
                                  title="Chiết khấu thương mại / Giảm thuế theo NQ"
                                >
                                  -{formatNumberVN(disc)}
                                </div>
                              )}
                              {fee === 0 && disc === 0 && Math.abs(unitemized) > 10 && (
                                <div
                                  className="text-amber-700"
                                  title="Phí, lệ phí hoặc chiết khấu chưa tách chi tiết"
                                >
                                  {unitemized > 0 ? '+' : '-'}
                                  {formatNumberVN(Math.abs(unitemized))}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono font-semibold whitespace-nowrap ${
                          isCancelled ? 'line-through text-slate-400' : 'text-slate-900'
                        }`}
                      >
                        {formatNumberVN(inv.totalAmount)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div
                          className={`font-medium ${
                            isCancelled
                              ? 'text-red-600'
                              : inv.invoiceStatus === 'new'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {INVOICE_STATUS_LABELS[inv.invoiceStatus]}
                        </div>
                        {hasRisk && (
                          <div className="text-[11px] text-red-600 flex items-center gap-1 mt-0.5">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-[160px]">
                              {RISK_FLAG_LABELS[inv.riskFlags[0]] || inv.riskFlags[0]}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            inv.accountingStatus === 'booked'
                              ? 'text-emerald-700'
                              : inv.accountingStatus === 'flagged'
                              ? 'text-red-600'
                              : inv.accountingStatus === 'excluded'
                              ? 'text-slate-400'
                              : 'text-slate-600'
                          }`}
                        >
                          {ACCOUNTING_STATUS_LABELS[inv.accountingStatus]}
                        </span>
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
