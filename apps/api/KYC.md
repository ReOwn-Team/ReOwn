# Xác thực thẻ sinh viên HUIT

> **Giới hạn MVP:** Đây là quy trình đối chiếu ảnh và duyệt thủ công, không phải xác minh với trường. Hệ thống không kiểm tra người thật (liveness), không phát hiện đáng tin cậy ảnh chụp lại hoặc thẻ bị chỉnh sửa. Điểm khuôn mặt và OCR chỉ là gợi ý, không được dùng như bằng chứng duy nhất để duyệt. Cần đánh giá pháp lý, bảo mật độc lập và kiểm thử thực tế trước khi thu thập dữ liệu sinh viên.

## Cấu hình

1. Cài các phụ thuộc và chạy `npm run kyc:models` trong `apps/api`. Lệnh tải YuNet, SFace và dữ liệu OCR tiếng Việt, kiểm tra SHA-256. Inference và đọc mã vạch dùng tài nguyên cục bộ; việc tải model cần kết nối mạng. Không thêm ảnh thẻ thật vào git; `raw-data/` đã được bỏ qua.
2. Cấu hình các biến sau qua hệ thống quản lý bí mật của môi trường chạy API; không đưa vào git, log hoặc frontend:
    - `KYC_KEYS`: danh sách `id:base64` ngăn cách bằng dấu phẩy. Mỗi khóa giải mã phải gồm đúng 32 byte ngẫu nhiên.
    - `KYC_ACTIVE_KEY`: ID khóa dùng để mã hóa mới; nếu không đặt, dùng khóa đầu tiên.
    - `KYC_HMAC_KEY`: khóa độc lập, ít nhất 32 byte ngẫu nhiên, mã hóa base64, dùng lập chỉ mục MSSV.
    - `KYC_MODEL_DIR`: tùy chọn, thư mục chứa `yunet.onnx`, `sface.onnx`, `vie.traineddata`; mặc định `apps/api/models/kyc`.
3. Tạo từng khóa bằng `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` trong môi trường an toàn. Lưu riêng các khóa và bản sao dự phòng an toàn. Thiếu khóa hoặc model, API trả về trạng thái không sẵn sàng; không tạo khóa mặc định.
4. Sao lưu cơ sở dữ liệu và kiểm tra migration trước khi triển khai. Áp dụng bằng `npm run prisma:deploy`, sau đó `npm run build`. Migration thêm bảng KYC và `users.kyc_generation`; tất cả instance API phải được cập nhật tương thích.
5. Chỉ cấp vai trò `admin` cho người duyệt được ủy quyền. Trang `/admin/kyc` hiển thị ảnh và dữ liệu giải mã; API kiểm tra quyền và ghi nhật ký truy cập. Triển khai HTTPS, hạn chế truy cập mạng nội bộ đến API và cơ sở dữ liệu, không ghi body multipart hoặc ảnh vào log, traces, proxy hay hệ thống phân tích.

## Xử lý và lưu trữ

- Người dùng đồng ý, tải ảnh mặt trước và ảnh chân dung. Server kiểm tra định dạng, kích thước, OCR và so sánh ảnh; không xác nhận người thật. Hồ sơ hợp lệ chuyển sang `needs_review`; quản trị viên có thể duyệt cả hồ sơ của mình. Quyết định được ghi nhật ký nhưng tự duyệt không bảo đảm tính khách quan.
- Ảnh được chuẩn hóa, loại metadata, mã hóa AES-256-GCM theo từng đối tượng trước khi ghi vào PostgreSQL. Khóa dữ liệu được bọc bởi khóa cấu hình; ngữ cảnh gắn với hồ sơ, người dùng và loại ảnh. Đây là mã hóa ở cấp ứng dụng, không thay thế bảo vệ server, cơ sở dữ liệu, bản sao lưu và khóa.
- MSSV thô, các trường OCR, ảnh thẻ và ảnh chân dung được mã hóa; chỉ số HMAC cho phép phát hiện trùng. Với hồ sơ **đã xác thực**, bằng chứng định danh này được giữ để quản trị viên được ủy quyền xác minh danh tính, xử lý tranh chấp và thực hiện nghĩa vụ thanh toán. Mỗi lần xem dữ liệu hoặc ảnh đều ghi audit. Hồ sơ bị từ chối hoặc bị người dùng rút khi còn chờ duyệt sẽ xóa payload và ảnh; trạng thái, HMAC, điểm đối chiếu, cờ và nhật ký kiểm toán vẫn được lưu.
- Hồ sơ chưa duyệt được đưa vào diện xóa sau 14 ngày. Tác vụ chạy khi API khởi động và mỗi giờ, xử lý theo lô; giám sát lỗi `KYC retention sweep failed` và xác nhận việc xóa khi khôi phục dịch vụ. Không coi 14 ngày là thời hạn xóa cứng nếu dịch vụ hoặc cơ sở dữ liệu bị gián đoạn. Việc lưu hồ sơ đã xác thực phải được ràng buộc với chính sách lưu giữ nghĩa vụ thanh toán, quyền truy cập theo vai trò và quy trình xóa dữ liệu hợp pháp của ReOwn.
- Lượt gửi giới hạn theo tài khoản trong 24 giờ. Giới hạn này không thay thế rate limit ở reverse proxy trước khi đọc body: cấu hình giới hạn lưu lượng, kích thước body và số kết nối để chống cạn kiệt tài nguyên.

## Vận hành an toàn

- Không thay `KYC_HMAC_KEY` tùy tiện: mọi chỉ số cũ sẽ khác, làm mất khả năng phát hiện thẻ đã dùng. Không có quy trình chuyển đổi HMAC tự động; cần thiết kế và thực hiện chuyển đổi có kiểm soát trước khi xoay khóa.
- Khi xoay KEK, thêm ID và khóa mới vào `KYC_KEYS`, đổi `KYC_ACTIVE_KEY`, giữ khóa cũ cho đến khi toàn bộ dữ liệu và các bản sao cần thiết đã được xử lý. Chưa có tác vụ tự động mã hóa lại dữ liệu cũ. Mất khóa cũ sẽ khiến dữ liệu cũ không đọc được.
- `KYC_FACE_MATCH`, `KYC_FACE_REJECT`, `KYC_MIN_CARD_SHARPNESS`, `KYC_MIN_SELFIE_SHARPNESS` là ngưỡng tùy chọn. Chưa có bộ dữ liệu đánh giá đại diện để xác định tỷ lệ sai hoặc công bằng; không tự động phê duyệt theo các ngưỡng này.
- Xác định và công bố chính sách lưu/xóa cho hồ sơ KYC đã xác thực, HMAC, điểm và nhật ký kiểm toán; bao gồm xử lý yêu cầu xóa, nghĩa vụ thanh toán còn mở, ứng phó sự cố và trách nhiệm pháp lý trước khi mở MVP. Hồ sơ được duyệt theo phiên bản consent cũ từng cam kết xóa sẽ không được giữ lại hồi tố; người dùng phải xác thực lại theo consent hiện hành để tạo bằng chứng lưu giữ mới. Người dùng chỉ có thể rút hồ sơ khi còn chờ duyệt; thao tác rút sẽ ngăn lưu kết quả nhưng không dừng ngay tiến trình phân tích đã chạy.

## Kiểm tra tự động trước khi duyệt thủ công

Hệ thống không tự duyệt. Các ảnh không đọc được, không nhận diện được mặt hoặc thẻ, ảnh mờ, thiếu sáng, có nhiều khuôn mặt hoặc có điểm đối chiếu dưới ngưỡng sẽ được yêu cầu gửi lại. Hai tệp ảnh giống hệt nhau cũng không được chấp nhận. Các ngưỡng chưa được kiểm định có thể gây từ chối nhầm; cần cung cấp hỗ trợ cho người dùng không thể hoàn thành bước kiểm tra.

Một ứng viên nghiên cứu là [Silent-Face-Anti-Spoofing](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing), nhưng chưa được tích hợp: hướng dẫn tiền xử lý và thứ tự nhãn của một bản ONNX bên thứ ba mâu thuẫn với mã gốc. Trước khi thử trên dữ liệu được đồng ý, cần xuất model từ checkpoint tin cậy, kiểm tra tính tương đương logits và bước cắt ảnh với bản gốc, xác nhận giấy phép model, rồi đánh giá ảnh thật và các kiểu tấn công theo từng thiết bị. Không đặt ngưỡng hoặc sử dụng kết quả cho duyệt/từ chối khi chưa kiểm định. PAD không xác thực thẻ hay chứng minh tình trạng học tập và không bảo đảm chống được camera ảo hoặc chèn ảnh số.

Không có nguồn dữ liệu từ HUIT, ảnh thẻ không xác nhận được tình trạng sinh viên. Các kiểm tra hiện tại không thể bảo đảm phát hiện ảnh mạng, ảnh ghép, ảnh màn hình hay camera ảo; hồ sơ vượt qua kiểm tra vẫn phải được quản trị viên xem xét.

## Kiểm thử

Chạy `npm test` và `npm run build` trong `apps/api`; chạy `npm run typecheck`, `npm run build` và các bài Playwright KYC trong `apps/web`. Kiểm thử ảnh thật chỉ được phép khi có sự đồng ý của chủ thẻ: đặt hai ảnh vào thư mục riêng không theo dõi bởi git, rồi chạy `KYC_REAL_CARD_DIR=../../raw-data npm run test:kyc-real` từ `apps/api`. Kiểm thử này dùng ảnh chân dung cắt từ thẻ làm ảnh đối chiếu; không kiểm chứng liveness, độ chính xác tổng quát hoặc bảo mật triển khai.
