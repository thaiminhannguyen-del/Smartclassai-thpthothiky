-- LHTM: chi luu UID va ten cho hai the test, du lieu hien dien la rieng tu
CREATE TABLE IF NOT EXISTS students (
  uid TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO students (uid, name) VALUES ('C7:E8:C6:06', 'THANH TAN');
INSERT OR IGNORE INTO students (uid, name) VALUES ('99:9F:F1:05', 'CHI KIEN');

CREATE TABLE IF NOT EXISTS telemetry (
  device_id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL,
  temperature REAL,
  humidity REAL,
  light_pct REAL,
  light_a1_pct REAL,
  system_active INTEGER NOT NULL DEFAULT 0,
  light_mode TEXT NOT NULL DEFAULT 'auto',
  light_on INTEGER NOT NULL DEFAULT 0,
  fan_mode TEXT NOT NULL DEFAULT 'auto',
  fan_pct INTEGER NOT NULL DEFAULT 0,
  door_open INTEGER NOT NULL DEFAULT 0,
  wifi_rssi INTEGER
);
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  target TEXT NOT NULL,
  value TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ack_at INTEGER,
  result TEXT
);
CREATE INDEX IF NOT EXISTS commands_pending ON commands(device_id, ack_at, expires_at, created_at);
CREATE TABLE IF NOT EXISTS scans (
  event_id TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  scanned_at INTEGER NOT NULL,
  class_date TEXT NOT NULL,
  recognized INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS scans_date ON scans(class_date, scanned_at);
CREATE TABLE IF NOT EXISTS attendance (
  class_date TEXT NOT NULL,
  uid TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  PRIMARY KEY(class_date, uid)
);
CREATE INDEX IF NOT EXISTS attendance_date ON attendance(class_date);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_attempts (
  client_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
