-- Cấu hình phát hiện bạo lực chỉnh trên trang Giám sát; chương trình camera trên laptop tự nhận. Không lưu link hay mật khẩu camera.
CREATE TABLE IF NOT EXISTS safety_config (
 id INTEGER PRIMARY KEY CHECK(id=1),
 updated_at INTEGER NOT NULL,
 config_json TEXT NOT NULL
);
-- Chương trình camera báo thêm: tốc độ AI thật, mức nghi ngờ cao nhất từ lần báo trước, cấu hình đang dùng.
ALTER TABLE safety_camera ADD COLUMN fps REAL;
ALTER TABLE safety_camera ADD COLUMN peak REAL;
ALTER TABLE safety_camera ADD COLUMN config_at INTEGER;
