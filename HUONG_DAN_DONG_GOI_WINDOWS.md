# Hướng dẫn đóng gói & phát hành cập nhật SyncInvoice (.exe)

Bản cài đặt Windows (`SyncInvoice-Setup-<PhiênBản>.exe`) hoạt động hoàn toàn độc lập trên máy tính của kế toán:

- **Lưu dữ liệu 100% ngay tại thư mục cài đặt:** Danh sách công ty, hóa đơn mua vào/bán ra, nhật ký đồng bộ được lưu cục bộ tại `<Thư mục cài đặt>\data\syncinvoice-db.json` (ví dụ `D:\SyncInvoice\data\syncinvoice-db.json`, tự động tạo bản dự phòng `.bak.json` mỗi lần ghi). Toàn bộ hóa đơn tải về còn được tự động sắp xếp thành từng tệp `.xml`, `.html`, `.pdf` riêng biệt trong thư mục `<Thư mục cài đặt>\data\HoSo_HoaDon\<MST - Tên công ty>\<Năm>\Tháng <MM>\<Mua vào|Bán ra>\` để kế toán dễ mở và tra cứu. (Nếu cài vào thư mục hệ thống chỉ đọc như `C:\Program Files`, phần mềm tự động chuyển sang `%APPDATA%\SyncInvoice\data`).
- **Không cần đăng nhập Google:** Kế toán cài xong mở phần mềm là sử dụng ngay, có nút **Kho tệp & Dữ liệu** để mở thư mục lưu trữ, **Sao lưu (.json)**, **Khôi phục (.json)** và **Kiểm tra cập nhật**.
- **Mật khẩu cổng thuế được mã hóa riêng cho từng máy:** Tự động sinh khóa AES-256 riêng tại máy kế toán.
- **Tự động nhận thông báo cập nhật & Banner từ xa:** Khi bạn chỉnh sửa trong mục **Banner & Cập nhật** trên bản Web, phần mềm `.exe` tại máy kế toán sẽ tự động nhận thông báo phiên bản mới, hiển thị danh sách tính năng mới và cho phép bấm **Đồng ý cập nhật ngay** để tải và cài đặt đè mà vẫn giữ nguyên dữ liệu.

---

## Cách 1: Tự động tạo file `.exe` & đăng GitHub Release bằng GitHub Actions

1. Tăng số `"version"` trong tệp `package.json` (ví dụ từ `"1.0.0"` lên `"1.0.1"`) rồi lưu lên GitHub (bấm **Save to GitHub** ngay trên AI Studio).
2. Mở kho GitHub trên trình duyệt (`https://github.com/luavietdigital/syncInvoice`, đảm bảo kho đang để chế độ **Public** để máy kế toán tải được trực tiếp) → chọn tab **Actions**.
3. Chọn quy trình **Build Windows Installer (.exe)** → bấm **Run workflow** (giữ nguyên tùy chọn tự động đăng GitHub Release được tick sẵn).
4. Chờ khoảng 2–3 phút hoàn tất:
   - Workflow tự động tạo mục **Releases** mới kèm tệp `SyncInvoice-Setup-1.0.1.exe` và mã `SyncInvoice-Setup-1.0.1.exe.sha256`.
   - Bạn có thể sao chép chuỗi `SHA-256` hiển thị ngay ở trang Summary của Action (nếu muốn tăng cường kiểm tra toàn vẹn tệp).

---

## Cách gửi thông báo cập nhật đến tất cả máy tính đang cài đặt

1. Đăng nhập bản Web SyncInvoice bằng tài khoản quản trị (`kdcd.viettel.bdh@gmail.com`).
2. Vào mục **Banner & Cập nhật** ở menu bên trái → chọn tab **Phát hành cập nhật Desktop (.exe)**.
3. Bấm **Thông báo phiên bản mới**:
   - Nhập số phiên bản khớp với GitHub Release (ví dụ `1.0.1`), bấm **Điền nhanh link GitHub Release** (hoặc dán link `.exe` từ mục Releases).
   - Nhập danh sách các tính năng mới / điều chỉnh đã hoàn thành.
   - Bật **Phát thông báo ngay** và bấm **Phát thông báo cập nhật**.
4. Khi kế toán mở phần mềm trên Windows, cửa sổ **"Đã có bản cập nhật mới"** kèm danh sách tính năng mới sẽ tự động bật lên. Kế toán bấm **Đồng ý cập nhật ngay** → phần mềm tự động tải bộ cài từ GitHub Releases, kiểm tra toàn vẹn tệp và mở trình cài đặt phiên bản mới trong khi vẫn giữ nguyên toàn bộ thư mục `data\`.

---

## Cách 2: Đóng gói trực tiếp trên máy tính Windows của bạn

1. Cài đặt **Node.js 20 LTS** tại https://nodejs.org (chỉ cần cài 1 lần).
2. Tải mã nguồn dự án về máy Windows và giải nén.
3. Nhấp đúp chuột vào tệp:
   `scripts\build-windows.bat`
4. Chờ script chạy xong 4 bước, thư mục `release\` sẽ tự động mở ra chứa tệp **`SyncInvoice-Setup-<PhiênBản>.exe`**.

---

## Lưu ý khi gửi file cài đặt cho kế toán lần đầu

- Vì file `.exe` chưa ký chứng thư số Code Signing thương mại của Microsoft, lần đầu chạy bộ cài Windows SmartScreen có thể hiện thông báo màu xanh *"Windows protected your PC"*. Hướng dẫn kế toán bấm **More info (Thông tin thêm)** → **Run anyway (Vẫn chạy)** để cài đặt bình thường.
- Bộ cài không yêu cầu quyền Administrator (`perMachine: false`), nên kế toán ở văn phòng bị khóa quyền cài đặt vẫn cài và chạy được bình thường.
- Khi gỡ cài đặt hoặc cập nhật phiên bản mới, thư mục dữ liệu `<Thư mục cài đặt>\data` (và `%APPDATA%\SyncInvoice\data` nếu dùng dự phòng) vẫn được giữ nguyên (`deleteAppDataOnUninstall: false`), không làm mất hóa đơn đã đồng bộ.
