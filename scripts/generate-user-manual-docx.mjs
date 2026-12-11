import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const imagesDir = path.resolve(__dirname, 'manual-images');
const outPath = path.resolve(rootDir, 'public', 'Huong_Dan_Su_Dung_SyncInvoice.docx');

// A4 content width = 11906 - 1247 (left 2.2cm) - 1134 (right 2.0cm) = 9525 dxa (~6.615 inches)
const CONTENT_WIDTH_DXA = 9525;
const EMU_PER_INCH = 914400;

const MANUAL_IMAGES = [
  { id: 'rIdImg1', file: 'fig1.png', name: 'Hinh_1_Giao_dien_SyncInvoice.png', wPx: 1343, hPx: 851 },
  { id: 'rIdImg2', file: 'fig2.png', name: 'Hinh_2_Them_cong_ty_moi.png', wPx: 1342, hPx: 851 },
  { id: 'rIdImg3', file: 'fig3.png', name: 'Hinh_3_Dang_nhap_Cong_Thue.png', wPx: 1343, hPx: 850 },
  { id: 'rIdImg4', file: 'fig4.png', name: 'Hinh_4_Tien_trinh_dong_bo.png', wPx: 1344, hPx: 850 },
  { id: 'rIdImg5', file: 'fig5.png', name: 'Hinh_5_Ket_qua_dong_bo.png', wPx: 1342, hPx: 851 },
  { id: 'rIdImg6', file: 'fig6.png', name: 'Hinh_6_Nhap_file_XML_ZIP_Excel.png', wPx: 1343, hPx: 852 },
];

function escXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function run(text, opts = {}) {
  const {
    bold = false,
    italic = false,
    size = 21, // half-points (21 = 10.5pt)
    color = '1E293B',
    font = 'Segoe UI',
    underline = false,
  } = opts;
  return `<w:r>
    <w:rPr>
      <w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>
      ${bold ? '<w:b/>' : ''}
      ${italic ? '<w:i/>' : ''}
      ${underline ? '<w:u w:val="single"/>' : ''}
      <w:color w:val="${color}"/>
      <w:sz w:val="${size}"/>
      <w:szCs w:val="${size}"/>
    </w:rPr>
    <w:t xml:space="preserve">${escXml(text)}</w:t>
  </w:r>`;
}

function p(runs, opts = {}) {
  const {
    before = 45,
    after = 90,
    line = 264,
    align = 'both',
    indentLeft = 0,
    hanging = 0,
    keepNext = false,
    keepLines = true,
    shading = null,
    borderLeft = null,
    borderBottom = null,
    pageBreakBefore = false,
  } = opts;

  const content = Array.isArray(runs) ? runs.join('') : run(runs);
  const pBdr =
    borderLeft || borderBottom
      ? `<w:pBdr>
          ${borderLeft ? `<w:left w:val="single" w:sz="${borderLeft.sz || 18}" w:space="10" w:color="${borderLeft.color}"/>` : ''}
          ${borderBottom ? `<w:bottom w:val="single" w:sz="${borderBottom.sz || 8}" w:space="5" w:color="${borderBottom.color}"/>` : ''}
        </w:pBdr>`
      : '';
  const shd = shading ? `<w:shd w:val="clear" w:color="auto" w:fill="${shading}"/>` : '';
  const ind =
    indentLeft || hanging
      ? `<w:ind ${indentLeft ? `w:left="${indentLeft}"` : ''} ${hanging ? `w:hanging="${hanging}"` : ''}/>`
      : '';

  return `<w:p>
    <w:pPr>
      ${pageBreakBefore ? '<w:pageBreakBefore/>' : ''}
      ${keepNext ? '<w:keepNext/>' : ''}
      ${keepLines ? '<w:keepLines/>' : ''}
      <w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>
      <w:jc w:val="${align}"/>
      ${ind}
      ${pBdr}
      ${shd}
    </w:pPr>
    ${content}
  </w:p>`;
}

function h1(numberStr, title, pageBreakBefore = false) {
  return p(
    [
      run(`${numberStr}  `, { bold: true, size: 26, color: '0F766E' }),
      run(title.toUpperCase(), { bold: true, size: 26, color: '0F172A' }),
    ],
    {
      before: pageBreakBefore ? 40 : 200,
      after: 110,
      align: 'left',
      keepNext: true,
      pageBreakBefore,
      borderBottom: { color: '0F766E', sz: 12 },
    }
  );
}

function h2(title, pageBreakBefore = false) {
  return p([run(title, { bold: true, size: 23, color: '0F766E' })], {
    before: pageBreakBefore ? 40 : 150,
    after: 75,
    align: 'left',
    keepNext: true,
    pageBreakBefore,
  });
}

function bullet(leadBold, text) {
  const runs = [run('•  ', { bold: true, color: '0F766E', size: 21 })];
  if (leadBold) {
    runs.push(run(leadBold, { bold: true, color: '0F172A', size: 21 }));
  }
  if (text) {
    runs.push(run(text, { color: '334155', size: 21 }));
  }
  return p(runs, { before: 30, after: 65, indentLeft: 320, hanging: 200, align: 'both' });
}

function step(stepLabel, leadBold, text) {
  const prefix = typeof stepLabel === 'number' ? `Bước ${stepLabel}: ` : `${stepLabel} `;
  return p(
    [
      run(prefix, { bold: true, color: '0F766E', size: 21 }),
      ...(leadBold ? [run(leadBold, { bold: true, color: '0F172A', size: 21 })] : []),
      ...(text ? [run(text, { color: '334155', size: 21 })] : []),
    ],
    { before: 40, after: 70, indentLeft: 240, align: 'both' }
  );
}

function calloutBox(label, text, tone = 'teal') {
  const palette =
    tone === 'amber'
      ? { fill: 'FFFBEB', border: 'D97706', titleColor: '92400E', textColor: '78350F' }
      : { fill: 'F0FDFA', border: '0F766E', titleColor: '115E59', textColor: '134E4A' };

  return `<w:tbl>
    <w:tblPr>
      <w:tblW w:w="${CONTENT_WIDTH_DXA}" w:type="dxa"/>
      <w:tblBorders>
        <w:top w:val="single" w:sz="4" w:space="0" w:color="${palette.border}"/>
        <w:left w:val="single" w:sz="24" w:space="0" w:color="${palette.border}"/>
        <w:bottom w:val="single" w:sz="4" w:space="0" w:color="${palette.border}"/>
        <w:right w:val="single" w:sz="4" w:space="0" w:color="${palette.border}"/>
      </w:tblBorders>
      <w:tblCellMar>
        <w:top w:w="95" w:type="dxa"/>
        <w:left w:w="160" w:type="dxa"/>
        <w:bottom w:w="95" w:type="dxa"/>
        <w:right w:w="160" w:type="dxa"/>
      </w:tblCellMar>
    </w:tblPr>
    <w:tblGrid><w:gridCol w:w="${CONTENT_WIDTH_DXA}"/></w:tblGrid>
    <w:tr>
      <w:trPr><w:cantSplit/></w:trPr>
      <w:tc>
        <w:tcPr>
          <w:tcW w:w="${CONTENT_WIDTH_DXA}" w:type="dxa"/>
          <w:shd w:val="clear" w:color="auto" w:fill="${palette.fill}"/>
        </w:tcPr>
        ${p(
          [
            run(`${label}: `, { bold: true, size: 20, color: palette.titleColor }),
            run(text, { size: 20, color: palette.textColor }),
          ],
          { before: 0, after: 0, line: 252, align: 'both' }
        )}
      </w:tc>
    </w:tr>
  </w:tbl>
  ${p('', { before: 0, after: 60, line: 120, align: 'left' })}`;
}

let nextDocPrId = 100;

function embeddedFigure(figNum, caption, imgIndex, widthInches = 5.3) {
  const img = MANUAL_IMAGES[imgIndex - 1];
  const docPrId = nextDocPrId++;
  const cx = Math.round(widthInches * EMU_PER_INCH);
  const cy = Math.round((widthInches * img.hPx / img.wPx) * EMU_PER_INCH);

  const drawingRun = `<w:r>
    <w:drawing>
      <wp:inline distT="0" distB="0" distL="0" distR="0">
        <wp:extent cx="${cx}" cy="${cy}"/>
        <wp:effectExtent l="0" t="0" r="0" b="0"/>
        <wp:docPr id="${docPrId}" name="${escXml(img.name)}" descr="${escXml(caption)}"/>
        <wp:cNvGraphicFramePr>
          <a:graphicFrameLocks noChangeAspect="1"/>
        </wp:cNvGraphicFramePr>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic>
              <pic:nvPicPr>
                <pic:cNvPr id="${docPrId + 500}" name="${escXml(img.name)}"/>
                <pic:cNvPicPr/>
              </pic:nvPicPr>
              <pic:blipFill>
                <a:blip r:embed="${img.id}"/>
                <a:stretch><a:fillRect/></a:stretch>
              </pic:blipFill>
              <pic:spPr>
                <a:xfrm>
                  <a:off x="0" y="0"/>
                  <a:ext cx="${cx}" cy="${cy}"/>
                </a:xfrm>
                <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                <a:ln w="9525">
                  <a:solidFill><a:srgbClr val="CBD5E1"/></a:solidFill>
                </a:ln>
              </pic:spPr>
            </pic:pic>
          </a:graphicData>
        </a:graphic>
      </wp:inline>
    </w:drawing>
  </w:r>`;

  // Single non-splitting bordered figure container guarantees screenshot + caption stay locked together
  return `<w:tbl>
    <w:tblPr>
      <w:tblW w:w="${CONTENT_WIDTH_DXA}" w:type="dxa"/>
      <w:jc w:val="center"/>
      <w:tblBorders>
        <w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:left w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:right w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
      </w:tblBorders>
      <w:tblCellMar>
        <w:top w:w="90" w:type="dxa"/>
        <w:left w:w="90" w:type="dxa"/>
        <w:bottom w:w="75" w:type="dxa"/>
        <w:right w:w="90" w:type="dxa"/>
      </w:tblCellMar>
    </w:tblPr>
    <w:tblGrid><w:gridCol w:w="${CONTENT_WIDTH_DXA}"/></w:tblGrid>
    <w:tr>
      <w:trPr><w:cantSplit/></w:trPr>
      <w:tc>
        <w:tcPr>
          <w:tcW w:w="${CONTENT_WIDTH_DXA}" w:type="dxa"/>
          <w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/>
        </w:tcPr>
        ${p([drawingRun], { before: 20, after: 65, line: 240, align: 'center', keepNext: true })}
        ${p(
          [
            run(`Hình ${figNum}. `, { bold: true, italic: true, size: 19, color: '0F766E' }),
            run(caption, { italic: true, size: 19, color: '475569' }),
          ],
          { before: 0, after: 15, line: 240, align: 'center' }
        )}
      </w:tc>
    </w:tr>
  </w:tbl>
  ${p('', { before: 0, after: 70, line: 120, align: 'left' })}`;
}

function styledTable(headers, rows, colWidths, opts = {}) {
  const cellPadY = opts.compact ? 65 : 80;
  const fontSize = opts.compact ? 19 : 20;

  const headerCells = headers
    .map(
      (h, idx) => `<w:tc>
        <w:tcPr>
          <w:tcW w:w="${colWidths[idx]}" w:type="dxa"/>
          <w:shd w:val="clear" w:color="auto" w:fill="0F766E"/>
          <w:vAlign w:val="center"/>
        </w:tcPr>
        ${p([run(h, { bold: true, size: fontSize, color: 'FFFFFF' })], {
          before: 10,
          after: 10,
          line: 240,
          align: 'left',
        })}
      </w:tc>`
    )
    .join('');

  const bodyRows = rows
    .map((cells, rIdx) => {
      const fill = rIdx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
      const tds = cells
        .map(
          (val, cIdx) => `<w:tc>
            <w:tcPr>
              <w:tcW w:w="${colWidths[cIdx]}" w:type="dxa"/>
              <w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>
              <w:vAlign w:val="center"/>
            </w:tcPr>
            ${p(
              [
                run(val, {
                  bold: cIdx === 0,
                  size: fontSize,
                  color: cIdx === 0 ? '0F172A' : '334155',
                }),
              ],
              { before: 10, after: 10, line: 246, align: cIdx === 0 ? 'left' : 'both' }
            )}
          </w:tc>`
        )
        .join('');
      return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${tds}</w:tr>`;
    })
    .join('');

  return `<w:tbl>
    <w:tblPr>
      <w:tblW w:w="${CONTENT_WIDTH_DXA}" w:type="dxa"/>
      <w:tblBorders>
        <w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        <w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
        <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
        <w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
      </w:tblBorders>
      <w:tblCellMar>
        <w:top w:w="${cellPadY}" w:type="dxa"/>
        <w:left w:w="130" w:type="dxa"/>
        <w:bottom w:w="${cellPadY}" w:type="dxa"/>
        <w:right w:w="130" w:type="dxa"/>
      </w:tblCellMar>
    </w:tblPr>
    <w:tblGrid>${colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>
    <w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${headerCells}</w:tr>
    ${bodyRows}
  </w:tbl>
  ${p('', { before: 0, after: 70, line: 120, align: 'left' })}`;
}

function buildDocumentXml() {
  const coverBanner = `<w:tbl>
    <w:tblPr>
      <w:tblW w:w="${CONTENT_WIDTH_DXA}" w:type="dxa"/>
      <w:tblBorders>
        <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
        <w:bottom w:val="single" w:sz="24" w:space="0" w:color="14B8A6"/>
        <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
      </w:tblBorders>
      <w:tblCellMar>
        <w:top w:w="220" w:type="dxa"/>
        <w:left w:w="280" w:type="dxa"/>
        <w:bottom w:w="220" w:type="dxa"/>
        <w:right w:w="280" w:type="dxa"/>
      </w:tblCellMar>
    </w:tblPr>
    <w:tblGrid><w:gridCol w:w="${CONTENT_WIDTH_DXA}"/></w:tblGrid>
    <w:tr>
      <w:trPr><w:cantSplit/></w:trPr>
      <w:tc>
        <w:tcPr>
          <w:tcW w:w="${CONTENT_WIDTH_DXA}" w:type="dxa"/>
          <w:shd w:val="clear" w:color="auto" w:fill="0F172A"/>
        </w:tcPr>
        ${p([run('SYNCINVOICE · TÀI LIỆU HƯỚNG DẪN SỬ DỤNG', { bold: true, size: 20, color: '2DD4BF' })], {
          before: 0,
          after: 70,
          align: 'left',
        })}
        ${p(
          [
            run('HƯỚNG DẪN THAO TÁC PHẦN MỀM ĐỒNG BỘ & QUẢN LÝ HÓA ĐƠN ĐIỆN TỬ ĐA DOANH NGHIỆP', {
              bold: true,
              size: 32,
              color: 'FFFFFF',
            }),
          ],
          { before: 0, after: 100, line: 300, align: 'left' }
        )}
        ${p(
          [
            run(
              'Dành cho Kế toán dịch vụ & Doanh nghiệp · Phiên bản cài đặt Windows (.exe) lưu trữ dữ liệu 100% tại máy tính kế toán',
              { size: 20, color: 'CBD5E1' }
            ),
          ],
          { before: 0, after: 70, align: 'left' }
        )}
        ${p(
          [
            run('Phiên bản tài liệu: 1.0  |  Hỗ trợ kỹ thuật (Zalo): 0337.339.577  |  Dịch vụ Lửa Việt', {
              bold: true,
              size: 19,
              color: '99F6E4',
            }),
          ],
          { before: 40, after: 0, align: 'left' }
        )}
      </w:tc>
    </w:tr>
  </w:tbl>
  ${p('', { before: 0, after: 60, line: 120, align: 'left' })}`;

  const body = [
    // ==================== PAGE 1: COVER + TOC + SECTION 1.1 ====================
    coverBanner,

    p([run('MỤC LỤC HƯỚNG DẪN NHANH', { bold: true, size: 23, color: '0F766E' })], {
      before: 40,
      after: 70,
      align: 'left',
      keepNext: true,
    }),
    styledTable(
      ['Phần', 'Nội dung hướng dẫn chi tiết'],
      [
        ['Phần 1', 'Giới thiệu phần mềm, cài đặt file Windows (.exe) & làm quen giao diện'],
        ['Phần 2', 'Thao tác Thêm mới & quản lý Danh sách công ty khách hàng'],
        ['Phần 3', 'Đồng bộ hóa đơn trực tiếp từ Cổng Tổng cục Thuế (2 bước chuẩn)'],
        ['Phần 4', 'Nhập hóa đơn hàng loạt từ tệp XML / ZIP / Bảng kê Excel GDT'],
        ['Phần 5', 'Tra cứu Hóa đơn mua vào / bán ra, xem chi tiết, kiểm tra MST & in PDF'],
        ['Phần 6', 'Kiểm soát Cảnh báo rủi ro & Xuất Bảng kê GTGT / Mẫu nhập liệu MISA'],
        ['Phần 7', 'Quản lý Dữ liệu cục bộ trên máy tính, Sao lưu & Khôi phục (.json)'],
        ['Phần 8', 'Giải đáp tình huống thường gặp (FAQ) & Kênh hỗ trợ kỹ thuật'],
      ],
      [1480, CONTENT_WIDTH_DXA - 1480],
      { compact: true }
    ),

    // SECTION 1
    h1('PHẦN 1.', 'Giới thiệu tổng quan & Cài đặt phần mềm trên Windows'),
    h2('1.1. Ưu điểm nổi bật của SyncInvoice bản cài đặt máy tính'),
    bullet(
      'Lưu dữ liệu 100% tại máy tính kế toán: ',
      'Toàn bộ danh sách công ty, hóa đơn mua vào/bán ra và nhật ký đồng bộ được lưu trực tiếp trên ổ cứng máy tính đang sử dụng, không tải dữ liệu kế toán lên máy chủ bên ngoài, đảm bảo tính riêng tư và bảo mật hồ sơ khách hàng.'
    ),
    bullet(
      'Không cần đăng nhập tài khoản trung gian: ',
      'Sau khi cài đặt trên Windows, mở biểu tượng SyncInvoice ngoài màn hình Desktop là làm việc được ngay.'
    ),
    bullet(
      'Quản lý tập trung đa doanh nghiệp: ',
      'Phù hợp cho kế toán dịch vụ phụ trách từ vài doanh nghiệp đến hàng trăm doanh nghiệp trên cùng một giao diện.'
    ),
    bullet(
      'Tương thích chuẩn pháp lý hiện hành: ',
      'Hỗ trợ đồng bộ, đọc XML và thể hiện bản in hóa đơn điện tử theo quy định về hóa đơn điện tử, chứng từ điện tử của Chính phủ và Bộ Tài chính.'
    ),

    // ==================== PAGE 2: SECTION 1.2 + 1.3 + FIGURE 1 ====================
    h2('1.2. Các bước cài đặt bộ cài SyncInvoice-Setup-1.0.0.exe', true),
    step(
      1,
      'Tải và mở bộ cài: ',
      'Giải nén tệp bộ cài (nếu ở dạng .zip) và nhấp đúp chuột vào tệp SyncInvoice-Setup-1.0.0.exe.'
    ),
    step(
      2,
      'Bỏ qua cảnh báo Windows SmartScreen (nếu xuất hiện): ',
      'Ở lần cài đầu tiên, Windows có thể hiện bảng xanh "Windows protected your PC". Bấm chọn dòng chữ "More info" (Thông tin thêm) → sau đó bấm nút "Run anyway" (Vẫn chạy).'
    ),
    step(
      3,
      'Chọn thư mục cài đặt: ',
      'Bấm Next → chọn thư mục lưu chương trình (có thể giữ mặc định) → bấm Install. Bộ cài không yêu cầu quyền Administrator nên máy tính văn phòng vẫn cài đặt bình thường.'
    ),
    step(
      4,
      'Hoàn tất & khởi chạy: ',
      'Tích chọn "Run SyncInvoice" và bấm Finish. Biểu tượng SyncInvoice sẽ tự động tạo sẵn trên màn hình Desktop.'
    ),

    h2('1.3. Làm quen bố cục giao diện làm việc'),
    styledTable(
      ['Khu vực giao diện', 'Chức năng chính'],
      [
        [
          'Thanh menu bên trái',
          'Chuyển nhanh giữa các phân hệ: Tổng quan, Danh sách công ty, Hóa đơn mua vào, Hóa đơn bán ra, Đồng bộ & Nhập file, Cảnh báo rủi ro, Bảng kê & Xuất MISA.',
        ],
        [
          'Ô Phạm vi doanh nghiệp',
          'Nằm ngay dưới logo SyncInvoice. Cho phép xem tổng hợp "Tất cả doanh nghiệp" hoặc lọc riêng từng công ty khách hàng.',
        ],
        [
          'Thanh công cụ trên cùng',
          'Chứa các nút thao tác nhanh: Dữ liệu trên máy, Hướng dẫn (.docx), + Thêm công ty và Đồng bộ hóa đơn.',
        ],
        [
          'Khung Liên hệ hỗ trợ',
          'Nằm góc dưới bên trái. Nhấp vào ô Zalo: 0337.339.577 để sao chép nhanh số điện thoại hỗ trợ kỹ thuật.',
        ],
      ],
      [2600, CONTENT_WIDTH_DXA - 2600],
      { compact: true }
    ),
    embeddedFigure(
      1,
      'Giao diện màn hình làm việc SyncInvoice sau khi cài đặt thành công',
      1,
      5.45
    ),

    // ==================== PAGE 3: SECTION 2 + FIGURE 2 ====================
    h1('PHẦN 2.', 'Thao tác Thêm và quản lý Danh sách công ty', true),
    p(
      'Trước khi kéo hóa đơn từ Tổng cục Thuế hoặc nhập tệp XML, bạn cần tạo hồ sơ cho từng công ty khách hàng. Mỗi công ty chỉ cần khai báo một lần duy nhất.'
    ),
    h2('2.1. Các bước Thêm công ty mới'),
    step(
      1,
      'Mở biểu mẫu thêm công ty: ',
      'Tại góc trên bên phải màn hình, bấm nút "+ Thêm công ty" (hoặc vào menu "Danh sách công ty" bên trái rồi bấm nút thêm mới).'
    ),
    step(
      2,
      'Nhập Mã số thuế & Tra cứu tự động: ',
      'Nhập Mã số thuế 10 chữ số (hoặc 10-3 số cho chi nhánh, ví dụ: 4100542483), sau đó bấm nút "Tra cứu MST". Hệ thống sẽ tự động lấy Tên đầy đủ doanh nghiệp, Tên viết tắt và Địa chỉ trụ sở từ CSDL doanh nghiệp để điền sẵn cho bạn.'
    ),
    step(
      3,
      'Kiểm tra thông tin kê khai: ',
      'Chỉnh sửa lại Tên viết tắt cho dễ nhớ (nếu cần), chọn Kỳ kê khai ("Kê khai theo Quý" hoặc "Kê khai theo Tháng") và chọn Nguồn đồng bộ / Nhà cung cấp hóa đơn điện tử đang sử dụng.'
    ),
    step(
      4,
      'Cấu hình sẵn tài khoản Cổng Hóa đơn điện tử (khuyến nghị): ',
      'Nhập Tên đăng nhập Cổng Thuế (thường trùng Mã số thuế) và Mật khẩu tài khoản trang hoadondientu.gdt.gov.vn. Mật khẩu sẽ được mã hóa AES-256 bằng khóa riêng của máy tính bạn — giúp những lần đồng bộ sau chỉ cần gõ mã Captcha mà không phải nhớ hay gõ lại mật khẩu.'
    ),
    step(
      5,
      'Lưu hồ sơ công ty: ',
      'Bấm nút "Thêm doanh nghiệp" (hoặc "Lưu thông tin công ty"). Doanh nghiệp mới sẽ xuất hiện ngay trong "Danh sách công ty" và trong danh sách thả xuống "Phạm vi doanh nghiệp" ở thanh bên trái.'
    ),
    calloutBox(
      'Mẹo làm việc nhanh cho kế toán dịch vụ',
      'Khi cần cập nhật lại mật khẩu Cổng Thuế hoặc sửa kỳ kê khai của một doanh nghiệp đã tạo, hãy vào menu "Danh sách công ty" → bấm biểu tượng chỉnh sửa trên dòng công ty tương ứng.'
    ),
    embeddedFigure(
      2,
      'Hộp thoại Thêm công ty mới với chức năng Tra cứu MST tự động',
      2,
      5.15
    ),

    // ==================== PAGE 4-5: SECTION 3 (2 STEPS + FIGURES 3, 4, 5) ====================
    h1('PHẦN 3.', 'Đồng bộ hóa đơn trực tiếp từ Cổng Tổng cục Thuế', true),
    p(
      'Đây là tính năng cốt lõi giúp tải trực tiếp danh sách hóa đơn mua vào và bán ra từ hệ thống hoadondientu.gdt.gov.vn về phần mềm mà không cần vào web thuế tải từng file thủ công. Quy trình gồm 2 bước ngay trên cùng một màn hình.'
    ),
    p(
      [
        run('Cách mở màn hình đồng bộ: ', { bold: true, color: '0F172A' }),
        run(
          'Bấm menu "Đồng bộ & Nhập file" ở thanh bên trái (hoặc bấm nút xanh "Đồng bộ hóa đơn" ở góc trên bên phải) → Chọn đúng tên doanh nghiệp cần đồng bộ ở khung phía trên → Chọn tab "Kết nối Cổng Tổng cục Thuế".',
          { color: '334155' }
        ),
      ],
      { before: 40, after: 90 }
    ),

    h2('Bước 1: Đăng nhập & Kết nối Cổng Tổng cục Thuế (Cột bên trái)'),
    step(
      '1.1.',
      'Kiểm tra Tên đăng nhập (MST): ',
      'Hệ thống tự điền sẵn Mã số thuế của công ty đang chọn.'
    ),
    step(
      '1.2.',
      'Nạp hoặc nhập Mật khẩu Cổng Thuế: ',
      'Nếu bạn đã lưu mật khẩu khi tạo công ty, hệ thống sẽ hiện thông báo xanh "Đã tự động nạp mật khẩu đã lưu từ hồ sơ công ty" — bạn không cần nhập lại. Nếu chưa lưu, hãy nhập mật khẩu tài khoản trang hoadondientu.gdt.gov.vn và tích chọn "Lưu mật khẩu cổng thuế vào hồ sơ công ty này" để dùng cho các lần sau.'
    ),
    step(
      '1.3.',
      'Nhập Mã xác thực Captcha: ',
      'Quan sát chuỗi ký tự trong khung ảnh bên trái và gõ chính xác vào ô "Nhập ký tự bên trái" (phân biệt chữ hoa/thường nếu có). Nếu ảnh khó nhìn, bấm "Đổi mã Captcha" để tải mã mới.'
    ),
    step(
      '1.4.',
      'Xác thực kết nối: ',
      'Bấm nút "Đăng nhập & Kết nối Cổng Tổng cục Thuế". Khi thành công, màn hình sẽ hiện thông báo màu xanh xác nhận tên doanh nghiệp đã kết nối, đồng thời mở khóa nút đồng bộ ở cột bên phải.'
    ),
    embeddedFigure(
      3,
      'Bước 1 — Đăng nhập & Kết nối Cổng Hóa đơn điện tử Tổng cục Thuế',
      3,
      5.2
    ),

    h2('Bước 2: Chọn Tham số đồng bộ & Kéo hóa đơn về máy (Cột bên phải)', true),
    step(
      '2.1.',
      'Chọn khoảng thời gian đồng bộ: ',
      'Bấm nhanh một trong 3 nút gợi ý kỳ kê khai ("Tháng này", "Tháng trước", "Quý này") hoặc tự chọn ngày bắt đầu – ngày kết thúc tại 2 ô "Từ ngày" và "Đến ngày".'
    ),
    step(
      '2.2.',
      'Chọn Loại hóa đơn đồng bộ: ',
      'Mở danh sách chọn một trong 3 chế độ: "Cả hóa đơn mua vào & bán ra" (khuyến nghị), "Chỉ hóa đơn đầu vào (Mua vào)", hoặc "Chỉ hóa đơn đầu ra (Bán ra)".'
    ),
    step(
      '2.3.',
      'Tùy chọn hóa đơn máy tính tiền (SCO): ',
      'Giữ tích chọn ở mục "Bao gồm hóa đơn khởi tạo từ máy tính tiền (SCO)" để đảm bảo lấy đủ hóa đơn siêu thị, ăn uống, bán lẻ khởi tạo từ máy tính tiền.'
    ),
    step(
      '2.4.',
      'Chạy đồng bộ: ',
      'Bấm nút "Bắt đầu đồng bộ hóa đơn từ Tổng cục Thuế". Với các kỳ dài (ví dụ: Quý này), hệ thống tự động chia nhỏ thành từng chặng 30 ngày và hiển thị tiến trình ngay trên nút bấm (ví dụ: Đang đồng bộ Mua vào [1/6]...).'
    ),
    step(
      '2.5.',
      'Kiểm tra kết quả sau đồng bộ: ',
      'Khi hoàn tất, phần mềm thông báo rõ tổng số hóa đơn tìm thấy trên GDT, số hóa đơn mới đã lưu và số hóa đơn trùng đã tự động bỏ qua. Hóa đơn mới sẽ cập nhật ngay vào mục "Hóa đơn mua vào" và "Hóa đơn bán ra".'
    ),
    calloutBox(
      'Cơ chế Kiểm trùng tự động',
      'Bạn có thể yên tâm đồng bộ lại nhiều lần trong cùng một tháng hoặc quý. Phần mềm tự đối chiếu theo MST người bán, Mẫu số, Ký hiệu, Số hóa đơn và Mã CQT để bỏ qua hóa đơn đã tồn tại, tuyệt đối không gây trùng lặp dữ liệu.'
    ),
    embeddedFigure(
      4,
      'Bước 2 — Theo dõi tiến trình đồng bộ hóa đơn tự động theo từng chặng 30 ngày',
      4,
      5.05
    ),
    embeddedFigure(
      5,
      'Thông báo kết quả đồng bộ hoàn tất và cập nhật số hóa đơn mới về hệ thống',
      5,
      5.45
    ),

    // ==================== SECTION 4 + FIGURE 6 ====================
    h1('PHẦN 4.', 'Nhập hóa đơn hàng loạt từ tệp XML / ZIP / Excel', true),
    p(
      'Ngoài cách đồng bộ trực tiếp từ Cổng Thuế, SyncInvoice hỗ trợ nhập nhanh dữ liệu từ các tệp hóa đơn gốc do nhà cung cấp gửi qua email hoặc bảng kê xuất từ trang thuế.'
    ),
    step(
      1,
      'Mở tab nhập tệp: ',
      'Vào menu "Đồng bộ & Nhập file" → chọn công ty đích → chuyển sang tab "Nhập XML / ZIP / Excel GDT".'
    ),
    step(
      2,
      'Chọn chiều hóa đơn mặc định (khi nhập file Excel): ',
      'Chọn "Hóa đơn mua vào" hoặc "Hóa đơn bán ra" ở góc phải (riêng với tệp XML/ZIP, phần mềm tự nhận diện chiều hóa đơn theo MST của công ty).'
    ),
    step(
      3,
      'Chọn hoặc kéo thả tệp: ',
      'Kéo thả trực tiếp hoặc bấm vào vùng tải lên để chọn cùng lúc nhiều tệp .xml, gói .zip (Viettel S-Invoice, MISA, GDT...) hoặc bảng kê .xlsx / .csv.'
    ),
    step(
      4,
      'Kiểm tra bản xem trước & Lưu: ',
      'Phần mềm hiển thị bảng xem trước toàn bộ hóa đơn đọc được, đánh dấu rõ hóa đơn mới và hóa đơn đã trùng. Bấm nút "Lưu hóa đơn mới" để ghi vào hồ sơ công ty.'
    ),
    h2('Theo dõi Nhật ký đồng bộ & Xóa dữ liệu để đồng bộ lại'),
    bullet(
      'Tab Nhật ký đồng bộ: ',
      'Ghi lại lịch sử mọi lần đồng bộ GDT và nhập tệp (thời gian, công ty, kỳ đồng bộ, số lượng hóa đơn lấy về, trạng thái thành công/lỗi).'
    ),
    bullet(
      'Xóa dữ liệu đã đồng bộ: ',
      'Trong trường hợp cần làm sạch dữ liệu thử nghiệm để kéo lại từ đầu, bạn có thể dùng nút xóa dữ liệu đã đồng bộ theo từng công ty hoặc toàn bộ (danh sách công ty vẫn được giữ nguyên).'
    ),
    embeddedFigure(
      6,
      'Màn hình Nhập hàng loạt tệp XML / ZIP / Excel và bảng xem trước kiểm trùng',
      6,
      5.35
    ),

    // ==================== SECTION 5 & SECTION 6 ====================
    h1('PHẦN 5.', 'Quản lý Hóa đơn mua vào / bán ra & Xem chi tiết, In PDF', true),
    h2('5.1. Tra cứu, lọc và cập nhật trạng thái hạch toán'),
    bullet(
      'Chọn phân hệ: ',
      'Vào menu "Hóa đơn mua vào" (đầu vào) hoặc "Hóa đơn bán ra" (đầu ra). Dùng ô "Phạm vi doanh nghiệp" bên trái để lọc nhanh theo 1 công ty cụ thể hoặc xem tất cả.'
    ),
    bullet(
      'Tìm kiếm & bộ lọc nhanh: ',
      'Tìm theo số hóa đơn, ký hiệu, tên hoặc MST đối tác; lọc theo khoảng ngày lập, trạng thái hóa đơn (Hợp lệ, Điều chỉnh, Thay thế, Đã hủy) và trạng thái hạch toán (Chưa hạch toán, Đã hạch toán, Đã kê khai).'
    ),
    bullet(
      'Cập nhật trạng thái hàng loạt: ',
      'Tích chọn nhiều dòng hóa đơn để đánh dấu nhanh đã hạch toán/đã kê khai hoặc xuất riêng các dòng đã chọn ra file Excel.'
    ),

    h2('5.2. Xem chi tiết hóa đơn, kiểm tra MST & In thể hiện PDF'),
    p('Nhấp chuột vào bất kỳ dòng hóa đơn nào trong bảng để mở ngăn Chi tiết hóa đơn ở bên phải màn hình:'),
    bullet(
      'Xem đầy đủ thông tin tài chính: ',
      'Hiển thị chi tiết từng dòng hàng hóa/dịch vụ, đơn giá, thành tiền, chiết khấu thương mại, các khoản phí/lệ phí, tiền thuế GTGT và tổng tiền thanh toán.'
    ),
    bullet(
      'Bổ sung chi tiết dòng hàng: ',
      'Nếu hóa đơn kéo từ bảng tổng hợp chưa đủ dòng hàng hóa, bấm nút "Tải chi tiết từ Cổng Thuế" (khi đang có phiên đăng nhập Cổng Thuế) hoặc tải tệp .xml gốc trực tiếp vào hóa đơn đó.'
    ),
    bullet(
      'Kiểm tra MST đối tác: ',
      'Bấm nút xác minh MST ngay trên ngăn chi tiết để kiểm tra nhanh tình trạng hoạt động của nhà cung cấp/khách hàng.'
    ),
    bullet(
      'Xem & In hóa đơn (PDF): ',
      'Bấm nút "Xem & In hóa đơn" để mở mẫu thể hiện hóa đơn chuẩn, có thể in trực tiếp ra giấy hoặc chọn "Lưu dưới dạng PDF" để lưu trữ chứng từ.'
    ),

    h1('PHẦN 6.', 'Kiểm soát Cảnh báo rủi ro & Xuất Bảng kê GTGT / MISA'),
    h2('6.1. Kiểm tra Cảnh báo rủi ro hóa đơn'),
    p('Menu "Cảnh báo rủi ro" tự động lọc và tập hợp những hóa đơn cần kế toán đặc biệt lưu ý trước khi lên tờ khai thuế:'),
    bullet(
      'Hóa đơn bị hủy, bị thay thế hoặc bị điều chỉnh ',
      'để tránh kê khai nhầm chi phí/thuế đầu vào không hợp lệ.'
    ),
    bullet(
      'Hóa đơn có sai lệch công thức ',
      '(tiền hàng + thuế GTGT + phí − chiết khấu không khớp tổng tiền thanh toán).'
    ),
    bullet(
      'Đối tác có rủi ro về tình trạng MST ',
      '(ngừng hoạt động, bỏ địa chỉ kinh doanh hoặc chưa xác minh được MST).'
    ),
    bullet(
      'Hóa đơn thiếu thông tin bắt buộc ',
      '(thiếu mã CQT, thiếu MST đối tác hoặc trùng số hóa đơn).'
    ),

    h2('6.2. Xuất Bảng kê thuế GTGT & Mẫu nhập liệu phần mềm MISA'),
    p('Vào menu "Bảng kê & Xuất MISA" → chọn công ty và kỳ kê khai cần xuất, sau đó bấm nút tương ứng:'),
    styledTable(
      ['Loại báo cáo xuất Excel (.xlsx)', 'Mục đích sử dụng'],
      [
        [
          'Bảng kê 01-2/GTGT (Mua vào)',
          'Xuất đầy đủ ký hiệu, số HĐ, ngày lập, MST người bán, tiền hàng, thuế suất GTGT và tình trạng MST phục vụ kiểm tra & đối chiếu tờ khai.',
        ],
        [
          'Bảng kê 01-1/GTGT (Bán ra)',
          'Xuất bảng kê hóa đơn đầu ra (đã tự động loại trừ các hóa đơn hủy), sẵn sàng đối chiếu số liệu lên HTKK.',
        ],
        [
          'Mẫu nhập liệu MISA SME / AMIS',
          'Xuất tệp Excel định dạng chuẩn để nhập khẩu trực tiếp chứng từ mua hàng / bán hàng vào phần mềm kế toán MISA, giảm thiểu nhập tay.',
        ],
      ],
      [2950, CONTENT_WIDTH_DXA - 2950],
      { compact: true }
    ),

    // ==================== SECTION 7 & SECTION 8 (FITS CLEANLY ON FINAL PAGE) ====================
    h1('PHẦN 7.', 'Quản lý Dữ liệu cục bộ, Sao lưu & Khôi phục trên máy tính', true),
    p(
      'Vì toàn bộ dữ liệu kế toán được lưu 100% trên máy tính của bạn, SyncInvoice tích hợp sẵn trung tâm quản lý dữ liệu giúp bạn kiểm soát, sao lưu định kỳ và dễ dàng chuyển dữ liệu sang máy tính khác.'
    ),
    step(
      1,
      'Mở hộp thoại Dữ liệu cục bộ: ',
      'Bấm nút "Dữ liệu trên máy" trên thanh công cụ phía trên (hoặc biểu tượng ổ đĩa ở góc dưới cùng bên trái).'
    ),
    step(
      2,
      'Kiểm tra thống kê & thư mục lưu trữ: ',
      'Xem số lượng công ty, tổng số hóa đơn, dung lượng tệp dữ liệu và đường dẫn lưu trên ổ cứng (mặc định tại %APPDATA%\\SyncInvoice\\data). Bấm "Mở thư mục dữ liệu" để mở nhanh bằng Windows Explorer.'
    ),
    step(
      3,
      'Sao lưu dữ liệu định kỳ (.json): ',
      'Bấm nút "Tải tệp sao lưu (.json)" để xuất toàn bộ hồ sơ công ty và hóa đơn thành một tệp nén dạng SyncInvoice_SaoLuu_YYYYMMDD.json. Nên lưu tệp này vào USB, ổ D hoặc Google Drive cá nhân mỗi tuần/tháng.'
    ),
    step(
      4,
      'Khôi phục dữ liệu khi cài lại Windows hoặc đổi máy mới: ',
      'Trên máy mới đã cài SyncInvoice, mở mục "Dữ liệu trên máy" → bấm "Khôi phục từ tệp sao lưu (.json)" → chọn tệp đã sao lưu trước đó. Toàn bộ danh sách công ty và hóa đơn sẽ được khôi phục nguyên vẹn.'
    ),
    calloutBox(
      'Cơ chế bảo vệ chống hỏng dữ liệu tự động',
      'Mỗi khi bạn thêm công ty hoặc đồng bộ hóa đơn, SyncInvoice đều ghi dữ liệu theo cơ chế nguyên tử và tự động giữ lại bản dự phòng (.bak.json) tại máy để tránh mất dữ liệu khi máy tính bị tắt đột ngột hoặc mất điện.',
      'amber'
    ),

    h1('PHẦN 8.', 'Giải đáp nhanh (FAQ) & Hỗ trợ kỹ thuật'),
    styledTable(
      ['Tình huống gặp phải', 'Nguyên nhân & Cách xử lý nhanh'],
      [
        [
          'Cài đặt báo "Windows protected your PC"',
          'Bộ cài nội bộ chưa gắn chứng thư trả phí của Microsoft. Bấm "More info" → "Run anyway" để cài đặt bình thường, hoàn toàn an toàn.',
        ],
        [
          'Báo "Token GDT đã hết hạn" khi đang đồng bộ',
          'Phiên đăng nhập trên Cổng Tổng cục Thuế tự hết hạn sau một khoảng thời gian. Chỉ cần bấm "Đổi mã Captcha" và bấm đăng nhập lại ở cột 1.',
        ],
        [
          'Đăng nhập Cổng Thuế báo sai mật khẩu hoặc Captcha',
          'Kiểm tra lại phím Caps Lock/Unikey khi nhập Captcha (ưu tiên tắt bộ gõ tiếng Việt) và kiểm tra lại mật khẩu tài khoản hoadondientu.gdt.gov.vn.',
        ],
        [
          'Đồng bộ kỳ dài (cả Quý) có bị chậm không?',
          'Phần mềm tự động chia thành từng chặng 30 ngày và điều tiết tốc độ để tránh giới hạn truy vấn của Cổng Thuế. Nếu Cổng Thuế đang quá tải, phần mềm sẽ tự tạm nghỉ vài giây rồi tiếp tục.',
        ],
        [
          'Gỡ cài đặt hoặc cập nhật bản mới có mất dữ liệu không?',
          'Không. Thư mục dữ liệu tại %APPDATA%\\SyncInvoice\\data luôn được giữ nguyên khi gỡ cài đặt hoặc cài đè phiên bản mới.',
        ],
      ],
      [3050, CONTENT_WIDTH_DXA - 3050],
      { compact: true }
    ),

    calloutBox(
      'Kênh hỗ trợ kỹ thuật & Dịch vụ doanh nghiệp (Dịch vụ Lửa Việt)',
      'Trong quá trình cài đặt và sử dụng phần mềm SyncInvoice, nếu cần hỗ trợ kỹ thuật hoặc tư vấn Chữ ký số, Hóa đơn điện tử, Đăng ký/Thay đổi/Tạm ngưng/Giải thể doanh nghiệp, vui lòng liên hệ trực tiếp Zalo: 0337.339.577.',
      'teal'
    ),
  ];

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${body.join('\n    ')}
    <w:sectPr>
      <w:headerReference w:type="default" r:id="rIdHeader"/>
      <w:footerReference w:type="default" r:id="rIdFooter"/>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1020" w:right="1134" w:bottom="1020" w:left="1247" w:header="540" w:footer="540" w:gutter="0"/>
      <w:titlePg/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

const documentRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  ${MANUAL_IMAGES.map(
    (img) =>
      `<Relationship Id="${img.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${img.file}"/>`
  ).join('\n  ')}
</Relationships>`;

const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI"/>
        <w:color w:val="1E293B"/>
        <w:sz w:val="21"/>
        <w:szCs w:val="21"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
</w:styles>`;

const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:jc w:val="right"/>
      <w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="CBD5E1"/></w:pBdr>
    </w:pPr>
    ${run('Tài liệu Hướng dẫn sử dụng phần mềm SyncInvoice · Dịch vụ Lửa Việt', {
      italic: true,
      size: 18,
      color: '64748B',
    })}
  </w:p>
</w:hdr>`;

const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:jc w:val="center"/>
      <w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="CBD5E1"/></w:pBdr>
    </w:pPr>
    ${run('SyncInvoice — Hỗ trợ kỹ thuật Zalo: 0337.339.577   |   Trang ', {
      size: 18,
      color: '64748B',
    })}
    <w:fldSimple w:instr="PAGE"/>
    ${run(' / ', { size: 18, color: '64748B' })}
    <w:fldSimple w:instr="NUMPAGES"/>
  </w:p>
</w:ftr>`;

const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:dcterms="http://purl.org/dc/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>Hướng dẫn sử dụng phần mềm SyncInvoice</dc:title>
  <dc:creator>Dịch vụ Lửa Việt</dc:creator>
  <dc:description>Tài liệu hướng dẫn chi tiết các bước thao tác phần mềm SyncInvoice kèm ảnh minh họa thực tế.</dc:description>
  <dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:modified>
</cp:coreProperties>`;

const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>SyncInvoice Documentation Generator</Application>
</Properties>`;

async function main() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/document.xml', buildDocumentXml());
  zip.file('word/_rels/document.xml.rels', documentRelsXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/header1.xml', headerXml);
  zip.file('word/footer1.xml', footerXml);
  zip.file('docProps/core.xml', coreXml);
  zip.file('docProps/app.xml', appXml);

  for (const img of MANUAL_IMAGES) {
    const imgPath = path.resolve(imagesDir, img.file);
    if (!fs.existsSync(imgPath)) {
      throw new Error(`Missing manual screenshot image: ${imgPath}`);
    }
    zip.file(`word/media/${img.file}`, fs.readFileSync(imgPath));
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buffer);
  console.log(`Generated Word manual: ${outPath} (${Math.round(buffer.length / 1024)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
