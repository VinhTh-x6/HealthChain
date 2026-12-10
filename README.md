# HealthChain EHR

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.24-363636?style=flat-square&logo=solidity&logoColor=white)](https://soliditylang.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![HL7 FHIR](https://img.shields.io/badge/HL7_FHIR-R4-E34F26?style=flat-square)](https://hl7.org/fhir/R4/)

Hệ thống quản lý và chia sẻ hồ sơ sức khỏe giữa nhiều bệnh viện. Bệnh án được mã hóa ngay trên trình duyệt trước khi gửi đi, blockchain chỉ giữ hash và quyền truy cập để phát hiện dữ liệu bị sửa, còn bệnh nhân là người quyết định bác sĩ nào được xem hồ sơ nào và trong bao lâu.

![Màn hình bác sĩ và cổng bệnh nhân trên điện thoại](assets/screenshots/hero.png)

Dự án gồm 4 phần trong một monorepo npm workspaces:

- `contracts/` – smart contract `HealthChainRegistry` (Solidity 0.8.24, Hardhat, OpenZeppelin UUPS)
- `backend/` – API Express 5 + Prisma 7 + PostgreSQL 16, kèm worker neo hồ sơ lên chuỗi theo lô Merkle
- `frontend/` – Next.js 16 cho 4 vai trò: bệnh nhân, bác sĩ, quản lý bệnh viện, Sở Y tế
- `shared/` – schema HL7 FHIR R4, Shamir 2-of-3, Canonical JSON, Merkle tree dùng chung

## Bài toán

Hồ sơ của một người bệnh thường nằm rải rác ở nhiều bệnh viện. Khi chuyển viện thì phải mang giấy tờ theo hoặc mở toàn bộ hồ sơ cho bên kia, người có quyền vào cơ sở dữ liệu thì đọc được hết, và nếu ai đó sửa lén trong DB thì rất khó phát hiện vì log cũng nằm trong cùng hệ thống.

HealthChain xử lý theo hướng hybrid on-chain / off-chain:

- Nội dung bệnh án (FHIR R4) được mã hóa AES-256-GCM trên trình duyệt, mỗi hồ sơ một khóa riêng. Máy chủ chỉ lưu bản đã mã hóa.
- Trên chuỗi chỉ có hash của hồ sơ, gốc Merkle, quyền truy cập và nhật ký, không có tên, CCCD hay chẩn đoán. Sửa một byte trong kho lưu trữ là giao diện báo ngay.
- Bệnh nhân ký số (EIP-712) để cấp quyền cho từng bác sĩ theo loại hồ sơ và thời hạn, thu hồi lúc nào cũng được.
- Khi cấp cứu, bác sĩ mở được ngay phần thông tin tối thiểu (nhóm máu, dị ứng, bệnh nền, thuốc đang dùng). Bác sĩ trực lãnh đạo xác nhận sau và bệnh viện hậu kiểm.

## Chức năng chính

**Bệnh nhân**
- Xem kết quả khám, xét nghiệm, đơn thuốc, tiêm chủng của mọi bệnh viện ở cùng một chỗ
- Chia sẻ cho bác sĩ theo từng loại hồ sơ, có hạn dùng; thu hồi có hiệu lực ngay
- Xem ai đã mở hồ sơ của mình, nhận thông báo khi có người mở thông tin cấp cứu
- Đổi máy chỉ cần mật khẩu; quên mật khẩu thì khôi phục bằng mã QR được cấp lúc đăng ký

**Bác sĩ**
- Lập hồ sơ theo FHIR R4 với mã ICD-10, LOINC; đính chính thì tạo bản mới, bản cũ vẫn còn
- Hồ sơ được chia sẻ hiển thị kèm watermark tên người xem
- Mở thông tin cấp cứu (tối đa 5 lần/ngày, tự đóng sau 2 giờ)

**Bệnh viện và Sở Y tế**
- Sở Y tế cấp phép bệnh viện, thu hồi giấy phép hành nghề của bác sĩ
- Bệnh viện tiếp nhận bác sĩ, cho thôi việc (mất quyền xem ngay), phân công trực lãnh đạo, hậu kiểm ca cấp cứu
- Chỉ bệnh viện đang lưu trữ hồ sơ mới được tiêu hủy, phải kèm căn cứ

Ngoài ra có trang `/verify` công khai: ai cầm giấy tờ có mã QR cũng quét được để biết hồ sơ có đúng bản gốc không, mà không thấy nội dung.

![Cổng bệnh nhân trên điện thoại](assets/screenshots/patient-mobile.png)

## Chạy thử

Cần Node.js 22.12 trở lên, Docker Desktop (đang mở) và các cổng 3000, 4000, 5432, 8545 còn trống.

```powershell
npm install
npm run build:shared
npm run demo:prod
```

Đợi terminal in ra `✔ HealthChain EHR đã sẵn sàng` rồi mở http://localhost:3000. Lệnh này tự bật PostgreSQL bằng Docker Compose, bật Hardhat node, deploy contract, seed dữ liệu mẫu rồi chạy backend và frontend, không cần tạo `.env`. Mỗi lần chạy lại là dữ liệu về như ban đầu. Khi đang sửa code thì dùng `npm run demo` (chế độ dev).

Mật khẩu mọi tài khoản demo là `Demo@2026`:

| Vai trò | Email | Ghi chú |
|---|---|---|
| Sở Y tế | `admin@soyte.healthchain.demo` | |
| Quản lý Bệnh viện A | `qtv.bva@healthchain.demo` | Bệnh viện Đa khoa A |
| Quản lý Bệnh viện B | `qtv.bvb@healthchain.demo` | Bệnh viện Tuyến trên B |
| Bác sĩ A | `bs.tuan@bva.healthchain.demo` | BS. Trần Minh Tuấn, trực lãnh đạo BV A |
| Bác sĩ B1 | `bs.minh@bvb.healthchain.demo` | BS. Lê Hoàng Minh |
| Bác sĩ B2 | `bs.ha@bvb.healthchain.demo` | BS. Phạm Thu Hà, trực lãnh đạo BV B |
| Bệnh nhân | `nam.nguyen@healthchain.demo` | Nguyễn Văn Nam, CCCD `001090012345` |

Bệnh nhân có sẵn 4 hồ sơ do BS. Tuấn lập: gói thông tin cấp cứu, xét nghiệm máu, X-quang ngực và tiêm vắc xin viêm gan B. Bác sĩ Bệnh viện A đọc được luôn, bác sĩ Bệnh viện B phải được bệnh nhân chia sẻ mới xem được.

<details>
<summary>Các lệnh khác</summary>

| Lệnh | Tác dụng |
|---|---|
| `npm run demo` / `demo:prod` / `demo:api` | Chạy demo (dev / bản build / không có frontend) |
| `npm run test:all` | Chạy toàn bộ test |
| `npm run e2e:setup`, `npm run e2e` | Cài và chạy E2E (cần demo đang chạy) |
| `npm run bench:all` | Chạy 3 benchmark (cần demo đang chạy) |
| `npm run deploy:sepolia`, `deploy:amoy` | Deploy lên testnet |
| `npm run db:up`, `db:down`, `db:logs` | Quản lý container PostgreSQL |

</details>

## Kiến trúc

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 420}}}%%
flowchart TB
    FE["Trình duyệt (Next.js :3000)<br/>mã hóa hồ sơ, ký EIP-712"]
    BE["Backend (Express :4000)<br/>REST API, Outbox Worker, Event Indexer"]
    DB[("PostgreSQL + blob store<br/>chỉ lưu bản đã mã hóa")]
    SC[["HealthChainRegistry (UUPS)<br/>hash, gốc Merkle, quyền, nhật ký"]]

    FE -- "bản mã hóa + chữ ký" --> BE
    BE --> DB
    BE -- "neo gốc Merkle, chuyển chữ ký" --> SC
    SC -. "sự kiện" .-> BE
```

Luồng tạo một hồ sơ: bác sĩ nhập form, trình duyệt chuyển sang FHIR, tính hash, sinh khóa AES cho riêng hồ sơ đó rồi mã hóa. Khóa được bọc bằng RSA-OAEP cho bệnh nhân, cho bác sĩ lập và cho khóa lưu trữ của bệnh viện. Backend nhận bản mã hóa và trả về ngay, còn outbox worker gom nhiều hồ sơ thành một cây Merkle rồi neo gốc lên chuỗi bằng một giao dịch.

Bệnh nhân không cần cài ví: khóa ký được khôi phục từ mật khẩu, khóa gốc được chia Shamir 2-of-3 nên máy chủ một mình không mở được.

## Kiểm thử

`npm run test:all` chạy 351 test:

| Workspace | Số test |
|---|---|
| shared | 209 (FHIR, Shamir, Canonical JSON, Merkle) |
| contracts | 93 (52 nghiệp vụ, 38 kịch bản tấn công, 3 đo gas) |
| backend | 39 test tích hợp với DB và Hardhat node riêng |
| frontend | 10 test mã hóa phía client |

Các kịch bản tấn công nằm ở [contracts/test/SecurityAttacks.test.ts](contracts/test/SecurityAttacks.test.ts): giả mạo chữ ký, replay, chữ ký hết hạn, leo thang quyền, lạm dụng cấp cứu.

E2E viết bằng Playwright, chạy trên trình duyệt thật (`npm run e2e:setup` lần đầu, rồi `npm run e2e` khi demo đang chạy), gồm 5 kịch bản:

1. Lập hồ sơ, sửa dữ liệu trong kho lưu trữ và kiểm tra giao diện báo bị sửa
2. Chia sẻ theo loại hồ sơ, kiểm tra watermark, thu hồi quyền
3. Mở cấp cứu, trực lãnh đạo xác nhận, bệnh viện hậu kiểm
4. Đính chính tạo bản 2, bệnh viện tiêu hủy hồ sơ
5. Bệnh nhân đăng nhập trên máy mới, kiểm chứng hồ sơ bằng QR

Sau đó script quét 28 trang ở cỡ điện thoại và máy tính (56 lượt) để bắt lỗi console, tràn ngang và nút bấm quá nhỏ.

## Hiệu năng

Đo trên máy cá nhân (Intel Core i7-13650HX, Hardhat network) bằng `npm run bench:all`:

- Neo 100 hồ sơ bằng một lô Merkle tốn khoảng 76,6 nghìn gas, rẻ hơn khoảng 206 lần so với neo từng hồ sơ.
- Mã hóa một hồ sơ 1 MB trên trình duyệt mất khoảng 29 ms, phần lớn là bước chuẩn hóa JSON.
- 100 request tạo hồ sơ cùng lúc không lỗi, p95 khoảng 579 ms, neo xong bằng 2 giao dịch trong khoảng 1 giây.

<details>
<summary>Gas: neo từng hồ sơ so với gom lô Merkle</summary>

| Số hồ sơ | Từng hồ sơ: tổng gas | Merkle: tổng gas | Tiết kiệm |
|---:|---:|---:|---:|
| 10 | 1.578.268 | 76.647 | 95,14% |
| 50 | 7.891.196 | 76.647 | 99,02% |
| 100 | 15.782.572 | 76.647 | 99,51% |

</details>

## Hạn chế

- Bệnh nhân tự đăng ký bằng số CCCD, chưa xác minh qua VNeID hay tại quầy.
- Mọi bác sĩ đang làm ở một viện đều đọc được hồ sơ viện đó lưu trữ (mỗi lần xem vẫn ghi nhật ký), chưa chia theo khoa.
- Chưa có FHIR `Encounter`, nên "các lần khám" chỉ được gom theo ngày và cơ sở.
- Chỉ chia sẻ được cho từng bác sĩ, chưa chia sẻ cho cả bệnh viện.
- Sở Y tế đang giữ quyền nâng cấp contract, thực tế nên giao cho multi-sig có timelock.

Contract đã cấu hình sẵn cho Sepolia và Polygon Amoy (`npm run deploy:sepolia`, `npm run deploy:amoy`), khóa riêng đọc từ `.env` theo mẫu `.env.example`.
