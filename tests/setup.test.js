const { describe, it } = require('node:test');
const assert = require('node:assert');
const { PassThrough } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../src/config.js');
const prompts = require('prompts');
const setup = require('../src/setup.js');

describe('setup wizard buildConfig', () => {
  it('generates devices from room deviceTypes with correct capabilities', () => {
    const answers = {
      wifi: { ssid: 'HomeWiFi', password: 'secret' },
      mqtt: { port: 1883, username: '', password: '' },
      weather: { api_key: '', latitude: 0, longitude: 0, units: 'metric' },
      rooms: [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', deviceTypes: ['light', 'sensor_temp'] }
      ]
    };
    const cfg = config.buildConfig(answers);
    assert.deepStrictEqual(cfg.wifi, answers.wifi);
    assert.strictEqual(cfg.rooms.length, 1);
    assert.strictEqual(cfg.rooms[0].id, 'livingroom');
    assert.strictEqual(cfg.rooms[0].devices.length, 2);
    const light = cfg.rooms[0].devices.find(d => d.type === 'light');
    const temp = cfg.rooms[0].devices.find(d => d.type === 'sensor_temp');
    assert.ok(light);
    assert.ok(temp);
    assert.strictEqual(light.id, 'light');
    assert.strictEqual(light.name, 'Light');
    assert.strictEqual(light.supports_brightness, true);
    assert.strictEqual(light.supports_color_temp, true);
    assert.strictEqual(temp.id, 'sensor_temp');
    assert.strictEqual(temp.name, 'Temperature');
    assert.strictEqual(temp.type, 'sensor_temp');
  });

  it('derives room id from name (lowercase, underscores)', () => {
    const answers = {
      mqtt: { port: 1883, username: '', password: '' },
      weather: { api_key: '', latitude: 0, longitude: 0, units: 'metric' },
      rooms: [
        { name: 'Master Bedroom', icon: '🛏️', deviceTypes: ['light'] }
      ]
    };
    const cfg = config.buildConfig(answers);
    assert.strictEqual(cfg.rooms[0].id, 'master_bedroom');
  });

  it('derives device name from type (capitalized, underscores to spaces)', () => {
    const answers = {
      mqtt: { port: 1883, username: '', password: '' },
      weather: { api_key: '', latitude: 0, longitude: 0, units: 'metric' },
      rooms: [
        { id: 'test', name: 'Test', icon: '🏠', deviceTypes: ['sensor_temp', 'sensor_humidity', 'sensor_motion'] }
      ]
    };
    const cfg = config.buildConfig(answers);
    const names = cfg.rooms[0].devices.map(d => d.name).sort();
    assert.deepStrictEqual(names, ['Humidity', 'Motion', 'Temperature']);
  });

  it('camera device gets stream_url: \'\'', () => {
    const answers = {
      mqtt: { port: 1883, username: '', password: '' },
      weather: { api_key: '', latitude: 0, longitude: 0, units: 'metric' },
      rooms: [
        { id: 'test', name: 'Test', icon: '🏠', deviceTypes: ['camera'] }
      ]
    };
    const cfg = config.buildConfig(answers);
    const cam = cfg.rooms[0].devices[0];
    assert.strictEqual(cam.type, 'camera');
    assert.strictEqual(cam.stream_url, '');
  });

  it('weather api_key empty → lat/lon set to 0', () => {
    const answers = {
      mqtt: { port: 1883, username: '', password: '' },
      weather: { api_key: '', latitude: 40.7128, longitude: -74.0060, units: 'metric' },
      rooms: []
    };
    const cfg = config.buildConfig(answers);
    assert.strictEqual(cfg.weather.latitude, 0);
    assert.strictEqual(cfg.weather.longitude, 0);
  });

  it('weather api_key provided → lat/lon pass through', () => {
    const answers = {
      mqtt: { port: 1883, username: '', password: '' },
      weather: { api_key: 'test-key', latitude: 40.7128, longitude: -74.0060, units: 'metric' },
      rooms: []
    };
    const cfg = config.buildConfig(answers);
    assert.strictEqual(cfg.weather.latitude, 40.7128);
    assert.strictEqual(cfg.weather.longitude, -74.0060);
  });

  it('validateConfig passes for a 7-room answers object', () => {
    const roomTypes = ['light', 'sensor_temp', 'sensor_humidity', 'sensor_motion', 'camera', 'switch', 'cover', 'fan'];
    const answers = {
      mqtt: { host: 'localhost', port: 1883, username: '', password: '' },
      weather: { api_key: '', latitude: 0, longitude: 0, units: 'metric' },
      rooms: [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', deviceTypes: roomTypes },
        { id: 'bedroom', name: 'Bedroom', icon: '🛏️', deviceTypes: ['light', 'sensor_temp'] },
        { id: 'kitchen', name: 'Kitchen', icon: '🍳', deviceTypes: ['light', 'sensor_temp', 'sensor_humidity'] },
        { id: 'bathroom', name: 'Bathroom', icon: '🛁', deviceTypes: ['light', 'sensor_motion'] },
        { id: 'office', name: 'Office', icon: '💻', deviceTypes: ['light', 'sensor_temp'] },
        { id: 'garage', name: 'Garage', icon: '🚗', deviceTypes: ['light', 'camera', 'sensor_motion'] },
        { id: 'outdoor', name: 'Outdoor', icon: '🌳', deviceTypes: ['camera', 'sensor_temp', 'sensor_humidity'] }
      ]
    };
    const cfg = config.buildConfig(answers);
    const validation = config.validateConfig(cfg);
    assert.strictEqual(validation.ok, true);
  });
});

it('does not prompt the user for an MQTT broker host', () => {
  assert.deepStrictEqual(setup.MQTT_QUESTIONS.map(question => question.name), [
    'port',
    'username',
    'password'
  ]);
});

describe('setup wizard latitude/longitude prompts accept decimals', () => {
  // Drive the REAL NumberPrompt element via keystrokes (not prompts.inject,
  // which short-circuits to the raw value and never exercises parsing).
  // Uses the exported WEATHER_QUESTIONS so the test and wizard stay in sync.
  // One question at a time: prompts() reuses one readline per call, and a
  // second element in the same call attaches too late to catch its keystrokes.
  async function runSinglePromptWithInput(question, typedChars) {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const p = prompts([{ ...question, stdin, stdout }]);
    setTimeout(() => {
      for (const ch of typedChars) stdin.write(ch);
    }, 10);
    return p;
  }

  it('latitude prompt parses decimal input as a float', async () => {
    const answers = await runSinglePromptWithInput(
      setup.WEATHER_QUESTIONS.find(q => q.name === 'latitude'),
      '40.7128\n'
    );
    assert.strictEqual(answers.latitude, 40.7128);
  });

  describe('WiFi setup preserves existing config', () => {
    it('updates WiFi without replacing MQTT, weather, or rooms', async () => {
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'wifi-setup-'));
      const configPath = path.join(directory, 'config.yaml');
      const existing = config.defaultConfig();
      existing.mqtt.host = 'legacy.local';
      existing.rooms = [{ id: 'livingroom', name: 'Living Room', icon: '🏠', devices: [] }];
      config.saveConfig(existing, configPath);

      try {
        await setup.runWifiSetup(configPath, async questions => {
          assert.strictEqual(questions.find(question => question.name === 'password').type, 'password');
          return { ssid: 'Home WiFi', password: 'local-test-password' };
        });
        const saved = config.loadConfig(configPath);
        assert.deepStrictEqual(saved.wifi, { ssid: 'Home WiFi', password: 'local-test-password' });
        assert.strictEqual(Object.hasOwn(saved.mqtt, 'host'), false);
        assert.deepStrictEqual(saved.rooms, existing.rooms);
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });
  });

  it('longitude prompt parses negative decimal input as a float', async () => {
    const answers = await runSinglePromptWithInput(
      setup.WEATHER_QUESTIONS.find(q => q.name === 'longitude'),
      '-74.0060\n'
    );
    assert.strictEqual(answers.longitude, -74.0060);
  });
});