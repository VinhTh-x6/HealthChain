"""5 kịch bản demo End-to-End bắt buộc — chạy tuần tự trên cùng một stack demo vừa seed.

Thứ tự giống bài trình bày trước hội đồng: dữ liệu của kịch bản trước là bối cảnh thật cho kịch bản sau
(ví dụ hồ sơ bị giả mạo ở KB1 vẫn nằm trong danh mục Xét nghiệm khi bệnh nhân chia sẻ ở KB2).
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from playwright.sync_api import Browser, BrowserContext, Page, expect

from helpers import (
    CCCD_NAM,
    MOBILE,
    PASSWORD,
    Monitor,
    confirm_dialog,
    goto,
    login,
    new_page,
    record_id_from_url,
    recover_patient,
    secrets,
    snap,
    toast,
    wait_gone,
    wait_visible,
)


@dataclass
class State:
    browser: Browser
    monitor: Monitor
    contexts: dict[str, tuple[BrowserContext, Page]] = field(default_factory=dict)
    tampered_id: str | None = None
    lab_v2_id: str | None = None

    def page(self, role: str, viewport: dict | None = None) -> Page:
        """Một phiên đăng nhập cho mỗi vai trò (giống nhiều máy/tab trong buổi demo)."""
        if role not in self.contexts:
            ctx, page = new_page(self.browser, self.monitor, viewport or ({"width": 1440, "height": 900}))
            if role == "patient":
                recover_patient(page)  # thiết bị mới → mở khóa chỉ bằng mật khẩu
            else:
                login(page, role)
            self.contexts[role] = (ctx, page)
        return self.contexts[role][1]

    def drop(self, role: str) -> None:
        if role in self.contexts:
            self.contexts.pop(role)[0].close()

    def close(self) -> None:
        for ctx, _ in self.contexts.values():
            ctx.close()
        self.contexts.clear()


def find_patient(page: Page) -> None:
    page.get_by_label("Số Căn cước công dân").fill(CCCD_NAM)
    page.get_by_role("button", name="Tìm", exact=True).click()
    expect(page.get_by_text("Nguyễn Văn Nam").first).to_be_visible()


# ---------------------------------------------------------------------------------------------
# Kịch bản 1 — Tạo hồ sơ FHIR, neo Merkle Batch, giả lập sửa lén DB → phát hiện HASH MISMATCH
# ---------------------------------------------------------------------------------------------
def scenario_1(st: State) -> None:
    page = st.page("doctorA")
    # Quy trình thật: tìm bệnh nhân trước → trang bệnh nhân → "Tạo hồ sơ mới".
    goto(page, "/doctor/patients")
    find_patient(page)
    page.get_by_role("link", name="Tạo hồ sơ mới").click()
    page.wait_for_url(re.compile(r"/doctor/records/new\?patientId="), timeout=30_000)
    page.get_by_role("radio", name=re.compile("Kết quả xét nghiệm")).click()
    page.get_by_label("Tên báo cáo / dịch vụ").fill("Xét nghiệm đường huyết lúc đói")
    page.get_by_label("Kết luận", exact=True).fill("Đường huyết lúc đói tăng nhẹ, theo dõi chế độ ăn.")
    if page.get_by_label("Mã LOINC").count() == 0:
        page.get_by_role("button", name="Thêm chỉ số").click()
    page.get_by_label("Mã LOINC").first.fill("2345-7")
    page.get_by_label("Tên chỉ số (hiển thị)").first.fill("Glucose")
    # Nhãn trường bắt buộc có dấu "*" nên không khớp chính xác "Giá trị".
    page.get_by_label(re.compile(r"^Giá trị\s*\*?$")).first.fill("7.2")
    page.get_by_label(re.compile(r"^Đơn vị\s*\*?$")).first.fill("mmol/L")
    # Xóa các dòng chỉ số trống còn lại (nếu mẫu phiếu có sẵn nhiều dòng).
    while page.get_by_label("Mã LOINC").count() > 1:
        page.get_by_role("button", name=re.compile(r"^Xóa chỉ số")).last.click()
    page.get_by_role("button", name="Ký xác nhận & lưu").click()
    page.wait_for_url(re.compile(r"/doctor/records/0x[0-9a-f]{64}$"), timeout=30_000)
    st.tampered_id = record_id_from_url(page)

    # Outbox Worker gom Merkle Batch và neo lên Blockchain.
    wait_visible(page, "Đã xác thực", timeout_s=60, exact=True)
    expect(page.get_by_text("Hồ sơ hợp lệ").first).to_be_visible()
    snap(page, "kb1-1-anchored")

    # Kẻ tấn công nội bộ sửa lén chỉ số trong PostgreSQL.
    page.get_by_role("button", name="Giả lập sửa dữ liệu lưu trữ").click()
    confirm_dialog(page, "Sửa dữ liệu")
    toast(page, "Đã giả lập sửa lén dữ liệu")
    page.reload()
    page.wait_for_load_state("networkidle")
    wait_visible(page, "Cảnh báo: dữ liệu bị sửa đổi", timeout_s=30)
    expect(page.get_by_text("Hồ sơ này đã bị thay đổi").first).to_be_visible()
    snap(page, "kb1-2-tamper-detected")

    # Bàn làm việc cũng phải báo đỏ — dòng hồ sơ không được còn trạng thái xanh "Đã xác thực".
    goto(page, "/doctor")
    row = page.locator("tr", has_text="Dữ liệu bị sửa đổi").first
    expect(row.get_by_text("Dữ liệu bị sửa đổi")).to_be_visible()
    expect(row.get_by_text("Đã xác thực")).to_have_count(0)

    # Trang kiểm chứng công khai (quét QR) cũng báo đỏ.
    ctx, anon = new_page(st.browser, st.monitor)
    try:
        goto(anon, f"/verify/{st.tampered_id}")
        expect(anon.get_by_text("Hồ sơ này đã bị thay đổi").first).to_be_visible()
        snap(anon, "kb1-3-public-verify-mismatch")
    finally:
        ctx.close()


# ---------------------------------------------------------------------------------------------
# Kịch bản 2 — Bệnh nhân chia sẻ riêng mục Xét nghiệm (EIP-712 gasless) → BS B xem có watermark →
#              log lượt xem → thu hồi → BS B bị chặn
# ---------------------------------------------------------------------------------------------
def scenario_2(st: State) -> None:
    recs = secrets()["records"]
    lab_id, imaging_id = recs["labResult"], recs["imaging"]

    patient = st.page("patient", MOBILE)
    goto(patient, "/patient/sharing")
    patient.get_by_role("link", name=re.compile("Lê Hoàng Minh")).first.click()
    patient.wait_for_url(re.compile(r"/patient/sharing\?doctor="))
    # Mặc định bật Khám tổng quát + Xét nghiệm + Hình ảnh → tắt các mục khác, chỉ giữ Xét nghiệm.
    for cat in ("GENERAL_EXAM", "IMAGING", "PRESCRIPTION", "VACCINATION"):
        switch = patient.locator(f"#cat-{cat}")
        if switch.count() and switch.get_attribute("aria-checked") == "true":
            switch.click()
    expect(patient.locator("#cat-LAB_RESULT")).to_have_attribute("aria-checked", "true")
    expect(patient.locator("#cat-IMAGING")).to_have_attribute("aria-checked", "false")
    patient.locator("#dur-24h").click()
    patient.get_by_role("button", name="Xác nhận chia sẻ", exact=True).click()
    patient.get_by_label("Mật khẩu đăng nhập").fill(PASSWORD)
    confirm_dialog(patient, "Xác nhận chia sẻ")
    toast(patient, "Đã chia sẻ với")
    # Chờ quyền được ghi nhận trên sổ cái (tab "Lịch sử chia sẻ" là tab mặc định của Nhật ký).
    goto(patient, "/patient/activity")
    expect(patient.get_by_role("button", name=re.compile("Thu hồi quyền của .*Lê Hoàng Minh"))).to_be_visible()
    wait_gone(patient, "Đang ghi nhận, khoảng 1 phút", timeout_s=60)
    snap(patient, "kb2-1-patient-consent-active-mobile")

    # Bác sĩ B1 (Bệnh viện B) xem được Xét nghiệm, có watermark động + dấu xanh từ Bệnh viện A.
    doctor_b = st.page("doctorB1")
    goto(doctor_b, f"/doctor/records/{lab_id}")
    wait_visible(doctor_b, "Đã xác thực", timeout_s=30, exact=True)
    expect(doctor_b.get_by_text("Hồ sơ hợp lệ").first).to_be_visible()
    expect(doctor_b.get_by_text("Bệnh viện Đa khoa A").first).to_be_visible()
    watermark = doctor_b.locator("[aria-hidden]", has_text="TX: 0x").first
    expect(watermark).to_contain_text("BS. Lê Hoàng Minh")
    expect(watermark).to_contain_text("BV-B")
    assert "BS. BS." not in (watermark.text_content() or ""), "Watermark lặp tiền tố BS."
    snap(doctor_b, "kb2-2-doctorB-watermark")

    # …nhưng KHÔNG xem được mục khác (X-quang).
    st.monitor.allow(403, rf"/api/records/{imaging_id}")
    goto(doctor_b, f"/doctor/records/{imaging_id}")
    expect(doctor_b.get_by_text("Bạn không có quyền xem hồ sơ này").first).to_be_visible()

    # Bệnh nhân thấy lượt xem trong nhật ký.
    goto(patient, "/patient/activity")
    wait_visible(
        patient,
        "đã xem hồ sơ",
        timeout_s=60,
        after_reload=lambda: patient.get_by_role("tab", name="Ai đã xem").click(),
    )
    snap(patient, "kb2-3-patient-activity-mobile")

    # Thu hồi tức thì (tab "Quyền & thay đổi").
    patient.get_by_role("tab", name="Quyền & thay đổi").click()
    revoke = patient.get_by_role("button", name=re.compile("Thu hồi quyền của .*Lê Hoàng Minh"))
    revoke.first.click()
    confirm_dialog(patient, "Dừng chia sẻ")
    toast(patient, "Đã dừng chia sẻ")
    expect(revoke).to_have_count(0)

    # BS B tải lại trang → bị chặn.
    st.monitor.allow(403, rf"/api/records/{lab_id}")
    goto(doctor_b, f"/doctor/records/{lab_id}")
    expect(doctor_b.get_by_text("Bạn không có quyền xem hồ sơ này").first).to_be_visible()
    snap(doctor_b, "kb2-4-doctorB-blocked")


# ---------------------------------------------------------------------------------------------
# Kịch bản 3 — Break-Glass: BS cấp cứu mở NGAY duy nhất Gói sinh tồn → cảnh báo đỏ cho bệnh nhân
#               → BS trực lãnh đạo xác nhận sau → Quản lý bệnh viện hậu kiểm (Sở Y tế chỉ giám sát)
# ---------------------------------------------------------------------------------------------
def scenario_3(st: State) -> None:
    b1 = st.page("doctorB1")
    goto(b1, "/doctor/emergency")
    find_patient(b1)
    # Người xác nhận sau là bác sĩ trực lãnh đạo do Quản lý bệnh viện phân công — không chặn việc mở.
    expect(b1.get_by_text("(trực lãnh đạo) sẽ xác nhận sau").first).to_be_visible()
    b1.get_by_role("radio", name="Bất tỉnh", exact=True).click()
    b1.locator("#em-note").fill("Hôn mê sau tai nạn giao thông, không có người nhà đi cùng.")
    b1.get_by_role("button", name="Mở thông tin cấp cứu", exact=True).click()
    confirm_dialog(b1, "Mở ngay")
    toast(b1, "Đã mở thông tin cấp cứu")
    # Xem NGAY, không chờ ai duyệt: Gói sinh tồn tự hiện ra sau khi mở.
    dialog = b1.get_by_role("dialog").last
    expect(dialog.get_by_text("Quyền cấp cứu còn")).to_be_visible(timeout=30_000)
    expect(dialog.get_by_text("O+").first).to_be_visible()
    expect(dialog.get_by_text("Penicillin").first).to_be_visible()
    # Chỉ Gói sinh tồn — không lộ hồ sơ khác.
    expect(dialog.get_by_text("Glucose")).to_have_count(0)
    expect(dialog.get_by_text("X-quang")).to_have_count(0)
    snap(b1, "kb3-1-emergency-summary")
    b1.keyboard.press("Escape")

    patient = st.page("patient", MOBILE)
    goto(patient, "/patient")
    wait_visible(patient, "Thông tin cấp cứu của bạn đang được mở", timeout_s=40)
    goto(patient, "/patient/activity")
    wait_visible(patient, "Thông tin cấp cứu của bạn đã được mở", timeout_s=40)
    snap(patient, "kb3-2-patient-red-alert-mobile")

    # Bác sĩ trực lãnh đạo xác nhận SAU (B1 không tự xác nhận được ca của mình).
    goto(b1, "/doctor/emergency")
    expect(b1.get_by_role("button", name="Không xác nhận", exact=True)).to_have_count(0)
    b2 = st.page("doctorB2")
    goto(b2, "/doctor/emergency")
    wait_visible(b2, "chờ bạn xác nhận", timeout_s=40)
    b2.get_by_role("button", name="Xác nhận", exact=True).first.click()
    confirm_dialog(b2, "Ký & xác nhận")
    toast(b2, "Đã xác nhận ca cấp cứu")
    wait_visible(b2, "Đã xác nhận", timeout_s=40, exact=True)

    # Sở Y tế chỉ giám sát: thấy ca chờ hậu kiểm nhưng không có nút ký thay cơ sở.
    admin = st.page("admin")
    goto(admin, "/admin/audits")
    wait_visible(admin, "Đang chờ Quản lý Bệnh viện Tuyến trên B rà soát", timeout_s=40)
    expect(admin.get_by_role("button", name="Ghi kết luận hậu kiểm")).to_have_count(0)
    snap(admin, "kb3-3-so-y-te-monitoring")

    qtv_b = st.page("facilityAdminB")
    goto(qtv_b, "/admin/audits")
    wait_visible(qtv_b, "Ghi kết luận hậu kiểm", timeout_s=40)
    snap(qtv_b, "kb3-4-facility-post-audit-queue")
    qtv_b.get_by_role("button", name="Ghi kết luận hậu kiểm").first.click()
    qtv_b.locator("textarea[id^='note-']").fill("Đã đối chiếu bệnh án cấp cứu: mở đúng quy trình, bác sĩ trực lãnh đạo đã xác nhận.")
    confirm_dialog(qtv_b, "Ký số & hoàn tất")
    toast(qtv_b, "Đã lưu kết luận hậu kiểm")


# ---------------------------------------------------------------------------------------------
# Kịch bản 4 — Đính chính v2 → v1 (xoay khóa DEK) + Crypto-Shredding do Quản lý bệnh viện lưu trữ thực hiện
# ---------------------------------------------------------------------------------------------
def scenario_4(st: State) -> None:
    recs = secrets()["records"]
    lab_id, imaging_id = recs["labResult"], recs["imaging"]

    doctor_a = st.page("doctorA")
    goto(doctor_a, f"/doctor/records/{lab_id}")
    doctor_a.get_by_role("link", name=re.compile(r"Đính chính \(tạo bản 2\)")).click()
    doctor_a.wait_for_url(re.compile(r"/amend$"))
    doctor_a.get_by_label("Kết luận", exact=True).fill("Đính chính: Glucose 5.6 mmol/L (nhập nhầm đơn vị ở bản trước).")
    doctor_a.locator("#amend-reason").fill("Nhập nhầm kết quả, đối chiếu lại máy xét nghiệm.")
    doctor_a.get_by_role("button", name=re.compile(r"Ký số & tạo bản 2")).click()
    toast(doctor_a, "Đã tạo bản đính chính (bản 2)")
    doctor_a.wait_for_url(re.compile(r"/doctor/records/0x[0-9a-f]{64}$"))
    st.lab_v2_id = record_id_from_url(doctor_a)
    assert st.lab_v2_id != lab_id
    expect(doctor_a.get_by_text("Bản 2", exact=True).first).to_be_visible()
    wait_visible(doctor_a, "Đã xác thực", timeout_s=60, exact=True)
    snap(doctor_a, "kb4-1-amend-v2")
    doctor_a.get_by_role("link", name="Xem bản 1").click()
    doctor_a.wait_for_url(re.compile(lab_id))
    expect(doctor_a.get_by_text("Hồ sơ này đã có bản đính chính mới hơn.").first).to_be_visible()
    expect(doctor_a.get_by_role("link", name="Xem bản mới nhất")).to_be_visible()

    # BS B đã bị thu hồi ở KB2 → bản v2 dùng DEK mới, BS B không có khóa / không có quyền.
    st.monitor.allow(403, rf"/api/records/{st.lab_v2_id}")
    doctor_b = st.page("doctorB1")
    goto(doctor_b, f"/doctor/records/{st.lab_v2_id}")
    expect(doctor_b.get_by_text("Bạn không có quyền xem hồ sơ này").first).to_be_visible()

    # Hồ sơ bệnh án bắt buộc lưu trữ (Luật KCB 2023): bệnh nhân không có nút tự tiêu hủy.
    patient = st.page("patient", MOBILE)
    goto(patient, f"/patient/records/{imaging_id}")
    expect(patient.get_by_text("lưu giữ hồ sơ này ít nhất 10 năm").first).to_be_visible()
    expect(patient.get_by_role("button", name=re.compile("Hủy hồ sơ|Tiêu hủy"))).to_have_count(0)

    # Quản lý Bệnh viện A (cơ sở lưu trữ) tiêu hủy hồ sơ X-quang lập nhầm người bệnh, kèm biên bản.
    qtv_a = st.page("facilityAdminA")
    goto(qtv_a, "/admin/records")
    row = qtv_a.locator("tr", has_text="Chẩn đoán hình ảnh").first
    expect(row).to_be_visible()
    row.get_by_role("button", name="Hủy hồ sơ").click()
    dialog = qtv_a.get_by_role("alertdialog").or_(qtv_a.get_by_role("dialog")).last
    # Chưa đủ 10 năm → căn cứ "hết thời hạn lưu trữ" bị khóa.
    expect(dialog.get_by_role("radio", name=re.compile("Hết thời hạn lưu trữ"))).to_be_disabled()
    dialog.get_by_role("radio", name=re.compile("Hồ sơ lập nhầm người bệnh")).click()
    dialog.get_by_label("Số quyết định / biên bản").fill("Biên bản số 15/BB-BVA ngày 20/11/2026")
    dialog.get_by_label("Gõ HỦY HỒ SƠ để xác nhận").fill("HỦY HỒ SƠ")
    snap(qtv_a, "kb4-2-facility-shred-dialog")
    confirm_dialog(qtv_a, "Ký số & hủy hồ sơ")
    toast(qtv_a, "Đã hủy hồ sơ")
    qtv_a.get_by_role("tab", name="Đã hủy").click()
    wait_visible(qtv_a, "Biên bản số 15/BB-BVA", timeout_s=30, after_reload=lambda: qtv_a.get_by_role("tab", name="Đã hủy").click())

    # Bệnh nhân thấy hồ sơ đã bị cơ sở tiêu hủy kèm lý do.
    goto(patient, f"/patient/records/{imaging_id}")
    wait_visible(patient, "Lý do: Hồ sơ lập nhầm người bệnh", timeout_s=30)
    patient.get_by_text("Xem chi tiết kiểm chứng kỹ thuật").first.click()
    expect(patient.get_by_text("Giao dịch hủy hồ sơ").first).to_be_visible(timeout=60_000)
    snap(patient, "kb4-3-shredded-mobile")

    # Bác sĩ tạo hồ sơ cũng không còn đọc được nội dung (410 — đã tiêu hủy, không phải "không có quyền").
    st.monitor.allow(410, rf"/api/records/{imaging_id}")
    goto(doctor_a, f"/doctor/records/{imaging_id}")
    expect(doctor_a.get_by_text("Hồ sơ đã được cơ sở lưu trữ hủy").first).to_be_visible()
    snap(doctor_a, "kb4-4-doctor-sees-shredded")


# ---------------------------------------------------------------------------------------------
# Kịch bản 5 — Mất thiết bị → đăng nhập lại chỉ bằng mật khẩu (Shamir 2/3 bên dưới) → đọc lại bệnh án + QR verify
# ---------------------------------------------------------------------------------------------
def scenario_5(st: State) -> None:
    patient = st.page("patient", MOBILE)
    goto(patient, "/patient/account")
    patient.get_by_role("button", name="Quên thiết bị này").first.click()
    confirm_dialog(patient, "Quên thiết bị")
    patient.wait_for_url(re.compile(r"/login"))
    # Đảm bảo khóa cục bộ thật sự bị xóa (giả lập mất máy).
    remaining = patient.evaluate(
        """() => new Promise((resolve) => {
            const req = indexedDB.open('healthchain-vault');
            req.onsuccess = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains('master-keys')) { db.close(); return resolve(0); }
              const tx = db.transaction('master-keys', 'readonly');
              const c = tx.objectStore('master-keys').count();
              c.onsuccess = () => { db.close(); resolve(c.result); };
              c.onerror = () => { db.close(); resolve(-1); };
            };
            req.onerror = () => resolve(-1);
          })"""
    )
    assert remaining == 0, f"Thiết bị vẫn còn {remaining} khóa sau khi 'Quên thiết bị'"

    # Đăng nhập lại trên "máy mới" → chỉ cần mật khẩu, không phải quét mã QR.
    recover_patient(patient)
    snap(patient, "kb5-1-recovered-home-mobile")

    target = st.lab_v2_id or secrets()["records"]["labResult"]
    goto(patient, f"/patient/records/{target}")
    expect(patient.get_by_text("Glucose").first).to_be_visible(timeout=30_000)
    expect(patient.get_by_text("Không thể mở nội dung hồ sơ")).to_have_count(0)
    snap(patient, "kb5-2-record-readable-mobile")

    ctx, anon = new_page(st.browser, st.monitor)
    try:
        goto(anon, f"/verify/{target}")
        expect(anon.get_by_text("Hồ sơ hợp lệ").first).to_be_visible()
        anon.get_by_text("Xem chi tiết kiểm chứng kỹ thuật").first.click()
        expect(anon.get_by_text("Merkle Root").first).to_be_visible()
        expect(anon.get_by_text("Giao dịch (TxHash)").first).to_be_visible()
        expect(anon.get_by_text("Hợp lệ", exact=True).first).to_be_visible()
        snap(anon, "kb5-3-public-qr-verify")
    finally:
        ctx.close()


SCENARIOS = [
    ("KB1 — Tạo hồ sơ FHIR + phát hiện sửa lén DB", scenario_1),
    ("KB2 — Chia sẻ theo mục + watermark + thu hồi", scenario_2),
    ("KB3 — Break-Glass: mở ngay Gói sinh tồn + trực lãnh đạo xác nhận sau + Quản lý BV hậu kiểm", scenario_3),
    ("KB4 — Đính chính v2→v1 + Quản lý bệnh viện hủy hồ sơ", scenario_4),
    ("KB5 — Đổi máy chỉ cần mật khẩu + QR verify", scenario_5),
]
