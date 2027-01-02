-- Hẹn giờ tự động: mỗi dòng là một việc vào một giờ (giờ Việt Nam). Chỉ THÊM bảng.
CREATE TABLE IF NOT EXISTS timers (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 minute INTEGER NOT NULL CHECK(minute BETWEEN 0 AND 1439),
 days INTEGER NOT NULL,            -- bit 0 = Chủ Nhật ... bit 6 = Thứ Bảy; 0 = chỉ chạy một lần
 target TEXT NOT NULL,
 value TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1,
 updated_at INTEGER NOT NULL,
 last_run INTEGER
);
