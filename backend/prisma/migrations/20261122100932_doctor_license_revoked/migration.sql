-- Sở Y tế thu hồi giấy phép hành nghề (vĩnh viễn) — tách khỏi việc bệnh viện kết thúc làm việc của bác sĩ.
ALTER TABLE "users" ADD COLUMN "license_revoked" BOOLEAN NOT NULL DEFAULT false;
