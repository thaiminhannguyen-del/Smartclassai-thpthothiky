-- Nhắn tin Zalo qua Zalo Bot chính thức. Chỉ THÊM bảng mới. Không lưu số điện thoại hay nội dung người dùng nhắn cho bot.
CREATE TABLE IF NOT EXISTS zalo_links (
 kind TEXT NOT NULL CHECK(kind IN ('admin','teacher','student','parent')),
 ref TEXT NOT NULL,              -- mã tài khoản; với phụ huynh là mã học sinh trong lớp
 chat_id TEXT, linked_at INTEGER,
 code_hash TEXT UNIQUE, code_expires INTEGER,
 last_ok INTEGER, last_error TEXT,
 PRIMARY KEY(kind,ref)
);
-- Chống gửi trùng: mỗi khóa chỉ gửi lại sau một khoảng thời gian
CREATE TABLE IF NOT EXISTS zalo_sent (key TEXT PRIMARY KEY, ts INTEGER NOT NULL);
