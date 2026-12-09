# Hướng dẫn đóng gói SyncInvoice thành bộ cài Windows (.exe)

Bản cài đặt Windows (`SyncInvoice-Setup-1.0.0.exe`) hoạt động hoàn toàn độc lập trên máy tính của kế toán:

- **Lưu dữ liệu 100% tại máy tính kế toán:** Danh sách công ty, hóa đơn mua vào/bán ra, nhật ký đồng bộ được lưu cục bộ tại `%APPDATA%\SyncInvoice\data\syncinvoice-db.json` (tự động tạo bản dự phòng `.bak.json` mỗi lần ghi). Không gửi dữ liệu kế toán lên máy chủ đám mây.
- **Không cần đăng nhập Google:** Kế toán cài xong mở phần mềm là sử dụng ngay, có nút **Dữ liệu trên máy** để mở thư mục lưu trữ, **Sao lưu (.json)** và **Khôi phục (.json)**.
- **Mật khẩu cổng thuế được mã hóa riêng cho từng máy:** Tự động sinh khóa AES-256 riêng tại máy kế toán.
- **Banner quảng cáo dịch vụ vẫn tự động cập nhật từ xa:** Khi bạn thay đổi ảnh/nội dung/link trong mục **Quản trị Banner** trên bản Web, phần mềm `.exe` tại máy kế toán sẽ tự động tải banner mới từ Firebase (kể cả khi mất mạng vẫn giữ bản đệm hiển thị bình thường).

---

## Cách 1: Tự động tạo file `.exe` bằng GitHub Actions (Không cần cài gì trên máy)

1. Đẩy mã nguồn dự án lên kho GitHub của bạn (có thể bấm nút **Save to GitHub** ngay trên AI Studio).
2. Mở kho GitHub trên trình duyệt → chọn tab **Actions**.
3. Chọn quy trình **Build Windows Installer (.exe)** ở cột bên trái → bấm **Run workflow**.
4. Chờ khoảng 2–3 phút hoàn tất, kéo xuống mục **Artifacts** và tải về tệp **SyncInvoice-Windows-Installer** (bên trong có file `SyncInvoice-Setup-1.0.0.exe`).
5. Gửi file `.exe` này cho kế toán cài đặt và sử dụng.

---

## Cách 2: Đóng gói trực tiếp trên máy tính Windows của bạn

1. Cài đặt **Node.js 20 LTS** tại https://nodejs.org (chỉ cần cài 1 lần).
2. Tải mã nguồn dự án về máy Windows và giải nén.
3. Nhấp đúp chuột vào tệp:
   `scripts\build-windows.bat`
4. Chờ script chạy xong 4 bước, thư mục `release\` sẽ tự động mở ra chứa tệp **`SyncInvoice-Setup-1.0.0.exe`**.

---

## Lưu ý khi gửi file cài đặt cho kế toán lần đầu

- Vì file `.exe` chưa ký chứng thư số Code Signing thương mại của Microsoft, lần đầu chạy bộ cài Windows SmartScreen có thể hiện thông báo màu xanh *"Windows protected your PC"*. Hướng dẫn kế toán bấm **More info (Thông tin thêm)** → **Run anyway (Vẫn chạy)** để cài đặt bình thường.
- Bộ cài không yêu cầu quyền Administrator (`perMachine: false`), nên kế toán ở văn phòng bị khóa quyền cài đặt vẫn cài và chạy được bình thường.
- Khi gỡ cài đặt hoặc cập nhật phiên bản mới, thư mục dữ liệu `%APPDATA%\SyncInvoice\data` vẫn được giữ nguyên (`deleteAppDataOnUninstall: false`), không làm mất hóa đơn đã đồng bộ.
