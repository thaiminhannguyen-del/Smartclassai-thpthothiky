-- V6: máy lạnh (điều hòa) – chỉ THÊM cột, không xóa/đổi dữ liệu cũ.
-- Sao lưu D1 trước khi chạy: npx wrangler d1 export lhtm-db --remote --output backup.sql
ALTER TABLE telemetry ADD COLUMN ac_mode TEXT;
ALTER TABLE telemetry ADD COLUMN ac_on INTEGER;
ALTER TABLE telemetry ADD COLUMN ac_wired INTEGER;
