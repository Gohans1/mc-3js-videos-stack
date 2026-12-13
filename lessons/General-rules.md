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
- Khi cần thêm texture cho bề mặt vật liệu thật (tường, sàn, đường, cỏ, vải, gỗ, gạch, đá, tatami, thảm, decal): ưu tiên tải PBR scan đủ map (color/normal/roughness/AO) qua `bun run real-asset shelf|search|get ... --type texture` rồi nạp bằng `loadSurface` (với `metreBox`/`metreUv`) để ánh sáng phản ứng có chiều sâu thật.
- Khi kho tải về không có đúng thứ đặc thù cần dùng (mặt tiền nhà/phố chụp thẳng, poster, tranh, bản đồ, logo, quốc huy, skyline nền, texture riêng hoặc ảnh mẫu ref): tạo ảnh bằng `agy` CLI (`image-generator`), lưu vào `assets/public/textures/agy/` (hoặc `references/agy/`) và ghi `SOURCES.json`; không dùng `codex` CLI để tạo ảnh. Xem chi tiết lệnh tại `bun run skills get core --ref film`.
- Với giấy tờ, biển hiệu, màn hình, bảng biểu hoặc chi tiết có chữ quay cận cần sắc nét: vẽ trực tiếp bằng `CanvasTexture` trong code.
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

## Ánh sáng
- Trước khi dựng đèn cho phim mới, đọc hướng dẫn ánh sáng chuẩn qua bun run skills get lighting để chọn đúng preset và quy trình 6 bước.
- Luôn khóa exposure theo điểm sáng mạnh nhất không đổi được (bầu trời, cửa sổ, đèn lộ thiên) trước khi thêm đèn, tránh nền lóa trắng phía sau nhân vật tối.
- Đặt đèn chính (key) ở phía đối diện trục camera (upstage 95-125 độ) để mặt và khối vật thể có chiều sâu sáng-tối rõ, tránh chiếu thẳng mặt từ hướng camera.
- Không đặt PointLight sát trần hoặc tường dưới 0.45 m gây đốm lóa trắng; dùng đèn area (RectAreaLight) chiếu thẳng xuống cho đèn trần/tuýp, kèm 1 nguồn key hoặc spot đổ bóng thật và N8AO để đồ vật không bị lơ lửng.
- Trong phòng kín phải tắt AmbientLight (= 0), hạ environmentIntensity xuống 0.05-0.18 hoặc đổi sang PMREM nội thất qua setupIndoorGI / bakeSceneProbe để bầu trời ngoài trời không lọt qua tường và không phản chiếu xanh lên mặt bàn, da, kính.
- Bake ánh sáng phản xạ trong nhà bằng setupIndoorGI / bakeBounceLight sau khi đã áp đèn và bầu trời của đúng set đó, ẩn diễn viên và cửa động khi bake, và lùi biên lưới vào trong phòng ít nhất 0.25 m.
- Dùng profile photoreal (bloom chế độ ADD, ngưỡng cao >= 2.8, cường độ <= 0.25) và giữ mắt nhân vật ẩm bóng để bắt catchlight, giữ giấy tờ, tường và da mặt rõ khối không bị lóa mờ đục.
- Giữ màu bề mặt PBR thực tế (trong khoảng #282828 đến #d8d8d8 cho vật liệu không tự phát sáng), làm sạch vật liệu phát sáng/nhựa bóng trên GLB bằng sanitize khi nạp model, và không gộp transmission với transparent trên kính.
- Trời nắng phải để loadSky tự tách mặt trời (sun: auto hoặc key) để không bị hai mặt trời chồng nhau, và giữ shadowExtent gọn theo lookAt (<= 36 m) để tránh răng cưa hay nhấp nháy bóng.
- Cảnh đêm và hẻm phải có ánh sáng có động cơ rõ nguồn (đèn đường, đèn bàn, cửa sổ, biển hiệu, đèn pin), giữ vỏ đèn emissive <= 1.8 kèm đèn spot/area dẫn hướng cùng nhiệt độ màu, giữ vùng tối đọc được chi tiết chứ không kéo ambient phẳng lì cũng không đen bệt.
- Tách lớp tiền cảnh, trung cảnh, hậu cảnh bằng tương phản sáng-tối (Salt and Pepper), tách cặp nhiệt độ màu ấm-lạnh (2500-3400K đối 5800-7200K), gobo phá tường phẳng và sương mù exp2 nhẹ cho cảnh rộng.
- Cấm đổi ánh sáng đột ngột giữa cảnh khi không trùng điểm cut trong shots.json/cam.json; cảnh timelapse ngày-đêm phải dùng quỹ đạo mặt trời liên tục (sunStateAt / lights.sun-arc) và cân sáng tối giữa các cảnh bằng exposure từng key.
- Kiểm soát ngân sách texture WebGL2 (tối đa 16 sampler trên Windows): khi phòng đang dùng đèn area và bounce grid thì chỉ bật tối đa 1-2 đèn practical có castShadow/gobo cùng lúc kẻo shader lỗi làm mất tường.
- Trước mỗi bản draft và final: chạy bun run check, bun run render stills --check lighting và bun run qc lighting, sửa hết cảnh báo lóa, cháy sáng, tối bệt, nhảy sáng, tràn sampler rồi mới báo dev.
