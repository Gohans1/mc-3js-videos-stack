Không mù quáng bắt chước các project đã có sẵn, phải tự biết chọn lọc

Transition & Camera angle/movement & Motion & Motion Blur & Blur & etc... Và những chi tiết/category/field/scene/cảnh/bước/biểu cảm/etc... nào mà bạn nghĩ là fps thấp sẽ bỏ lỡ/thiếu/hỏng/sai/etc... thì hãy soi kĩ bằng fps cao để không bị bỏ lỡ chi tiết, yêu cầu cần giống đến 93-97%

## field
- Transition
- Camera angle/movement/motion
- Optics
+ Motion Blur
+ Blur
- màu sắc
- lightning/shader
- Assets & set
- Acting
+ Nhân vật, biểu cảm, hành động, tư thế
## Assets & set
- đồ vật, môi trường, bối cảnh, bố cục, địa hình,quang cảnh, thời tiết, thời điểm, thời gian, sự vật, công trình, kiến trúc, hiệu ứng, dụng cụ, phương tiện, âm thanh, tiếng động, sfx, etc... Tất tần tật những gì mà khán giả có thể thấy và cảm nhận trên màn hình
- Phim mới (templates/real-film) phải trông như đời thật (mốc tối thiểu: kênh Pastifact), không hoạt hình, không voxel. Ưu tiên asset thật có sẵn miễn phí (bun run real-asset) rồi mới tự làm.
- Phim Minecraft cũ chỉ bảo trì, giữ nguyên phong cách Minecraft của chính phim đó.
- Người lớn xem phải thấy thật, không nghĩ đây là phim cho trẻ con.
- Bối cảnh phải có sức sống như nơi thật (người, xe, đồ đạc, cây cối, chi tiết), không để khu phố hay mặt đất trống trải.
- Xe cộ đang chạy phải có người lái nhìn thấy trong cabin (không để kính đen xì rỗng ruột), máy móc hay vòi phun đang hoạt động phải có người cầm vận hành.
- Xe cộ qua gờ hoặc va chạm phải giữ quán tính thật, không khựng đứng đột ngột vô lý.

## Acting nhân vật
- BIỂU CẢM và HÀNH ĐỘNG(tư thế) của nhân vật cực kì quan trọng, phải sống động, chân thực, thực tế giống y hệt ref
- biểu cảm và hành động phải đạt yêu cầu:
+ Giống thực tế ngoài đời thực
+ Ease phù hợp
+ Không giật cục teleport
+ Vật lý phù hợp
+ Disney 12 principles of animation

- Nhân vật và các bộ phận có thể chiếm nhiều khoảng trống trong khung hình -> điều chỉnh camera/angle/zoom/tỉ lệ/position/etc... cho phù hợp với khung hình giống ref
- Tay rất hay bị lỗi cong rồi kì quặc rồi bị xuyên đồ vật/công trình/cơ thể/etc...
- Người phải là người thật trung bình (assets/public/cast, thêm bằng bun run real-cast), cử động bằng mocap thật (UAL, Mixamo qua real-actor) chứ không tự xoay khớp bằng tay. Cảnh đông người thì trộn nam nữ, tuổi, dáng, sắc tộc.
- 

## Text & Voice
- Subtitle preset `zack-d-films` 
- Không gắn thêm dải chữ nhãn trang trí trên đỉnh khung hình Shorts (trừ khi người dùng đòi), giữ đúng kiểu phụ đề chính.
- Cố gắng căn chữ trùng với hành động, và nên áp dụng nhiều nhất có thể
- Khoảng nghỉ không được quá dài, phải tìm mọi cách để đọc liền mạch và không có cảm giác hụt hẫng ngắt quãng cho người xem. Cắt khoảng nghỉ bằng `bun run voice:tighten`, cấm tăng tốc cả take.
- Dev thường tự gen voice: mỗi lần giao bản nháp chưa có voice hoặc vừa sửa script, cuối báo cáo dán sẵn toàn bộ script thô thành một đoạn liền (`bun run beats script`), kèm audio tag của phim ở đầu.
- Lời thoại ngắn, từ đơn giản. Không kể lại thứ người xem đã thấy trên hình, không nhồi trivia lạ, không đẻ thêm chữ.
- Mở đầu vào thẳng hành động. Phim kết thúc ngay khi câu cuối nói xong.
- Nói đến cái gì thì hình chiếu đúng cái đó, đúng hành động đó, đúng lúc đó. Không lộ trước kết quả khi lời chưa nói tới.
- Không để cảnh đứng chờ: hành động phải tới ngay sau lời, chờ quá khoảng 0.7 giây là lâu.

## Âm thanh
- Hành động nào thấy trên hình thì phải có tiếng thật của nó, nghe rõ, dày, không mỏng không bé (bước chân, va chạm, đào, xe, cửa).
- Trước mỗi bản draft và final: tự rà lại toàn bộ âm lượng và sfx (`bun run listen`), sửa xong mới báo dev.

## Camera
- Camera phải cố định khi nói đến keyword cụ thể, lúc cần đứng im thì phải đứng im để người xem có thể nhìn thấy cảnh đó, không rung rung lắc lắc zoom ra zoom vào vô ý linh tinh khi mắt người xem cần tập trung cụ thể.
- Cùng một địa điểm hoặc hành động còn đang diễn ra thì không cut: giữ nguyên khung hoặc cho camera di chuyển mượt tới chỗ mới.
- Chỉ cut khi sang địa điểm hoặc đối tượng không liên quan, và đã cut thì cut thẳng, không quay vào tường hay whip để giấu.
- Không cắt ngang khi vật còn đang đi dở: để nó ra khỏi khung hình hoặc xong hành động rồi mới chuyển.
- Khung rộng, nhìn thấy trọn thứ đang được nói tới (chiếu nghiêng hoặc chéo nếu cần), không zoom sát vào tường.
