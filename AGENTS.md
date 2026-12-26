# Project Context: Home Automation Dashboard

## Rules

- Do not commit changes without the user's explicit request.
- Keep `config.yaml`, generated firmware config headers, and PlatformIO build
  output out of version control.
- Do not expose WiFi/MQTT passwords or the weather API key in logs or API
  responses.

## Overview

Private Raspberry Pi 5 dashboard for ESP32 devices, reachable on the LAN and
Tailscale only. The app runs directly on Node.js with Express, Socket.IO, and
MQTT; the frontend is vanilla HTML/CSS/JavaScript in `public/`.

## Configuration and credentials

- `src/config.js` owns YAML defaults, validation, loading, saving, and setup
  helpers.
- `npm run setup` collects WiFi, MQTT, weather, and room/device settings.
- `npm run setup:wifi` updates only WiFi settings in an existing config.
- `config.yaml` is git-ignored. Its top-level sections are `wifi`, `mqtt`,
  `weather`, and `rooms`.
- MQTT host is not user-configured: the dashboard connects to its local broker
  and ESP32 firmware uses `raspberrypi.local` (mDNS) from `src/config.js`.
- Existing configs without a `wifi` section load with empty WiFi values for
  compatibility. Firmware builds require an SSID; run `npm run setup:wifi`.
- `src/server.js` sanitizes both WiFi fields, `mqtt.password`, and
  `weather.api_key` before sending config to clients.

## Firmware

- Firmware implementations are C++ PlatformIO projects; no checked-in `.ino`
  source files remain.
- `firmware/esp32_base/` is the general control/OTA firmware. Device type,
  room/id, and GPIO settings live in `include/device_config.h`; its generated
  `include/dashboard_config.h` gets WiFi/MQTT settings from `config.yaml`.
- `firmware/weatherSensing/` is the DHT11 project. It reads the configured
  room's single `sensor_temp` and `sensor_humidity` entries from `config.yaml`
  at build time. DHT pin/type/version are in `include/sensor_config.h`.
- `firmware/generate_config.py` and `firmware/scripts/generate_config.js`
  generate ignored dashboard headers during PlatformIO builds. They require
  Node dependencies installed at the repository root.
- Both projects target PlatformIO `espressif32` 9.x / Arduino core 4.x.
  Build from each project folder with `pio run`; upload with
  `pio run -t upload`. They produce separate images; flash the one matching
  the device.
- The ESP32-CAM integration is documentation only in
  `firmware/esp32_cam/README.md`.

## MQTT and runtime invariants

- Topics use `home/<room>/<type>/<id>/<kind>`; OTA uses
  `home/ota/<room>_<type>_<id>/{firmware,progress}`.
- Devices heartbeat every 30 seconds; the server marks them offline after
  90 seconds.
- MQTT reconnection in `src/mqtt.js` must use the MQTT library's
  `reconnectPeriod`. Do not add another reconnect loop that creates clients.
- The dashboard sensor cards consume separate `sensor_temp` and
  `sensor_humidity` state topics; the DHT firmware publishes both.
- OTA firmware checksum verification uses `Update.setSHA256()` before
  `Update.end(true)`.

## Testing and validation

```bash
npm test
(cd firmware/weatherSensing && pio run)
(cd firmware/esp32_base && pio run)
```

Hardware upload, MQTT end-to-end behavior, and browser rendering require
manual verification on the user's devices. Keep firmware builds isolated from
the user's actual WiFi credentials by using `CONFIG_PATH` with a test YAML
when running automated build checks.
