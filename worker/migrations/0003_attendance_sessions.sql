-- New tables only: legacy RFID scans and attendance remain intact.
CREATE TABLE attendance_sessions (
 id TEXT PRIMARY KEY,
 class_date TEXT NOT NULL,
 started_at INTEGER NOT NULL,
 ended_at INTEGER,
 CHECK(ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX attendance_only_one_open ON attendance_sessions((1)) WHERE ended_at IS NULL;
CREATE INDEX attendance_sessions_day ON attendance_sessions(class_date,started_at);
CREATE TABLE attendance_events (
 event_id TEXT PRIMARY KEY,
 session_id TEXT,
 source TEXT NOT NULL CHECK(source IN ('ai','rfid')),
 identity TEXT NOT NULL,
 student_id TEXT,
 confidence REAL,
 received_at INTEGER NOT NULL,
 eligible INTEGER NOT NULL CHECK(eligible IN (0,1))
);
CREATE INDEX attendance_events_session ON attendance_events(session_id,received_at);
CREATE TABLE attendance_presence (
 session_id TEXT NOT NULL REFERENCES attendance_sessions(id),
 student_id TEXT NOT NULL,
 first_seen INTEGER NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('ai','rfid')),
 PRIMARY KEY(session_id,student_id)
);
-- A single atomic insert decides acceptance and marks presence. Concurrent
-- session closure or duplicate events cannot mutate a completed session.
CREATE TRIGGER attendance_event_mark AFTER INSERT ON attendance_events
WHEN NEW.eligible=1 AND NEW.student_id IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO attendance_presence(session_id,student_id,first_seen,source)
 VALUES(NEW.session_id,NEW.student_id,NEW.received_at,NEW.source);
END;
ALTER TABLE telemetry ADD COLUMN attendance_session_id TEXT;
ALTER TABLE telemetry ADD COLUMN camera_receiving INTEGER NOT NULL DEFAULT 0;
