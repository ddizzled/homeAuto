# Home Automation Dashboard

A private, self-hosted home automation dashboard for a Raspberry Pi 5: realtime
sensor monitoring and interactive control of ESP32 devices over MQTT, with a
dark card-based UI, MJPEG camera proxy, OTA firmware updates, and weather
fallback.

Strictly private (LAN + Tailscale mesh VPN only — no port forwarding, no public
exposure).

## Quick start

```bash
git clone https://github.com/ddizzled/homeAuto.git
cd homeAuto
npm install
npm start          # → http://<pi-ip>:3000 (setup wizard if no config.yaml)
```

First run: `npm run setup` to create rooms/devices/weather key in `config.yaml`
(git-ignored — holds MQTT creds and API key, never commit it), then
`npm start` again.

## Configuration (config.yaml)

Structure (validation in `src/config.js`; generate with `npm run setup`):

```yaml
mqtt:
  host: 100.x.y.z        # broker address (Pi's Tailscale IP or LAN IP)
  port: 1883
  username: ""
  password: ""
weather:
  api_key: ""            # OpenWeatherMap; empty disables weather fetch
  lat: 48.85
  lon: 2.35
  units: metric          # metric | imperial
rooms:
  - name: Living Room
    devices:
      - type: light      # light switch cover fan sensor_temp sensor_humidity sensor_motion camera
        name: Main
```

Room ids derive from the name (`Living Room` → `livingroom`); device ids from
the type (`light` → `main`). Topics derive from them:
`home/<room>/<type>/<id>/<kind>`; deviceKey for OTA is `<room>_<type>_<id>`.

## MQTT topics

Server side in `src/mqtt.js`; full payload tables in `firmware/README.md`.

| Topic | Direction | Retained | Payload |
|---|---|---|---|
| `home/<room>/<type>/<id>/discovery` | device → broker | yes | `{version, rssi, uptime}` |
| `home/<room>/<type>/<id>/state` | device → broker | no | type-specific, e.g. `{on, brightness}` |
| `home/<room>/<type>/<id>/cmd` | broker → device | no | type-specific; server pre-filters via `filterCmd()` |
| `home/ota/<deviceKey>/firmware` | broker → device | no | `{url, version, checksum: "sha256:<hex>"}` |
| `home/ota/<deviceKey>/progress` | device → broker | no | `{status, percent}` / `{status, detail}` |

## Dashboard

`http://<pi-ip>:3000` serves the dark card UI from `public/`:

- Rooms → cards per device, colored by device type
- Toggle / brightness / speed / position controls emit `cmd` over Socket.IO;
  the server filters via `filterCmd()` before publishing to MQTT
- Camera cards proxy the device's MJPEG stream (`/api/camera/:room/:id`);
  offline/unreachable → 502 → OFFLINE badge
- Devices go OFFLINE after 90 s without a message (devices heartbeat every 30 s)
- Weather widget in the header (OpenWeatherMap, 10-min cache; hidden when no
  API key is configured)
- OTA: dashboard → `ota:request` → server publishes firmware URL → device
  downloads, verifies sha256, reboots; progress shows on the card

## ESP32 firmware

See `firmware/README.md` — template sketch (`firmware/esp32_base/`), per-device
defines, build/flash instructions (Arduino IDE or PlatformIO), and the OTA
flow. Camera device: `firmware/esp32_cam/README.md`.

## Tailscale remote access

The Pi and your phone/laptop join the same tailnet. From anywhere:

```
http://100.x.y.z:3000        # Pi's Tailscale IP (tailscale ip -4 on the Pi)
http://raspberrypi:3000      # MagicDNS name
```

No router changes. The MQTT broker on the Pi (port 1883) is likewise only
reachable inside the tailnet (or LAN).

## PM2 (24/7 process)

```bash
pm2 start ecosystem.config.js    # named 'homeauto', port 3000, autorestart
pm2 logs homeauto
pm2 restart homeauto
pm2 save                         # persist across Pi reboots (with pm2 startup)
```

`ecosystem.config.js` sets `max_memory_restart: 200M` as an OOM guard.

## Tests

```bash
npm test    # node --test tests/ → 46 tests
```

## Project layout

```
src/
  server.js      # Express + Socket.IO wiring, all REST routes (Task 9)
  config.js      # YAML config load/validate/save + buildConfig wizard helper
  setup.js       # First-run setup wizard CLI
  devices.js     # Device-type registry: capabilities + cmd filtering
  state.js       # In-memory StateStore: discovery/state, offline sweep
  mqtt.js        # MQTT client: topic parsing, routing, cmd/ota publish
  weather.js     # OpenWeatherMap fetch, 10-min cache, null fallback
  ota.js         # OTA request: sha256 + firmware URL publish
  camera.js      # MJPEG proxy with 502 fallback
public/          # index.html, app.js, styles.css (dark card dashboard)
firmware/        # ESP32 sketches + build/OTA docs
tests/           # node:test suites
```
