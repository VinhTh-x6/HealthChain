-- Bệnh nhân: mở khóa bằng mật khẩu (Share 2 bọc mật khẩu + Share 3 lưu ký); mã QR khôi phục (Share 1)
-- dùng để đặt lại mật khẩu — máy chủ chỉ lưu băm của bằng chứng một chiều, không thấy mảnh khóa.
ALTER TABLE "users" ADD COLUMN "recovery_proof_hash" TEXT;
