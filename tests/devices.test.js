const { DEVICE_TYPES, CAPABILITIES, isKnownType, filterCmd } = require('../src/devices.js');

module.exports = {
  'device registry': {
    'DEVICE_TYPES has all 8 types': () => {
      const expected = new Set([
        'light',
        'switch',
        'sensor_temp',
        'sensor_humidity',
        'sensor_motion',
        'camera',
        'cover',
        'fan'
      ]);
      if (DEVICE_TYPES.size !== 8) {
        throw new Error(`Expected 8 types, got ${DEVICE_TYPES.size}`);
      }
      for (const t of expected) {
        if (!DEVICE_TYPES.has(t)) {
          throw new Error(`Missing type: ${t}`);
        }
      }
    },

    'isKnownType returns true for known types': () => {
      if (!isKnownType('light')) throw new Error('light should be known');
      if (!isKnownType('switch')) throw new Error('switch should be known');
      if (!isKnownType('sensor_temp')) throw new Error('sensor_temp should be known');
      if (!isKnownType('sensor_humidity')) throw new Error('sensor_humidity should be known');
      if (!isKnownType('sensor_motion')) throw new Error('sensor_motion should be known');
      if (!isKnownType('camera')) throw new Error('camera should be known');
      if (!isKnownType('cover')) throw new Error('cover should be known');
      if (!isKnownType('fan')) throw new Error('fan should be known');
    },

    'isKnownType returns false for unknown types': () => {
      if (isKnownType('nope')) throw new Error('nope should not be known');
      if (isKnownType('')) throw new Error('empty string should not be known');
      if (isKnownType('Light')) throw new Error('capitalized should not be known');
    },

    'CAPABILITIES.light': () => {
      const caps = CAPABILITIES.light;
      if (caps.supports_brightness !== true) throw new Error('light: supports_brightness should be true');
      if (caps.supports_color_temp !== true) throw new Error('light: supports_color_temp should be true');
    },

    'CAPABILITIES.switch': () => {
      const caps = CAPABILITIES.switch;
      if (Object.keys(caps).length !== 0) throw new Error('switch should have no capabilities');
    },

    'CAPABILITIES.camera': () => {
      const caps = CAPABILITIES.camera;
      if (Object.keys(caps).length !== 0) throw new Error('camera should have no capabilities (stream_url is per-device config)');
    },

    'CAPABILITIES.sensor types have no capabilities': () => {
      const sensorTypes = ['sensor_temp', 'sensor_humidity', 'sensor_motion'];
      for (const t of sensorTypes) {
        if (Object.keys(CAPABILITIES[t]).length !== 0) {
          throw new Error(`${t} should have no capabilities`);
        }
      }
    },

    'filterCmd light keeps on, brightness, color_temp': () => {
      const result = filterCmd('light', { on: true, brightness: 80, color_temp: 4000, bogus: 1 });
      if (result.on !== true) throw new Error('light: on should pass through');
      if (result.brightness !== 80) throw new Error('light: brightness should pass through');
      if (result.color_temp !== 4000) throw new Error('light: color_temp should pass through');
      if (result.bogus !== undefined) throw new Error('light: bogus should be filtered out');
    },

    'filterCmd sensor_temp returns empty': () => {
      const result = filterCmd('sensor_temp', { on: true, brightness: 50 });
      if (Object.keys(result).length !== 0) throw new Error('sensor_temp should filter all');
    },

    'filterCmd switch keeps on only': () => {
      const result = filterCmd('switch', { on: false, brightness: 50 });
      if (result.on !== false) throw new Error('switch: on should pass through');
      if (result.brightness !== undefined) throw new Error('switch: brightness should be filtered out');
    },

    'filterCmd cover keeps position only': () => {
      const result = filterCmd('cover', { position: 50, on: true, bogus: 1 });
      if (result.position !== 50) throw new Error('cover: position should pass through');
      if (result.on !== undefined) throw new Error('cover: on should be filtered out');
      if (result.bogus !== undefined) throw new Error('cover: bogus should be filtered out');
    },

    'filterCmd fan keeps on and speed': () => {
      const result = filterCmd('fan', { on: true, speed: 3, color_temp: 4000 });
      if (result.on !== true) throw new Error('fan: on should pass through');
      if (result.speed !== 3) throw new Error('fan: speed should pass through');
      if (result.color_temp !== undefined) throw new Error('fan: color_temp should be filtered out');
    },

    'filterCmd unknown type returns empty': () => {
      const result = filterCmd('nope', { on: true });
      if (Object.keys(result).length !== 0) throw new Error('unknown type should filter all');
    }
  }
};