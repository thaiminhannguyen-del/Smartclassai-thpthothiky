-- Retain original scan records; move attendance identity to the current RFID UID.
INSERT OR IGNORE INTO students(uid,name,active) VALUES('3D:AB:2A:06','THANH TAN',1);
INSERT OR IGNORE INTO students(uid,name,active) VALUES('EB:B2:4B:05','CHI KIEN',1);
UPDATE students SET name='THANH TAN',active=1 WHERE uid='3D:AB:2A:06';
UPDATE students SET name='CHI KIEN',active=1 WHERE uid='EB:B2:4B:05';
INSERT INTO attendance(class_date,uid,first_seen)
 SELECT class_date,'3D:AB:2A:06',first_seen FROM attendance WHERE uid='C7:E8:C6:06'
 ON CONFLICT(class_date,uid) DO UPDATE SET first_seen=MIN(attendance.first_seen,excluded.first_seen);
INSERT INTO attendance(class_date,uid,first_seen)
 SELECT class_date,'EB:B2:4B:05',first_seen FROM attendance WHERE uid='99:9F:F1:05'
 ON CONFLICT(class_date,uid) DO UPDATE SET first_seen=MIN(attendance.first_seen,excluded.first_seen);
DELETE FROM attendance WHERE uid IN('C7:E8:C6:06','99:9F:F1:05');
UPDATE students SET active=0 WHERE uid IN('C7:E8:C6:06','99:9F:F1:05');
CREATE TABLE IF NOT EXISTS mqtt_bridge_state (
 id INTEGER PRIMARY KEY CHECK(id=1), next_at INTEGER NOT NULL DEFAULT 0,
 lock_until INTEGER NOT NULL DEFAULT 0, lock_id TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO mqtt_bridge_state(id) VALUES(1);
-- Do not execute old HTTPS commands after switching transport.
UPDATE commands SET ack_at=expires_at,result='rejected' WHERE ack_at IS NULL;
-- A snapshot from the previous transport must not appear live after migration.
UPDATE telemetry SET received_at=0;
