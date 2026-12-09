@echo off
title ExamGuard Fullstack ^& YOLO26 AI Launcher
chcp 65001 >nul
echo ========================================================
echo    ĐANG KHỞI ĐỘNG HỆ THỐNG KHẢO THÍ EXAMGUARD (YOLO26)
echo ========================================================
echo [1/4] Đang khởi chạy YOLO26 AI Service (Cổng 8000)...
start "ExamGuard - YOLO26 AI Service (Port 8000)" cmd /k "python ai-service/main.py"

timeout /t 2 >nul

echo [2/4] Đang khởi chạy Backend Node.js (Cổng 5000)...
start "ExamGuard - Backend (Port 5000)" cmd /k "node server/server.js"

echo [3/4] Đang khởi chạy Frontend Vite (Cổng 5174)...
start "ExamGuard - Frontend (Port 5174)" cmd /k "cd client && npm run dev"

timeout /t 3 >nul

echo [4/4] Đang kết nối Cloudflare Tunnel để tạo link HTTPS...
echo --------------------------------------------------------
echo Truy cập nội bộ trên máy này: http://localhost:5174
echo Đường link HTTPS công khai (nếu kết nối thành công): https://xxx.trycloudflare.com
echo Lưu ý: Nếu báo lỗi 429 (Cloudflare giới hạn tạo nhanh nhiều lần),
echo hãy chờ 5-10 phút rồi chạy lại lệnh tunnel hoặc dùng http://localhost:5174.
echo --------------------------------------------------------
.\cloudflared.exe tunnel --url http://localhost:5174
if errorlevel 1 (
  echo.
  echo [CẢNH BÁO] Cloudflare Tunnel chưa kết nối được ^(có thể do lỗi 429 giới hạn tần suất^).
  echo Hệ thống vẫn đang chạy bình thường tại: http://localhost:5174
)
pause
