# ADR 0016: Phần JavaScript còn lại của Blood Studio

## Bối cảnh

Blood Studio viết bằng Blood. Trình duyệt và WebView2 vẫn giữ những việc Blood UI chưa làm được: phát video, vẽ 3D, gọi mạng, giữ bản nháp. Phần đó nằm ở packages/blood-studio/web, viewer, tools và perf. File JavaScript không mang comment, nên lý do nằm ở đây.

## Quyết định

| Hạng mục | Quy tắc |
| --- | --- |
| Ai quyết định | Blood quyết định, JavaScript chỉ làm theo lệnh trong room/order.blood và báo tin lại. Thay video-stage.js hay viewer bằng Blood sau này không đụng phần còn lại. |
| Sáu kết nối | Trình duyệt chỉ mở sáu kết nối tới server không HTTPS. Luồng sự kiện giữ một, chừa hai cho tìm kiếm và âm thanh, ảnh của thẻ dùng phần còn lại, ảnh mới nhất trước. |
| Trang đầu nhẹ | index.html xin sẵn mọi thứ màn đầu cần. room.js, video-stage.js, paint.js chỉ nạp khi mở phim, viewer chỉ nạp khi mở món đầu tiên, và plain.ts không được import three để mở âm thanh không kéo 3D theo. Lệnh requestAdapter gọi sớm vì trình duyệt mất lâu nhất cho card màn hình lần đầu. |
| Nhịp sống của server | alive.js hỏi mỗi giây, chỉ tin câu trả lời của câu hỏi mới nhất. Điện thoại có thể đóng băng đồng hồ mà không báo, nên cú chạm hoặc phím đầu tiên sau đó hỏi lại ngay. |
| Bản nháp theo tab | Mỗi tab có tên riêng giữ bằng Web Locks, tab nhân đôi lấy tên khác. Nháp của tab đã đóng được tab sau nhận lại. Nếu cả hai có nháp cho cùng một ghi chú thì nháp của tab này ở lại, nháp kia đợi lần mở sau. Không có Web Locks thì nháp nằm yên 60 giây coi như bị bỏ lại. |
| Nháp lớn | Nháp trên 200.000 ký tự, hoặc khi localStorage đầy, nằm trong IndexedDB. Không còn chỗ ở cả hai thì báo NotKept. |
| Gửi ghi chú | 404 nghĩa là ổ chứa phim có thể đang vắng, nên gửi lại như lỗi 5xx, 408 và 429. Câu trả lời 4xx khác là từ chối. Lần lưu chờ 8 giây, dài hơn lúc server đợi file bị chương trình khác giữ. |
| Ghi chú trên đĩa | Server viết file mới rồi đổi chỗ, dưới cùng khóa với Live Studio. File ghi chú không đọc được là lỗi, không bao giờ là không có ghi chú; dòng hỏng được giữ trong renders/notes_backup. Mỗi ghi chú có id riêng nên gửi lại không thành hai. |
| Ô chữ khi mất kết nối | Ô chuyển sang readOnly chứ không disabled, để chữ đã viết vẫn đọc và chép được. |
| Bàn phím | Ô chữ nhận bàn phím ngay khi có lệnh Field, vì chỗ của nó có thể đã trên màn hình và không có khung hình nào tới nữa. Mặt vẽ giữ focus để chuyển phím cho thẻ Blood chọn, và nút vừa được bấm bằng chuột không giữ mất phím cách. |
| Ảnh của video | toDataURL chạy ngay. toBlob và convertToBlob đợi lúc trình duyệt rảnh, có khi tới một giây. Khung hình và ảnh cắt lấy cùng lúc, trước khi video trên màn hình chạy tiếp. Ảnh ở giây khác lấy từ một video riêng. |
| Kéo thanh thời gian | Chỉ chỗ mới nhất được nhảy tới, vì tay kéo hỏi nhiều chỗ hơn video kịp đi. |
| Vuốt bằng ngón tay | Chạy như trang thường của Chrome trên Android: đường trượt, cách đo tốc độ và cách cộng dồn hai cú vuốt lấy từ mobile_scroller.cc, velocity_tracker.cc và fling_booster.cc. Đừng chỉnh số theo Chrome trên Windows, nó dùng đường khác và dừng sau ba màn hình. |
| Cú chạm được giữ lại | Blood nhận cú chạm sau 100 ms hoặc khi nhấc tay, nên ngón tay bắt đầu vuốt không làm sáng dòng nào. Chạm để dừng danh sách đang trượt không mở gì. Hết danh sách thì cú trượt dừng ngay để lần chạm sau có tác dụng. |
| Một bước cuộn vẽ một lần | Con trỏ tới, cuộn, con trỏ rời đi là ba bước của Blood trong cùng một thời điểm, chỉ bước cuối được vẽ. |
| Chữ nằm trên hình | Blood chỉ đoán thô hình nào đè lên chữ, và mỗi lần đoán có thì cả cửa sổ bị chép thêm vài lần mỗi khung. layers.js xét đúng từng ô và chỉ để lại khi hình thật sự che chữ. |
| Rời món 3D | Quay lại món 3D trong một thời gian ngắn không dựng lại 3D. Sau đó card màn hình được trả lại. |
| Vẽ ảnh mẫu | tools/pictures dùng đúng một thư mục trang, dọn trước mỗi lần chạy. Chỉ người giữ draw.lock được vẽ, nên lần chạy bị giết chỉ để lại tối đa một thư mục. |
| Ảnh của chuyển cảnh và cú máy | Chọn khoảnh khắc khác cả hai đầu nhất chứ không lấy giữa, vì phần lớn cú máy đã gần xong ở giữa. |
| Giới hạn tốc độ | perf/limits.ts là trung vị 15 lần mở ấm trên máy này. Chỉ nới khi có lý do được ghi lại. |

## Hệ quả

Người sửa phần này đọc bảng trên trước, và ghi quyết định mới vào đây thay vì vào comment. Khi một phần chuyển sang Blood thì dòng của nó chuyển thành doc comment trong Blood và rời khỏi bảng.
