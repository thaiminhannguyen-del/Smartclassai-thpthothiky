# SCAI V5 - HTTPS / 10 hoc sinh / AI + RFID

**Build status: NEEDS VERIFICATION.** Backend and firmware logic tests passed locally; actual camera, board, Cloudflare deployment and browser rendering have NOT been verified. No deployment or hardware operation has been performed.

## 1. Locked specification
- 10 students, 10 confirmed AI class labels. Chi_Kien and Thanh_Tan alone have RFID. Their existing UIDs are unchanged. The other 8 students have no RFID UID.
- Start / stop attendance manually in the admin attendance page. A new session starts with 0/10. Camera and RFID events map to the same student ID, unique per session.
- Valid RFID opens the door as before, including outside attendance. It does not count attendance when the session is closed. Invalid RFID cannot open the door. Camera attendance does NOT open the door.
- The original user-supplied HTTPS firmware is the hardware baseline, not the older V4 MQTT firmware. No wiring, device, physical pin assignments or existing actuator thresholds were changed. D3 light, D7 fan, D13 door, D12 trash, A3/A2 ultrasonic, A1 light, A0 RGB, D9/D10 buttons, LCD, DHT20 and RFID I2C remain as in the provided HTTPS code.
- Web, Worker and D1 use real data only. The existing design and camera viewing URL are retained. Session status, recognition readiness, roster and history are added to the existing interface. Student data is admin-only; no images or face templates are uploaded by the new attendance code.

## 2. Camera connection - hardware lock
The exact existing physical/transport connection of the camera is not in the supplied firmware. Do not rewire or add hardware.

`ohstem/main.py` defaults to `CAMERA_MODE = 'off'` for safety. Set `CAMERA_MODE` only to a connection that is already present:
- `uart`: existing OhStem AI Camera already connected to YOLO UNO D5/D6. Install the official OhStem Camera AI extension in the IDE if needed. It exposes `AI_CAMERA`, `update`, `get_classname` and `get_prediction`.
- `app`: only for an existing recognition stream from OhStem App via USB/Bluetooth, not a replacement for a standalone Wi-Fi camera.
- `off`: use when the camera's current connection is unknown, or not already supported by these paths. RFID still works. A camera that sends results only over Wi-Fi/MQTT needs a separate software integration configured for that existing route; this build does not claim to support it.

Official docs: https://wiki.ohstem.vn/ai-camera/camera-ai
Official YOLO UNO extension: https://github.com/AITT-VN/yolouno_extension_ai_camera

Default AI confidence threshold is 90/100 and two valid packets within 1.5 seconds. These are unvalidated operational defaults, not a guarantee of recognition accuracy. Keep the trained recognition page running as required by the camera. Check each actual class and unknown/background inputs in person with appropriate school/student consent; if the model only predicts one of the 10 known classes even for outsiders, software filtering alone cannot prevent false recognition. Do not enable public camera access or collect biometric data without appropriate authorization.

> **Since 01/2027 the site runs on Netlify, see HUONG_DAN_NETLIFY.md. Section 3 is kept for history only; do not follow it.**

## 3. Deployment - update the existing Worker, not a new database
Save the current working source and keep a backup of the actual D1. Verify the existing Worker name, database binding DB, database name and ID in `worker/wrangler.jsonc`. Preserve all actual existing secrets and environment variables. The supplied Wi-Fi password/device token have deliberately NOT been copied into the output; use your private settings, preferably rotating any previously exposed token and keeping the same value on the Worker and board. No token should be put in the browser code.

In PowerShell from `worker/`:

```powershell
npm.cmd install
npx.cmd wrangler whoami
npx.cmd wrangler deploy --config wrangler.jsonc --keep-vars --dry-run
npx.cmd wrangler d1 export DB --remote --output=../lhtm-before-v5.sql --config wrangler.jsonc
npx.cmd wrangler d1 migrations list DB --remote --config wrangler.jsonc
```

Confirm the backup and actual migration history. V5 adds `0003_attendance_sessions.sql`, after the existing migrations. If the actual schema differs from these migrations, stop and reconcile before applying. `0003` preserves previous attendance and scan tables, creates session/event/presence tables and updates telemetry schema. Migration 0002 was inherited from V4 and must not be replayed manually against an already-migrated database.

```powershell
npx.cmd wrangler d1 migrations apply DB --remote --config wrangler.jsonc
npx.cmd wrangler deploy --config wrangler.jsonc --keep-vars
```

The new device endpoint is `POST /api/device/sync` with the existing `X-Device-Key` authentication. No MQTT bridge is active. `legacy_mqtt/` is a reference archive only. `CAMERA_PUBLIC_URL` remains optional. For a previously shared token, use `npx.cmd wrangler secret put DEVICE_TOKEN` and the same new token in the firmware. The existing TLS implementation is retained; certificate validation support on the actual MicroPython firmware must be verified separately.

## 4. Firmware
Copy the private Wi-Fi settings, WEB_URL (Netlify address) and matching device token into `ohstem/main.py`. Set CAMERA_MODE only to the already existing connection (see section 2). Do not change physical wiring or pins. Test on a supervised board with moving loads safely isolated first. Check serial for HTTPS sync and the web for real sensor values. Do not run old MQTT firmware simultaneously.

## 5. Attendance workflow
1. Log in as administrator, open Si so (attendance).
2. Start a new session. Wait for the device to acknowledge the session ID and for actual camera data status. Camera feed alone is not proof of recognition data.
3. Scan the 10 students using camera. Only the two already-registered RFID cards can also register attendance or open the door. Attendance count cannot exceed 10; duplicate modalities never double-count.
4. Verify the confirmed count before closing. Delayed submissions while the same session remains open can be accepted. The server rejects any new event received after that session has closed, even if the device buffered it while offline; it will never assign old events to a later session. The device queue is limited to 30 events, prioritizing current valid attendance events over old/unknown events. Do not close an offline session expecting queued events to arrive later.
5. Close and preserve the session, or view a historical session. RFID-only historical records remain available; they cannot prove attendance of the 8 students who had no RFID card in the old version.

## 6. Evidence and limitations
- Worker: Node 22.16, SQLite memory database with a D1 API shim. 3,262 passing assertions; 10,550 submitted events including 10,000 repeated scans, deterministic directed fuzz (seed 0x752ed48a), session/replay/authorization checks and old UID migration. Not a real Cloudflare deployment or true distributed-concurrency test.
- Device: Python 3.13 with mocked OhStem hardware. 10,085 passing assertions, including 10,000 repeated camera inputs; current GPIO, two RFID UIDs, 10 camera labels, control logic, queue, session transition and ACK regression checks. Actual firmware imports, UART/App data, TLS, sensor readings and moving actuators were not tested.
- Browser test: attempted with Playwright/Chromium, blocked at navigation (ERR_BLOCKED_BY_ADMINISTRATOR). No UI runtime or screenshot acceptance claim. JS and Python syntax checked. The test script is included to rerun locally.
- No optimization benchmark performed; correctness verification on target equipment remains outstanding.

Run locally (Node >=22.13):

```powershell
python tests/test_device.py
node --experimental-sqlite tests/test_worker.mjs
node --check worker/src/index.js
node --check worker/public/app.js
python -m py_compile ohstem/main.py
# Optional browser test, after installing Playwright and Chromium:
python tests/test_browser.py
```

Final gate: UNKNOWN / NEEDS VERIFICATION. No live system changes, no physical hardware changes.
