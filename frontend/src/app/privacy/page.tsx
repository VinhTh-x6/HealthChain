import type { Metadata } from "next";
import { DocList, DocPage, DocSection } from "@/components/legal/DocPage";

export const metadata: Metadata = { title: "Chính sách quyền riêng tư" };

export default function PrivacyPage() {
  return (
    <DocPage
      title="Chính sách quyền riêng tư"
      updated="01/12/2026"
      current="/privacy"
      intro="Trang này giải thích HealthChain xử lý những dữ liệu nào, ai được xem hồ sơ của bạn và bạn có những quyền gì, theo Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân. Dữ liệu sức khỏe là dữ liệu cá nhân nhạy cảm nên được bảo vệ ở mức cao nhất."
    >
      <DocSection id="p-data" title="Dữ liệu được xử lý">
        <DocList>
          <li>Thông tin tài khoản: họ tên, email và vai trò (bệnh nhân, bác sĩ, quản lý).</li>
          <li>Số CCCD: được đổi thành một mã ẩn danh ngay trên máy của bạn. Hệ thống không lưu số CCCD ở dạng đọc được.</li>
          <li>Hồ sơ sức khỏe do bác sĩ lập: kết quả khám, xét nghiệm, chẩn đoán hình ảnh, đơn thuốc, tiêm chủng và thông tin cấp cứu.</li>
          <li>Nhật ký: ai đã xem hồ sơ nào, vào lúc nào, và các lần cho phép hoặc thu hồi quyền xem.</li>
        </DocList>
      </DocSection>

      <DocSection id="p-protect" title="Hồ sơ được bảo vệ thế nào">
        <DocList>
          <li>Mỗi hồ sơ được khóa bằng một chìa khóa riêng ngay trên thiết bị, trước khi gửi đi. Máy chủ chỉ giữ bản đã khóa và không đọc được nội dung.</li>
          <li>Hệ thống xác thực chỉ ghi mã đối chiếu của hồ sơ để phát hiện chỉnh sửa. Hệ thống này không chứa họ tên, số CCCD hay nội dung bệnh án.</li>
          <li>Chìa khóa mở hồ sơ của bạn được bảo vệ bằng mật khẩu. Mã QR khôi phục là phương án dự phòng khi bạn quên mật khẩu.</li>
        </DocList>
      </DocSection>

      <DocSection id="p-who" title="Ai được xem hồ sơ của bạn">
        <DocList>
          <li>Chính bạn: toàn bộ hồ sơ và nhật ký của mình.</li>
          <li>Bác sĩ đã lập hồ sơ đó.</li>
          <li>Bác sĩ đang làm việc tại bệnh viện lập hồ sơ, vì bệnh viện có trách nhiệm lưu trữ và dùng hồ sơ khi khám, chữa bệnh cho bạn.</li>
          <li>
            Bác sĩ bạn chia sẻ: chỉ các loại hồ sơ bạn chọn, trong thời hạn bạn đặt. Bác sĩ mất quyền ngay khi bạn thu hồi, khi hết hạn, hoặc khi bác sĩ thôi làm việc tại bệnh
            viện.
          </li>
          <li>
            Trường hợp cấp cứu khi bạn không thể tự cho phép: bác sĩ cấp cứu của bệnh viện mở được ngay. Họ chỉ thấy thông tin cấp cứu, quyền tự đóng
            sau 2 giờ, bạn được báo ngay; bác sĩ trực lãnh đạo xác nhận lại và bệnh viện kiểm tra lại từng lần mở.
          </li>
        </DocList>
        <p>Mọi lần xem đều được ghi vào nhật ký. Khi bác sĩ xem, hồ sơ hiển thị kèm tên người xem để hạn chế việc chụp lại và chuyển cho người khác.</p>
      </DocSection>

      <DocSection id="p-keep" title="Lưu trữ và tiêu hủy">
        <DocList>
          <li>Hồ sơ bệnh án được bệnh viện lưu ít nhất 10 năm theo quy định, nên bạn không tự xóa được.</li>
          <li>
            Chỉ Quản lý của bệnh viện đang lưu trữ mới được tiêu hủy hồ sơ, và phải có căn cứ hợp pháp: ghi nhầm người bệnh, hết thời hạn lưu trữ, hoặc theo yêu cầu của cơ
            quan có thẩm quyền. Sau khi tiêu hủy, chìa khóa mở hồ sơ bị hủy theo nên không ai đọc lại được.
          </li>
          <li>Đính chính hồ sơ luôn tạo bản mới. Bản cũ vẫn được giữ để đối chiếu.</li>
        </DocList>
      </DocSection>

      <DocSection id="p-rights" title="Quyền của bạn">
        <p>Theo Nghị định 13/2023/NĐ-CP, bạn có nhiều quyền đối với dữ liệu của mình, trong đó có:</p>
        <DocList>
          <li>Được biết dữ liệu của mình được xử lý thế nào, qua trang này.</li>
          <li>Đồng ý hoặc rút lại sự đồng ý: bác sĩ chỉ xem được hồ sơ khi bạn chia sẻ, và bạn thu hồi được bất cứ lúc nào.</li>
          <li>Truy cập: xem toàn bộ hồ sơ và nhật ký của mình trong Cổng Bệnh nhân.</li>
          <li>Yêu cầu chỉnh sửa: thông qua bệnh viện đã lập hồ sơ.</li>
          <li>Yêu cầu xóa dữ liệu, trừ hồ sơ bệnh án pháp luật bắt buộc phải lưu trữ.</li>
          <li>Khiếu nại về việc xử lý dữ liệu của mình.</li>
        </DocList>
      </DocSection>

      <DocSection id="p-contact" title="Liên hệ">
        <p>Để thực hiện các quyền trên hoặc báo sai sót trong hồ sơ, hãy liên hệ bệnh viện nơi bạn khám.</p>
      </DocSection>
    </DocPage>
  );
}
