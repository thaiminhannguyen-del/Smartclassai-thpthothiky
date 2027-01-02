-- Gửi thông báo qua Zalo, Telegram và email. Mỗi dòng = một người nhận trên một kênh; địa chỉ là chat_id hoặc email.
CREATE TABLE IF NOT EXISTS notify_links (
 channel TEXT NOT NULL CHECK(channel IN ('zalo','telegram','email')),
 kind TEXT NOT NULL CHECK(kind IN ('admin','teacher','student','parent')),
 ref TEXT NOT NULL,              -- mã tài khoản; với phụ huynh là mã học sinh trong lớp
 address TEXT, linked_at INTEGER,
 pending TEXT,                   -- email đang chờ người nhận xác nhận
 code_hash TEXT UNIQUE, code_expires INTEGER,
 stop_token TEXT,                -- mã trong liên kết "dừng nhận" của email
 want_attendance INTEGER NOT NULL DEFAULT 1, want_alert INTEGER NOT NULL DEFAULT 1,
 last_ok INTEGER, last_error TEXT,
 PRIMARY KEY(channel,kind,ref)
);
CREATE TABLE IF NOT EXISTS notify_channels (channel TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT, ready_at INTEGER NOT NULL);
-- Chuyển người đã liên kết Zalo sang bảng mới rồi bỏ bảng cũ để không giữ hai bản. Mã liên kết đang chờ phải lấy lại.
INSERT OR IGNORE INTO notify_links(channel,kind,ref,address,linked_at,last_ok,last_error)
 SELECT 'zalo',kind,ref,chat_id,linked_at,last_ok,last_error FROM zalo_links WHERE chat_id IS NOT NULL;
INSERT OR IGNORE INTO notify_channels(channel,name,ready_at) SELECT 'zalo',substr(key,5),ts FROM zalo_sent WHERE key LIKE 'bot:%' ORDER BY ts DESC LIMIT 1;
DELETE FROM zalo_sent WHERE key LIKE 'bot:%';
DROP TABLE zalo_links;
