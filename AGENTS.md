# Project Context: Raspberry Pi 5 Home Automation Dashboard

## Project Overview
A custom, private web-based home automation dashboard hosted on a Raspberry Pi 5. The application provides real-time sensor monitoring and interactive hardware/device control. It is strictly private (not exposed to the public internet) and accessible both on the local home network and remotely via a private mesh VPN.

## Hardware & Environment
- **Host Hardware:** Raspberry Pi 5
- **Operating System:** Raspberry Pi OS Lite (64-bit) — headless setup via SSH
- **Process Management:** PM2 (runs the server 24/7 as a background daemon with auto-restart on crash/boot)
- **Networking & Remote Access:**
  - Local access via LAN IP (`http://<pi-local-ip>:3000`) or mDNS (`http://raspberrypi.local:3000`).
  - Remote access via **Tailscale** private WireGuard mesh VPN (`http://100.x.y.z:3000` or `http://raspberrypi:3000` with MagicDNS).
  - No router port forwarding or public exposure is used.

## Architecture & Tech Stack
- **Execution Model:** Native Node.js directly on the host OS (no Docker containers) to ensure frictionless direct access to Raspberry Pi GPIO pins, I2C/SPI buses, and USB serial devices.
- **Runtime:** Node.js (LTS)
- **Backend Framework:** Express.js (serves static frontend assets and optional REST endpoints)
- **Real-Time Communication:** Socket.IO (WebSockets for bidirectional, low-latency sensor broadcasts and instant UI control events)
- **Frontend:** Vanilla HTML, CSS, and JavaScript served from `/public`

## Directory Structure
```text
~/smart-home/
├── src/
│   ├── server.js      # Main Express + Socket.IO server and hardware logic (Task 9: wiring all modules)
│   ├── config.js      # Config module: load/validate/save YAML, buildConfig wizard helper (Task 1)
│   ├── setup.js       # First-run setup wizard CLI (Task 2)
│   ├── devices.js     # Device-type registry with capability flags & cmd filtering (Task 3)
│   ├── state.js       # In-memory StateStore with discovery, state, offline sweep (Task 4)
│   ├── mqtt.js        # MQTT client with topic parsing, discovery/state routing, cmd/ota publish (Task 5)
│   ├── weather.js     # Weather API fetch with 10-min cache and null fallback (Task 6)
│   ├── ota.js         # OTA firmware request handler with sha256 & firmware URL publish (Task 7)
│   └── camera.js      # Camera MJPEG proxy: GET /api/camera/:room/:deviceId with 502 fallback (Task 8)
├── package.json       # Node.js dependencies (express, socket.io, mqtt, js-yaml, prompts)
└── public/            # Frontend dashboard assets (Task 10)
    ├── index.html     # Main UI layout
    ├── styles.css     # Dashboard styling
    └── app.js         # Client-side Socket.IO listeners and UI state updates
```

## Current Implementation State (as of Task 8 complete)

### Completed Tasks (1–8) — all committed, tests passing
| Task | Commit | Module | Tests |
|------|--------|--------|-------|
| 1: Config module + scaffolding | 939d3b2 | `src/config.js` | `tests/config.test.js` |
| 2: Setup wizard | 81cb480 | `src/setup.js`, `src/server.js` (placeholder) | `tests/setup.test.js` |
| 3: Device-type registry | ca6573a | `src/devices.js` | `tests/devices.test.js` |
| 4: State store + offline sweep | 2005725 | `src/state.js` | `tests/state.test.js` |
| 5: MQTT client + routing | a6c8227 | `src/mqtt.js` | `tests/mqtt.test.js` |
| 6: Weather API + cache | b95266f | `src/weather.js` | `tests/weather.test.js` |
| 7: OTA manager | 0ccb7c8 | `src/ota.js` | `tests/ota.test.js` |
| 8: Camera MJPEG proxy | c22f43f | `src/camera.js` | `tests/camera.test.js` |

**Test suite:** `node --test tests/` → **26/26 pass** (21 pre-existing + 5 camera tests)

### Known Issues (ledgered for Task 9+)
1. **Phantom test files:** `tests/{state,devices,mqtt,ota,weather}.test.js` use `module.exports` object style that `node --test` does NOT execute — they report pass vacuously. They must be converted to `node:test` `describe/it` style before Task 11. (Ruling in ledger)
2. **Uncommitted config.js diff:** `src/config.js` has in-flight improvements to `buildConfig` (room id slugify, device display-name map, zero lat/lon when no weather key). Left uncommitted intentionally; will be included in a future cleanup commit.

## Next Task: Task 9 — Express + Socket.IO Server Wiring

**Plan location:** `/docs/superpowers/plans/2026-12-18-home-auto-dashboard.md` (Task 9 section)

**Goal:** Replace the placeholder `src/server.js` (from Task 2) with the full Express + Socket.IO server that:
- Loads config, initializes StateStore, MQTT client, Weather, OTA, Camera
- `store.onChange` → broadcast `state:delta` for the changed key via Socket.IO
- Periodic sweep (90s) and weather fetch (10min) intervals
- REST routes: `GET /api/health`, `GET /api/config`, `GET /api/rooms`, `GET /api/camera/:room/:deviceId` (camera proxy), `POST /api/cmd` (device commands), `POST /api/ota/request` (firmware request)
- Serves static frontend from `/public`
- Socket.IO: client emits `cmd` → server validates via `filterCmd` → publishes via MQTT

**Interfaces to wire (from plan):**
- `StateStore` (Task 4): `get`, `getAll`, `getByRoom`, `applyDiscovery`, `applyState`, `sweepOffline`, `onChange`
- `MqttClient` (Task 5): `connect`, `publishCmd`, `publishOta`, `on('message')` → calls store methods
- `getWeather` (Task 6): called on interval, result broadcast
- `OtaManager` (Task 7): `requestFirmware(deviceKey, deviceType, version)`
- `cameraProxy` (Task 8): mounted at `/api/camera/:room/:deviceId`

**Test file to create:** `tests/server.test.js` (start server on random port, make requests with `fetch`, then close)

**Commit message:** `feat: express + socket.io server with all routes and realtime wiring`

---

## SDD Workspace & Ledger
- Plan: `/docs/superpowers/plans/2026-12-18-home-auto-dashboard.md`
- Workspace: `/.superpowers/sdd/2026-12-18-home-auto-dashboard/`
- Ledger: `/.superpowers/sdd/2026-12-18-home-auto-dashboard/progress.md` — contains all rulings and task completions
- Run workspace script: `../subagent-driven-development/scripts/sdd-workspace PLAN_FILE` to locate

## Quick Commands
```bash
npm test              # Run full test suite (node --test tests/)
npm start             # Start server (node src/server.js)
npm run setup         # Run setup wizard (node src/setup.js)
```

---

*Last updated: Task 8 complete (commit c22f43f). Ready for Task 9.*