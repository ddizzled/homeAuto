# Project Context: Raspberry Pi 5 Home Automation Dashboard

## Project Overview
A custom, private web-based home automation dashboard hosted on a Raspberry Pi 5. The application provides real-time sensor monitoring and interactive hardware/device control. It is strictly private (not exposed to the public internet) and accessible both on the local home network and remotely via a private mesh VPN.

## Hardware & Environment
- **Host Hardware:** Raspberry Pi 5
- **Operating System:** Raspberry Pi OS Lite (64-bit) — headless setup via SSH
- **Process Management:** PM2 (`ecosystem.config.js`, app name `homeauto`, port 3000, `max_memory_restart: 200M` OOM guard)
- **Networking & Remote Access:**
  - Local access via LAN IP (`http://<pi-local-ip>:3000`) or mDNS (`http://raspberrypi.local:3000`).
  - Remote access via **Tailscale** private WireGuard mesh VPN (`http://100.x.y.z:3000` or `http://raspberrypi:3000` with MagicDNS).
  - No router port forwarding or public exposure is used.

## Architecture & Tech Stack
- **Execution Model:** Native Node.js directly on the host OS (no Docker containers) to ensure frictionless direct access to Raspberry Pi GPIO pins, I2C/SPI buses, and USB serial devices.
- **Runtime:** Node.js (LTS)
- **Backend Framework:** Express.js (serves static frontend assets and REST endpoints)
- **Real-Time Communication:** Socket.IO (WebSockets for bidirectional, low-latency sensor broadcasts and instant UI control events)
- **Frontend:** Vanilla HTML, CSS, and JavaScript served from `/public`
- **Devices:** ESP32 microcontrollers over MQTT (topic base `home/`), Arduino firmware template in `firmware/`

## Directory Structure
```text
~/homeAuto/
├── src/
│   ├── server.js      # Express + Socket.IO server wiring all modules (Task 9)
│   ├── config.js      # Config module: load/validate/save YAML, buildConfig wizard helper (Task 1)
│   ├── setup.js       # First-run setup wizard CLI (Task 2)
│   ├── devices.js     # Device-type registry with capability flags & cmd filtering (Task 3)
│   ├── state.js       # In-memory StateStore with discovery, state, offline sweep (Task 4)
│   ├── mqtt.js        # MQTT client with topic parsing, routing, cmd/ota publish (Task 5)
│   ├── weather.js     # Weather API fetch with 10-min cache and null fallback (Task 6)
│   ├── ota.js         # OTA firmware request handler with sha256 & firmware URL publish (Task 7)
│   └── camera.js      # Camera MJPEG proxy: GET /api/camera/:room/:deviceId with 502 fallback (Task 8)
├── public/            # Frontend dashboard assets (Task 10)
│   ├── index.html     # Main UI layout
│   ├── styles.css     # Dashboard styling (dark theme tokens)
│   └── app.js         # Client-side Socket.IO listeners and UI state updates
├── firmware/          # ESP32 Arduino firmware + docs (Task 11)
│   ├── README.md      # Build/flash/OTA guide, MQTT topic & payload tables
│   ├── esp32_base/    # Template sketch for all non-camera device types
│   │   └── esp32_base.ino
│   └── esp32_cam/     # ESP32-CAM integration guide (stream on :81)
│       └── README.md
├── ecosystem.config.js # PM2 process config (Task 12)
├── tests/             # node:test suites (npm test)
├── config.yaml        # Runtime config — git-ignored (MQTT creds + weather API key)
├── AGENTS.md
└── README.md
```

## Current Implementation State (as of Task 12 files written; 2026-12-18)

### All 12 plan tasks complete — commits in order
| Task | Commit | What |
|------|--------|------|
| 1: Config module + scaffolding | 939d3b2 | `src/config.js` |
| 2: Setup wizard | 81cb480 | `src/setup.js`, placeholder server |
| 3: Device-type registry | ca6573a | `src/devices.js` |
| 4: State store + offline sweep | 2005725 | `src/state.js` |
| 5: MQTT client + routing | a6c8227 | `src/mqtt.js` |
| 6: Weather API + cache | b95266f | `src/weather.js` |
| 7: OTA manager | 0ccb7c8 | `src/ota.js` |
| 8: Camera MJPEG proxy | c22f43f | `src/camera.js` |
| 9: Express + Socket.IO server | 0c40732 | `src/server.js`, `tests/server.test.js` |
| 10: Dark card dashboard | 44d7a92 | `public/{index.html,app.js,styles.css}` |
| 10-fix: MQTT reconnection OOM | 7c77528 | `src/mqtt.js` rewrite + `tests/mqtt.test.js` converted to executing style (15 tests) |
| 11: ESP32 firmware template | 8fb08bf | `firmware/{esp32_base.ino, README.md, esp32_cam/README.md}` |
| 12: PM2 + README + AGENTS.md | (this session, uncommitted) | `ecosystem.config.js`, `README.md` |

**Test suite:** `npm test` → **46/46 pass** (config, setup, camera, server, mqtt — all executing node:test files; see Known Issues for the 4 remaining phantom files)

### Known Issues (ledgered — see `.superpowers/sdd/2026-12-18-home-auto-dashboard/progress.md`)
1. **4 phantom test files remain:** `tests/{state,devices,ota,weather}.test.js` use `module.exports` object style that `node --test` does NOT execute — they report pass vacuously. `tests/mqtt.test.js` was converted in commit 7c77528 (15 real tests, found the reconnection OOM). Convert the remaining 4 and repair whatever they expose.
2. **Manual verifications pending user action** (no browser/hardware in the dev environment):
   - Dashboard in a browser: `npm start` → `http://localhost:3000` — rooms render, controls emit cmd, camera shows OFFLINE badge
   - ESP32: compile `firmware/esp32_base/esp32_base.ino` (Arduino IDE, ESP32 core, PubSubClient + ArduinoJson v7), flash, verify discovery/cmd/OTA end-to-end (`.ino` was never compiled here)
   - PM2: `pm2 start ecosystem.config.js && pm2 logs homeauto`

### Critical invariants (do not regress these)
- **config.yaml must stay git-ignored** — it holds the MQTT password and weather API key. API responses sanitize `mqtt.password` and `weather.api_key` (done in `src/server.js`).
- **MQTT reconnection must use the mqtt library's built-in reconnect** (`reconnectPeriod`), never a custom reconnect loop. A custom layer that creates new `mqtt.connect()` clients on every close event multiplies clients exponentially → heap OOM (this exact bug shipped in Task 5 and was fixed in 7c77528; see ledger for the full post-mortem). Test: `tests/mqtt.test.js` 'reconnection under unreachable broker'.
- **Every commit message ends with:** `Co-Authored-By: Claude Code <noreply@anthropic.com>`
- **Phantom test conversions go in separate fix commits** (ledger ruling), not mixed into feature commits — exception taken once in 7c77528, justified there.
- MQTT topic regex: `home/<room>/<type>/<id>/<kind>` (kind ∈ cmd/state/discovery/stream_url); OTA topics `home/ota/<deviceKey>/{firmware,progress}` with deviceKey `<room>_<type>_<id>`; heartbeat 30s / offline threshold 90s; weather cache 10min.

## Remaining Work (post-plan)
- Convert the 4 phantom test files (Known Issue 1)
- The manual verifications in Known Issue 2
- Ideas for future iterations (from original spec): scenes/automations, persistence beyond in-memory state, auth if ever exposed beyond Tailscale

## Quick Commands
```bash
npm test              # Run full test suite (node --test tests/)
npm start             # Start server (node src/server.js)
npm run setup         # Run setup wizard (node src/setup.js)
pm2 start ecosystem.config.js   # Production run via PM2
```

---

*SDD plan: `docs/superpowers/plans/2026-12-18-home-auto-dashboard.md` — all 12 tasks complete. Ledger: `.superpowers/sdd/2026-12-18-home-auto-dashboard/progress.md`. Last updated 2026-12-18 (Tasks 9–12 finished; 46/46 tests).*
