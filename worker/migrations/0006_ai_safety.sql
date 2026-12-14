-- AI: cảnh báo bạo lực học đường từ trang "Giám sát AI" (chỉ lưu nhãn + độ tin cậy, KHÔNG lưu ảnh/video).
-- Chỉ THÊM bảng mới; không sửa, không xóa dữ liệu cũ.
CREATE TABLE IF NOT EXISTS safety_alerts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 event_id TEXT NOT NULL UNIQUE,
 ts INTEGER NOT NULL,
 label TEXT NOT NULL,
 confidence REAL NOT NULL,
 duration_ms INTEGER NOT NULL DEFAULT 0,
 source TEXT NOT NULL CHECK(source IN ('web','camera')),
 ack_at INTEGER,
 note TEXT
);
CREATE INDEX IF NOT EXISTS safety_alerts_ts ON safety_alerts(ts);
