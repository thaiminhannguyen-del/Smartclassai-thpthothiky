-- SCAI V6: them thong so, lich su, nguong, nhat ky, canh bao, dien nang, hoc lieu, so tan.
-- Chi THEM bang/cot moi; khong sua, khong xoa du lieu V5.
ALTER TABLE telemetry ADD COLUMN co2_ppm REAL;
ALTER TABLE telemetry ADD COLUMN noise_db REAL;
ALTER TABLE telemetry ADD COLUMN smoke_pct REAL;
ALTER TABLE telemetry ADD COLUMN flame INTEGER;
ALTER TABLE telemetry ADD COLUMN trash_open INTEGER NOT NULL DEFAULT 0;
ALTER TABLE telemetry ADD COLUMN lcd_text TEXT;
ALTER TABLE telemetry ADD COLUMN temp_rise REAL;
ALTER TABLE telemetry ADD COLUMN alarm_level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE telemetry ADD COLUMN alarm_reasons TEXT;

-- Lich su moi phut mot dong (giu 35 ngay)
CREATE TABLE IF NOT EXISTS readings (
 ts INTEGER PRIMARY KEY, temperature REAL, humidity REAL, light_pct REAL,
 co2_ppm REAL, noise_db REAL, smoke_pct REAL, flame INTEGER
);
-- Thoi gian bat den/quat moi ngay (giay; quat tinh theo % toc do)
CREATE TABLE IF NOT EXISTS device_time (
 class_date TEXT NOT NULL, device TEXT NOT NULL, seconds REAL NOT NULL DEFAULT 0,
 PRIMARY KEY(class_date, device)
);
-- Nguong va thong so chinh tren web
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL, updated_at INTEGER NOT NULL);
INSERT OR IGNORE INTO settings(id,json,updated_at) VALUES(1,'{}',0);
-- Nhat ky thao tac (ai, lam gi, thiet bi co xac nhan khong)
CREATE TABLE IF NOT EXISTS action_log (
 id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, actor TEXT NOT NULL,
 action TEXT NOT NULL, command_id TEXT, result TEXT
);
CREATE INDEX IF NOT EXISTS action_log_cmd ON action_log(command_id);
-- Lich su canh bao chay (1 = canh bao som, 2 = chay)
CREATE TABLE IF NOT EXISTS alarms (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, level INTEGER NOT NULL, reasons TEXT NOT NULL);
-- Hoc lieu gui cho hoc sinh
CREATE TABLE IF NOT EXISTS materials (
 id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL, title TEXT NOT NULL,
 subject TEXT, kind TEXT NOT NULL CHECK(kind IN ('link','text')), url TEXT, body TEXT, due_date TEXT
);
-- Diem danh so tan khan cap
CREATE TABLE IF NOT EXISTS evac_drills (id TEXT PRIMARY KEY, started_at INTEGER NOT NULL, ended_at INTEGER, expected_json TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS evac_only_one_open ON evac_drills((1)) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS evac_safe (
 drill_id TEXT NOT NULL REFERENCES evac_drills(id), student_id TEXT NOT NULL, ts INTEGER NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('rfid','ai','manual')), PRIMARY KEY(drill_id, student_id)
);
