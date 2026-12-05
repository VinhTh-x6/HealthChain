import type { Metadata } from "next";
import Link from "next/link";
import { DocList, DocPage, DocSection, docLink } from "@/components/legal/DocPage";

export const metadata: Metadata = { title: "Điều khoản sử dụng" };

export default function TermsPage() {
  return (
    <DocPage
      title="Điều khoản sử dụng"
      updated="01/12/2026"
      current="/terms"
      intro="Khi tạo tài khoản và sử dụng HealthChain, bạn đồng ý với các điều khoản dưới đây."
    >
      <DocSection id="t-what" title="HealthChain dùng để làm gì">
        <p>
          HealthChain là nơi lưu giữ hồ sơ sức khỏe do các bệnh viện trong hệ thống lập, để bạn xem lại và chia sẻ với bác sĩ khi cần. HealthChain không thay thế việc khám và
          tư vấn của bác sĩ. Khi cấp cứu, hãy gọi 115.
        </p>
      </DocSection>

      <DocSection id="t-account" title="Tài khoản của bạn">
        <DocList>
          <li>Mỗi người dùng một tài khoản bệnh nhân, đăng ký bằng thông tin thật của chính mình.</li>
          <li>Bạn tự giữ mật khẩu và mã QR khôi phục. Nếu mất cả hai thì không ai mở lại được hồ sơ trong tài khoản, kể cả đơn vị vận hành HealthChain.</li>
          <li>Khi dùng máy chung, hãy đăng xuất hoặc chọn “Quên thiết bị này” sau khi dùng xong.</li>
        </DocList>
      </DocSection>

      <DocSection id="t-records" title="Nội dung hồ sơ">
        <DocList>
          <li>Hồ sơ do bác sĩ và bệnh viện lập, và họ chịu trách nhiệm về chuyên môn của nội dung đó.</li>
          <li>Bạn không sửa trực tiếp hồ sơ. Khi có sai sót, bệnh viện lập bản đính chính, bản cũ vẫn được giữ để đối chiếu.</li>
        </DocList>
      </DocSection>

      <DocSection id="t-share" title="Chia sẻ và cấp cứu">
        <DocList>
          <li>Việc chia sẻ hồ sơ do bạn quyết định: chọn bác sĩ, loại hồ sơ và thời hạn. Bạn thu hồi được bất cứ lúc nào.</li>
          <li>Bác sĩ được chia sẻ chỉ được dùng hồ sơ cho việc khám, chữa bệnh cho bạn. Mỗi lần xem đều được ghi vào nhật ký.</li>
          <li>
            Khi bạn không thể tự cho phép, thông tin cấp cứu có thể được mở theo quy trình cấp cứu đã mô tả trong{" "}
            <Link href="/privacy" className={docLink}>
              Chính sách quyền riêng tư
            </Link>
            .
          </li>
        </DocList>
      </DocSection>

      <DocSection id="t-staff" title="Đối với nhân viên y tế">
        <DocList>
          <li>Chỉ dùng tài khoản trong phạm vi công việc được giao tại cơ sở của mình.</li>
          <li>Mọi thao tác xem, lập và đính chính hồ sơ đều được ghi lại. Mỗi lần mở hồ sơ khi cấp cứu đều được bệnh viện kiểm tra lại.</li>
        </DocList>
      </DocSection>

      <DocSection id="t-change" title="Thay đổi điều khoản">
        <p>Khi điều khoản thay đổi, bản mới được đăng tại trang này kèm ngày cập nhật.</p>
      </DocSection>
    </DocPage>
  );
}
