-- Mach YOLO UNO so 2 (lua, khoi, khong khi MQ-135, am thanh, coi). Chi THEM cot; moi mach mot dong trong telemetry.
ALTER TABLE telemetry ADD COLUMN air_pct REAL;
ALTER TABLE telemetry ADD COLUMN sound_pct REAL;
ALTER TABLE telemetry ADD COLUMN buzzer_wired INTEGER;
ALTER TABLE telemetry ADD COLUMN buzzer_on INTEGER;
ALTER TABLE readings ADD COLUMN air_pct REAL;
ALTER TABLE readings ADD COLUMN sound_pct REAL;
-- Chua co MQ-2: mach 2 bao lua keo dai tren 5 giay
ALTER TABLE telemetry ADD COLUMN flame_long INTEGER;
