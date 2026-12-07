# HealthChain EHR

**Hệ thống Quản lý & Chia sẻ Hồ sơ Sức khỏe Liên cơ sở Y tế** theo kiến trúc **Hybrid On-chain / Off-chain**:
dữ liệu bệnh án chuẩn **HL7 FHIR R4** được **mã hóa ngay trên trình duyệt** (mỗi hồ sơ một khóa riêng), chỉ dấu vân tay
(hash / Merkle Root) và quyền truy cập được neo lên Blockchain. Bệnh nhân tự cấp & thu hồi quyền cho từng bác sĩ, theo
từng mục, có thời hạn. Cấp cứu dùng cơ chế **Break-Glass** "mở ngay, kiểm soát sau": bác sĩ cấp cứu xem ngay Gói sinh tồn, **bác sĩ trực lãnh đạo** của bệnh viện xác nhận sau. Vai trò của
Sở Y tế, Quản lý bệnh viện và bác sĩ bám theo **Luật Khám bệnh, chữa bệnh 2023** (xem [mục 5.1](#51-căn-cứ-pháp-lý-của-các-vai-trò));
dữ liệu sức khỏe được xử lý theo nguyên tắc bảo vệ dữ liệu cá nhân nhạy cảm của **Nghị định 13/2023/NĐ-CP**.

> Đặc tả đầy đủ: [docs/SPEC.md](docs/SPEC.md) · Rà soát bảo mật Smart Contract: [contracts/SECURITY_REVIEW.md](contracts/SECURITY_REVIEW.md)

---

## Mục lục

1. [Kiến trúc 4 tầng](#1-kiến-trúc-4-tầng)
2. [Cải tiến so với hệ thống cũ](#2-cải-tiến-so-với-hệ-thống-cũ)
3. [Cài đặt & chạy trên Windows](#3-cài-đặt--chạy-trên-windows)
4. [Tài khoản demo](#4-tài-khoản-demo)
5. [Kịch bản trình bày (3 màn, khoảng 7 phút)](#5-kịch-bản-trình-bày-3-màn-khoảng-7-phút)
6. [Benchmark 3 chiều](#6-benchmark-3-chiều)
7. [Kiểm thử](#7-kiểm-thử)
8. [Triển khai Testnet (Sepolia / Polygon Amoy)](#8-triển-khai-testnet-sepolia--polygon-amoy)
9. [Cấu trúc thư mục](#9-cấu-trúc-thư-mục)
10. [Xử lý sự cố](#10-xử-lý-sự-cố)

---

## 1. Kiến trúc 4 tầng

```text
+-------------------------------------------------------------------------+
| TẦNG 1: FRONTEND (Next.js App Router + Web Crypto API)          :3000   |
| • Cổng Sở Y tế / Quản lý BV    | Bác sĩ (Desktop) | Bệnh nhân (Mobile) |
| • Mã hóa Per-Record AES-256-GCM + Envelope Encryption (RSA-OAEP 2048)   |
| • Ký EIP-712 bằng ví cục bộ (không cần MetaMask) | Shamir 2-of-3        |
| • Dynamic Watermark khi xem bệnh án | QR kiểm chứng công khai /verify   |
+------------------------------------+------------------------------------+
                                     | HTTPS / REST (chỉ ciphertext)
                                     v
+-------------------------------------------------------------------------+
| TẦNG 2: BACKEND (Express + TypeScript + Prisma)                 :4000   |
| • Validate HL7 FHIR R4 (zod) | JWT | Relayer gửi chữ ký EIP-712         |
| • Outbox Worker: gom lô Merkle Tree + quản lý nonce + retry tự động     |
| • Event Indexer: đồng bộ sự kiện Blockchain → PostgreSQL để đọc nhanh   |
+--------------------+------------------------------------+---------------+
                     |                                    |
                     v                                    v
+--------------------------------------+  +-------------------------------+
| TẦNG 3: OFF-CHAIN STORAGE     :5432  |  | TẦNG 4: BLOCKCHAIN (EVM) :8545|
| • PostgreSQL 16: tài khoản, ciphertext|  | • HealthChainRegistry (UUPS)  |
|   bệnh án, wrapped DEK, outbox_jobs, |  | • Cơ sở y tế & bác sĩ         |
|   indexed_audit_logs                 |  | • Neo hash & Merkle Root      |
| • Blob store mã hóa (adapter sẵn cho |  | • Quyền theo mục + thời hạn   |
|   IPFS / MinIO)                      |  | • Break-Glass + rate limit    |
+--------------------------------------+  +-------------------------------+
```

| Tầng | Công nghệ | Thư mục |
|---|---|---|
| Frontend | Next.js 16 (App Router), Tailwind, shadcn/ui, lucide-react, Be Vietnam Pro, Web Crypto API, ethers v6 | [frontend/](frontend/) |
| Backend | Express, Prisma 7, PostgreSQL 16, ethers v6, zod, JWT, bcryptjs | [backend/](backend/) |
| Off-chain storage | PostgreSQL 16 (docker compose) + blob store cục bộ | [docker-compose.yml](docker-compose.yml), `backend/storage/` |
| Blockchain | Solidity 0.8.24, Hardhat, OpenZeppelin Upgradeable (UUPS, AccessControl, EIP712, ReentrancyGuard) | [contracts/](contracts/) |
| Thư viện dùng chung | FHIR R4 schema (zod), Shamir 2-of-3 trên GF(256), Canonical JSON + SHA-256, Merkle Tree | [shared/](shared/) |

**8 nguyên tắc bảo mật bất biến** (chi tiết ở [docs/SPEC.md](docs/SPEC.md) §3):

1. **Zero PHI on-chain:** chuỗi chỉ chứa `patientDidHash = keccak256(cccd + salt)`, `recordHash`, `merkleRoot`, `categoryBitmask`, quyền và nhật ký truy cập.
2. **Mã hóa phía client theo từng hồ sơ:** mỗi hồ sơ có một DEK `AES-256-GCM` riêng. Backend chỉ thấy ciphertext và DEK đã bọc.
3. **Gasless EIP-712:** bệnh nhân ký trên trình duyệt, backend chỉ chuyển tiếp. Contract kiểm tra chủ sở hữu, `nonce` và `deadline` để chống giả mạo và replay.
4. **Quyền chi tiết, có hạn, thu hồi tức thì:** quyền được kiểm tra đồng thời theo mục, theo hạn, theo trạng thái thu hồi và trạng thái của bác sĩ. Bản đính chính sau khi thu hồi dùng DEK mới (Key Rotation).
5. **Break-Glass an toàn:** việc cứu chữa không chờ hệ thống: bác sĩ cấp cứu **mở ngay** Gói sinh tồn (qua Shamir 2-of-3), bệnh nhân được báo ngay, có giới hạn số lần mỗi ngày và tự hết hạn sau 2 giờ. **Bác sĩ trực lãnh đạo** do bệnh viện phân công xác nhận sau (contract chặn người khác); "không xác nhận" đóng quyền ngay. Quản lý bệnh viện luôn phải hậu kiểm.
6. **Versioning & Crypto-Shredding:** đính chính tạo bản `v+1` liên kết `previousRecordHash`. Hồ sơ do bệnh viện bắt buộc lưu trữ nên bệnh nhân không tự xóa. Chỉ Quản lý của bệnh viện đang lưu trữ được tiêu hủy, kèm căn cứ hợp pháp: hệ thống hủy ciphertext cùng mọi khóa và đánh dấu `SHREDDED` trên chuỗi.
7. **Outbox:** HTTP trả về ngay `PENDING_ANCHOR`. Worker gom lô Merkle và tự retry.
8. **Không dùng thuật ngữ mật mã trên giao diện bệnh nhân:** chi tiết kỹ thuật chỉ nằm trong mục mở rộng "Xem chi tiết kiểm chứng kỹ thuật".

## 2. Cải tiến so với hệ thống cũ

| Vấn đề | HIS / EHR tập trung truyền thống | HealthChain EHR |
|---|---|---|
| Lưu trữ dữ liệu | Plaintext trong CSDL của từng bệnh viện. Ai có quyền DB là đọc được | Ciphertext `AES-256-GCM`, mỗi hồ sơ một khóa riêng. Server không bao giờ có khóa gốc |
| Sửa lén dữ liệu nội bộ | Khó phát hiện vì log nằm cùng hệ thống bị sửa | Hash được neo Merkle trên Blockchain. Chỉ cần sửa 1 byte là màn hình báo đỏ **"Cảnh báo: dữ liệu bị sửa đổi"** |
| Chia sẻ liên viện | Chuyển giấy/CD hoặc mở toàn bộ hồ sơ, không theo dõi được | Bệnh nhân cấp quyền **theo từng mục** (xét nghiệm, chẩn đoán hình ảnh…) **có thời hạn**, ký số trên điện thoại |
| Thu hồi quyền | Thủ công, không tức thì | Hiệu lực ngay trên chuỗi. Bản đính chính sau đó dùng khóa mới nên bác sĩ cũ không đọc được |
| Truy vết người xem | Log nội bộ, có thể xóa | Nhật ký on-chain bất biến. Bệnh nhân xem lượt truy cập theo thời gian thực |
| Rò rỉ khi xem | Chụp màn hình không truy vết được | **Dynamic Watermark** hiển thị tên bác sĩ, cơ sở, thời điểm và mã giao dịch trên mọi trang hồ sơ |
| Cấp cứu khi bệnh nhân bất tỉnh | "Phá khóa" không kiểm soát, hoặc không truy cập được | **Break-Glass**: bác sĩ cấp cứu xem ngay **Gói sinh tồn** trong 2 giờ, bệnh nhân được báo ngay, trực lãnh đạo xác nhận sau và bệnh viện hậu kiểm (Sở Y tế giám sát) |
| Mất thiết bị / quên mật khẩu | Quản trị viên reset (và đọc được dữ liệu) | Đổi máy: **chỉ cần mật khẩu**. Quên mật khẩu: đặt lại bằng **mã QR khôi phục** in lúc đăng ký. Bên dưới là Shamir 2-of-3 (mảnh bọc mật khẩu, mảnh lưu ký, mã QR), máy chủ một mình không mở được |
| Đính chính bệnh án | Ghi đè, mất lịch sử | Tạo phiên bản mới liên kết bản cũ. Cả hai đều truy vết được |
| Tiêu hủy hồ sơ | Xóa mềm, bản sao còn trong backup | **Crypto-Shredding** do bệnh viện lưu trữ thực hiện kèm căn cứ (lập nhầm người bệnh, hết hạn lưu trữ, quyết định cơ quan có thẩm quyền): hủy ciphertext và mọi khóa giải mã, đánh dấu `SHREDDED` trên chuỗi, bệnh nhân thấy lý do |
| Xác minh giấy tờ bên thứ ba | Gọi điện xác nhận | Quét **QR** → trang `/verify/[recordId]` công khai đối chiếu Blockchain (không lộ nội dung) |
| Chuẩn dữ liệu | Định dạng riêng từng hãng | **HL7 FHIR R4** (DiagnosticReport, Observation, MedicationRequest, Immunization, AllergyIntolerance…), mã ICD-10 và LOINC |
| Bác sĩ lập hồ sơ nghỉ việc | Hồ sơ vẫn trong HIS của viện | Mỗi hồ sơ được mã hóa thêm một bản cho **khóa lưu trữ của bệnh viện**: bác sĩ đang làm việc ở viện vẫn đọc được, người đã nghỉ thì mất quyền ngay |

## 3. Cài đặt & chạy trên Windows

### Yêu cầu

| Phần mềm | Phiên bản | Ghi chú |
|---|---|---|
| Node.js | **≥ 22.12** (đã kiểm thử 24.x) | kèm npm |
| Docker Desktop | bản mới | chạy PostgreSQL 16. Mở Docker Desktop trước khi chạy demo |
| Python | ≥ 3.10 | chỉ cần cho E2E Playwright |
| Cổng trống | 3000, 4000, 5432, 8545 | frontend, API, PostgreSQL, Hardhat |

### Chạy nhanh (PowerShell)

```powershell
git clone <repo-url> HealthChain; cd HealthChain
npm install                      # cài toàn bộ workspace (shared, contracts, backend, frontend)
npm run build:shared             # biên dịch thư viện dùng chung (lần đầu)

npm run demo:prod                # khởi động TOÀN BỘ stack (bản build ổn định để trình bày)
# hoặc: npm run demo             # chế độ dev (next dev, sửa code nóng)
```

Khi terminal in **"✔ HealthChain EHR đã sẵn sàng"**, mở <http://localhost:3000>. Nhấn `Ctrl+C` để dừng và dọn mọi tiến trình con.

Bạn không cần tạo file `.env` để chạy demo. Script [scripts/demo-stack.mjs](scripts/demo-stack.mjs) tự đặt các biến cần thiết và chạy lần lượt:

1. `docker compose up -d --wait` để bật PostgreSQL 16 và chờ healthcheck.
2. Bật Hardhat node `:8545`, hoặc dùng lại node đang chạy.
3. Deploy `HealthChainRegistry` (UUPS proxy), ghi kết quả vào `contracts/deployments/localhost.json`.
4. **Reset DB sạch** (drop schema + `prisma migrate deploy`), xóa blob store, rồi seed tài khoản và hồ sơ demo. Các mảnh khóa demo được ghi vào `backend/prisma/demo-output/demo-secrets.json`.
5. Bật Backend API `:4000` với `DEMO_MODE=true`. Outbox Worker và Event Indexer chạy cùng tiến trình.
6. Bật Frontend `:3000` với `NEXT_PUBLIC_DEMO_MODE=true` và `NEXT_PUBLIC_DEMO_PASSWORD=Demo@2026` (mật khẩu chỉ được đưa vào bản build demo, bản chạy thật không chứa). Chế độ này bật nút "Demo: chuyển vai trò", nút "Giả lập sửa dữ liệu lưu trữ" và nút "Demo: điền mã mẫu" ở trang khôi phục.

Mỗi lần chạy `npm run demo*` sẽ tạo lại dữ liệu demo sạch. Biến thể `npm run demo:api` chỉ chạy tầng 2–4 (không bật frontend).

### Lệnh tiện ích ở thư mục gốc

| Lệnh | Tác dụng |
|---|---|
| `npm run demo` / `demo:prod` / `demo:api` | Khởi động stack demo (dev / build / không frontend) |
| `npm run test:all` | Chạy lần lượt: test shared → test contracts → build + test backend → build + lint + test frontend |
| `npm run test:shared` · `test:contracts` · `test:backend` · `test:frontend` | Test từng workspace |
| `npm run e2e:setup` · `npm run e2e` | Cài và chạy E2E Playwright (cần stack đang chạy) |
| `npm run bench:all` | Chạy cả 3 benchmark (cần stack đang chạy, xem mục 6) |
| `npm run chain:node` · `chain:deploy` | Hardhat node / deploy local thủ công |
| `npm run deploy:sepolia` · `deploy:amoy` | Deploy testnet (mục 8) |
| `npm run db:up` · `db:down` · `db:logs` | Quản lý container PostgreSQL |

## 4. Tài khoản demo

Mật khẩu chung cho mọi tài khoản: **`Demo@2026`**. Trong demo, nút **"Demo: chuyển vai trò"** (cuối thanh bên trái của mỗi cổng; trên thanh đầu trang chủ; góc dưới phải trang đăng nhập) cho phép đổi vai trò nhanh. Nút này vẫn đăng nhập thật bằng mật khẩu (lấy từ `NEXT_PUBLIC_DEMO_PASSWORD` lúc build) và không tồn tại ở bản chạy thật.

| Vai trò | Email | Họ tên / Đơn vị | Cổng |
|---|---|---|---|
| Sở Y tế (Admin) | `admin@soyte.healthchain.demo` | Sở Y tế (Quản trị hệ thống) | `/admin` |
| Quản lý Bệnh viện A | `qtv.bva@healthchain.demo` | Quản lý Bệnh viện Đa khoa A | `/admin` |
| Quản lý Bệnh viện B | `qtv.bvb@healthchain.demo` | Quản lý Bệnh viện Tuyến trên B | `/admin` |
| Bác sĩ A | `bs.tuan@bva.healthchain.demo` | BS. Trần Minh Tuấn, BV Đa khoa A | `/doctor` |
| Bác sĩ B1 | `bs.minh@bvb.healthchain.demo` | BS. Lê Hoàng Minh, BV Tuyến trên B | `/doctor` |
| Bác sĩ B2 | `bs.ha@bvb.healthchain.demo` | BS. Phạm Thu Hà, BV Tuyến trên B (**trực lãnh đạo**) | `/doctor` |
| Bệnh nhân | `nam.nguyen@healthchain.demo` | Nguyễn Văn Nam, CCCD `001090012345` | `/patient` |

Dữ liệu seed sẵn cho bệnh nhân Nguyễn Văn Nam gồm 4 hồ sơ do BS. Tuấn (Bệnh viện A) lập: Gói sinh tồn (nhóm máu **O+**, dị ứng **Penicillin**), phiếu xét nghiệm máu, phiếu X-quang ngực và mũi 3 vắc xin viêm gan B. Bác sĩ của Bệnh viện A đọc được các hồ sơ này; bác sĩ bệnh viện khác phải được bệnh nhân chia sẻ. Bác sĩ trực lãnh đạo được phân công sẵn: **BS. Tuấn** ở Bệnh viện A, **BS. Hà** ở Bệnh viện B (Quản lý bệnh viện đổi được ở trang **Bác sĩ**).

Việc của từng vai trò:

| Vai trò | Làm gì trong hệ thống | Không làm |
|---|---|---|
| Sở Y tế | Cấp phép / đình chỉ hoạt động bệnh viện (kèm tài khoản Quản lý bệnh viện), **thu hồi giấy phép hành nghề** của bác sĩ (vĩnh viễn, toàn mạng), giám sát nhật ký cấp cứu toàn tỉnh | Không thêm bác sĩ thay bệnh viện, không xác nhận ca cấp cứu, không ký hậu kiểm thay bệnh viện, không tiêu hủy hồ sơ, không đổi được ví ký của bệnh nhân |
| Quản lý bệnh viện | Tiếp nhận bác sĩ (mới, hoặc chuyển từ viện khác đến), **kết thúc làm việc** của bác sĩ tại viện, phân công bác sĩ trực lãnh đạo, hậu kiểm ca cấp cứu, lưu trữ và tiêu hủy hồ sơ của viện | Không đọc được nội dung bệnh án, không thu hồi giấy phép hành nghề |
| Bác sĩ | Lập và đính chính hồ sơ, xem hồ sơ được chia sẻ, mở thông tin cấp cứu (tối đa 5 lần/ngày); bác sĩ trực lãnh đạo xác nhận sau các ca cấp cứu (không giới hạn số lượt) | Không tự xác nhận ca của chính mình; chuyển viện thì không mang theo quyền xem cũ |
| Bệnh nhân | Xem hồ sơ, cấp và thu hồi quyền xem, xem nhật ký truy cập, khôi phục khóa | Không tự xóa hồ sơ bệnh án (bệnh viện bắt buộc lưu trữ) |

> **Bệnh nhân đăng nhập trên trình duyệt mới:** chỉ cần mật khẩu. Trình duyệt dùng mật khẩu mở mảnh khóa nằm trong gói
> khóa, lấy thêm mảnh do dịch vụ lưu ký giữ, ghép lại thành khóa rồi lưu vào IndexedDB của trình duyệt đó.
>
> **Quên mật khẩu** (`/recovery`, nút "Đặt lại mật khẩu" ở trang đăng nhập): nhập email, mã QR khôi phục và mật khẩu mới.
>
> - **Nhanh:** bấm **"Demo: điền mã mẫu"** sau khi nhập email bệnh nhân demo. Nút gọi
>   `GET /api/demo/recovery-share?email=…`; route chỉ tồn tại khi `DEMO_MODE=true` và chỉ trả mã của bệnh nhân demo.
> - **Thủ công:** dán `patient.masterKeyShares.share1` trong `backend/prisma/demo-output/demo-secrets.json`.
>
> Máy chủ chỉ nhận bằng chứng một chiều của mã QR, không nhận chính mã. Sau khi đặt lại, hệ thống cấp **mã QR mới**,
> mã cũ hết hiệu lực. Lưu ý: thử luồng này sẽ đổi mật khẩu của bệnh nhân demo; chạy lại `npm run demo` để về dữ liệu gốc.

## 5. Kịch bản trình bày (3 màn, khoảng 7 phút)

Cả buổi chỉ cần **Bệnh nhân Nguyễn Văn Nam**, **2 bác sĩ Bệnh viện B** (BS. Lê Hoàng Minh trực cấp cứu, BS. Phạm Thu Hà trực lãnh đạo), **Quản lý Bệnh viện B** và **Sở Y tế** (hai vai này chỉ xuất hiện ở cuối màn 3).
Hồ sơ cũ của bệnh nhân (phiếu xét nghiệm máu, phiếu X-quang ngực, mũi tiêm viêm gan B) do Bệnh viện A tạo sẵn trong dữ liệu seed, nên lúc đầu bác sĩ Bệnh viện B **chưa xem được**.

### Chuẩn bị (trước giờ trình bày)

1. Mở Docker Desktop, chạy `npm run demo:prod`, mở `http://localhost:3000`.
2. Đăng nhập bệnh nhân **một lần** và khôi phục khóa theo mục 4. Khóa được lưu trong trình duyệt, nên các lần chuyển vai sau không phải khôi phục lại.
3. Chỉ dùng **một cửa sổ**. Đổi người bằng nút **"Demo: chuyển vai trò"** ở cuối thanh bên trái (trang chủ: thanh đầu trang; trang đăng nhập: góc dưới bên phải). Mỗi lần đổi, nói to "giờ em chuyển sang vai …".

### Câu mở đầu (30 giây)

> Hồ sơ bệnh án nằm rải rác ở nhiều bệnh viện và gặp 3 vấn đề: **bị sửa lén**, **bị xem trộm**, **cấp cứu không xem được**.
> Nhóm em dùng blockchain để giải quyết đúng 3 vấn đề đó. Nội dung bệnh án được mã hóa ngay trên máy và nằm ngoài chuỗi.
> Trên chuỗi chỉ lưu **dấu vân tay (hash)** của hồ sơ và **quyền truy cập**, không có thông tin cá nhân nào.

### Màn 1: Chống sửa lén (BS. Hà, khoảng 2 phút)

| Thao tác | Nói gì |
|---|---|
| Chuyển sang **BS. Hà (B2)**, vào **Tạo hồ sơ mới**, nhập CCCD `001090012345`, bấm **Tìm** | |
| Chọn **Kết quả xét nghiệm**, nhập tên dịch vụ và kết luận. Thêm chỉ số: mã LOINC `2345-7`, tên Glucose, giá trị `7.2`, đơn vị `mmol/L`. Bấm **Ký xác nhận & lưu** | "Hồ sơ được mã hóa ngay trên trình duyệt theo chuẩn FHIR. Máy chủ chỉ nhận bản đã mã hóa." |
| Đợi vài giây tới khi hiện **"Hồ sơ hợp lệ"**. Mở **Xem chi tiết kiểm chứng kỹ thuật** | "Hash của hồ sơ được gom cùng các hồ sơ khác thành cây Merkle. Chỉ gốc cây được ghi lên chuỗi, đây là mã giao dịch." |
| Bấm **Giả lập sửa dữ liệu lưu trữ**, chọn **Sửa dữ liệu**, rồi tải lại trang | "Giả sử người quản trị cơ sở dữ liệu lén sửa một chỉ số." |
| Màn hình báo đỏ **"Hồ sơ này đã bị thay đổi"** | "Hash tính lại không khớp với hash trên chuỗi nên hệ thống phát hiện ngay. Không ai sửa được dữ liệu trên chuỗi." |

### Màn 2: Bệnh nhân làm chủ quyền xem (khoảng 2,5 phút)

| Thao tác | Nói gì |
|---|---|
| Chuyển sang **BS. Minh (B1)**, vào **Bệnh nhân**, tìm CCCD `001090012345` | "BS. Minh ở bệnh viện khác, chưa xem được hồ sơ cũ: màn hình chỉ báo có hồ sơ mà bác sĩ chưa được xem." |
| Chuyển sang **Bệnh nhân**, vào **Chia sẻ hồ sơ**, chọn **BS. Lê Hoàng Minh**. Chỉ bật **Xét nghiệm**, tắt các mục khác, chọn **24 giờ**, bấm **Xác nhận chia sẻ** rồi nhập mật khẩu | "Bệnh nhân ký số ngay trên điện thoại, không cần cài ví. Quyền gồm loại hồ sơ và thời hạn, được ghi lên smart contract." |
| Chuyển sang **BS. Minh**, ở **Bàn làm việc** chọn tab **Được chia sẻ**, mở phiếu **Tổng phân tích tế bào máu & Glucose** | "Bác sĩ xem được, có watermark mang tên mình để chống chụp màn hình phát tán. Phiếu X-quang vẫn không xem được vì bệnh nhân không chia sẻ." |
| Chuyển sang **Bệnh nhân**, vào **Nhật ký**: thấy BS. Minh vừa xem. Ở tab **Quyền & thay đổi**, bấm **Thu hồi**, chọn **Dừng chia sẻ** | "Mọi lượt xem đều được ghi lại. Bệnh nhân thu hồi bất cứ lúc nào." |
| Chuyển sang **BS. Minh**, mở lại phiếu xét nghiệm | Hiện **"Bạn không có quyền xem hồ sơ này"**. "Smart contract kiểm tra quyền ở mỗi lần xem, nên thu hồi có hiệu lực ngay." |

### Màn 3: Cấp cứu mở ngay, trực lãnh đạo xác nhận sau (khoảng 2,5 phút)

| Thao tác | Nói gì |
|---|---|
| **BS. Minh** vào **Cấp cứu**, tìm CCCD, chọn lý do **Bất tỉnh**, bấm **Mở thông tin cấp cứu**, chọn **Mở ngay** | "Bệnh nhân bất tỉnh, không tự chia sẻ được. Việc cứu chữa không chờ ai duyệt: bác sĩ cấp cứu xem ngay, giống cơ chế break-glass của các hệ thống bệnh án điện tử." |
| Gói sinh tồn tự hiện ra | "Chỉ mở thông tin cấp cứu (nhóm máu **O+**, dị ứng **Penicillin**…), không lộ xét nghiệm hay X-quang. Quyền tự đóng sau 2 giờ, mỗi bác sĩ mở tối đa 5 lần mỗi ngày." |
| Chuyển sang **Bệnh nhân**: trang chủ hiện cảnh báo đỏ **"Thông tin cấp cứu của bạn đang được mở"** | "Bệnh nhân được báo ngay lúc mở." |
| Chuyển sang **BS. Hà (trực lãnh đạo)**, vào **Cấp cứu**, bấm **Xác nhận**, chọn **Ký & xác nhận** | "Lịch trực lãnh đạo do Quản lý bệnh viện phân công và được ghi lên smart contract. Người trực xác nhận sau; nếu thấy không phải cấp cứu thì bấm **Không xác nhận** kèm ghi chú, quyền xem đóng ngay. Bác sĩ khác bấm sẽ bị contract từ chối." |
| Chuyển sang **Quản lý BV B**, vào **Hậu kiểm cấp cứu**, bấm **Ghi kết luận hậu kiểm**, nhập kết luận, chọn **Ký số & hoàn tất** | "Bệnh viện nơi xảy ra ca cấp cứu phải rà soát lại. Kết luận cũng được ghi lên chuỗi." |
| Chuyển sang **Sở Y tế**, vào **Giám sát cấp cứu** | "Sở Y tế chỉ giám sát: thấy mọi ca cấp cứu của các bệnh viện và đã hậu kiểm hay chưa, nhưng không xác nhận hay ký thay bệnh viện." |

### Kết thúc (30 giây)

Chiếu bảng gas ở mục 6.1: gom hồ sơ thành lô Merkle giảm khoảng **95%** chi phí khi neo 10 hồ sơ và khoảng **99,5%** khi neo 100 hồ sơ.

### Nếu còn thời gian

- **Đính chính hồ sơ:** BS. Hà mở hồ sơ vừa tạo, bấm **Đính chính (tạo bản 2)**, nhập lý do, bấm **Ký số & tạo bản 2**, rồi **Xem bản 1**. Lịch sử không bị ghi đè.
- **Hủy hồ sơ:** chuyển sang **Quản lý BV A**, vào **Lưu trữ hồ sơ**, ở dòng phiếu X-quang bấm **Hủy hồ sơ**, chọn căn cứ **Hồ sơ lập nhầm người bệnh**, nhập số biên bản, gõ `HỦY HỒ SƠ`, chọn **Ký số & hủy hồ sơ**. Nội dung và mọi khóa bị xóa, trên chuỗi chỉ còn dấu "đã hủy" và băm của căn cứ. Bệnh nhân mở lại hồ sơ thấy bệnh viện nào đã hủy và lý do. Căn cứ "hết thời hạn lưu trữ" bị khóa vì hồ sơ chưa đủ 10 năm.
- **Bệnh viện lưu trữ hồ sơ, không phụ thuộc bác sĩ lập:** chuyển sang **Quản lý BV A**, vào **Bác sĩ**, bấm **Thêm bác sĩ** (vd `bs.hai@bva.healthchain.demo`, mật khẩu `Demo@2026`). Đăng nhập bằng tài khoản vừa tạo, tìm bệnh nhân theo CCCD `001090012345`: bác sĩ mới đọc được cả 4 hồ sơ BS. Tuấn đã lập mà bệnh nhân không phải chia sẻ, vì đó là hồ sơ Bệnh viện A lưu trữ. Câu nói: *"Hồ sơ bệnh án thuộc bệnh viện. Bác sĩ lập có nghỉ việc thì đồng nghiệp vẫn đọc được, còn người đã nghỉ thì mất quyền ngay. Bác sĩ viện khác vẫn phải được bệnh nhân chia sẻ."*
- **Sổ tiêm chủng:** BS. Tuấn tạo hồ sơ mới loại **Tiêm chủng** (gõ "Vắc xin cúm mùa", mũi 1/1). Bệnh nhân thấy trên điện thoại dạng "Vắc xin cúm mùa · Mũi 1/1"; mũi viêm gan B có sẵn hiện "Mũi 3/3 · Đủ mũi theo phác đồ".
- **Kiểm chứng công khai:** mở `/verify` (không cần đăng nhập) để người ngoài tự kiểm tra hồ sơ thật hay giả mà không thấy nội dung.
- **Mất điện thoại:** bệnh nhân vào **Tài khoản**, bấm **Quên thiết bị này**, rồi đăng nhập lại: chỉ cần mật khẩu là hồ sơ mở lại. Câu nói: *"Giống Proton Mail hay 1Password: mật khẩu mở khóa trên mọi máy, mã QR in ra là dự phòng khi quên mật khẩu. Chìa khóa bị chia 3 phần nên kể cả bên vận hành hệ thống, hay kẻ lấy được cơ sở dữ liệu, cũng không đọc được bệnh án."*

### Câu hỏi hội đồng hay hỏi

- **"Blockchain ở đâu, sao giao diện không thấy?"** Người dùng cuối không cần biết blockchain, giống như dùng ngân hàng không cần biết SQL. Phần chuỗi khối nằm trong mục **Xem chi tiết kiểm chứng kỹ thuật** trên mỗi hồ sơ: mã giao dịch, gốc Merkle, trạng thái trên chuỗi.
- **"Sao không lưu cả bệnh án lên chuỗi?"** Dữ liệu trên chuỗi công khai và không xóa được, trái với Nghị định 13/2023 về dữ liệu cá nhân. Chuỗi chỉ cần giữ hash để chứng minh hồ sơ không bị sửa.
- **"Bệnh nhân có phải trả phí gas không?"** Không. Bệnh nhân chỉ ký (EIP-712), máy chủ gửi giao dịch thay và trả phí.
- **"Sao bác sĩ cấp cứu không phải chờ duyệt?"** Ngoài đời, cấp cứu không chờ thủ tục: điều trị bắt đầu ngay, thông tin chỉ để hỗ trợ quyết định (dị ứng thuốc, thuốc đang dùng). Vì vậy hệ thống cho xem ngay, còn việc chống lạm dụng nằm ở cảnh báo tức thời cho bệnh nhân, giới hạn 5 lần/ngày, trực lãnh đạo xác nhận sau và bệnh viện hậu kiểm.
- **"Sao Sở Y tế không xác nhận cấp cứu?"** Ngoài đời, việc kiểm soát trong ca cấp cứu thuộc người trực lãnh đạo của bệnh viện, không phải cơ quan quản lý nhà nước. Sở Y tế cấp phép, đình chỉ và thanh tra. Vì vậy hệ thống cho Sở xem mọi ca cấp cứu nhưng không cho ký thay.
- **"Sao bệnh nhân không tự xóa được hồ sơ? Nghị định 13 có quyền xóa dữ liệu mà."** Quyền xóa có ngoại lệ khi luật khác bắt buộc lưu trữ. Hồ sơ bệnh án phải được bệnh viện lưu trữ (tối thiểu 10 năm trong hệ thống này), nên chỉ bệnh viện tiêu hủy khi có căn cứ. Bệnh nhân vẫn kiểm soát **ai được xem**, và thấy mọi lần tiêu hủy trong nhật ký.
- **"Nếu trực lãnh đạo tự mở cấp cứu thì sao?"** Vẫn mở được ngay. Contract không cho ai tự xác nhận ca của chính mình, nên ca đó chuyển thẳng cho Quản lý bệnh viện hậu kiểm.
- **"Quản lý bệnh viện có đọc được bệnh án không?"** Trên giao diện và API thì không: quản lý chỉ thấy thông tin quản lý (bệnh nhân, loại hồ sơ, ngày lập) để lưu trữ và tiêu hủy, máy chủ không trả nội dung bệnh án cho tài khoản quản lý. Quản lý có giữ khóa lưu trữ của bệnh viện, nhưng chỉ để giao cho bác sĩ mới.
- **"Bác sĩ lập hồ sơ nghỉ việc thì bệnh viện còn đọc được không?"** Còn. Mỗi hồ sơ được mã hóa thêm một bản cho khóa lưu trữ của bệnh viện. Khóa đó được giao riêng cho từng bác sĩ đang làm việc ở viện. Bác sĩ nghỉ việc bị xóa phần khóa của mình và máy chủ ngừng trả hồ sơ ngay. Bác sĩ viện khác vẫn phải được bệnh nhân chia sẻ.
- **"Bác sĩ nghỉ việc thì sao? Khác gì thu hồi giấy phép?"** Bệnh viện bấm **Kết thúc làm việc**: bác sĩ mất quyền ngay, nhưng giấy phép hành nghề còn, nên bệnh viện khác tiếp nhận lại được (mục **Tiếp nhận bác sĩ chuyển đến**). Quyền xem cũ không đi theo: contract chỉ tính quyền cấp sau lần tiếp nhận mới, và hồ sơ bác sĩ đã lập ở viện cũ vẫn thuộc viện cũ. Còn **Thu hồi giấy phép** là của Sở Y tế (Điều 28): vĩnh viễn, không viện nào tiếp nhận lại được.
- **"Sao giới hạn cấp cứu chỉ tính người mở?"** Mọi ca cấp cứu của một viện đều qua một người trực lãnh đạo. Nếu tính cả lượt xác nhận thì cả viện chỉ được 5 ca mỗi ngày. Giới hạn đặt ở người mở để chặn lạm dụng; người xác nhận đã bị kiểm soát bằng hậu kiểm.
- **"Sở Y tế có đổi được ví ký của bệnh nhân không?"** Không. Bản trước có hàm cho Sở xoay ví bệnh nhân, nhưng hàm đó cho phép Sở tự cấp quyền xem thay bệnh nhân nên đã bị bỏ. Khôi phục khóa (bằng mật khẩu, hoặc mã QR khi quên mật khẩu) dựng lại đúng ví cũ.

> Muốn chạy lại từ đầu: dừng stack (`Ctrl+C`) rồi chạy lại `npm run demo:prod` để có dữ liệu sạch.
> Kiểm thử tự động `npm run e2e` (mục 7) chạy đầy đủ 5 kịch bản (thêm đính chính, tiêu hủy, khôi phục khóa) và dùng thêm BS. Tuấn, Quản lý BV A.

### 5.1. Căn cứ pháp lý của các vai trò

Bảng dưới ghi rõ điều luật nào đã được đối chiếu nguyên văn và điều nào mới dựa trên tóm tắt, để khi bảo vệ không trích dẫn quá mức.

| Chức năng trong hệ thống | Căn cứ | Mức độ đối chiếu |
|---|---|---|
| Sở Y tế cấp, đình chỉ giấy phép hoạt động của bệnh viện (`registerFacility`, `setFacilityStatus`) | Luật Khám bệnh, chữa bệnh số 15/2023/QH15, Điều 51 (giấy phép hoạt động) | Đã đọc điều luật |
| Sở Y tế thu hồi giấy phép hành nghề, vĩnh viễn (`revokeDoctor`) | Luật KCB 2023, Điều 28 (giấy phép hành nghề) | Đã đọc điều luật |
| Bệnh viện tiếp nhận / kết thúc làm việc của bác sĩ tại viện (`registerDoctor`, `endDoctorEmployment`); Sở không thêm bác sĩ thay | Quan hệ làm việc giữa cơ sở và người hành nghề; Luật KCB 2023 quy định người hành nghề đăng ký hành nghề tại cơ sở | **Chưa đọc nguyên văn** điều khoản đăng ký hành nghề; đây là cách phân vai theo thực tế vận hành bệnh viện |
| Bác sĩ trực lãnh đạo xác nhận sau ca cấp cứu (`setDutyLeader`, `reviewEmergencyAccess`) | Luật KCB 2023, quy định về chế độ trực và người trực lãnh đạo quyết định trường hợp khẩn cấp (Điều 15, Điều 61) | **Chưa đọc nguyên văn**, dựa trên tóm tắt; cần kiểm tra lại trước khi trích dẫn |
| Bệnh viện lưu trữ hồ sơ, người bệnh không tự xóa; tiêu hủy theo căn cứ (`shredRecord`) | Luật KCB 2023, Điều 69 (hồ sơ bệnh án) | **Chưa đọc nguyên văn**; con số 10 năm là thời hạn tối thiểu thường áp dụng, cần đối chiếu văn bản hướng dẫn |
| Hồ sơ bệnh án điện tử | Thông tư 13/2025/TT-BYT | Tham khảo |
| Quyền xóa dữ liệu cá nhân có ngoại lệ khi luật khác yêu cầu lưu trữ | Nghị định 13/2023/NĐ-CP (quyền xóa dữ liệu); Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 | **Chưa đọc nguyên văn** điều khoản ngoại lệ |
| Mở Gói sinh tồn khi bệnh nhân bất tỉnh, không cần bệnh nhân đồng ý | Nghị định 13/2023/NĐ-CP, Điều 17 (xử lý không cần sự đồng ý, trường hợp khẩn cấp bảo vệ tính mạng); Luật BVDLCN 91/2025/QH15, Điều 19 khoản 1 | Tham khảo |
| Dữ liệu sức khỏe là dữ liệu cá nhân nhạy cảm, phải được bảo vệ (mã hóa, không đưa lên chuỗi) | Nghị định 13/2023/NĐ-CP; Luật BVDLCN 91/2025/QH15, Điều 26 | Tham khảo |

### 5.2. Hạn chế đã biết (nói thẳng khi bảo vệ)

| Hạn chế | Vì sao chấp nhận trong đồ án | Hướng làm thật |
|---|---|---|
| Bệnh nhân **tự đăng ký** bằng số CCCD, hệ thống chưa xác minh CCCD đó đúng là của người đăng ký | Không có quyền truy cập hệ thống định danh quốc gia | Xác thực qua **VNeID** (định danh điện tử mức 2), hoặc bệnh viện xác minh trực tiếp lần đầu (đối chiếu CCCD tại quầy tiếp đón) rồi mới kích hoạt tài khoản |
| Mọi bác sĩ **đang làm việc** ở viện đọc được hồ sơ viện lưu trữ, chưa phân theo khoa / nhóm điều trị (mỗi lần xem vẫn ghi nhật ký on-chain) | Đúng nguyên tắc hồ sơ thuộc cơ sở; đủ để minh họa | Phân quyền theo khoa / đợt điều trị; xoay khóa lưu trữ của viện khi nhân sự nghỉ việc |
| Chưa có tài nguyên **lượt khám** (FHIR `Encounter`); giao diện bác sĩ chỉ gom "Các lần khám" theo ngày + cơ sở | Hệ thống tập trung vào chia sẻ liên viện, không thay HIS | Thêm FHIR `Encounter` để gom khám, xét nghiệm, đơn thuốc của cùng một lần khám |
| Chia sẻ theo **từng bác sĩ**, chưa chia sẻ cho cả bệnh viện | Đơn giản, dễ thu hồi | Thêm consent cấp cơ sở (mọi bác sĩ đang làm việc ở viện được chọn) |
| Mỗi bệnh viện chỉ có **một** người trực lãnh đạo tại một thời điểm, chưa có lịch trực theo ca | Đủ để minh họa quy trình xác nhận | Lịch trực nhiều người, tự chuyển theo ca |
| Sở Y tế đồng thời là **bên vận hành nền tảng** (quyền nâng cấp hợp đồng) | Demo dùng một ví cho gọn | Quyền nâng cấp giao cho **Multi-sig** hoặc đơn vị vận hành độc lập, có độ trễ (timelock) |
| Lộ khóa ví ký thì chưa xoay được ví trên chuỗi | Đã bỏ hàm cho Sở xoay ví vì rủi ro chiếm quyền | Luồng xoay ví do chính bệnh nhân ký bằng ví cũ (hoặc 2/3 mảnh khóa) |

Các giới hạn khác: tuổi hồ sơ tính theo ngày lập trên hệ thống; hội đồng tiêu hủy được thể hiện bằng số biên bản/quyết định nhập kèm, không mô phỏng quy trình họp.

## 6. Benchmark 3 chiều

Đo ngày **2026-12-05** trên Intel Core i7-13650HX, Windows 11, Node.js v24.20, Hardhat network (chainId 31337),
Solidity 0.8.24 (optimizer 200, EVM cancun). Kết quả thô (JSON) được ghi khi chạy lại:

| Benchmark | Lệnh | File kết quả |
|---|---|---|
| Gas | `npm run bench:gas` | `contracts/bench/results/gas-benchmark.json` |
| Crypto overhead | `npm run bench:shared` | `shared/bench/results/crypto-benchmark.json` |
| Throughput & latency | `npm run bench:concurrency` (cần PostgreSQL + Hardhat `:8545` + đã seed, tức stack demo đang chạy) | `backend/bench/results/concurrency-<thời điểm>.json` |

### 6.1. Gas: neo từng hồ sơ so với Merkle Batch

`N × anchorSingleRecord` so với `1 × anchorMerkleBatch` ([contracts/test/GasBenchmark.test.ts](contracts/test/GasBenchmark.test.ts)). Mỗi lần chạy đều kiểm chứng Merkle proof on-chain.

| Số hồ sơ | Single: tổng gas | Single: gas/hồ sơ | Merkle: tổng gas | Merkle: gas/hồ sơ | Tiết kiệm | Rẻ hơn |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 1.578.268 | 157.826 | 76.647 | 7.664 | **95,14%** | 20,6× |
| 50 | 7.891.196 | 157.823 | 76.647 | 1.532 | **99,02%** | 103,0× |
| 100 | 15.782.572 | 157.825 | 76.647 | 766 | **99,51%** | 205,9× |

Chi phí một lô Merkle là hằng số (~76,6 nghìn gas) bất kể số hồ sơ, nên càng gom nhiều hồ sơ thì chi phí mỗi hồ sơ càng giảm.

### 6.2. Crypto overhead: AES-256-GCM + RSA-OAEP + Shamir 2-of-3

Đơn vị: mili-giây, Web Crypto API chạy trên Node.js ([shared/bench/crypto.bench.ts](shared/bench/crypto.bench.ts)). "Tạo hồ sơ" gồm Canonical JSON + SHA-256, sinh DEK, mã hóa AES-256-GCM, bọc DEK bằng RSA-OAEP-2048 và chia Shamir 2-of-3. "Đọc hồ sơ" gồm mở DEK bằng RSA-OAEP và giải mã AES.

| Kích thước hồ sơ | Thao tác | Số lần | Mean | p50 | p95 |
|---|---|---:|---:|---:|---:|
| 10 KB | Canonical JSON + SHA-256 | 200 | 0,208 | 0,183 | 0,327 |
| | AES-256-GCM mã hóa / giải mã | 200 | 0,053 / 0,042 | 0,047 / 0,037 | 0,091 / 0,078 |
| | **Tạo hồ sơ (trọn gói)** | 200 | **0,453** | 0,435 | 0,604 |
| | **Đọc hồ sơ (trọn gói)** | 200 | **0,623** | 0,603 | 0,724 |
| 100 KB | Canonical JSON + SHA-256 | 100 | 2,775 | 2,414 | 3,922 |
| | AES-256-GCM mã hóa / giải mã | 100 | 0,107 / 0,118 | 0,104 / 0,110 | 0,138 / 0,162 |
| | **Tạo hồ sơ (trọn gói)** | 100 | **3,063** | 2,782 | 5,003 |
| | **Đọc hồ sơ (trọn gói)** | 100 | **0,663** | 0,651 | 0,801 |
| 1 MB | Canonical JSON + SHA-256 | 30 | 28,139 | 27,425 | 36,843 |
| | AES-256-GCM mã hóa / giải mã | 30 | 0,811 / 0,851 | 0,800 / 0,788 | 1,069 / 1,327 |
| | **Tạo hồ sơ (trọn gói)** | 30 | **28,609** | 28,178 | 31,306 |
| | **Đọc hồ sơ (trọn gói)** | 30 | **1,275** | 1,254 | 1,458 |
| Khóa 32 B | RSA-OAEP-2048 bọc / mở DEK | 200 | 0,072 / 0,529 | 0,063 / 0,518 | 0,106 / 0,604 |
| | Shamir 2-of-3 chia / ghép DEK | 200 | 0,003 / 0,004 | 0,002 / 0,004 | 0,007 / 0,005 |

Kể cả với hồ sơ 1 MB, chi phí mã hóa phía client vẫn dưới 30 ms, tức không đáng kể so với độ trễ mạng. Phần lớn thời gian nằm ở bước chuẩn hóa Canonical JSON, còn AES-GCM chỉ chưa tới 1 ms.

### 6.3. Throughput & latency: tải đồng thời qua Outbox Worker

Gửi đồng thời 50 và 100 request tạo hồ sơ (payload đã mã hóa sẵn như phía client), sau đó đo lượt xem của bác sĩ ([backend/scripts/benchmark-concurrency.ts](backend/scripts/benchmark-concurrency.ts)).
Cấu hình Outbox: lô tối đa 50 hồ sơ, chờ gom tối đa 1,5 giây, poll mỗi 1 giây, pool DB 20 kết nối. Đơn vị: mili-giây.

| Đồng thời | Thao tác | p50 | p95 | p99 | max | Lỗi | req/s |
|---:|---|---:|---:|---:|---:|---:|---:|
| 50 | `POST /api/records` → 202 `PENDING_ANCHOR` | 320,9 | 351,7 | 352,2 | 352,2 | 0 | 140,6 |
| 50 | Từ lúc gửi tới khi `ANCHORED` on-chain | 1.067 | 1.069 | 1.069 | 1.069 | 0 | |
| 50 | `GET /api/records/:id` (kiểm quyền on-chain) | 191,9 | 199,6 | 199,8 | 199,8 | 0 | 248,1 |
| 100 | `POST /api/records` → 202 `PENDING_ANCHOR` | 517,2 | 578,6 | 578,9 | 578,9 | 0 | 171,0 |
| 100 | Từ lúc gửi tới khi `ANCHORED` on-chain | 917 | 1.051 | 1.051 | 1.051 | 0 | |
| 100 | `GET /api/records/:id` (kiểm quyền on-chain) | 325,3 | 341,1 | 341,5 | 341,6 | 0 | 290,6 |

| Đồng thời | Số lô Merkle | Số giao dịch | Hồ sơ/lô | Gas/hồ sơ |
|---:|---:|---:|---:|---:|
| 50 | 1 | 1 | 50 | 1.534 |
| 100 | 2 | 2 | 50 | 1.534 |

Kết quả: không có request lỗi. HTTP trả về ngay mà không chờ block. 100 hồ sơ được neo bằng **2 giao dịch** trong khoảng 1 giây.

### 6.4. Bảo mật Smart Contract

Xem [contracts/SECURITY_REVIEW.md](contracts/SECURITY_REVIEW.md). Nội dung gồm bản đồ 20 entry point thay đổi trạng thái (cập nhật theo phân vai mới), kết quả Slither (0 High, chạy ở bản trước khi đổi phân vai — chưa chạy lại), kiểm tra khả năng nâng cấp UUPS (`slither-check-upgradeability` và OZ Upgrades validator) và 38 kịch bản tấn công trong [contracts/test/SecurityAttacks.test.ts](contracts/test/SecurityAttacks.test.ts): giả mạo chữ ký, replay, chữ ký hết hạn, leo thang quyền, lạm dụng Break-Glass…

## 7. Kiểm thử

```powershell
npm run test:all                 # shared → contracts → backend (build + test) → frontend (build + lint + test)
```

| Workspace | Lệnh riêng | Nội dung |
|---|---|---|
| shared | `npm run test:shared` | **209 test**: FHIR schema, xuất FHIR R4/IPS, Shamir GF(256), Canonical JSON, Merkle |
| contracts | `npm run test:contracts` (hoặc `npx hardhat test` trong `contracts/`) | **93 test**: 52 nghiệp vụ, 38 kịch bản tấn công, 3 benchmark gas |
| backend | `npm run build --workspace=backend` + `npm run test:backend` | **39 test** integration API trên DB `healthchain_ehr_test` và Hardhat node riêng ở cổng `:8546` (không đụng dữ liệu demo) |
| frontend | `npm run build --workspace=frontend` + `npm run lint` + `npm run test:frontend` | Type-check, ESLint, **10 test** crypto phía client |

### E2E Playwright (5 kịch bản + quét giao diện)

```powershell
npm run e2e:setup                # 1 lần: tạo e2e/.venv, cài Playwright + Chromium
npm run demo:prod                # cửa sổ 1: stack demo với dữ liệu sạch
npm run e2e                      # cửa sổ 2
npm run e2e -- --only 1,2        # chỉ chạy một số kịch bản · --skip-ui · --ui-only · --headed
```

[e2e/run_all.py](e2e/run_all.py) chạy tuần tự 5 kịch bản của SPEC §9 trên trình duyệt thật. Ở mọi bước, script bắt lỗi console, lỗi `pageerror` và HTTP ≥ 400 ngoài những mã được kỳ vọng (ví dụ 403 sau khi thu hồi quyền). Sau đó script quét 28 trang của 4 vai trò (Sở Y tế, Quản lý bệnh viện, bác sĩ, bệnh nhân) và khách ẩn danh ở **Mobile 390×844** và **Desktop 1440×900**, tổng 56 lượt. Mỗi trang phải không tràn ngang và không có lỗi. Riêng cổng bệnh nhân trên mobile còn phải có thanh menu đáy và mọi nút bấm từ 44×44 px trở lên. Ảnh chụp được lưu ở `e2e/artifacts/`.

Kết quả lần chạy gần nhất (2026-12-06): **5/5 kịch bản PASS** và **56/56 trang sạch**.

## 8. Triển khai Testnet (Sepolia / Polygon Amoy)

[contracts/hardhat.config.ts](contracts/hardhat.config.ts) đã khai báo sẵn hai mạng `sepolia` (chainId 11155111) và `polygonAmoy` (80002), kèm cấu hình `hardhat verify` (Etherscan API V2, một khóa dùng cho cả hai mạng). Khóa riêng **chỉ đọc từ `.env`** và được kiểm tra đúng định dạng 32 byte hex. Không có khóa nào được hardcode.

1. Tạo **ví testnet riêng** (không dùng ví chứa tài sản thật) và nạp ETH Sepolia hoặc POL Amoy từ faucet.
2. Sao chép `.env.example` thành `.env` ở thư mục gốc rồi điền:
   ```dotenv
   SEPOLIA_RPC_URL=https://...           # để trống → dùng RPC công khai mặc định
   POLYGON_AMOY_RPC_URL=https://...
   DEPLOYER_PRIVATE_KEY=0x...            # ví testnet triển khai
   RELAYER_ADDRESS=0x...                 # bắt buộc: ví Relayer của backend (RELAYER_ROLE)
   ADMIN_ADDRESS=0x...                   # tùy chọn: ví Sở Y tế (production nên dùng Multi-sig)
   ETHERSCAN_API_KEY=...                 # để verify mã nguồn
   ```
3. Deploy (kết quả ghi vào `contracts/deployments/<sepolia|polygonAmoy>.json`):
   ```powershell
   npm run deploy:sepolia
   npm run deploy:amoy
   ```
4. Verify mã nguồn của contract implementation (địa chỉ lấy trong file deployments):
   ```powershell
   npm run verify:sepolia --workspace=contracts -- <implementationAddress>
   npm run verify:amoy --workspace=contracts -- <implementationAddress>
   ```
5. Trỏ backend sang testnet trong `.env`:
   `DEPLOYMENT_NETWORK=sepolia` (hoặc `polygonAmoy`), `RPC_URL=<rpc testnet>`, `RELAYER_PRIVATE_KEY=<khóa ví Relayer đã nạp gas>`, `DEMO_MODE=false`, `TX_CONFIRMATIONS=2`, `INDEXER_CONFIRMATIONS=2`, `DEPLOY_BLOCK=<blockNumber trong file deployments>`.

Nếu thiếu `DEPLOYER_PRIVATE_KEY`, lệnh deploy dừng ngay với thông báo tiếng Việt rõ ràng thay vì lỗi khó hiểu.

## 9. Cấu trúc thư mục

```text
Blockchain_project/
├── README.md · docker-compose.yml · package.json (npm workspaces) · .env.example
├── docs/SPEC.md                    # Đặc tả kỹ thuật toàn diện
├── scripts/
│   ├── demo-stack.mjs              # Khởi động toàn bộ stack demo bằng 1 lệnh
│   └── e2e.mjs                     # Chạy E2E bằng venv e2e/.venv
├── shared/src/                     # fhir/ (zod FHIR R4) · crypto/ (Shamir, Canonical JSON, Merkle) · constants/
│   └── bench/                      # Crypto overhead benchmark
├── contracts/
│   ├── contracts/HealthChainRegistry.sol
│   ├── test/                       # HealthChainRegistry · SecurityAttacks · GasBenchmark
│   ├── scripts/deploy.ts · seed.ts
│   └── SECURITY_REVIEW.md
├── backend/
│   ├── prisma/                     # schema.prisma · migrations · seed demo (demo-output/demo-secrets.json)
│   ├── src/                        # routes · services · workers (outboxWorker, eventIndexer) · middleware
│   ├── scripts/benchmark-concurrency.ts
│   └── test/                       # integration test (DB + Hardhat riêng)
├── frontend/src/
│   ├── app/                        # admin/ · doctor/ · patient/ (mỗi cổng có account/) · login · register · recovery · verify/[recordId] · help · privacy · terms
│   ├── components/                 # WatermarkViewer · QrVerify · BreakGlassModal · ui/ (shadcn) — quản lý chia sẻ ở app/patient/sharing
│   └── lib/crypto/                 # Per-Record DEK, Envelope Encryption, Key Recovery (Web Crypto API)
└── e2e/                            # Playwright (Python): run_all.py · scenarios.py · ui_audit.py · helpers.py
```

## 10. Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `Cổng 3000/4000 đang bận` | Có tiến trình cũ còn chạy. Tìm PID bằng `Get-NetTCPConnection -LocalPort 3000 -State Listen \| Select OwningProcess` rồi `Stop-Process -Id <PID>` |
| `Docker chưa chạy` / lỗi kết nối PostgreSQL | Mở Docker Desktop, đợi biểu tượng chuyển sang "running" rồi chạy lại `npm run demo:prod`. Xem log: `npm run db:logs` |
| Cảnh báo **"Đồng hồ node lệch … phút so với thời gian thực"**, thời gian hiển thị lệch, đồng hồ Break-Glass trên 2 giờ | Hardhat node đang chạy là node cũ, và đồng hồ chuỗi đã bị tua bởi test trước đó. Dừng tiến trình đang giữ cổng 8545 rồi chạy lại `npm run demo:prod` để script bật node mới |
| Break-Glass báo **vượt giới hạn trong ngày** | Contract giới hạn **5 lần mở / bác sĩ / ngày**. Khởi động lại node như dòng trên, hoặc dùng bác sĩ khác |
| Bệnh nhân bị chuyển về `/recovery` sau khi đăng nhập | Mật khẩu chưa đủ mở khóa (thường do đã đổi mật khẩu mà chưa tạo mã QR mới, hoặc vượt giới hạn 5 lần lấy mảnh lưu ký / 15 phút). Thêm mã QR khôi phục theo mục 4, hoặc đợi rồi đăng nhập lại |
| Không thấy nút "Giả lập sửa dữ liệu lưu trữ" hoặc "Demo: chuyển vai trò" | Frontend không được bật ở chế độ demo. Hãy chạy bằng `npm run demo` / `demo:prod` thay vì `next start` trực tiếp |
| Hồ sơ đứng mãi ở "Đang chờ xác thực" (bác sĩ thấy "Đang xác thực") | Outbox Worker chưa chạy hoặc mất kết nối với node. Kiểm tra log `[backend]` và trạng thái node `:8545` |
| `npm run e2e` báo "Stack demo chưa sẵn sàng" | Chạy `npm run demo:prod` ở cửa sổ khác trước. E2E cần dữ liệu vừa seed, nên chạy lại stack trước mỗi lần chạy E2E đầy đủ |
| Đăng nhập báo quá nhiều lần thử | Rate limit đăng nhập mặc định là 20 lần / 15 phút. Stack demo tự nới qua `AUTH_RATE_LIMIT_MAX` và `CUSTODY_RATE_LIMIT_MAX` |
