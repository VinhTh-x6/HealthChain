import { id } from "ethers";

/**
 * DỮ LIỆU DEMO GIẢ LẬP — không phải dữ liệu thật. Giá trị on-chain (mã cơ sở, chỉ số tài khoản Hardhat,
 * CCCD/muối/ví bệnh nhân) PHẢI khớp `contracts/scripts/seed.ts` để hai bản seed dùng chung một trạng thái chuỗi.
 */
export const DEMO_PASSWORD = "Demo@2026";

export const DEMO_ADMIN = {
  key: "admin",
  email: "admin@soyte.healthchain.demo",
  fullName: "Sở Y tế (Quản trị hệ thống)",
  hardhatIndex: 0,
} as const;

export interface DemoDoctor {
  key: string;
  email: string;
  fullName: string;
  hardhatIndex: number;
}

export interface DemoFacility {
  key: string;
  code: string;
  name: string;
  address: string;
  admin: { key: string; email: string; fullName: string; hardhatIndex: number };
  doctors: DemoDoctor[];
  /** Bác sĩ được Quản lý bệnh viện phân công trực lãnh đạo (người duyệt ca cấp cứu) — khớp `dutyLeaderIndex` của contracts/scripts/seed.ts. */
  dutyLeaderKey: string;
}

export const DEMO_FACILITIES: DemoFacility[] = [
  {
    key: "A",
    code: "BV-A",
    name: "Bệnh viện Đa khoa A",
    address: "Số 1 Đường Giải Phóng, Hà Nội",
    admin: { key: "facilityAdminA", email: "qtv.bva@healthchain.demo", fullName: "Quản lý Bệnh viện Đa khoa A", hardhatIndex: 2 },
    doctors: [{ key: "doctorA", email: "bs.tuan@bva.healthchain.demo", fullName: "BS. Trần Minh Tuấn", hardhatIndex: 4 }],
    dutyLeaderKey: "doctorA",
  },
  {
    key: "B",
    code: "BV-B",
    name: "Bệnh viện Tuyến trên B",
    address: "Số 78 Đường Giải Phóng, Hà Nội",
    admin: { key: "facilityAdminB", email: "qtv.bvb@healthchain.demo", fullName: "Quản lý Bệnh viện Tuyến trên B", hardhatIndex: 3 },
    doctors: [
      { key: "doctorB1", email: "bs.minh@bvb.healthchain.demo", fullName: "BS. Lê Hoàng Minh", hardhatIndex: 5 },
      { key: "doctorB2", email: "bs.ha@bvb.healthchain.demo", fullName: "BS. Phạm Thu Hà", hardhatIndex: 6 },
    ],
    dutyLeaderKey: "doctorB2",
  },
];

export const DEMO_PATIENT = {
  key: "patientNam",
  email: "nam.nguyen@healthchain.demo",
  fullName: "Nguyễn Văn Nam",
  /** Khớp số CCCD: chữ số thứ 4 = 0 (nam, sinh thế kỷ 20), chữ số 5–6 = 90 (năm sinh 1990). */
  birthDate: "1990-04-12",
  gender: "MALE",
  cccd: "001090012345",
  salt: id("healthchain-demo:salt:nguyen-van-nam"),
  /** Ví ký EIP-712 demo suy ra tất định từ chuỗi công khai — CHỈ dùng cho demo local. */
  walletPrivateKey: id("healthchain-demo:patient-wallet:nguyen-van-nam"),
} as const;
