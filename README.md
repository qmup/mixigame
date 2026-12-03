# Puzzle Bot Hub — Giải tối ưu trò chơi từ ảnh

Bộ công cụ tự động nhận diện hình ảnh và tìm lời giải / nước đi tối ưu nhất cho các trò chơi giải đố (**100% offline, không cần cài thư viện ngoài**).

- **Bản trực tuyến:** https://mixigame.vercel.app
- **Live Capture & Cửa sổ nổi (không cần cài Extension):** bấm **📺 Bật Live Capture** để chọn tab/cửa sổ game, rồi bấm **📌 Ghim cửa sổ nổi** (Picture-in-Picture luôn nổi đè trên game). Bot tự phát hiện khi bàn cờ dừng chuyển động và cập nhật nước đi tối ưu ngay lập tức.
- **Hoặc up/dán ảnh thủ công:** mở trực tiếp `https://mixigame.vercel.app` (hoặc `index.html` offline), chọn tên trò chơi trên thanh menu rồi kéo thả ảnh hoặc nhấn **`⌘V` / `Ctrl+V`**:
  - **🧩 Jigsaw Shift:** tự nhận diện khay mảnh ghép, khớp hình khuyết/lồi + màu biên CIELAB, tối ưu toàn cục (Held-Karp DP + Branch-and-Bound LNS) và chỉ đường ghép từng bước.
  - **🧪 Water Sort:** tự tách màu CIELAB ΔE, chỉnh màu nhanh nếu cần và giải **A\*** tối ưu tuyệt đối.
  - **🟥 Unblock Matrix:** tự nhận diện ma trận `N×N`, khối mục tiêu & các thanh chắn, chạy **BFS** tìm số bước trượt ngắn nhất.
  - **🔮 Line 98:** tự nhận diện bàn cờ `9×9`, bóng lớn & bóng nhỏ sắp mọc (bỏ qua chuột & nút Pause), chạy AI lookahead 2 lượt để vẽ trực tiếp nước đi tối ưu nhất lên ảnh gốc.
  - **📦 Đẩy Thùng (Sokoban):** tự nhận diện kích thước lưới, tường gạch, thùng, đích (tự phát hiện cả đích ẩn nằm dưới nhân vật), giải **A\*** tối ưu ít bước nhất hoặc ít lần đẩy nhất, hiển thị chuỗi phím gộp dễ bấm.

## Chạy nhanh bằng dòng lệnh (Python 3 trên macOS)

- **Jigsaw Shift:** `python3 jigsaw_solver.py /duong/dan/anh.jpg --out anh_da_ghep.png`
- **Water Sort:** `python3 solver.py /duong/dan/anh.jpg`
- **Unblock Matrix:** `python3 unblock_solver.py /duong/dan/anh.jpg`
- **Line 98:** `python3 line98_solver.py /duong/dan/anh.jpg`
- **Đẩy Thùng (Sokoban):** `python3 sokoban_solver.py /duong/dan/anh.jpg`
