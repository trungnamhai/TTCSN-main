# ExamGuard — Hệ thống Thi Trắc Nghiệm Trực Tuyến & Giám sát Phòng thi AI

Dự án được tổ chức thành 4 phân hệ rõ ràng:
- `database/`: Chứa schema `db_exam_fixed.sql` (CSDL MySQL gồm bảng người dùng, môn học, ngân hàng câu hỏi, đề thi, ca thi, lượt thi, nhật ký vi phạm `proctoring_logs`) và `seed_teacher.sql`.
- `ai-service/`: Python + FastAPI + Uvicorn + Ultralytics **YOLO26** (`yolo26n.pt`) cung cấp endpoint `/health` và `/detect-phone` phát hiện điện thoại và vật thể nghi vấn (sách/tài liệu) kèm lọc chống nhận nhầm.
- `server/`: Node.js + Express + `mysql2` + JWT + `Socket.IO` (Xác thực, đăng ký ảnh hồ sơ khuôn mặt, duyệt check-in, tạo lượt thi, tự động lưu đáp án, chấm điểm, ghi `proctoring_logs` kèm ảnh bằng chứng, truyền luồng camera nhị phân và trạng thái chuyển tab thời gian thực).
- `client/`: ReactJS + Vite chạy ở cổng `5174`, tích hợp `@vladmandic/face-api` (TinyFaceDetector + 68-point Landmarks + ResNet 128-D) và `@tensorflow-models/coco-ssd` (dự phòng khi YOLO26 offline) cho các giao diện: `Trang giới thiệu & Đăng nhập`, `Bảng điều khiển Thí sinh`, `Check-in xác thực`, `Phòng thi`, và `Bảng điều khiển Giám sát Giảng viên`.

## Tài khoản mẫu
Sau khi khởi tạo CSDL bằng `database/db_exam_fixed.sql`:
- **Giảng viên**: `ThsPhamTheAnh` — Mật khẩu: `123456789`
- **Sinh viên mẫu**: `2024603201` (Bùi Minh Nhật) — Mật khẩu: `123456789`

## Đường dẫn giao diện
Giao diện sử dụng React Router:
- `/` (Trang giới thiệu & cổng đăng nhập)
- `/student/dashboard`, `/student/verify`, `/student/exam`
- `/teacher/dashboard`

Các trang dashboard và phòng thi yêu cầu phiên đăng nhập JWT tương ứng.
