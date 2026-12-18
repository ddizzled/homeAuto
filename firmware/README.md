# ESP32 Firmware

Arduino sketches for the dashboard's ESP32 devices. Devices talk **MQTT** to the
Raspberry Pi broker and support **OTA firmware updates** pushed from the dashboard.

## Folder layout

```
firmware/
├── esp32_base/       # template for all non-camera devices (light, switch,
│   │                 #   cover, fan, sensor_temp, sensor_humidity, sensor_motion)
│   └── esp32_base.ino
└── esp32_cam/        # ESP32-CAM (OV2640) stream server — see esp32_cam/README.md
    └── README.md
```

One sketch, many devices: `esp32_base.ino` is a single template. Per-device
behavior is entirely driven by the `#define`s at the top of the file — the
`DEVICE_TYPE` at compile time selects the command/state payload shape and which
pins are driven.

## MQTT topics

Server side lives in `src/mqtt.js` (topic regex `home/<room>/<type>/<id>/<kind>`):

| Topic | Direction | Retained | Payload |
|---|---|---|---|
| `home/<room>/<type>/<id>/discovery` | device → broker | yes | `{version, rssi, uptime}` |
| `home/<room>/<type>/<id>/state` | device → broker | no | type-specific (see below) |
| `home/<room>/<type>/<id>/cmd` | broker → device | no | type-specific (server pre-filters via `filterCmd()`) |
| `home/ota/<room>_<type>_<id>/firmware` | broker → device | no | `{url, version, checksum: "sha256:<hex>"}` |
| `home/ota/<room>_<type>_<id>/progress` | device → broker | no | `{status, percent}` or `{status, detail}` |

`deviceKey` = `<room>_<type>_<id>` — must match exactly what the setup wizard
generated in `config.yaml`.

State/command keys per type (match `src/devices.js`):

| Type | State keys | Cmd keys |
|---|---|---|
| `light` | `on`, `brightness` (0–100) | `on`, `brightness` |
| `switch` | `on` | `on` |
| `fan` | `on`, `speed` (0–100) | `on`, `speed` |
| `cover` | `position` (0–100) | `position` |
| `sensor_temp` | `temperature` (°C float) | — |
| `sensor_humidity` | `humidity` (% float) | — |
| `sensor_motion` | `motion` (bool) | — |

## Building & flashing (esp32_base)

### Arduino IDE

1. **Boards:** install **esp32 by Espressif Systems** (Boards Manager URL:
   `https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json`).
2. **Libraries:** Library Manager → install **PubSubClient** (Nick O'Leary) and
   **ArduinoJson** (Benoit Blanchon, v7).
3. Open `firmware/esp32_base/esp32_base.ino`.
4. Edit the defines block:
   ```cpp
   #define DEVICE_ROOM   "livingroom"   // room id from config.yaml
   #define DEVICE_TYPE   "light"        // see type table above
   #define DEVICE_ID     "main"         // device id from config.yaml
   #define WIFI_SSID     "your_wifi_ssid"
   #define WIFI_PASS     "your_wifi_password"
   #define MQTT_HOST     "100.x.y.z"    // Pi's Tailscale IP (or LAN IP)
   ```
5. **Tools → Board:** *ESP32 Dev Module*; **Partition Scheme:** *Default 4MB
   with spiffs* (or *Minimal SPIFFS (Large APPS with OTA)* if the sketch grows).
6. Sketch → Upload. First flash is over USB; afterwards you can update over the air.

### PlatformIO (optional alternative)

```ini
[env:esp32]
platform = espressif32
board = esp32dev
framework = arduino
monitor_speed = 115200
lib_deps =
    knolleary/PubSubClient@^2.8
    bblanchon/ArduinoJson@^7.0.0
```

Copy the `.ino` as `src/main.cpp`-equivalent (PlatformIO accepts `src/main.ino`
with `#include <Arduino.h>` implicit; simplest is to keep an Arduino-style
layout and let PlatformIO process the `.ino`).

## First-boot behavior

1. Joins WiFi (retries every 5 s until up)
2. Connects MQTT with a unique client id (`<deviceKey>-<mac>`), subscribes to
   `cmd` and `firmware` topics
3. Publishes **retained** discovery `{version, rssi, uptime}` — the dashboard
   card shows the device online with its version immediately
4. Publishes full state; thereafter publishes on every cmd and a heartbeat
   every 30 s (the server marks the device offline after 90 s of silence)

## OTA updates

Pushed from the dashboard (device card → *Update* → pick version) or via API:

```
POST /api/ota/request   { deviceKey, deviceType, version }
```

The server (src/ota.js) reads `public/firmware/<deviceType>_v<version>.bin`,
computes `sha256`, and publishes the firmware URL to
`home/ota/<deviceKey>/firmware`. The device:

1. HTTP-GETs the `.bin` (server also serves `public/firmware/` statically)
2. Hashes the stream with mbedtls sha256 while writing to the OTA partition
3. Compares against the published checksum — mismatch aborts (old firmware
   keeps running)
4. `Update.end(true)` → reboots into the new image, publishes fresh discovery

Progress is published to `home/ota/<deviceKey>/progress`
(`{status: "downloading", percent}` … `{status: "done", percent: 100}`) and
shown in the dashboard during the update.

**Place `.bin` files in `public/firmware/` on the Pi** (e.g.
`light_v1.0.1.bin`) — create the directory if it doesn't exist. The OTA
manager looks for exactly `<deviceType>_v<version>.bin` and returns an error
on the card if missing.

## Watchdog & resilience

- Loop task watchdog (30 s): any blocked `loop()` resets the chip
- WiFi reconnect: non-blocking, retried every 5 s
- MQTT reconnect: non-blocking, retried every 3 s; discovery is re-published
  after every reconnect
- OTA aborts on HTTP error, short download, checksum mismatch, or flash error —
  the previously running firmware stays bootable in all failure cases

## Adding a new device

1. Add the device to the room in the setup wizard (`npm run setup`) or edit
   `config.yaml`, restart the server
2. Copy `esp32_base/` to e.g. `esp32_base/` (one folder per device variant is
   optional — editing the defines and reflashing is enough)
3. Set the defines to the new `room/type/id`, wire your hardware into
   `applyCmd()`/`readSensors()` for that type, flash
4. The device appears on the dashboard as soon as discovery arrives

## ESP32-CAM

See `esp32_cam/README.md` for the OV2640 streaming device (MJPEG on port 81,
same OTA pattern).
