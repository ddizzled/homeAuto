#include <Arduino.h>
#include <DHT.h>
#include <ArduinoJson.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include "dashboard_config.h"
#include "sensor_config.h"

const uint32_t SENSOR_READ_INTERVAL_MS = 2000;
const uint32_t HEARTBEAT_INTERVAL_MS = 30000;
const uint32_t WIFI_RETRY_INTERVAL_MS = 5000;
const uint32_t MQTT_RETRY_INTERVAL_MS = 3000;

DHT dht(DHT_PIN, DHT_TYPE);
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

float temperatureC = NAN;
float humidityPercent = NAN;
uint32_t lastSensorRead = 0;
uint32_t lastStatePublish = 0;
uint32_t lastWifiAttempt = 0;
uint32_t lastMqttAttempt = 0;
bool hasValidReading = false;
bool hasPublishedState = false;

void dhtSetup() {
  dht.begin();
  Serial.printf("[DHT] Initialized DHT%d on GPIO %d\n", DHT_TYPE == DHT11 ? 11 : 22, DHT_PIN);
}

bool readWeatherSensors(float& temperature, float& humidity) {
  const float readHumidity = dht.readHumidity();
  const float readTemperature = dht.readTemperature();
  if (isnan(readHumidity) || isnan(readTemperature)) {
    return false;
  }

  humidity = readHumidity;
  temperature = readTemperature;
  return true;
}

void publishDiscovery(const char* type, const char* id) {
  JsonDocument doc;
  doc["version"] = DEVICE_VER;
  doc["rssi"] = WiFi.RSSI();
  doc["uptime"] = millis() / 1000;

  const String topic = String("home/") + DEVICE_ROOM + "/" + type + "/" + id + "/discovery";
  const String payload = doc.as<String>();
  if (!mqtt.publish(topic.c_str(), payload.c_str(), true)) {
    Serial.printf("[MQTT] Failed to publish discovery for %s/%s\n", type, id);
  }
}

void publishState() {
  JsonDocument temperatureDoc;
  temperatureDoc["temperature"] = temperatureC;
  temperatureDoc["heartbeat"] = true;

  JsonDocument humidityDoc;
  humidityDoc["humidity"] = humidityPercent;
  humidityDoc["heartbeat"] = true;

  const String temperatureTopic = String("home/") + DEVICE_ROOM + "/sensor_temp/" + TEMP_DEVICE_ID + "/state";
  const String humidityTopic = String("home/") + DEVICE_ROOM + "/sensor_humidity/" + HUMIDITY_DEVICE_ID + "/state";
  const String temperaturePayload = temperatureDoc.as<String>();
  const String humidityPayload = humidityDoc.as<String>();

  if (!mqtt.publish(temperatureTopic.c_str(), temperaturePayload.c_str()) ||
      !mqtt.publish(humidityTopic.c_str(), humidityPayload.c_str())) {
    Serial.println("[MQTT] Failed to publish weather state; will retry");
    return;
  }
  lastStatePublish = millis();
  hasPublishedState = true;

  Serial.printf("[DHT] Published %.1f C, %.1f%%\n", temperatureC, humidityPercent);
}

void connectMqtt() {
  const String clientId = String(DEVICE_ROOM) + "_weather_" +
    String((uint32_t)(ESP.getEfuseMac() >> 32), HEX);
  bool connected;
  if (MQTT_USERNAME[0] != '\0' || MQTT_PASSWORD[0] != '\0') {
    connected = mqtt.connect(clientId.c_str(), MQTT_USERNAME, MQTT_PASSWORD);
  } else {
    connected = mqtt.connect(clientId.c_str());
  }

  if (!connected) {
    Serial.printf("[MQTT] Connect failed, rc=%d (will retry)\n", mqtt.state());
    return;
  }

  Serial.println("[MQTT] Connected");
  publishDiscovery("sensor_temp", TEMP_DEVICE_ID);
  publishDiscovery("sensor_humidity", HUMIDITY_DEVICE_ID);
  hasPublishedState = false;
}

void setup() {
  Serial.begin(115200);
  dhtSetup();

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(512);
}

void loop() {
  const uint32_t now = millis();
  const bool wifiConnected = WiFi.status() == WL_CONNECTED;

  if (!wifiConnected) {
    if (now - lastWifiAttempt >= WIFI_RETRY_INTERVAL_MS) {
      lastWifiAttempt = now;
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASS);
    }
    return;
  }

  if (!mqtt.connected()) {
    if (now - lastMqttAttempt >= MQTT_RETRY_INTERVAL_MS) {
      lastMqttAttempt = now;
      connectMqtt();
    }
    return;
  }

  mqtt.loop();

  if (now - lastSensorRead >= SENSOR_READ_INTERVAL_MS) {
    lastSensorRead = now;
    hasValidReading = readWeatherSensors(temperatureC, humidityPercent);
    if (!hasValidReading) {
      Serial.println("[DHT] Failed to read sensor");
    }
  }

  if (hasValidReading &&
      (!hasPublishedState || now - lastStatePublish >= HEARTBEAT_INTERVAL_MS)) {
    publishState();
  }
}
