# ADR 0016: Renderer WebGPU duy nhất và khung hình thành phẩm

## Bối cảnh

`WebGPURenderer` của three.js tự lùi về WebGL 2 khi thiếu WebGPU, im lặng bỏ qua lệnh vẽ sau khi mất GPU, và canvas WebGPU không đọc ngược lại được như `preserveDrawingBuffer` của WebGL. Hậu kỳ, mờ chuyển động, chuyển cảnh và chữ lại cần đọc đúng khung hình vừa vẽ.

## Quyết định

| Hạng mục | Quy tắc |
| --- | --- |
| Một cách tạo renderer | `createFilmRenderer` trong film-stage/renderer tự xin adapter và device rồi trao cho three, nên không còn đường lùi về WebGL. Thiếu GPU, mất device hay lỗi WGSL đều ném `WebGpuError`. |
| Khung hình thành phẩm | `renderer.picture` giữ ảnh 8-bit đã mã hoá sRGB. Hậu kỳ, velocity, grade, fade, chuyển cảnh và chữ vẽ vào đó; `present()` chép ra canvas ở bước cuối. |
| Lớp phủ trộn trong không gian hiển thị | `picture.over` mã hoá sRGB trước khi trộn, nên lớp đen 50% giảm nửa giá trị điểm ảnh như phim cũ. |
| Đồng hồ của node | `renderer.beginFrame(t)` đặt `time` của TSL bằng giây phim và mở khung mới; tắt đồng hồ theo thời gian thực để `draw(t)` giữ tính thuần theo ADR 0002. |

## Hệ quả

Vẽ cùng một giây luôn cho cùng byte dù nhảy tới từ đâu. Người gọi phải `await` lúc tạo renderer và lúc đọc điểm ảnh, đồng thời gọi `beginFrame(t)` trước mỗi mẫu mờ chuyển động.
