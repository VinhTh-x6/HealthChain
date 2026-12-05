import type { Metadata } from "next";
import Link from "next/link";
import { DocPage, Faq, FaqGroup, docLink } from "@/components/legal/DocPage";

export const metadata: Metadata = { title: "Trợ giúp" };

export default function HelpPage() {
  return (
    <DocPage title="Trợ giúp" intro="Câu trả lời cho những việc người dùng hay hỏi. Bấm vào câu hỏi để xem." current="/help">
      <FaqGroup id="h-account" title="Tài khoản và đăng nhập">
        <Faq q="Đổi điện thoại hoặc máy tính thì làm gì?">
          <p>Chỉ cần đăng nhập bằng email và mật khẩu trên máy mới. Hồ sơ tự mở lại, không cần mang theo gì khác.</p>
        </Faq>
        <Faq q="Tôi quên mật khẩu thì làm sao?">
          <p>
            Vào{" "}
            <Link href="/recovery" className={docLink}>
              Khôi phục tài khoản
            </Link>
            , nhập email, quét mã QR khôi phục bạn đã in hoặc lưu khi đăng ký, rồi đặt mật khẩu mới. Sau đó bạn nhận một mã QR khôi phục mới, mã cũ hết hiệu lực.
          </p>
        </Faq>
        <Faq q="Tôi mất cả mật khẩu lẫn mã QR khôi phục thì sao?">
          <p>
            Hồ sơ trong tài khoản được khóa bằng chìa khóa chỉ bạn giữ, nên không ai mở lại được, kể cả đơn vị vận hành HealthChain. Bản gốc hồ sơ vẫn được bệnh viện nơi
            bạn khám lưu trữ theo quy định.
          </p>
          <p>Vì vậy, hãy cất mã QR khôi phục ở nơi an toàn, tách khỏi điện thoại.</p>
        </Faq>
        <Faq q="Vì sao cần số CCCD khi đăng ký?">
          <p>
            Để bác sĩ tìm đúng hồ sơ của bạn tại quầy khám. Số CCCD được đổi thành một mã ẩn danh ngay trên máy của bạn, hệ thống không lưu số CCCD ở dạng đọc được.
          </p>
        </Faq>
        <Faq q="“Quên thiết bị này” dùng để làm gì?">
          <p>Dùng khi bạn đăng nhập trên máy dùng chung hoặc máy sắp cho người khác. Máy đó sẽ không tự mở hồ sơ nữa, lần sau phải nhập lại mật khẩu.</p>
        </Faq>
      </FaqGroup>

      <FaqGroup id="h-share" title="Chia sẻ hồ sơ">
        <Faq q="Làm sao cho bác sĩ xem hồ sơ?">
          <p>
            Vào <strong className="font-medium text-foreground">Chia sẻ hồ sơ</strong>, quét mã QR của bác sĩ hoặc tìm theo tên, rồi chọn loại hồ sơ được xem và số ngày. Bác
            sĩ chỉ mở được đúng các loại đó và tự mất quyền khi hết hạn.
          </p>
        </Faq>
        <Faq q="Làm sao thu hồi quyền xem?">
          <p>
            Vào <strong className="font-medium text-foreground">Nhật ký</strong>, ở mục “Đang chia sẻ với”, chọn bác sĩ và bấm Thu hồi. Bạn cũng có thể thu hồi ngay trong trang
            chi tiết của từng hồ sơ. Việc thu hồi có hiệu lực ngay.
          </p>
        </Faq>
        <Faq q="Bác sĩ chuyển sang bệnh viện khác thì sao?">
          <p>Quyền bạn đã cho không đi theo bác sĩ sang nơi mới. Nếu muốn bác sĩ tiếp tục xem, bạn chia sẻ lại.</p>
        </Faq>
        <Faq q="Làm sao biết ai đã xem hồ sơ của tôi?">
          <p>
            Mục <strong className="font-medium text-foreground">Nhật ký</strong> ghi lại mọi lần bác sĩ xem hồ sơ và mọi thay đổi quyền. Không ai sửa hay xóa được nhật ký này.
          </p>
        </Faq>
      </FaqGroup>

      <FaqGroup id="h-emergency" title="Cấp cứu">
        <Faq q="Thẻ cấp cứu dùng thế nào?">
          <p>
            Lưu ảnh mã QR trong <strong className="font-medium text-foreground">Thẻ cấp cứu</strong> vào điện thoại hoặc in ra mang theo. Nhân viên y tế quét mã để tìm đúng hồ sơ
            của bạn. Mã không chứa thông tin sức khỏe.
          </p>
        </Faq>
        <Faq q="Khi tôi không thể tự cho phép, ai xem được hồ sơ?">
          <p>
            Bác sĩ cấp cứu đang làm việc tại bệnh viện mở được ngay, để không chậm trễ việc cứu chữa. Họ chỉ thấy thông tin cấp cứu: nhóm máu, dị ứng, bệnh nền,
            thuốc đang dùng và người liên hệ. Các hồ sơ khác vẫn kín.
          </p>
          <p>
            Quyền này tự đóng sau 2 giờ. Bạn được báo ngay. Sau đó bác sĩ trực lãnh đạo xác nhận lại; nếu không xác nhận, quyền xem đóng ngay. Bệnh viện kiểm tra
            lại từng lần mở.
          </p>
        </Faq>
      </FaqGroup>

      <FaqGroup id="h-records" title="Hồ sơ và kiểm chứng">
        <Faq q="Hồ sơ có chỗ sai, tôi sửa hoặc xóa được không?">
          <p>
            Hồ sơ do bác sĩ lập và bệnh viện phải lưu ít nhất 10 năm, nên bạn không tự sửa hay xóa được. Hãy báo bệnh viện nơi lập hồ sơ: bác sĩ sẽ lập bản đính chính, bản cũ
            vẫn được giữ để đối chiếu.
          </p>
          <p>Nếu hồ sơ bị ghi nhầm sang tên bạn, Quản lý bệnh viện sẽ tiêu hủy hồ sơ đó theo đúng quy định.</p>
        </Faq>
        <Faq q="Kiểm chứng hồ sơ là gì?">
          <p>
            Mỗi hồ sơ có một mã QR kiểm chứng. Quét mã tại trang{" "}
            <Link href="/verify" className={docLink}>
              Kiểm chứng hồ sơ
            </Link>{" "}
            để biết đó có đúng là bản gốc bác sĩ đã ký và chưa bị chỉnh sửa. Không cần đăng nhập, trang này không hiện nội dung bệnh án.
          </p>
        </Faq>
      </FaqGroup>

      <FaqGroup id="h-staff" title="Dành cho bác sĩ và bệnh viện">
        <Faq q="Bác sĩ lấy tài khoản ở đâu?">
          <p>
            Quản lý bệnh viện nơi bạn làm việc tạo tài khoản kèm mật khẩu khởi tạo. Khi chuyển công tác, cơ sở cũ kết thúc làm việc, cơ sở mới tiếp nhận bạn và giữ nguyên tài
            khoản.
          </p>
        </Faq>
        <Faq q="Bác sĩ, Quản lý bệnh viện và Sở Y tế đăng nhập ở đâu?">
          <p>
            Cùng trang{" "}
            <Link href="/login" className={docLink}>
              Đăng nhập
            </Link>{" "}
            với bệnh nhân. Hệ thống tự đưa bạn vào đúng cổng theo vai trò.
          </p>
        </Faq>
      </FaqGroup>

      <p className="text-base text-muted-foreground">Cần hỗ trợ thêm? Hãy liên hệ quầy tiếp đón của bệnh viện nơi bạn khám.</p>
    </DocPage>
  );
}
