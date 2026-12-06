# AI Business Workspace

Giao diện Tổng quan điều hành + API đọc dữ liệu từ D1. Chạy trên Cloudflare Workers (Static Assets).

## Cấu trúc
- `public/` giao diện (index.html, css/app.css, js/app.js)
- `src/index.ts` Worker, API `/api/dashboard`
- `schema.sql`, `seed.sql` bảng D1 và dữ liệu mẫu
- `wrangler.jsonc` cấu hình

## Cách đưa lên (làm trên trình duyệt)
1. GitHub: tạo repo **private**, tải các file này lên (Add file → Upload files, giữ nguyên thư mục).
2. Cloudflare Dashboard → Storage & Databases → D1 → tạo database `business-workspace`.
3. Trong D1 → Console: dán nội dung `schema.sql` rồi chạy; sau đó dán `seed.sql` và chạy.
4. Copy **Database ID**, sửa `database_id` trong `wrangler.jsonc` rồi commit.
5. Workers & Pages → Create → Import a repository → chọn repo. Lệnh deploy mặc định `npx wrangler deploy`.
6. Mở địa chỉ `*.workers.dev`. Dashboard sẽ hiện dữ liệu mẫu từ D1.
7. **Bảo vệ**: Zero Trust → Access → thêm ứng dụng cho domain này, chỉ cho email của bạn vào.

## Việc còn lại
- Các biểu đồ (donut, đường, Top 5), Thống kê nhanh, Công việc ưu tiên vẫn là số mẫu trong HTML.
- Công thức "Tỷ lệ đáp ứng" và "Tổng PCS" trong `src/index.ts` là tạm, cần thay khi chốt quy tắc PO/FC/DO.
- Các trang menu khác (Khách hàng, Đơn hàng...) chưa tạo.
