-- Bệnh nhân: ngày sinh & giới tính (thông tin hành chính, đọc kết quả xét nghiệm theo tuổi/giới; xuất FHIR Patient).
CREATE TYPE "Gender" AS ENUM ('MALE', 'FEMALE', 'OTHER');
ALTER TABLE "users" ADD COLUMN "birth_date" DATE;
ALTER TABLE "users" ADD COLUMN "gender" "Gender";
