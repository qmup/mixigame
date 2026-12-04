# Puzzle Bot Hub — Giải tối ưu trò chơi từ ảnh

Bộ công cụ tự động nhận diện hình ảnh và tìm lời giải / nước đi tối ưu nhất cho các trò chơi giải đố (**100% offline, không cần cài thư viện ngoài**).

- **Bản trực tuyến:** https://mixigame.vercel.app
- **Live + PiP gộp chung (không cần cài Extension):** bấm **📺 Bật Live + PiP** để chia sẻ **cả tab trình duyệt** và tự động mở kèm cửa sổ gợi ý nổi Always-on-Top (bật tắt cùng nhau). Bot tự khoanh vùng màn chơi, tự nhận diện giữa cả 6 game và hiển thị ngay cách giải tối ưu nhất (kèm 1 nút **🔍 Detect lại game** khi cần nhận diện lại).
- **Hoặc up/dán ảnh thủ công:** mở trực tiếp `https://mixigame.vercel.app` (hoặc `index.html` offline), chọn tên trò chơi trên thanh menu rồi kéo thả ảnh hoặc nhấn **`⌘V` / `Ctrl+V`**:
  - **🧩 Ghép Tranh:** tự nhận diện khay mảnh ghép (kể cả ảnh chụp toàn màn hình 4×4, 6×6, 8×8...), khớp hình khuyết/lồi + màu biên CIELAB, tối ưu toàn cục (Held-Karp DP + Branch-and-Bound LNS).
  - **🧪 Rót Nước:** tự tách màu CIELAB ΔE, chỉnh màu nhanh nếu cần và giải **A\*** tối ưu tuyệt đối.
  - **🃏 Lật Thẻ:** tối ưu riêng cho **Live + PiP siêu nhanh (0.16s)** — tự nhận diện mọi kích thước bàn (`4×4`, `6×4`, `8×5`... hoặc tùy chỉnh `C×H`), ghi nhớ bền vững thẻ sau khi úp lại, báo ngay vị trí cặp khớp và tự reset khi sang ván mới.
  - **🟥 Mở Đường:** tự nhận diện ma trận `N×N`, khối mục tiêu & các thanh chắn, chạy **BFS** tìm số bước trượt ngắn nhất.
  - **🔮 Bi Màu 98:** tự nhận diện bàn cờ `9×9`, bóng lớn & bóng nhỏ sắp mọc (bỏ qua chuột & nút Pause), chạy AI lookahead 2 lượt để vẽ trực tiếp nước đi tối ưu nhất lên ảnh gốc.
  - **📦 Đẩy Thùng:** tự nhận diện kích thước lưới, tường gạch, thùng, đích (tự phát hiện cả đích ẩn nằm dưới nhân vật), giải **A\*** tối ưu ít bước nhất hoặc ít lần đẩy nhất, hiển thị chuỗi phím gộp dễ bấm.

## Chạy nhanh bằng dòng lệnh (Python 3)

- **Ghép Tranh:** `python3 jigsaw_solver.py /duong/dan/anh.jpg --out anh_da_ghep.png`
- **Rót Nước:** `python3 solver.py /duong/dan/anh.jpg`
- **Mở Đường:** `python3 unblock_solver.py /duong/dan/anh.jpg`
- **Bi Màu 98:** `python3 line98_solver.py /duong/dan/anh.jpg`
- **Đẩy Thùng:** `python3 sokoban_solver.py /duong/dan/anh.jpg`
