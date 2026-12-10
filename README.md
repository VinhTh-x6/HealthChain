<div align="center">
  <img src="assets/logo.svg" alt="HealthChain" width="80" height="80">
  <h1>HealthChain EHR</h1>
  <p>Quản lý và chia sẻ hồ sơ sức khỏe giữa nhiều bệnh viện,<br>mã hóa ngay trên trình duyệt và kiểm chứng bằng blockchain</p>

  <img src="https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Solidity-0.8.24-363636?style=flat-square&logo=solidity&logoColor=white" alt="Solidity">
  <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/HL7_FHIR-R4-E34F26?style=flat-square" alt="HL7 FHIR R4">

  <p>
    <a href="#giới-thiệu"><b>Giới thiệu</b></a>
    &nbsp;·&nbsp;
    <a href="#tính-năng"><b>Tính năng</b></a>
    &nbsp;·&nbsp;
    <a href="#ảnh-chụp"><b>Ảnh chụp</b></a>
    &nbsp;·&nbsp;
    <a href="#công-nghệ"><b>Công nghệ</b></a>
    &nbsp;·&nbsp;
    <a href="#cài-đặt"><b>Cài đặt</b></a>
    <br>
    <a href="#tài-khoản-demo"><b>Tài khoản demo</b></a>
    &nbsp;·&nbsp;
    <a href="#kiến-trúc"><b>Kiến trúc</b></a>
    &nbsp;·&nbsp;
    <a href="#kiểm-thử"><b>Kiểm thử</b></a>
    &nbsp;·&nbsp;
    <a href="#hiệu-năng"><b>Hiệu năng</b></a>
    &nbsp;·&nbsp;
    <a href="#hướng-phát-triển"><b>Hướng phát triển</b></a>
  </p>
</div>

![Màn hình bác sĩ và cổng bệnh nhân trên điện thoại](assets/screenshots/hero.png)

## Giới thiệu

Hồ sơ của một người bệnh thường nằm rải rác ở nhiều bệnh viện. Khi chuyển viện thì phải mang giấy tờ theo hoặc mở toàn bộ hồ sơ cho bên kia, người có quyền vào cơ sở dữ liệu thì đọc được hết, và nếu ai đó sửa lén trong DB thì rất khó phát hiện vì log cũng nằm trong cùng hệ thống.

HealthChain xử lý theo hướng hybrid on-chain / off-chain:

- Nội dung bệnh án (HL7 FHIR R4) được mã hóa AES-256-GCM ngay trên trình duyệt, mỗi hồ sơ một khóa riêng. Máy chủ chỉ lưu bản đã mã hóa.
- Trên chuỗi chỉ có hash của hồ sơ, gốc Merkle, quyền truy cập và nhật ký, không có tên, CCCD hay chẩn đoán. Sửa một byte trong kho lưu trữ là giao diện báo ngay.
- Bệnh nhân ký số (EIP-712) để cấp quyền cho từng bác sĩ theo loại hồ sơ và thời hạn, thu hồi lúc nào cũng được.
- Khi cấp cứu, bác sĩ mở được ngay phần thông tin tối thiểu (nhóm máu, dị ứng, bệnh nền, thuốc đang dùng). Bác sĩ trực lãnh đạo xác nhận sau và bệnh viện hậu kiểm.

## Tính năng

| Bệnh nhân | Bác sĩ | Bệnh viện và Sở Y tế |
|---|---|---|
| Xem hồ sơ của mọi bệnh viện ở một chỗ | Lập hồ sơ FHIR với mã ICD-10, LOINC | Sở Y tế cấp phép bệnh viện, thu hồi giấy phép bác sĩ |
| Chia sẻ theo loại hồ sơ, có hạn dùng, thu hồi ngay | Đính chính tạo bản mới, bản cũ vẫn còn | Bệnh viện tiếp nhận, cho thôi việc bác sĩ |
| Xem ai đã mở hồ sơ của mình | Xem hồ sơ được chia sẻ, có watermark tên người xem | Phân công trực lãnh đạo, hậu kiểm ca cấp cứu |
| Thẻ cấp cứu có mã QR, khôi phục mật khẩu bằng QR | Mở thông tin cấp cứu, tối đa 5 lần/ngày, tự đóng sau 2 giờ | Tiêu hủy hồ sơ kèm căn cứ |

Ngoài ra có trang `/verify` công khai: ai cầm giấy tờ có mã QR cũng quét được để biết hồ sơ có đúng bản gốc không, mà không thấy nội dung.

## Ảnh chụp

Cổng bệnh nhân trên điện thoại: trang chủ, chia sẻ hồ sơ và thẻ cấp cứu.

![Cổng bệnh nhân trên điện thoại](assets/screenshots/patient-mobile.png)

Bác sĩ mở thông tin cấp cứu khi bệnh nhân không tự cho phép được.

![Bác sĩ mở thông tin cấp cứu](assets/screenshots/doctor-emergency.png)

## Công nghệ

<p align="center">
  <img src="https://skillicons.dev/icons?i=nextjs,ts,react,tailwind,solidity,express,prisma,postgres,docker" alt="Next.js, TypeScript, React, Tailwind CSS, Solidity, Express, Prisma, PostgreSQL, Docker">
</p>

Repo là một monorepo npm workspaces gồm 4 phần:

| Thư mục | Nội dung | Công nghệ |
|---|---|---|
| `contracts/` | Smart contract `HealthChainRegistry` | Solidity 0.8.24, Hardhat, OpenZeppelin UUPS |
| `backend/` | REST API, worker neo hồ sơ theo lô Merkle, đọc sự kiện từ chuỗi | Express 5, Prisma 7, PostgreSQL 16, ethers v6 |
| `frontend/` | Giao diện cho bệnh nhân, bác sĩ, quản lý bệnh viện, Sở Y tế | Next.js 16, React 19, Tailwind CSS 4, shadcn/ui, Web Crypto API |
| `shared/` | Code dùng chung | Schema HL7 FHIR R4, Shamir 2-of-3, Canonical JSON, Merkle tree |

## Cài đặt

Cần Node.js 22.12 trở lên và Docker Desktop đã được bật sẵn (lệnh chạy demo dùng Docker để khởi động PostgreSQL). Các cổng 3000, 4000, 5432, 8545 phải còn trống.

```sh
git clone https://github.com/VinhTh-x6/HealthChain.git
cd HealthChain
npm install
npm run build:shared
npm run demo:prod
```

Đợi terminal in ra `✔ HealthChain EHR đã sẵn sàng` rồi mở http://localhost:3000.

Lệnh `demo:prod` tự bật PostgreSQL bằng Docker Compose, bật Hardhat node, deploy contract, seed dữ liệu mẫu rồi chạy backend và frontend, không cần tạo `.env`. Mỗi lần chạy lại là dữ liệu về như ban đầu. Khi đang sửa code thì dùng `npm run demo` (chế độ dev).

Các lệnh khác:

| Lệnh | Tác dụng |
|---|---|
| `npm run test:all` | Chạy toàn bộ test |
| `npm run e2e:setup`, `npm run e2e` | Cài và chạy E2E (cần Python 3.10+ và demo đang chạy) |
| `npm run bench:all` | Chạy 3 benchmark (cần demo đang chạy) |
| `npm run deploy:sepolia`, `deploy:amoy` | Deploy lên testnet, khóa đọc từ `.env` theo `.env.example` |
| `npm run db:up`, `db:down`, `db:logs` | Quản lý container PostgreSQL |

## Tài khoản demo

Mật khẩu chung là `Demo@2026`. Bản demo có nút "Demo: chuyển vai trò" ở góc màn hình để đổi nhanh giữa các tài khoản.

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

    classDef box fill:#F0FDFA,stroke:#0F766E,color:#134E4A
    classDef chain fill:#0F766E,stroke:#115E59,color:#FFFFFF
    class FE,BE,DB box
    class SC chain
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

E2E viết bằng Playwright, chạy trên trình duyệt thật với 5 kịch bản: phát hiện sửa lén dữ liệu, chia sẻ và thu hồi, cấp cứu, đính chính và tiêu hủy, đổi máy và kiểm chứng QR. Sau đó script quét 28 trang ở cỡ điện thoại và máy tính để bắt lỗi console, tràn ngang và nút bấm quá nhỏ.

## Hiệu năng

Đo trên máy cá nhân (Intel Core i7-13650HX, Hardhat network) bằng `npm run bench:all`:

| Phép đo | Kết quả |
|---|---|
| Neo 100 hồ sơ bằng một lô Merkle | ~76,6 nghìn gas, rẻ hơn ~206 lần so với neo từng hồ sơ |
| Mã hóa một hồ sơ 1 MB phía client (Web Crypto API, đo bằng Node.js) | ~29 ms, phần lớn là bước chuẩn hóa JSON |
| 100 request tạo hồ sơ cùng lúc | 0 lỗi, p95 ~579 ms, neo xong bằng 2 giao dịch trong ~1 giây |

## Hướng phát triển

- Xác minh CCCD qua VNeID khi bệnh nhân đăng ký
- Phân quyền xem hồ sơ theo khoa trong bệnh viện
- FHIR `Encounter` để gom các lần khám
- Chia sẻ cho cả một bệnh viện thay vì từng bác sĩ
- Giao quyền nâng cấp contract cho multi-sig có timelock

---

<div align="center">
  <p>Dữ liệu trong bản demo đều là dữ liệu giả lập, không phải thông tin của bệnh nhân thật.<br>Cảm ơn bạn đã ghé qua!</p>
  <a href="https://github.com/VinhTh-x6/HealthChain/issues"><img src="https://img.shields.io/badge/G%C3%B3p%20%C3%BD%20%2F%20b%C3%A1o%20l%E1%BB%97i-GitHub%20Issues-0F766E?style=flat-square&logo=github&logoColor=white" alt="Góp ý hoặc báo lỗi qua GitHub Issues"></a>
</div>
