-- Mach YOLO UNO so 2 (lua, khoi, khong khi MQ-135, am thanh, coi). Chi THEM cot; moi mach mot dong trong telemetry.
ALTER TABLE telemetry ADD COLUMN air_pct REAL;
ALTER TABLE telemetry ADD COLUMN sound_pct REAL;
ALTER TABLE telemetry ADD COLUMN buzzer_wired INTEGER;
ALTER TABLE telemetry ADD COLUMN buzzer_on INTEGER;
ALTER TABLE readings ADD COLUMN air_pct REAL;
ALTER TABLE readings ADD COLUMN sound_pct REAL;
-- 1 = dang bao khong khi kem (giu trang thai de khong bao lap lai)
ALTER TABLE telemetry ADD COLUMN air_bad INTEGER NOT NULL DEFAULT 0;
