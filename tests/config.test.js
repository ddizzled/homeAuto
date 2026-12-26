const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Load the module after it's created
let config;

describe('config module', () => {
  before(() => {
    try {
      config = require('../src/config.js');
    } catch (e) {
      // Module not found yet - tests will fail as expected
    }
  });

  describe('defaultConfig()', () => {
    it('returns the default config shape', () => {
      const def = config.defaultConfig();
      assert.deepStrictEqual(def, {
        wifi: { ssid: '', password: '' },
        mqtt: { port: 1883, username: '', password: '' },
        weather: { api_key: '', latitude: 0, longitude: 0, units: 'metric' },
        rooms: []
      });
    });
  });

  describe('validateConfig()', () => {
    it('returns ok=true for config with empty rooms', () => {
      const cfg = config.defaultConfig();
      const result = config.validateConfig(cfg);
      assert.strictEqual(result.ok, true);
      assert.deepStrictEqual(result.errors, []);
    });

    it('returns ok=false when WiFi settings have invalid types', () => {
      const cfg = config.defaultConfig();
      cfg.wifi.password = 123;
      const result = config.validateConfig(cfg);
      assert.strictEqual(result.ok, false);
      assert.ok(result.errors.some(e => e.includes('wifi.password')));
    });

    it('returns ok=false when mqtt.port is 0', () => {
      const cfg = config.defaultConfig();
      cfg.mqtt.port = 0;
      const result = config.validateConfig(cfg);
      assert.strictEqual(result.ok, false);
      assert.ok(result.errors.some(e => e.includes('mqtt.port')));
    });

    it('returns ok=false when a room lacks id', () => {
      const cfg = config.defaultConfig();
      cfg.rooms = [{ name: 'Test', icon: '🏠', devices: [] }];
      const result = config.validateConfig(cfg);
      assert.strictEqual(result.ok, false);
      assert.ok(result.errors.some(e => e.includes('room') && e.includes('id')));
    });

    it('returns ok=false when a device lacks type', () => {
      const cfg = config.defaultConfig();
      cfg.rooms = [{ id: 'test', name: 'Test', icon: '🏠', devices: [{ id: 'dev1', name: 'Device' }] }];
      const result = config.validateConfig(cfg);
      assert.strictEqual(result.ok, false);
      assert.ok(result.errors.some(e => e.includes('device') && e.includes('type')));
    });
  });

  describe('saveConfig / loadConfig roundtrip', () => {
    let tmpDir;
    let tmpFile;

    before(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-test-'));
      tmpFile = path.join(tmpDir, 'config.yaml');
    });

    after(() => {
      try { fs.rmSync(tmpDir, { recursive: true }); } catch (e) {}
    });

    it('roundtrips a config through saveConfig and loadConfig', () => {
      const cfg = config.defaultConfig();
      cfg.rooms = [{ id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'light1', type: 'light', name: 'Light' }] }];
      config.saveConfig(cfg, tmpFile);
      const loaded = config.loadConfig(tmpFile);
      assert.deepStrictEqual(loaded, cfg);
    });

    it('loadConfig returns null for nonexistent file', () => {
      const loaded = config.loadConfig(path.join(tmpDir, 'nonexistent.yaml'));
      assert.strictEqual(loaded, null);
    });

    it('adds empty WiFi settings when loading an older config', () => {
      fs.writeFileSync(tmpFile, 'mqtt: { host: localhost, port: 1883, username: "", password: "" }\n');
      const loaded = config.loadConfig(tmpFile);
      assert.deepStrictEqual(loaded.wifi, { ssid: '', password: '' });
      assert.strictEqual(Object.hasOwn(loaded.mqtt, 'host'), false);
    });

    it('omits MQTT host from newly built configurations', () => {
      const built = config.buildConfig({ mqtt: { host: 'localhost' } });
      assert.strictEqual(Object.hasOwn(built.mqtt, 'host'), false);
    });
  });

  describe('CONFIG_PATH', () => {
    it('is defined and points to config.yaml in repo root', () => {
      const expected = path.resolve(__dirname, '..', 'config.yaml');
      assert.strictEqual(config.CONFIG_PATH, expected);
    });
  });
});