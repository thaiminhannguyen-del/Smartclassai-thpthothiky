-- Trạng thái chương trình camera IP trên laptop (một dòng duy nhất). Chỉ THÊM bảng mới.
CREATE TABLE IF NOT EXISTS safety_camera (
 id INTEGER PRIMARY KEY CHECK(id=1),
 last_seen INTEGER NOT NULL,
 working INTEGER NOT NULL CHECK(working IN (0,1))
);
