# ADR 0016: Renderer WebGPU duy nhất và khung hình thành phẩm

## Bối cảnh

`WebGPURenderer` của three.js tự lùi về WebGL 2 khi thiếu WebGPU, im lặng bỏ qua lệnh vẽ sau khi mất GPU, và canvas WebGPU không đọc ngược lại được như `preserveDrawingBuffer` của WebGL. Hậu kỳ, mờ chuyển động, chuyển cảnh và chữ lại cần đọc đúng khung hình vừa vẽ.

## Quyết định

| Hạng mục | Quy tắc |
| --- | --- |
| Một cách tạo renderer | `createFilmRenderer` trong film-stage/renderer tự xin adapter và device rồi trao cho three, nên không còn đường lùi về WebGL. Thiếu GPU, mất device hay lỗi WGSL đều ném `WebGpuError`. |
| Lỗi GPU không được im lặng | `beginFrame`, `picture.read`, `warmUp` và `settled` ném mọi lỗi GPU đã nhận; mỗi renderer chỉ báo lỗi của device mình, nên không khung đen nào lọt ra file. |
| Khung hình thành phẩm | `renderer.picture` giữ ảnh 8-bit đã mã hoá sRGB. Hậu kỳ, velocity, grade, fade, chuyển cảnh và chữ vẽ vào đó; `present()` chép ra canvas ở bước cuối. |
| Lớp phủ trộn trong không gian hiển thị | `picture.over` mã hoá sRGB trước khi trộn, nên lớp đen 50% giảm nửa giá trị điểm ảnh như phim cũ. |
| Đồng hồ của node | `renderer.beginFrame(t)` đặt `time` của TSL bằng giây phim và mở khung mới; tắt đồng hồ theo thời gian thực để `draw(t)` giữ tính thuần theo ADR 0002. |
| Sửa vật liệu | `addMaterialHook` xếp chồng các hook TSL theo tên và chạy đúng thứ tự gắn vào; không còn `onBeforeCompile` hay thay chuỗi shader của three. Uniform thuộc riêng từng hook; hai hook chỉ dùng chung khi nhận cùng một object. |
| Hậu kỳ | `createPostPipeline` tự vẽ các bước bằng WGSL theo thứ tự ADR 0005 và gộp hiệu ứng vào một pass. AO và tia sáng lấy nhiễu cố định theo điểm ảnh, không tích lũy qua khung, nên không dùng node có lịch sử như TRAA. |
| Dịch shader trước | Người gọi kể ra scene, camera và render target; `warmUp` dịch song song bằng `compileAsync` và `compileComputeAsync` công khai của three, rồi gọi `draw` đúng một lần, vẽ thật. Chuỗi hậu kỳ tự kể các pass của mình qua `post.compile`. Shadow map và phần không kể ra được dịch đồng bộ trong lần vẽ đó. |
| Chỉ dùng giao diện công khai | Không thay hàm trên prototype, không đọc trường riêng của three hay của trình duyệt. Không gộp được các lần submit vì three không có cách công khai để giữ chúng lại. |

## Những chỗ còn dựa vào cách three hoạt động

Các chỗ này dùng tên công khai của three nhưng phụ thuộc vào thứ tự hay kiểu trả về bên trong, nên phải xem lại mỗi lần nâng three.

| Chỗ | Dựa vào | Vì sao giữ |
| --- | --- | --- |
| `material-hooks.ts`, `addMaterialHook` và `withDepthHooks` | Đặt các hàm `setup*` của `NodeMaterial` lên từng vật liệu, không đụng prototype | three chép thuộc tính riêng của vật liệu cổ điển sang vật liệu node; lớp con sẽ buộc mọi loader và phim đổi loại vật liệu. |
| `material-hooks.ts`, `wrapLighting` | Bọc `start`, `direct`, `indirect` của chính object lighting model vừa tạo | Đây là các bước công khai của `LightingModel`; three không có điểm móc nào khác cho ánh sáng từng đèn. |
| `material-hooks.ts`, `unshadowedLightColor` | `baseColorNode`, `colorNode` và `setupDirect` của light node | Không có hàm công khai trả màu đèn trước khi nhân bóng. |
| `material-hooks.ts`, `HookedEnvironment` | `context.getUV` khi dựng `PMREMNode` | Đó là chỗ duy nhất three trao hướng phản xạ ra ngoài. |
| `picture.ts`, `over` | `getOutput` trong `renderer.contextNode` | Mã hoá sRGB trước khi trộn mà không phải sửa từng vật liệu. |
| `shaders.ts`, `patchIridescence` | Gán lại các trường ánh kim của `PhysicalLightingModel` trước mỗi đèn và trước ánh sáng gián tiếp | Công thức màng mỏng của three không có tham số cho chiết suất bên ngoài và số bậc phổ. |
| `effect-mask.ts` | Một `Object3D` tạm nhận mảng `children` gồm vật của scene | Vẽ mọi vật trong một pass mà không đổi cha của chúng. |

`SMAANode` của three giữ hai bảng tra trong trường riêng và không báo khi nạp xong, nên khung đầu có thể thiếu khử răng cưa. Vì vậy `smaa.ts` tự chạy ba pass SMAA với cùng thuật toán và bảng tra nằm trong `smaa-tables.ts`.

Hai bản không giống nhau tuyệt đối, và bản của three sai ở chỗ khác nhau. Nó đọc bảng tìm kiếm rộng 66 điểm ở toạ độ `e * 0.5` hoặc `0.5 + e * 0.5`, nên cột 32 (đi trái, cả hai cạnh cắt ngang) và cột 33 (đi phải, không cạnh nào) cùng rơi vào đúng 0.5, và một trong hai luôn đọc nhầm cột. `smaa.ts` làm tròn rồi đọc thẳng ô. Bản của three còn đọc cạnh của chính điểm ảnh bằng lọc tuyến tính; tọa độ lệch rất nhỏ là đủ lấy lẫn cạnh của điểm bên cạnh và tô mờ một điểm không có cạnh, nên `smaa.ts` đọc thẳng điểm đó. Bảng diện tích cũng được đọc thẳng rồi tự nội suy: bộ lọc của GPU làm tròn khác nhau, đủ để đổi hướng trộn khi hai hướng bằng nhau. Nhờ vậy kết quả trùng với CPU ở mọi điểm ảnh. `smaa-gpu.test.ts` tính lại SMAA bằng số thực trên CPU và so cả hai bản với kết quả đó.

## Hệ quả

Vẽ cùng một giây luôn cho cùng byte dù nhảy tới từ đâu. Người gọi phải `await` lúc tạo renderer và lúc đọc điểm ảnh, đồng thời gọi `beginFrame(t)` trước mỗi mẫu mờ chuyển động.
