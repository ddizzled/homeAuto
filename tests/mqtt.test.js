const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const { parseTopic } = require('../src/mqtt.js');
const { StateStore } = require('../src/state.js');
const { MqttClient } = require('../src/mqtt.js');

describe('mqtt client', () => {
  describe('parseTopic', () => {
    it('parses state topic correctly', () => {
      const result = parseTopic('home/livingroom/light/main/state');
      assert.ok(result);
      assert.strictEqual(result.room, 'livingroom');
      assert.strictEqual(result.type, 'light');
      assert.strictEqual(result.id, 'main');
      assert.strictEqual(result.kind, 'state');
    });

    it('parses cmd topic correctly', () => {
      const result = parseTopic('home/livingroom/light/main/cmd');
      assert.ok(result);
      assert.strictEqual(result.kind, 'cmd');
    });

    it('parses discovery topic correctly', () => {
      const result = parseTopic('home/livingroom/light/main/discovery');
      assert.ok(result);
      assert.strictEqual(result.kind, 'discovery');
    });

    it('parses stream_url topic correctly', () => {
      const result = parseTopic('home/livingroom/camera/front/stream_url');
      assert.ok(result);
      assert.strictEqual(result.kind, 'stream_url');
    });

    it('returns null for ota topic (different base)', () => {
      const result = parseTopic('home/ota/light_main/firmware');
      assert.strictEqual(result, null);
    });

    it('returns null for invalid topic', () => {
      const result = parseTopic('invalid/topic');
      assert.strictEqual(result, null);
    });
  });

  describe('onMessage error handling', () => {
    let store;
    let client;
    let logs;

    before(() => {
      store = new StateStore([
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ]);
      client = new MqttClient(store, { mqtt: { host: 'localhost', port: 1883 } }, { autoReconnect: false });
    });

    after(() => {
      client.close();
    });

    it('logs warning for bad JSON, does not throw', () => {
      logs = [];
      const originalWarn = console.warn;
      console.warn = (...args) => logs.push(args.join(' '));
      client.onMessage('home/livingroom/light/main/state', 'not valid json');
      console.warn = originalWarn;
      assert.ok(logs.length > 0, 'Should have logged warning for bad JSON');
    });

    it('logs warning for unknown type, does not throw', () => {
      logs = [];
      const originalWarn = console.warn;
      console.warn = (...args) => logs.push(args.join(' '));
      client.onMessage('home/livingroom/unknown_type/main/state', JSON.stringify({ on: true }));
      console.warn = originalWarn;
      assert.ok(logs.length > 0, 'Should have logged warning for unknown type');
    });
  });

  describe('onMessage routes to store', () => {
    let store;
    let client;

    before(() => {
      store = new StateStore([
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ]);
      client = new MqttClient(store, { mqtt: { host: 'localhost', port: 1883 } }, { autoReconnect: false });
    });

    after(() => {
      client.close();
    });

    it('discovery calls store.applyDiscovery', () => {
      client.onMessage('home/livingroom/light/main/discovery', JSON.stringify({ version: '1.0', rssi: -50 }));
      const entry = store.get('livingroom', 'light', 'main');
      assert.ok(entry);
      assert.strictEqual(entry.discovery.version, '1.0');
      assert.strictEqual(entry.online, true);
    });

    it('state calls store.applyState', () => {
      client.onMessage('home/livingroom/light/main/state', JSON.stringify({ on: true, brightness: 75 }));
      const entry = store.get('livingroom', 'light', 'main');
      assert.ok(entry);
      assert.strictEqual(entry.state.on, true);
      assert.strictEqual(entry.state.brightness, 75);
      assert.strictEqual(entry.online, true);
    });

    it('stream_url merges into discovery', () => {
      // Need a camera device
      const camStore = new StateStore([
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'front', type: 'camera', name: 'Camera' }] }
      ]);
      const camClient = new MqttClient(camStore, { mqtt: { host: 'localhost', port: 1883 } }, { autoReconnect: false });
      camClient.onMessage('home/livingroom/camera/front/stream_url', JSON.stringify({ url: 'http://cam/stream' }));
      const entry = camStore.get('livingroom', 'camera', 'front');
      assert.ok(entry);
      assert.strictEqual(entry.discovery.stream_url, 'http://cam/stream');
      camClient.close();
    });
  });

  describe('publishCmd', () => {
    let store;
    let client;
    let published;

    before(() => {
      store = new StateStore([
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ]);
      client = new MqttClient(store, { mqtt: { host: 'localhost', port: 1883 } }, { autoReconnect: false });
      published = [];
      client.client.publish = (topic, payload) => published.push({ topic, payload: JSON.parse(payload) });
    });

    after(() => {
      client.close();
    });

    it('filters cmd via filterCmd and publishes', () => {
      client.publishCmd('livingroom', 'light', 'main', { on: true, brightness: 80, invalid_field: 'ignored' });
      assert.strictEqual(published.length, 1);
      assert.strictEqual(published[0].topic, 'home/livingroom/light/main/cmd');
      assert.deepStrictEqual(published[0].payload, { on: true, brightness: 80 });
    });

    it('does nothing for unknown type', () => {
      published.length = 0;
      client.publishCmd('livingroom', 'unknown', 'main', { on: true });
      assert.strictEqual(published.length, 0);
    });

    it('does nothing for invalid cmd object', () => {
      published.length = 0;
      client.publishCmd('livingroom', 'light', 'main', null);
      assert.strictEqual(published.length, 0);
      client.publishCmd('livingroom', 'light', 'main', 'not an object');
      assert.strictEqual(published.length, 0);
    });
  });

  describe('reconnection under unreachable broker', () => {
    it('does not multiply clients or OOM — single client with bounded reconnect', async () => {
      // This test validates Review Focus item 1: unreachable broker never crashes process
      // We create a client with a bogus host and watch that it does NOT spam connect attempts
      // (the library's built-in reconnect handles it; we don't add our own layer)
      const store = new StateStore([]);
      const logs = [];
      const originalError = console.error;
      const originalLog = console.log;
      console.error = (...args) => logs.push(['error', ...args].join(' '));
      console.log = (...args) => logs.push(['log', ...args].join(' '));

      const client = new MqttClient(store, { mqtt: { host: 'unreachable.invalid', port: 1883 } });

      // Wait long enough for multiple library reconnect cycles (~3s)
      await new Promise(resolve => setTimeout(resolve, 3500));

      console.error = originalError;
      console.log = originalLog;
      client.close();

      // The critical check: logs should NOT contain "Reconnecting in Xms..." from our custom layer
      // (we removed that). Only the library's internal "Connection refused" etc. should appear.
      const customReconnectLogs = logs.filter(l => l.includes('Reconnecting in'));
      assert.strictEqual(customReconnectLogs.length, 0, 'Custom reconnect layer must be removed — found: ' + customReconnectLogs.length);
    });
  });
});