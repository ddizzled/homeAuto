/*
 * esp32_base.cpp — Home automation firmware template for ESP32 devices
 *
 * Part of the Raspberry Pi 5 home automation dashboard. Flash this sketch to
 * any ESP32 (light, switch, cover, fan, sensor nodes). Set the per-device
 * options in include/device_config.h. WiFi and MQTT settings are generated
 * from the repository config.yaml. The device:
 *
 *   - Connects to WiFi and the MQTT broker (both auto-reconnect, non-blocking)
 *   - Publishes retained discovery on boot/reconnect: version, rssi, uptime
 *   - Publishes state on change + a full heartbeat every 30 s
 *   - Subscribes to home/<room>/<type>/<id>/cmd and applies commands
 *     (GPIO relay, PWM brightness/speed, timed cover movement)
 *   - Subscribes to home/ota/<room>_<type>_<id>/firmware (deviceKey =
 *     room_type_id): downloads the .bin over HTTP, verifies sha256,
 *     writes it with Update, reboots
 *   - Uses the Arduino core's loop watchdog: any loop() iteration that
 *     blocks longer than the TWDT timeout resets the chip
 *
 * MQTT topics (must match src/mqtt.js TOPIC_RE  home/<room>/<type>/<id>/<kind>):
 *   home/<room>/<type>/<id>/discovery    (retained, device → broker)
 *   home/<room>/<type>/<id>/state        (device → broker)
 *   home/<room>/<type>/<id>/cmd          (broker → device)
 *   home/ota/<room>_<type>_<id>/firmware (broker → device)
 *   home/ota/<room>_<type>_<id>/progress (device → broker)
 *
 * Libraries are installed by PlatformIO from platformio.ini:
 *   - PubSubClient by Nick O'Leary
 *   - ArduinoJson by Benoit Blanchon (v7)
 *
 * Board: "ESP32 Dev Module". Partition scheme: one with OTA slots, e.g.
 * "Default 4MB with spiffs" or "Minimal SPIFFS (Large APPS with OTA)".
 * Uses the ESP32 Arduino core 4.x through the PlatformIO espressif32 9.x platform.
 */

#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Update.h>
#include <esp_arduino_version.h>
#include "device_config.h"
#include "dashboard_config.h"

// ============================ Timing constants ===============================
const uint32_t HEARTBEAT_MS      = 30000;   // matches server offline sweep math
const uint32_t MQTT_RETRY_MS     = 3000;
const uint32_t OTA_HTTP_TIMEOUT  = 15000;
const int      MQTT_SOCKET_TIMEOUT_S = 2;   // keep mqtt.loop() blocking well under the WDT

#if ESP_ARDUINO_VERSION_MAJOR >= 3
// core 3.x: per-pin ledc API
static void pwmSetup()               { ledcAttach(PIN_PWM, PWM_FREQ, PWM_RES); }
static void pwmWrite(uint32_t duty)  { ledcWrite(PIN_PWM, duty); }
#else
// core 2.x: channel-based ledc API
static void pwmSetup()               { ledcSetup(0, PWM_FREQ, PWM_RES); ledcAttachPin(PIN_PWM, 0); }
static void pwmWrite(uint32_t duty)  { ledcWrite(0, duty); }
#endif

WiFiClient    wifiClient;
PubSubClient  mqtt(wifiClient);
IPAddress     mqttBrokerIp;
bool          mdnsStarted = false;
bool          wifiWasConnected = false;

void onMqttMessage(char* topic, byte* payload, unsigned int length);
void connectMqtt();
void tickCover();
void readSensors();
void publishState(bool heartbeat);
void publishDiscovery();
static bool isType(const char* type);
void applyCmd(const JsonDocument& cmd);
static uint8_t percentToDuty(int percent);
void startCoverMove();
void handleOta(const JsonDocument& msg);
void otaProgress(const char* status, int percent);
void otaProgress(const char* status, const String& detail);

// ------------------------------- Device state -------------------------------
bool     stateOn         = false;   // light / switch / fan relay state
uint8_t  stateBrightness = 255;     // light PWM duty (0-255)
uint8_t  stateSpeed      = 0;       // fan PWM duty (0-255)
int      statePosition   = 0;       // cover position % (0-100, estimated)
int      targetPosition  = 0;       // cover command target
int32_t  stateTempMX     = 0;       // sensor_temp, milli-units
int32_t  stateHumMX      = 0;       // sensor_humidity, milli-units
bool     stateMotion     = false;   // sensor_motion

uint32_t bootMs          = 0;
uint32_t lastHeartbeat   = 0;
uint32_t lastMqttAttempt = 0;
// cover movement bookkeeping
bool     coverMoving     = false;
bool     coverDirUp      = false;
uint32_t coverMoveUntil  = 0;

// ================================= Setup ====================================
void setup() {
  Serial.begin(115200);
  bootMs = millis();

  pinMode(PIN_RELAY, OUTPUT);
  digitalWrite(PIN_RELAY, LOW);
  pinMode(PIN_COVER_UP, OUTPUT);
  digitalWrite(PIN_COVER_UP, LOW);
  pinMode(PIN_COVER_DOWN, OUTPUT);
  digitalWrite(PIN_COVER_DOWN, LOW);
  pinMode(MOTION_PIN, INPUT);
  pwmSetup();

  enableLoopWDT();          // core feeds it once per loop() iteration; a
                            // blocked loop longer than the TWDT resets the chip

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    if (event == WiFiEvent_t::ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
      Serial.printf("[WiFi] Disconnected, reason=%u\n",
        info.wifi_sta_disconnected.reason);
    }
  }, WiFiEvent_t::ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  Serial.println("[WiFi] Starting connection");
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
  mqtt.setSocketTimeout(MQTT_SOCKET_TIMEOUT_S);
  mqtt.setKeepAlive(15);
  mqtt.setBufferSize(2048);  // discovery + ota payloads
}

// ================================= Loop =====================================
// Everything here is non-blocking: worst single pass is one mqtt.connect()
// attempt (~2 s socket timeout) or one WiFi.begin() call — both well under
// the task watchdog timeout, so a stuck network call can't hang the device.
void loop() {
  bool wifiUp = (WiFi.status() == WL_CONNECTED);

  if (!wifiUp) {
    if (wifiWasConnected) {
      Serial.println("[WiFi] Disconnected");
      if (mdnsStarted) {
        MDNS.end();
        mdnsStarted = false;
      }
      wifiWasConnected = false;
    }
  } else if (!wifiWasConnected) {
    wifiWasConnected = true;
    Serial.printf("[WiFi] Connected, IP=%s\n", WiFi.localIP().toString().c_str());
    mdnsStarted = MDNS.begin("homeauto-device");
    Serial.printf("[mDNS] Client %s\n", mdnsStarted ? "initialized" : "initialization failed");
  } else if (!mqtt.connected()) {
    if (millis() - lastMqttAttempt > MQTT_RETRY_MS) {
      lastMqttAttempt = millis();
      connectMqtt();
    }
  } else {
    mqtt.loop();

    tickCover();  // advance timed cover movement, publish on arrival

    if (millis() - lastHeartbeat >= HEARTBEAT_MS) {
      lastHeartbeat = millis();
      readSensors();               // poll real hardware here
      publishState(true);          // heartbeat = full state refresh
    }
  }
}

// ============================== Connections =================================
void connectMqtt() {
  if (!mdnsStarted) {
    Serial.println("[mDNS] Not initialized; cannot resolve MQTT broker");
    return;
  }

  String brokerHost = MQTT_HOST;
  if (brokerHost.endsWith(".local")) {
    brokerHost.remove(brokerHost.length() - 6);
  }
  mqttBrokerIp = MDNS.queryHost(brokerHost, 1000);
  if (mqttBrokerIp == IPAddress(0, 0, 0, 0)) {
    Serial.printf("[mDNS] Could not resolve %s.local; check Pi hostname and mDNS\n", brokerHost.c_str());
    return;
  }
  Serial.printf("[mDNS] MQTT broker %s.local resolved to %s\n",
    brokerHost.c_str(), mqttBrokerIp.toString().c_str());
  mqtt.setServer(mqttBrokerIp, MQTT_PORT);

  // ClientId must be unique per broker connection; append short MAC so two
  // devices flashed with the same defines don't fight for the session.
  String clientId = String(DEVICE_ROOM) + "_" + DEVICE_TYPE + "_" + DEVICE_ID
                  + "-" + String((uint32_t)(ESP.getEfuseMac() >> 32), HEX);
  bool connected;
  if (MQTT_USERNAME[0] != '\0' || MQTT_PASSWORD[0] != '\0') {
    connected = mqtt.connect(clientId.c_str(), MQTT_USERNAME, MQTT_PASSWORD);
  } else {
    connected = mqtt.connect(clientId.c_str());
  }
  if (connected) {
    Serial.println("[MQTT] Connected");
    String cmdTopic = String("home/") + DEVICE_ROOM + "/" + DEVICE_TYPE + "/" + DEVICE_ID + "/cmd";
    mqtt.subscribe(cmdTopic.c_str());
    String otaTopic = String("home/ota/") + DEVICE_ROOM + "_" + DEVICE_TYPE + "_" + DEVICE_ID + "/firmware";
    mqtt.subscribe(otaTopic.c_str());
    publishDiscovery();   // announce on every reconnect too
    lastHeartbeat = 0;    // push a state update immediately
  } else {
    Serial.printf("[MQTT] Connect failed, rc=%d (will retry)\n", mqtt.state());
  }
}

// ============================== Discovery ===================================
// Retained so the server's StateStore learns version/rssi/uptime (and the
// dashboard's online badge) even before the first heartbeat.
void publishDiscovery() {
  JsonDocument doc;
  doc["version"] = DEVICE_VER;
  doc["rssi"]    = WiFi.RSSI();
  doc["uptime"]  = (uint32_t)((millis() - bootMs) / 1000);
  String topic = String("home/") + DEVICE_ROOM + "/" + DEVICE_TYPE + "/" + DEVICE_ID + "/discovery";
  mqtt.publish(topic.c_str(), doc.as<String>().c_str(), true /* retained */);
}

// ================================ State =====================================
// Payload keys match src/devices.js CMD_KEYS_BY_TYPE for this DEVICE_TYPE.
void publishState(bool heartbeat) {
  JsonDocument doc;
  if (isType("light")) {
    doc["on"]         = stateOn;
    doc["brightness"] = (int)(stateBrightness * 100 / 255);
  } else if (isType("switch")) {
    doc["on"] = stateOn;
  } else if (isType("fan")) {
    doc["on"]    = stateOn;
    doc["speed"] = (int)(stateSpeed * 100 / 255);
  } else if (isType("cover")) {
    doc["position"] = statePosition;
  } else if (isType("sensor_temp")) {
    doc["temperature"] = stateTempMX / 1000.0;
  } else if (isType("sensor_humidity")) {
    doc["humidity"] = stateHumMX / 1000.0;
  } else if (isType("sensor_motion")) {
    doc["motion"] = stateMotion;
  }
  doc["heartbeat"] = heartbeat;
  String topic = String("home/") + DEVICE_ROOM + "/" + DEVICE_TYPE + "/" + DEVICE_ID + "/state";
  mqtt.publish(topic.c_str(), doc.as<String>().c_str());
}

// ============================== Commands ====================================
// Broker → device: JSON on home/<room>/<type>/<id>/cmd. The server has
// already filtered fields via filterCmd() so only valid keys arrive.
void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err) {
    Serial.printf("[MQTT] Invalid JSON on %s\n", topic);
    return;
  }

  String t = topic;
  if (t.endsWith("/cmd")) {
    applyCmd(doc);
    publishState(false);
  } else if (t.endsWith("/firmware")) {
    handleOta(doc);
  }
}

static bool isType(const char* t) { return strcmp(DEVICE_TYPE, t) == 0; }

void applyCmd(const JsonDocument& cmd) {
  if (isType("light")) {
    if (!cmd["on"].isNull())         stateOn = cmd["on"].as<bool>();
    if (!cmd["brightness"].isNull()) stateBrightness = percentToDuty(cmd["brightness"].as<int>());
    digitalWrite(PIN_RELAY, stateOn ? HIGH : LOW);
    pwmWrite(stateOn ? stateBrightness : 0);
  } else if (isType("switch")) {
    if (!cmd["on"].isNull())         stateOn = cmd["on"].as<bool>();
    digitalWrite(PIN_RELAY, stateOn ? HIGH : LOW);
  } else if (isType("fan")) {
    if (!cmd["on"].isNull())         stateOn = cmd["on"].as<bool>();
    if (!cmd["speed"].isNull())      stateSpeed = percentToDuty(cmd["speed"].as<int>());
    digitalWrite(PIN_RELAY, stateOn ? HIGH : LOW);
    pwmWrite(stateOn ? stateSpeed : 0);
  } else if (isType("cover")) {
    if (!cmd["position"].isNull()) {
      targetPosition = constrain(cmd["position"].as<int>(), 0, 100);
      startCoverMove();
    }
  }
  // sensor types take no commands
}

static uint8_t percentToDuty(int percent) {
  return (uint8_t)map(constrain(percent, 0, 100), 0, 100, 0, 255);
}

// --------------------------- Timed cover movement ---------------------------
// Template uses travel-time estimation; if your actuator has endstops or an
// encoder, replace tickCover/startCoverMove with that feedback instead.
void startCoverMove() {
  if (targetPosition == statePosition) return;
  coverDirUp = targetPosition > statePosition;
  digitalWrite(PIN_COVER_UP,    coverDirUp ? HIGH : LOW);
  digitalWrite(PIN_COVER_DOWN, (coverDirUp ? LOW : HIGH));   // never both on
  uint32_t ms = (uint32_t)abs(targetPosition - statePosition) * COVER_TRAVEL_MS / 100UL;
  coverMoveUntil = millis() + (ms ? ms : 1);
  coverMoving = true;
}

void tickCover() {
  if (!coverMoving || millis() < coverMoveUntil) return;
  digitalWrite(PIN_COVER_UP, LOW);
  digitalWrite(PIN_COVER_DOWN, LOW);
  statePosition = targetPosition;
  coverMoving = false;
  publishState(false);
}

// ================================ Sensors ===================================
// Replace with your real hardware reads (DHT22, PIR, DS18B20, ...).
void readSensors() {
  if (isType("sensor_temp"))     stateTempMX = 21500;              // placeholder: 21.5 °C
  if (isType("sensor_humidity")) stateHumMX  = 48000;              // placeholder: 48 %
  if (isType("sensor_motion"))   stateMotion = digitalRead(MOTION_PIN);
}

// ================================== OTA =====================================
// Broker → device: {url, version, checksum:"sha256:<hex>"} on
// home/ota/<deviceKey>/firmware. Flow: HTTP GET the .bin, hash while
// streaming, compare to checksum, Update.write, reboot.
void handleOta(const JsonDocument& msg) {
  const char* url      = msg["url"]      | "";
  const char* version  = msg["version"]  | "";
  const char* checksum = msg["checksum"] | "";   // "sha256:<64 hex chars>"

  if (!strlen(url) || !strlen(checksum) || strncmp(checksum, "sha256:", 7) != 0) {
    Serial.println("[OTA] Missing url or checksum");
    otaProgress("error", "missing/bad url or checksum");
    return;
  }
  Serial.printf("[OTA] Starting: %s (v%s)\n", url, version);
  otaProgress("downloading", 0);

  String otaUrl(url);
  otaUrl.replace(MQTT_HOST, mqttBrokerIp.toString());
  HTTPClient http;
  if (!http.begin(otaUrl)) {
    otaProgress("error", "bad url");
    return;
  }
  http.setTimeout(OTA_HTTP_TIMEOUT / 1000);      // HTTPClient takes seconds
  http.setReuse(false);
  int code = http.GET();
  if (code != 200) {
    Serial.printf("[OTA] HTTP error %d\n", code);
    otaProgress("error", String("http ") + code);
    http.end();
    return;
  }

  int total = http.getSize();
  WiFiClient* stream = http.getStreamPtr();
  if (total <= 0 || stream == nullptr) {
    otaProgress("error", "unknown content length");
    http.end();
    return;
  }
  if (!Update.begin(total)) {
    otaProgress("error", "not enough flash space");
    http.end();
    return;
  }
  if (!Update.setSHA256(checksum + 7)) {
    otaProgress("error", "invalid sha256 checksum");
    Update.abort();
    http.end();
    return;
  }

  uint8_t buf[1024];
  size_t written = 0;
  uint32_t lastReport = 0;
  uint32_t lastDataMs = millis();
  while (written < (size_t)total) {
    size_t avail = stream->available();
    if (avail == 0) {
      if (millis() - lastDataMs > OTA_HTTP_TIMEOUT) break;   // stalled
      delay(1);
      continue;
    }
    lastDataMs = millis();
    size_t n = stream->readBytes(buf, (avail < sizeof(buf)) ? avail : sizeof(buf));
    if (n == 0) break;
    if (Update.write(buf, n) != n) {
      otaProgress("error", "flash write failed");
      Update.abort();
      http.end();
      return;
    }
    written += n;
    if (millis() - lastReport > 1000) {
      lastReport = millis();
      otaProgress("downloading", written * 100 / total);
    }
  }
  http.end();

  if (written != (size_t)total) {
    Serial.printf("[OTA] Short download: %u/%d\n", (unsigned)written, total);
    otaProgress("error", "short download");
    Update.abort();
    return;
  }

  // Update.end() verifies the streamed SHA-256 digest before activating the image.
  if (!Update.end(true)) {                 // true = set the new boot partition
    otaProgress("error", Update.errorString());
    return;
  }
  otaProgress("done", 100);
  Serial.printf("[OTA] Success, rebooting into v%s\n", version);
  delay(500);
  ESP.restart();
}

void otaProgress(const char* status, int percent) {
  JsonDocument doc;
  doc["status"]  = status;
  doc["percent"] = percent;
  String topic = String("home/ota/") + DEVICE_ROOM + "_" + DEVICE_TYPE + "_" + DEVICE_ID + "/progress";
  mqtt.publish(topic.c_str(), doc.as<String>().c_str());
}

void otaProgress(const char* status, const String& detail) {
  JsonDocument doc;
  doc["status"] = status;
  doc["detail"] = detail;
  String topic = String("home/ota/") + DEVICE_ROOM + "_" + DEVICE_TYPE + "_" + DEVICE_ID + "/progress";
  mqtt.publish(topic.c_str(), doc.as<String>().c_str());
}
