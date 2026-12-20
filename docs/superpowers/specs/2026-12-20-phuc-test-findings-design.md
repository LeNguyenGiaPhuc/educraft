# Phương án xử lý các bug giao Phúc

## Mục tiêu và phạm vi

Đối chiếu 19 bug đang giao Phúc (BUG-11–17, 29, 37–38, 42–44, 49–53, 56) với test case và code hiện tại. Sửa các lỗi có kỳ vọng hợp lệ, kiểm thử lại theo đúng luồng người dùng và ghi lý do cụ thể khi một phần kỳ vọng của test case không phù hợp với quy tắc sản phẩm đã chốt.

Phạm vi giữ nguyên hai quy tắc: học sinh được nộp nhiều ảnh trong một lượt mà không có giới hạn cố định về số trang; AI hoàn thành xử lý thì hệ thống tự công bố kết quả, giáo viên có thể xem và sửa kết quả. Giới hạn kích thước và loại **từng file** vẫn có hiệu lực. Không đổi hai quy tắc này chỉ để làm một test case đạt Pass.

## Cách xử lý đã cân nhắc

1. **Làm đúng nguyên văn mọi test case.** Dễ báo toàn bộ Pass nhưng phải thêm giới hạn số ảnh và quay lại luồng chờ giáo viên duyệt. Cách này trái với quyết định sản phẩm.
2. **Sửa các phần lỗi thật, ghi rõ phần kỳ vọng cần điều chỉnh.** Giữ hành vi đã chốt, vẫn sửa các lỗi bảo mật, dữ liệu, hiển thị và độ tin cậy. Mỗi test case có phần không chấp nhận sẽ có lý do và đề xuất cách kiểm tra lại. **Chọn cách này.**

## Nhóm có thể bắt đầu sửa code

| Bug | Thay đổi cần làm | Kiểm chứng chính |
| --- | --- | --- |
| 11, 38, 50 | Kiểm tra ngưỡng đạt rỗng hoặc không nguyên; báo lỗi hạn tạo bài trong quá khứ tại trường; cho sửa tên/ngưỡng của bài OPEN quá hạn khi không thay đổi hạn hoặc trạng thái. | Kiểm thử form tạo/sửa và API, gồm ngưỡng 0, 100, rỗng, 75.5 và hạn đã qua. |
| 13 | Tìm `Lần 1` và số `1` theo nhãn lượt nộp. | Tìm theo tên, mã, tên file và lượt nộp. |
| 14, 16 | Chặn nhận xét/lý do chỉ có khoảng trắng ở form sửa kết quả; hiển thị đúng ghi chú giáo viên và thao tác mở/thu gọn nhận xét trong lịch sử học sinh. | Kiểm thử lỗi tại trường, lưu hợp lệ và kết quả hiển thị sau khi sửa. |
| 15, 17 | Nút Hủy chỉ bỏ ảnh đã chọn; ẩn lớp ARCHIVED khỏi lựa chọn tạo bài kiểm tra. | Không phát sinh request nộp; lớp đang hoạt động vẫn chọn được. |
| 37 | Nhận timestamp chuẩn có microsecond và offset dạng `+00`; chuyển về thời gian Việt Nam đúng. | Kiểm thử UTC, offset, ngày sai và đúng mốc hết hạn. |
| 42, 44 | Không tái dùng upload COMPLETED cho bộ ảnh mới; khóa phiên tải ảnh theo học sinh và xóa dấu vết upload khi đăng xuất. | Giả lập mất phản hồi sau `/complete` và đổi học sinh trên cùng tab. |
| 51 | Giữ `expected_version` tại lúc giáo viên bắt đầu sửa, để polling không đổi phiên bản của form; làm mới URL ảnh mẫu khi hết hạn. | Hai giáo viên sửa đồng thời phải nhận 409; ảnh mở được sau hơn 5 phút. |

## Nhóm cần code kèm dữ liệu, migration hoặc cấu hình

| Bug | Thay đổi cần làm | Bước ngoài code |
| --- | --- | --- |
| 12 | Chặn tải ảnh mẫu thứ 5 ở cả giao diện và backend. Giới hạn này chỉ áp dụng cho **bài mẫu giáo viên** theo TC cũ; không áp dụng cho ảnh bài nộp học sinh. | Đối chiếu `AI_MAX_REFERENCE_IMAGES=4` trên môi trường triển khai. |
| 43 | Tạo migration mới thêm kiểm tra lớp ARCHIVED vào RPC cũ `create_submission_attempt`; backend trả 409 `CLASS_ARCHIVED`. | Áp dụng migration lên database kiểm thử và chạy lại lời gọi API. Không sửa migration lịch sử đã chạy. |
| 49 | Bỏ qua các lượt nộp của cùng học sinh khi dò nghi trùng; hiển thị đúng cặp ảnh đối chiếu. | Xóa hoặc tính lại các dòng `duplicate_checks` đã gắn cờ sai trong dữ liệu thử nghiệm, rồi chạy lại job. |

## Nhóm nhận sửa một phần và nội dung phản hồi team test

### BUG-29 — thống kê chi phí AI

**Nhận sửa:** đọc đúng số token từ `usage` của Gemini Interactions, ghi `null` cho chi phí Ollama, thêm lọc ngày/model/provider và hiển thị rõ lượt chưa xác định được giá. Chi phí Gemini trong ứng dụng sẽ là **ước tính theo số token và bảng giá/model/tier được cấu hình**, kèm mốc áp dụng; không gọi là số tiền đã lập hóa đơn. Log cũ thiếu usage hoặc thông tin tier giữ là chưa xác định, không tự điền `0`.

**Không nhận kỳ vọng “chi phí cloud chính xác tuyệt đối” trong TC.** Lý do gửi tester: “API trả thông tin sử dụng token, còn giá phụ thuộc model, tier và chính sách giá tại thời điểm gọi. Ứng dụng có thể tính và kiểm thử **chi phí ước tính** theo bảng giá đã cấu hình; số tiền thanh toán thực tế phải đối chiếu hệ thống billing của nhà cung cấp. Các lượt cũ không đủ dữ liệu sẽ được ghi là chưa xác định, không xem là miễn phí.”

### BUG-52 — nhiều ảnh trong một lượt nộp

**Nhận sửa:** API trả ảnh đúng `page_order`; lịch sử học sinh hiển thị số trang và cho xem đủ các trang. Kiểm thử với ít nhất hai ảnh đảo thứ tự chọn.

**Không nhận yêu cầu giới hạn số trang cố định.** Lý do gửi tester: “Yêu cầu sản phẩm đã chốt cho phép một lượt nộp chứa nhiều ảnh, tùy độ dài bài mẫu và bài làm, không đặt mức trần số trang cố định. Hệ thống vẫn kiểm tra định dạng và kích thước của từng ảnh. Đề nghị bỏ bước kỳ vọng ‘có giới hạn số trang’ khỏi TC_StuAdv_004; tiếp tục kiểm tra thứ tự và khả năng xem đủ các trang.”

### BUG-53 — công bố AI và API cũ

**Nhận sửa:** cảnh báo trang không đọc được hoặc checker lỗi phải hiện rõ cho giáo viên, không lộ câu cảnh báo nội bộ như một ghi chú dành cho học sinh. Xử lý đường gọi AI thủ công cũ để hai request song song không ghi đè nhau hoặc kẹt `PROCESSING`; ưu tiên dùng cùng cơ chế job/lease của luồng nền nếu còn giữ endpoint này. Nếu toàn bộ trang không đọc được, AI thất bại và giáo viên nhập kết quả theo luồng dự phòng hiện có.

**Không nhận yêu cầu giữ mọi kết quả có `unreadable > 0`, `checkerFailed` hoặc `NEEDS_TEACHER_REVIEW` chờ giáo viên duyệt.** Lý do gửi tester: “Luồng hiện tại đã chốt: khi AI tạo được kết quả hợp lệ, hệ thống tự công bố; cờ nghi ngờ là thông tin để giáo viên tự kiểm tra và sửa kết quả khi cần. Nếu AI không tạo được kết quả thì không công bố và chuyển sang luồng giáo viên nhập tay. Đề nghị sửa TC_StuAdv_005 để kiểm tra cảnh báo cho giáo viên, kết quả tự công bố khi xử lý thành công và cơ chế chống chạy trùng.”

## BUG-56 — tính nhất quán AI

Chưa xem chênh lệch 100%/98% là lỗi có thể sửa bằng một dòng code hoặc bằng cách giảm temperature. Thiết kế cơ chế kết quả ổn định cho **cùng bộ ảnh và cùng phiên bản bài mẫu**, dựa trên hash nội dung và phiên bản model/prompt; khi toàn bộ ảnh bài nộp trùng byte với toàn bộ ảnh bài mẫu có thể dùng quy tắc so khớp chính xác. Bài mẫu đổi thì tính lại. Trước khi triển khai cần kiểm tra cách lưu hoặc tái dùng kết quả để không dùng lại nhận xét của phiên bản bài mẫu cũ. TC nên yêu cầu **hai lần cùng dữ liệu cho cùng kết quả**, còn mốc 100% chỉ áp dụng khi hai bộ ảnh đầy đủ trùng byte.

Nếu TC yêu cầu mọi cặp bài giống nhau đều phải đạt đúng 100%, phản hồi tester: “Nhóm tiếp nhận yêu cầu kết quả nhất quán khi cùng dữ liệu được đánh giá lại. Mốc 100% chỉ được bảo đảm khi toàn bộ ảnh bài nộp trùng byte với toàn bộ ảnh bài mẫu của cùng phiên bản; hai bài có nội dung gần giống nhưng ảnh khác nhau vẫn cần đánh giá nội dung và có thể nhận điểm dưới 100%.”

## Thứ tự triển khai và bàn giao

1. Sửa các lỗi form, thời gian và màn hình; viết kiểm thử hồi quy cho từng hành vi.
2. Sửa phiên upload và cô lập tài khoản; kiểm thử mất mạng, tải lại trang và đổi người dùng.
3. Sửa quyền lớp lưu trữ, trùng bài và phiên bản kết quả; áp dụng migration rồi kiểm thử trên database.
4. Sửa thống kê AI, nhiều trang và các đường xử lý AI; kiểm thử với dữ liệu thật và dữ liệu giả lập lỗi.
5. Chạy lại TC, ghi `After Status` và `Action / reason` theo từng bug. Với BUG-29/52/53, ghi rõ phần nào đã sửa và phần nào đề nghị cập nhật TC; không đánh dấu toàn bộ bug là Reject khi vẫn còn lỗi hợp lệ phải sửa.

Không sửa workbook test case của team tester trong lúc sửa code. Gửi phần lý do và đề xuất cập nhật TC để hai nhóm cùng thống nhất rồi mới đánh giá Pass/Fail cuối.
