# ESP32 Firmware

PlatformIO C++ firmware for the dashboard's ESP32 devices. Devices talk
**MQTT** to the Raspberry Pi broker and support **OTA firmware updates** pushed
from the dashboard.

## Folder layout

```
firmware/
├── generate_config.py # shared PlatformIO pre-build config loader
├── scripts/
│   └── generate_config.js # reads config.yaml and emits C++ defines
├── esp32_base/       # template for all non-camera devices (light, switch,
│   │                 #   cover, fan, sensor_temp, sensor_humidity, sensor_motion)
│   ├── include/      # device settings + generated dashboard config
│   ├── platformio.ini
│   └── src/esp32_base.cpp
├── weatherSensing/   # DHT11 weather sensor MQTT firmware (PlatformIO)
│   ├── include/      # sensor settings + generated dashboard config
│   ├── platformio.ini
│   └── src/weatherSensing.cpp
└── esp32_cam/        # ESP32-CAM (OV2640) stream server — see esp32_cam/README.md
    └── README.md
```

All checked-in ESP32 firmware source files are C++ (`.cpp`) and build with
PlatformIO. `esp32_base.cpp` is a template for controllable and generic sensor
devices; its editable device and GPIO settings are in `esp32_base/include/device_config.h`.
Each project builds a complete image: flash `weatherSensing` to the DHT11
weather node, or `esp32_base` to a different device. Do not upload both
projects to the same ESP32.

The base project's room/device type/id remain manually selected in
`device_config.h`; both projects generate WiFi and MQTT settings from the
repository's `config.yaml`. The weather project additionally derives its
temperature/humidity topics from the configured sensor pair.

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

Set the device type, room/id, and GPIOs in
`firmware/esp32_base/include/device_config.h`. WiFi and MQTT settings are
generated from `config.yaml`; if WiFi has not been configured yet, run this
from the repository root and answer the prompts:

```sh
npm run setup:wifi
```

Then build/upload from the project directory:

```bash
cd firmware/esp32_base
pio run
pio run -t upload
pio device monitor
```

## DHT11 weather sensor (PlatformIO)

`weatherSensing/` is a self-contained ESP32 PlatformIO project for the DHT11.
At build time, it reads the repository's `config.yaml` and generates its MQTT
and WiFi credentials plus temperature/humidity device topics from the unique room
containing one `sensor_temp` and one `sensor_humidity`. It fails the build with
an actionable error if that pair is missing or ambiguous. These values are
embedded at build time; the ESP32 does not fetch or parse the YAML at runtime.
The generated `include/dashboard_config.h` is ignored by Git because it
contains network credentials.
Firmware uses `raspberrypi.local` to reach the broker on the Pi; `localhost`
would refer to the ESP32 itself. The Pi must retain the default `raspberrypi`
hostname with mDNS/Avahi enabled. If its hostname differs, update
`DEVICE_MQTT_HOST` in `src/config.js` to the Pi's `.local` hostname.

From the repository root, configure WiFi if needed and ensure the Node
dependencies (including `js-yaml`) are installed:

```bash
npm run setup:wifi
npm install
```

If already configured, skip `npm run setup:wifi`. Adjust the DHT pin/type in
`firmware/weatherSensing/include/sensor_config.h` if your wiring differs, then
build/upload:

```bash
cd firmware/weatherSensing
pio run
pio run -t upload
pio device monitor
```

The default sensor is connected to GPIO 4 and uses DHT11 timing. It publishes
a state update immediately after a valid reading and every 30 seconds
thereafter, so both dashboard sensor cards remain online. Install the DHT11
data line's pull-up resistor if it is not built into the sensor module.
The dashboard header uses these local readings when available, falling back to
OpenWeatherMap only when no local temperature reading has arrived.

After flashing, open the serial monitor at 115200 baud. A healthy startup
prints `[WiFi] Connected`, `[mDNS] MQTT broker raspberrypi.local resolved to
<IP>`, `[MQTT] Connected`, then `[DHT] Published ...`. If the mDNS lookup
fails, confirm the Pi hostname is `raspberrypi`, Avahi/mDNS is running, and the
ESP32 is on the same non-isolated LAN as the Pi. If MQTT fails after the
hostname resolves, check that the broker accepts LAN connections on port 1883
and that the credentials in `config.yaml` match the broker.
If Wi-Fi fails, the serial monitor reports a disconnect reason number; verify
the configured SSID/password, that the network offers 2.4 GHz Wi-Fi, and that
the ESP32 is not being blocked by guest-network or client-isolation settings.

## First-boot behavior (esp32_base)

1. Joins WiFi (retries every 5 s until up)
2. Connects MQTT with a unique client id (`<deviceKey>-<mac>`), subscribes to
   `cmd` and `firmware` topics
3. Publishes **retained** discovery `{version, rssi, uptime}` — the dashboard
   card shows the device online with its version immediately
4. Publishes full state; thereafter publishes on every cmd and a heartbeat
   every 30 s (the server marks the device offline after 90 s of silence)

## OTA updates (esp32_base)

Pushed from the dashboard (device card → *Update* → pick version) or via API:

```
POST /api/ota/request   { deviceKey, deviceType, version }
```

The server (`src/ota.js`) reads `public/firmware/<deviceType>_v<version>.bin`,
computes `sha256`, and publishes the firmware URL to
`home/ota/<deviceKey>/firmware`. The device:

1. HTTP-GETs the `.bin` (server also serves `public/firmware/` statically)
2. Streams the image to the OTA partition while `Update` checks its SHA-256
   against the published checksum — mismatch aborts
3. `Update.end(true)` → reboots into the new image, publishes fresh discovery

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
