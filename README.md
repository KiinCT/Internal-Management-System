# WMS - Hệ thống quản lý công việc và vận hành nội bộ

Stack: **Angular 16** (frontend) · **NestJS 10** (backend) · **MongoDB** (Mongoose) · **JWT** (access + refresh token) · **RESTful API** · Git/GitHub.

## Cấu trúc

```
backend/    NestJS API  (prefix /api/v1, Swagger tại /api/docs)
frontend/   Angular 16 SPA (Angular Material, ng2-charts, CDK drag-drop)
docs/       Tài liệu bổ sung
```

## Yêu cầu

- Node.js 18+ (đã kiểm tra với 18.20.4)
- MongoDB 6+ đang chạy tại `mongodb://localhost:27017`

## Chạy nhanh

```powershell
# 1. Backend
cd backend
copy .env.example .env        # sau đó đổi JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
npm install
npm run seed:reset            # tạo dữ liệu mẫu (xóa dữ liệu cũ)
npm run start:dev             # http://localhost:3000/api/v1

# 2. Frontend (terminal khác)
cd frontend
npm install
npm start                     # http://localhost:4200 (proxy /api -> :3000)
```

Tài khoản demo:

| Email | Mật khẩu | Vai trò |
|---|---|---|
| admin@demo.com | Admin@123 | admin |
| director@demo.com | User@123 | director |
| manager.it@demo.com | User@123 | manager |
| dev1@demo.com | User@123 | staff |

### Thêm nhiều dữ liệu mẫu

```powershell
cd backend
npm run seed:more   # bổ sung dữ liệu, KHÔNG xóa dữ liệu cũ, chạy lại nhiều lần vẫn an toàn
```

Thêm: 4 phòng ban, 28 người dùng (mật khẩu `User@123`: `manager.kd/mkt/vh/cskh@demo.com`, `nv01`…`nv24@demo.com`), 8 dự án, khoảng 90 công việc kèm bình luận,
36 đơn phê duyệt đủ trạng thái (tạo qua `WorkflowsService` thật), 29 tài sản, 4 tài nguyên và khoảng 100 lịch đặt phòng.
Muốn làm lại từ đầu: `npm run seed:reset` rồi `npm run seed:more`.

## Tính năng

- **Xác thực:** JWT access token (15 phút) + refresh token xoay vòng (lưu hash, dùng lại token cũ sẽ thu hồi phiên), đổi mật khẩu, rate-limit đăng nhập.
- **Quên mật khẩu:** gửi link đặt lại qua email (hiệu lực 30 phút, dùng 1 lần, chỉ lưu hash của token). Admin có thể cấp mật khẩu tạm; người dùng được nhắc đổi mật khẩu sau khi đăng nhập.
- **Phân quyền:** `admin`, `director`, `manager`, `staff` kết hợp kiểm tra quyền theo từng bản ghi (dự án, công việc, đơn).
- **Dự án & công việc:** CRUD, việc con, checklist, bình luận có @nhắc tên, file đính kèm, ghi giờ, bảng Kanban kéo-thả, lọc/sắp xếp/phân trang.
- **Đề xuất & phê duyệt:** mẫu quy trình tùy chỉnh (trường form động, nhiều bước, người duyệt theo quản lý/vai trò/cá nhân, điều kiện số tiền), duyệt/từ chối/hủy, chống xử lý trùng.
- **Tài sản:** danh mục, cấp phát, thu hồi, lịch sử, xóa tài sản nhập nhầm (phải thu hồi trước).
- **Đặt phòng / tài nguyên:** lịch tuần, kiểm tra trùng lịch, sửa lịch (báo người tham dự khi đổi giờ/phòng), hủy lịch có thông báo.
- **Báo cáo:** tổng quan, theo trạng thái, quá hạn, khối lượng công việc, xu hướng hoàn thành.
- **Quản trị:** người dùng, phòng ban (cây), mẫu quy trình (xóa được mẫu chưa có đơn), tài nguyên, nhật ký thao tác (audit log, tự xóa sau 180 ngày).
- **Thông báo:** trong ứng dụng, polling 30 giây; xóa từng thông báo hoặc xóa toàn bộ thông báo đã đọc.
- **Nhắc việc tự động (mỗi giờ):** việc sắp đến hạn (24 giờ tới), việc vừa quá hạn, đơn chờ duyệt quá 2 ngày. Mỗi việc chỉ nhắc một lần (đổi hạn chót thì nhắc lại theo hạn mới). Admin chạy ngay được qua `POST /api/v1/reminders/run`.
- **Xuất Excel (CSV):** danh sách công việc, việc của tôi, đề xuất, tài sản, báo cáo việc quá hạn và khối lượng công việc. Xuất theo đúng bộ lọc đang chọn, có BOM UTF-8 để Excel hiển thị đúng tiếng Việt, chặn CSV injection.

## Lệnh hữu ích

| Thư mục | Lệnh | Tác dụng |
|---|---|---|
| backend | `npm run build` | Biên dịch |
| backend | `npm run seed` / `seed:reset` | Tạo dữ liệu mẫu |
| backend | `npm test` | Unit test (không cần MongoDB) |
| backend | `npm run test:e2e` | Test e2e, cần MongoDB; dùng database riêng `work_mgmt_e2e` (đổi bằng `MONGODB_URI_E2E`) và xóa sạch sau khi chạy |
| frontend | `npm run build` | Build production |

## Cấu hình email và nhắc việc

Các biến trong `backend/.env` (xem `.env.example`):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `APP_URL` | `http://localhost:4200` | URL frontend, dùng tạo link đặt lại mật khẩu |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | trống | Máy chủ SMTP. Để trống `SMTP_HOST` thì email chỉ được ghi ra log backend (tiện khi dev: link đặt lại mật khẩu nằm trong log) |
| `REMINDERS_ENABLED` | `true` | Bật/tắt nhắc việc tự động |
| `REMINDER_DUE_SOON_HOURS` | `24` | Nhắc việc sắp đến hạn trong bao nhiêu giờ tới |
| `REMINDER_PENDING_DAYS` | `2` | Đơn chờ duyệt quá bao nhiêu ngày thì nhắc người duyệt (lặp lại theo chu kỳ này) |

## Ghi chú

- File upload lưu tại `backend/uploads`, chặn các định dạng thực thi (.exe, .bat, .js, .html...).
- Dùng `bcryptjs` (thuần JS) thay `bcrypt` để tránh build native trên Windows.
- MongoDB chạy standalone nên không dùng transaction; các thao tác phê duyệt dùng cập nhật có điều kiện (`findOneAndUpdate`).
- Trước khi triển khai thật: đổi toàn bộ secret trong `.env`, đặt `CORS_ORIGIN` đúng domain, bật HTTPS.
