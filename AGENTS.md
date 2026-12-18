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
│   └── server.js      # Main Express + Socket.IO server and hardware logic
├── package.json       # Node.js dependencies (express, socket.io)
└── public/            # Frontend dashboard assets
    ├── index.html     # Main UI layout
    ├── styles.css     # Dashboard styling
    └── app.js         # Client-side Socket.IO listeners and UI state updates
