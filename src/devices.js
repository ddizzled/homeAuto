const DEVICE_TYPES = new Set([
  'light',
  'switch',
  'sensor_temp',
  'sensor_humidity',
  'sensor_motion',
  'camera',
  'cover',
  'fan'
]);

const CAPABILITIES = {
  light: {
    supports_brightness: true,
    supports_color_temp: true
  },
  switch: {},
  sensor_temp: {},
  sensor_humidity: {},
  sensor_motion: {},
  camera: {},
  cover: {
    supports_position: true
  },
  fan: {
    supports_speed: true
  }
};

const CMD_KEYS_BY_TYPE = {
  light: new Set(['on', 'brightness', 'color_temp']),
  switch: new Set(['on']),
  cover: new Set(['position']),
  fan: new Set(['on', 'speed']),
  sensor_temp: new Set(),
  sensor_humidity: new Set(),
  sensor_motion: new Set(),
  camera: new Set()
};

function isKnownType(type) {
  return DEVICE_TYPES.has(type);
}

function filterCmd(type, cmd) {
  if (!isKnownType(type) || !cmd || typeof cmd !== 'object') {
    return {};
  }
  const allowedKeys = CMD_KEYS_BY_TYPE[type];
  if (!allowedKeys) {
    return {};
  }
  const result = {};
  for (const key of Object.keys(cmd)) {
    if (allowedKeys.has(key)) {
      result[key] = cmd[key];
    }
  }
  return result;
}

module.exports = {
  DEVICE_TYPES,
  CAPABILITIES,
  isKnownType,
  filterCmd
};