# ESP32-CAM Device

The `camera` device type streams **MJPEG over HTTP on port 81**; the dashboard
never talks to the camera directly — it goes through the server's proxy
(`src/camera.js`, `GET /api/camera/:room/:deviceId`), which looks up the
camera's `stream_url` from the device's discovery payload and pipes frames to
the browser. If the camera is offline or the URL is missing/unreachable, the
proxy returns 502 and the card shows an OFFLINE badge.

There is deliberately **no checked-in sketch** here: the stock ESP32-camera
examples are the right starting point, and only the integration points below
need to change. Follow the same conventions as `esp32_base`.

## Recommended starting sketch

Use the arduino-esp32 built-in example **File → Examples → ESP32 → Camera →
CameraWebServer** as the base, then:

1. Keep the `/81` stream server (`startCameraServer()` → `http://<cam-ip>:81/81`
   is the MJPEG endpoint `xclk`... the example's path `/81` on port 81 — verify
   with `curl -v http://<cam-ip>:81/81` and note the exact URL the server
   returns `multipart/x-mixed-replace` on).
2. Strip the example's `/status`/control endpoints if you don't need them
   (saves flash space).

## Integration points (mirror esp32_base)

### 1. WiFi / defines

The camera sketch is a guide only; no camera PlatformIO project is checked in.
For the two checked-in PlatformIO projects, WiFi credentials come from the
`wifi` section of `config.yaml` and are generated into an ignored header at
build time. If building the upstream CameraWebServer example separately, use
the same credentials entered by `npm run setup` in its WiFi definitions.

```cpp
#define DEVICE_ROOM "livingroom"
#define DEVICE_TYPE "camera"
#define DEVICE_ID   "front"
#define DEVICE_VER  "1.0.0"
#define WIFI_SSID   "your_wifi_ssid"
#define WIFI_PASS   "your_wifi_password"
#define MQTT_HOST   "raspberrypi.local" // Pi hostname reachable on the LAN
```

### 2. Stream server on port 81

```cpp
#include <WebServer.h>
WebServer streamServer(81);

void startCameraServer() {
  streamServer.on("/stream", HTTP_GET, handleJpegStream); // multipart/x-mixed-replace
  streamServer.begin();
}
// call streamServer.handleClient() in loop()
```

### 3. MQTT + discovery (same topics as esp32_base)

```cpp
// after WiFi + MQTT connect:
String topic = "home/" + String(DEVICE_ROOM) + "/" + DEVICE_TYPE + "/" + DEVICE_ID + "/discovery";
JsonDocument doc;
doc["version"] = DEVICE_VER;
doc["rssi"]    = WiFi.RSSI();
doc["uptime"]  = millis() / 1000;
// stream_url points at THIS device's stream server, reachable from the Pi:
doc["stream_url"] = "http://" + WiFi.localIP().toString() + ":81/stream";
mqtt.publish(topic.c_str(), doc.as<String>().c_str(), true /* retained */);
```

The `stream_url` must be an address the **Pi** can reach — the plain STA IP
works on the same LAN/Tailscale network; don't use `.local` mDNS hostnames
(the Pi's HTTP proxy follows the URL verbatim).

Also subscribe `home/ota/<room>_<type>_<id>/firmware` exactly as in
`esp32_base.cpp` — the OTA handler code (HTTP GET → sha256 verify →
`Update.write` → reboot) is identical and can be copied verbatim.

### 4. Heartbeat

Publish a small state message every 30 s (empty payload `{}` is fine — or add
`{"frames": <counter>}`) so the server's offline sweep knows the camera is
alive. Cameras are also marked online by discovery, but the 30 s heartbeat
keeps the badge honest across broker restarts.

## Board & flash notes (ESP32-CAM AI-Thinker)

- Board: **AI Thinker ESP32-CAM**; Partition scheme: **Huge APP (3MB No
  OTA/1MB SPIFFS)** — the camera example needs the space. If you want OTA on
  the camera, use **Minimal SPIFFS (Large APPS with OTA)** and keep the sketch
  lean.
- No USB on the board: flash with an FTDI adapter — GPIO0 → GND during reset
  to enter the bootloader, 5V/3.3V per your board's regulator, and a 10k
  pull-up on GPIO0 for reliable boots.
- GPIO0 is also the camera's clock-out pin conflict territory — after boot it
  can be used as an output for a status LED.
- First-time flash over USB; afterwards use the same OTA flow as esp32_base
  (if the OTA partition scheme was selected).

## Verifying end-to-end

1. Power the camera, watch serial for the discovery publish.
2. On the Pi: the dashboard camera card should show the device online.
3. `curl http://<pi>:3000/api/camera/<room>/<id>` → should return
   `multipart/x-mixed-replace` MJPEG frames (pip'd from the camera), not 502.
4. Kill the camera → within ~90 s the proxy returns 502 and the card badge
   flips to OFFLINE.
