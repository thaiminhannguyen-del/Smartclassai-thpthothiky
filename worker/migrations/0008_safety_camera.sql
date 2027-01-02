-- Trạng thái chương trình camera IP trên laptop (một dòng duy nhất). Chỉ THÊM bảng mới.
CREATE TABLE IF NOT EXISTS safety_camera (
 id INTEGER PRIMARY KEY CHECK(id=1),
 last_seen INTEGER NOT NULL,
 working INTEGER NOT NULL CHECK(working IN (0,1)),
 violence INTEGER NOT NULL CHECK(violence IN (0,1))
);
-- Sơ đồ chỗ ngồi mới nhất: nhãn ô, tọa độ và có người ngồi hay không. Không lưu ảnh, không lưu lịch sử vị trí.
CREATE TABLE IF NOT EXISTS seat_state (
 id INTEGER PRIMARY KEY CHECK(id=1),
 updated_at INTEGER NOT NULL,
 seats_json TEXT NOT NULL
);
