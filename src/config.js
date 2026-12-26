const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

/** @type {string} */
const CONFIG_PATH = path.resolve(__dirname, '..', 'config.yaml');
const DEVICE_MQTT_HOST = 'raspberrypi.local';

/**
 * @returns {object}
 */
function defaultConfig() {
  return {
    wifi: { ssid: '', password: '' },
    mqtt: { port: 1883, username: '', password: '' },
    weather: { api_key: '', latitude: 0, longitude: 0, units: 'metric' },
    rooms: []
  };
}

/**
 * @param {object} config
 * @returns {{ok: boolean, errors: string[]}}
 */
function validateConfig(config) {
  const errors = [];

  if (!config || typeof config !== 'object') {
    errors.push('config must be an object');
    return { ok: false, errors };
  }

  if (!config.wifi || typeof config.wifi !== 'object') {
    errors.push('wifi section is required');
  } else {
    if (typeof config.wifi.ssid !== 'string') {
      errors.push('wifi.ssid must be a string');
    }
    if (typeof config.wifi.password !== 'string') {
      errors.push('wifi.password must be a string');
    }
  }

  if (!config.mqtt || typeof config.mqtt !== 'object') {
    errors.push('mqtt section is required');
  } else {
    if (typeof config.mqtt.port !== 'number' || config.mqtt.port <= 0 || config.mqtt.port > 65535) {
      errors.push('mqtt.port must be a valid port number (1-65535)');
    }
    if (typeof config.mqtt.username !== 'string') {
      errors.push('mqtt.username must be a string');
    }
    if (typeof config.mqtt.password !== 'string') {
      errors.push('mqtt.password must be a string');
    }
  }

  if (!config.weather || typeof config.weather !== 'object') {
    errors.push('weather section is required');
  } else {
    if (typeof config.weather.api_key !== 'string') {
      errors.push('weather.api_key must be a string');
    }
    if (typeof config.weather.latitude !== 'number') {
      errors.push('weather.latitude must be a number');
    }
    if (typeof config.weather.longitude !== 'number') {
      errors.push('weather.longitude must be a number');
    }
    if (typeof config.weather.units !== 'string' || !['metric', 'imperial'].includes(config.weather.units)) {
      errors.push('weather.units must be "metric" or "imperial"');
    }
  }

  if (!Array.isArray(config.rooms)) {
    errors.push('rooms must be an array');
  } else {
    config.rooms.forEach((room, i) => {
      if (!room || typeof room !== 'object') {
        errors.push(`rooms[${i}] must be an object`);
        return;
      }
      if (typeof room.id !== 'string' || room.id === '') {
        errors.push(`rooms[${i}].id must be a non-empty string`);
      }
      if (typeof room.name !== 'string' || room.name === '') {
        errors.push(`rooms[${i}].name must be a non-empty string`);
      }
      if (typeof room.icon !== 'string') {
        errors.push(`rooms[${i}].icon must be a string`);
      }
      if (!Array.isArray(room.devices)) {
        errors.push(`rooms[${i}].devices must be an array`);
      } else {
        room.devices.forEach((dev, j) => {
          if (!dev || typeof dev !== 'object') {
            errors.push(`rooms[${i}].devices[${j}] must be an object`);
            return;
          }
          if (typeof dev.id !== 'string' || dev.id === '') {
            errors.push(`rooms[${i}].devices[${j}].id must be a non-empty string`);
          }
          if (typeof dev.type !== 'string' || dev.type === '') {
            errors.push(`rooms[${i}].devices[${j}].type must be a non-empty string`);
          }
          if (typeof dev.name !== 'string') {
            errors.push(`rooms[${i}].devices[${j}].name must be a string`);
          }
        });
      }
    });
  }

  return { ok: errors.length === 0, errors };
}

/**
 * @param {object} config
 * @param {string} [filePath]
 */
function saveConfig(config, filePath = CONFIG_PATH) {
  const yamlStr = yaml.dump(config, { lineWidth: -1, noRefs: true, sortKeys: true });
  fs.writeFileSync(filePath, yamlStr, 'utf8');
}

/**
 * @param {string} [filePath]
 * @returns {object|null}
 */
function loadConfig(filePath = CONFIG_PATH) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const config = yaml.load(content);
    if (config && typeof config === 'object' && !Object.prototype.hasOwnProperty.call(config, 'wifi')) {
      config.wifi = { ssid: '', password: '' };
    }
    if (config?.mqtt && typeof config.mqtt === 'object') {
      delete config.mqtt.host;
    }
    return config;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

/**
 * @param {object} answers
 * @returns {object}
 */
function buildConfig(answers) {
  const cfg = defaultConfig();
  cfg.wifi = { ...cfg.wifi, ...answers.wifi };
  cfg.mqtt = { ...cfg.mqtt, ...answers.mqtt };
  delete cfg.mqtt.host;

  // Weather: if no api_key, zero out lat/lon
  if (!answers.weather?.api_key) {
    cfg.weather = { ...cfg.weather, ...answers.weather, latitude: 0, longitude: 0 };
  } else {
    cfg.weather = { ...cfg.weather, ...answers.weather };
  }

  cfg.rooms = (answers.rooms || []).map(room => ({
    id: room.id || room.name.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
    name: room.name,
    icon: room.icon || '🏠',
    devices: (room.deviceTypes || []).map(type => ({
      id: type,
      type,
      name: getDeviceDisplayName(type),
      ...getDefaultCapabilities(type)
    }))
  }));
  return cfg;
}

/**
 * @param {string} type
 * @returns {string}
 */
function getDeviceDisplayName(type) {
  const names = {
    light: 'Light',
    switch: 'Switch',
    sensor_temp: 'Temperature',
    sensor_humidity: 'Humidity',
    sensor_motion: 'Motion',
    camera: 'Camera',
    cover: 'Cover',
    fan: 'Fan'
  };
  return names[type] || type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/**
 * @param {string} type
 * @returns {object}
 */
function getDefaultCapabilities(type) {
  switch (type) {
    case 'light':
      return { supports_brightness: true, supports_color_temp: true };
    case 'switch':
      return {};
    case 'sensor_temp':
      return {};
    case 'sensor_humidity':
      return {};
    case 'sensor_motion':
      return {};
    case 'camera':
      return { stream_url: '' };
    case 'cover':
      return { supports_position: true };
    case 'fan':
      return { supports_speed: true };
    default:
      return {};
  }
}

module.exports = {
  CONFIG_PATH,
  DEVICE_MQTT_HOST,
  defaultConfig,
  validateConfig,
  saveConfig,
  loadConfig,
  buildConfig
};