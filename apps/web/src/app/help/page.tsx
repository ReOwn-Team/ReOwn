import Link from "next/link";
const topics = [
  { id: "about", title: "Về ReOwn", text: "ReOwn là không gian mua bán đồ đã qua sử dụng dành cho sinh viên. Chúng mình xây dựng trải nghiệm giúp bạn xem rõ tình trạng món đồ, biết mức giá và lựa chọn cách nhận trước khi giao dịch." },
  { id: "partnership", title: "Hợp tác với ReOwn", text: "Kênh tiếp nhận đề nghị hợp tác chưa được mở trên website; thông tin liên hệ chính thức sẽ được cập nhật tại đây khi sẵn sàng." },
  {
    id: "buy",
    title: "Hướng dẫn mua hàng",
    text: "Tìm món đồ phù hợp, đọc tình trạng và lỗi đã công bố, chọn hình thức nhận hàng rồi kiểm tra tổng tiền trước khi tạo đơn. Thanh toán trực tuyến chưa được kích hoạt nên chưa có khoản tiền nào bị trừ.",
  },
  {
    id: "sell",
    title: "Hướng dẫn đăng bán",
    text: "Thêm ảnh rõ nét, ghi đúng tình trạng, lỗi đã biết và giá bán. Bản nháp được giữ trên thiết bị. Sau khi gửi, tin chờ quản trị viên xem xét. Bạn có thể xem kết quả kiểm tra ảnh, chỉnh sửa và gửi duyệt lại, ẩn hoặc xóa tin theo trạng thái.",
  },
  {
    id: "installments",
    title: "Thanh toán theo kỳ",
    text: "Giá sản phẩm luôn là giá tổng. Tổng thanh toán được chia thành 3, 6, 9 hoặc 12 kỳ; kỳ cuối nhận phần làm tròn. Phí trả sau là 0₫. Chưa có dịch vụ tín dụng hoặc đối tác trả sau được tích hợp.",
  },
  {
    id: "safety",
    title: "An toàn giao dịch",
    text: "Kiểm tra món đồ và nội dung mô tả trước khi nhận. Đánh giá và xác thực danh tính là hai thông tin riêng; xác thực không bảo đảm chất lượng món đồ. Chỉ nhập thông tin thanh toán hoặc giấy tờ khi ReOwn yêu cầu trong quy trình chính thức.",
  },
  {
    id: "report",
    title: "Báo cáo vi phạm",
    text: "Tính năng tiếp nhận báo cáo chưa kết nối hệ thống hỗ trợ. Báo cáo hiện chưa được gửi đến người bán hoặc đội vận hành.",
  },
  {
    id: "contact",
    title: "Liên hệ hỗ trợ",
    text: "Chưa có kênh hỗ trợ trực tuyến. Thông tin liên hệ chính thức sẽ được cập nhật tại đây khi sẵn sàng.",
  },
  {
    id: "terms",
    title: "Điều khoản sử dụng",
    text: "Thanh toán và trả sau chưa được kích hoạt, nên đơn hàng chưa hình thành giao dịch mua bán hay khoản vay.",
  },
  {
    id: "privacy",
    title: "Chính sách bảo mật",
    text: "Tài khoản được xác thực bằng API ReOwn. Phiên đăng nhập dùng cookie HttpOnly; mật khẩu không được lưu trên trình duyệt. Dữ liệu sản phẩm và ảnh được lưu trong trình duyệt của bạn. Dùng Đăng xuất để kết thúc phiên tài khoản.",
  },
];
export const metadata = { title: "Trung tâm trợ giúp" };
export default async function HelpPage({
  searchParams,
}: {
  searchParams: Promise<{ topic?: string }>;
}) {
  const { topic } = await searchParams;
  const selected = topics.find((t) => t.id === topic);
  return (
    <div className="container page help-page">
      <div>
        <h1>{selected?.title ?? "Trung tâm trợ giúp"}</h1>
        <p className="muted">Thông tin dành cho bản trải nghiệm ReOwn.</p>
      </div>
      <div className="two-column">
        <article>
          {selected ? (
            <p>{selected.text}</p>
          ) : topics.map((t) => (
            <section key={t.id}>
              <h2>{t.title}</h2>
              <p>{t.text}</p>
            </section>
          ))}
        </article>
        <nav aria-label="Chủ đề trợ giúp">
          {selected && <Link href="/help">Tất cả chủ đề</Link>}
          {topics.map((t) => (
            <Link
              key={t.id}
              href={`/help?topic=${t.id}`}
              aria-current={selected?.id === t.id ? "page" : undefined}
            >
              {t.title}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
