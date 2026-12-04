# Puzzle Bot Hub — Giải tối ưu trò chơi từ ảnh

Bộ công cụ tự động nhận diện hình ảnh và tìm lời giải / nước đi tối ưu nhất cho các trò chơi giải đố (**100% offline, không cần cài thư viện ngoài**).

- **Bản trực tuyến:** https://mixigame.vercel.app
- **Live Capture & Cửa sổ nổi (không cần cài Extension):** bấm **📺 Bật Live Capture** để chia sẻ **cả tab trình duyệt** (không cần cắt thủ công — bot tự khoanh vùng chơi và tự nhận diện chuyển tab giữa cả 7 game qua nút **🤖 Tự nhận diện game**), rồi bấm **📌 Ghim cửa sổ nổi** (Picture-in-Picture luôn nổi đè trên game). Bot tự phát hiện khi bàn cờ dừng chuyển động và cập nhật nước đi tối ưu ngay lập tức.
- **Hoặc up/dán ảnh thủ công:** mở trực tiếp `https://mixigame.vercel.app` (hoặc `index.html` offline), chọn tên trò chơi trên thanh menu rồi kéo thả ảnh hoặc nhấn **`⌘V` / `Ctrl+V`**:
  - **🧩 Jigsaw Shift:** tự nhận diện khay mảnh ghép, khớp hình khuyết/lồi + màu biên CIELAB, tối ưu toàn cục (Held-Karp DP + Branch-and-Bound LNS) và chỉ đường ghép từng bước.
  - **🧪 Water Sort:** tự tách màu CIELAB ΔE, chỉnh màu nhanh nếu cần và giải **A\*** tối ưu tuyệt đối.
  - **🟥 Unblock Matrix:** tự nhận diện ma trận `N×N`, khối mục tiêu & các thanh chắn, chạy **BFS** tìm số bước trượt ngắn nhất.
  - **🔮 Line 98:** tự nhận diện bàn cờ `9×9`, bóng lớn & bóng nhỏ sắp mọc (bỏ qua chuột & nút Pause), chạy AI lookahead 2 lượt để vẽ trực tiếp nước đi tối ưu nhất lên ảnh gốc.
  - **📦 Đẩy Thùng (Sokoban):** tự nhận diện kích thước lưới, tường gạch, thùng, đích (tự phát hiện cả đích ẩn nằm dưới nhân vật), giải **A\*** tối ưu ít bước nhất hoặc ít lần đẩy nhất, hiển thị chuỗi phím gộp dễ bấm.
  - **⚡ Pokemon / Pikachu (Onet Connect):** tối ưu riêng cho **Live Capture siêu nhanh (0.20s)** & cửa sổ nổi Always-on-Top — tự phát hiện lưới (`8×12`, `6×8`...), khóa khung bàn (giữ ổn định tới 2 ô cuối), chống chuột/hover che hình, giải trọn chuỗi không kẹt và đánh số đồng thời 3 cặp kế tiếp (`1 → 2 → 3`) để bấm liên tục.
  - **🃏 Lật Thẻ (Memory Match):** bắt buộc & tối ưu riêng cho **Live Capture siêu nhanh (0.16s)** + cửa sổ nổi Always-on-Top — tự nhận diện mọi kích thước bàn (`4×4`, `6×4`, `8×5`... hoặc tùy chỉnh `C×H`), tự nhận diện toàn bộ 20 biểu tượng (kể cả khi chuột đè lên thẻ & tự học biểu tượng lạ), ghi nhớ bền vững thẻ sau khi úp lại, báo ngay vị trí cặp khớp và tự reset khi sang ván mới.

## Chạy nhanh bằng dòng lệnh (Python 3)

- **Jigsaw Shift:** `python3 jigsaw_solver.py /duong/dan/anh.jpg --out anh_da_ghep.png`
- **Water Sort:** `python3 solver.py /duong/dan/anh.jpg`
- **Unblock Matrix:** `python3 unblock_solver.py /duong/dan/anh.jpg`
- **Line 98:** `python3 line98_solver.py /duong/dan/anh.jpg`
- **Đẩy Thùng (Sokoban):** `python3 sokoban_solver.py /duong/dan/anh.jpg`
- **Pokemon / Pikachu:** `python3 pokemon_solver.py /duong/dan/anh.jpg`
