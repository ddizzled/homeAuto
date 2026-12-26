const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { DEVICE_MQTT_HOST } = require(path.resolve(__dirname, '../../src/config.js'));

const weatherMode = process.argv.includes('--weather');
const [configPath, outputPath] = process.argv.slice(2).filter(arg => arg !== '--weather');
if (!configPath || !outputPath) {
  throw new Error('Usage: generate_config.js <config.yaml> <output-header>');
}

const config = yaml.load(fs.readFileSync(configPath, 'utf8'));
if (!config || !config.mqtt || !Array.isArray(config.rooms)) {
  throw new Error('config.yaml must contain mqtt and rooms sections');
}
if (!config.wifi || typeof config.wifi !== 'object') {
  throw new Error('config.yaml has no wifi settings; run "npm run setup:wifi"');
}

function requiredString(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`config.yaml ${name} must be a non-empty string`);
  }
  return value;
}

function cppString(value) {
  return `"${value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')}"`;
}

const mqttPort = config.mqtt.port;
if (!Number.isInteger(mqttPort) || mqttPort < 1 || mqttPort > 65535) {
  throw new Error('config.yaml mqtt.port must be an integer from 1 to 65535');
}

const username = config.mqtt.username === undefined ? '' : config.mqtt.username;
const password = config.mqtt.password === undefined ? '' : config.mqtt.password;
if (typeof username !== 'string' || typeof password !== 'string') {
  throw new Error('config.yaml mqtt.username and mqtt.password must be strings');
}
const wifiPassword = config.wifi.password === undefined ? '' : config.wifi.password;
if (typeof wifiPassword !== 'string') {
  throw new Error('config.yaml wifi.password must be a string');
}
const definitions = {
  WIFI_SSID: requiredString(config.wifi.ssid, 'wifi.ssid (run "npm run setup:wifi")'),
  WIFI_PASS: wifiPassword,
  MQTT_HOST: DEVICE_MQTT_HOST,
  MQTT_PORT: String(mqttPort),
  MQTT_USERNAME: username,
  MQTT_PASSWORD: password,
};

if (weatherMode) {
  const candidates = config.rooms.filter((room) => {
    const devices = Array.isArray(room.devices) ? room.devices : [];
    return devices.some((device) => device.type === 'sensor_temp') &&
      devices.some((device) => device.type === 'sensor_humidity');
  });

  if (candidates.length !== 1) {
    throw new Error(
      `Expected exactly one room with both sensor_temp and sensor_humidity; found ${candidates.length}`,
    );
  }

  const room = candidates[0];
  const devices = room.devices;
  const temperatureDevices = devices.filter((device) => device.type === 'sensor_temp');
  const humidityDevices = devices.filter((device) => device.type === 'sensor_humidity');
  if (temperatureDevices.length !== 1 || humidityDevices.length !== 1) {
    throw new Error('The weather sensor room must have exactly one temperature and one humidity device');
  }

  definitions.DEVICE_ROOM = requiredString(room.id, 'weather sensor room id');
  definitions.TEMP_DEVICE_ID = requiredString(temperatureDevices[0].id, 'temperature device id');
  definitions.HUMIDITY_DEVICE_ID = requiredString(humidityDevices[0].id, 'humidity device id');
}

const header = [
  '#pragma once',
  '',
  ...Object.entries(definitions).map(([key, value]) => {
    const literal = key === 'MQTT_PORT' ? value : cppString(value);
    return `#define ${key} ${literal}`;
  }),
  '',
].join('\n');

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, header);
