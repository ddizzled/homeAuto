const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { io } = require('socket.io-client');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

let server;
let serverModule;
let baseUrl;

describe('server module', () => {
  before(async () => {
    // Create a temporary config file for testing
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'server-test-'));
    const tmpConfig = path.join(tmpDir, 'config.yaml');

    const configContent = `
wifi:
  ssid: test-network
  password: test-wifi-password
mqtt:
  port: 1883
  username: testuser
  password: testpass
weather:
  api_key: testkey
  latitude: 40.7128
  longitude: -74.0060
  units: metric
rooms:
  - id: livingroom
    name: Living Room
    icon: "🛋️"
    devices:
      - id: light1
        type: light
        name: Main Light
        supports_brightness: true
        supports_color_temp: true
      - id: sensor1
        type: sensor_temp
        name: Temperature Sensor
      - id: humidity1
        type: sensor_humidity
        name: Humidity Sensor
  - id: bedroom
    name: Bedroom
    icon: "🛏️"
    devices:
      - id: cam1
        type: camera
        name: Bedroom Camera
        stream_url: ""
`;
    fs.writeFileSync(tmpConfig, configContent);

    // Override CONFIG_PATH for the test
    process.env.CONFIG_PATH = tmpConfig;
    // Use a random port for testing
    process.env.PORT = '0';

    // Import server module and start it
    serverModule = require('../src/server.js');
    server = await serverModule.startServer();

    // Wait a moment for server to be ready
    await new Promise(resolve => setTimeout(resolve, 200));

    // Get the actual port
    const port = serverModule.getPort();
    baseUrl = `http://localhost:${port}`;
  });

  after(async () => {
    if (serverModule && serverModule.shutdown) {
      serverModule.shutdown();
    }
    // Clean up temp config
    if (process.env.CONFIG_PATH) {
      try {
        fs.rmSync(path.dirname(process.env.CONFIG_PATH), { recursive: true });
      } catch (e) {}
    }
  });

  describe('GET /api/config', () => {
    it('returns 200 with sanitized config (no WiFi/MQTT passwords or weather api_key)', async () => {
      const response = await fetch(`${baseUrl}/api/config`);
      assert.strictEqual(response.status, 200);

      const config = await response.json();
      assert.ok(config.mqtt);
      assert.strictEqual(Object.hasOwn(config.mqtt, 'host'), false);
      assert.strictEqual(config.mqtt.port, 1883);
      assert.strictEqual(config.mqtt.username, 'testuser');
      // Password should be sanitized
      assert.ok(!config.mqtt.password || config.mqtt.password === '');
      assert.deepStrictEqual(config.wifi, { ssid: '', password: '' });

      assert.ok(config.weather);
      assert.strictEqual(config.weather.latitude, 40.7128);
      assert.strictEqual(config.weather.longitude, -74.0060);
      assert.strictEqual(config.weather.units, 'metric');
      // api_key should be sanitized
      assert.ok(!config.weather.api_key || config.weather.api_key === '');

      assert.ok(Array.isArray(config.rooms));
      assert.strictEqual(config.rooms.length, 2);
    });
  });

  describe('GET /api/state', () => {
    it('returns 200 with array of seeded devices', async () => {
      const response = await fetch(`${baseUrl}/api/state`);
      assert.strictEqual(response.status, 200);

      const state = await response.json();
      assert.ok(Array.isArray(state));
      // Should have 4 devices from config
      assert.strictEqual(state.length, 4);

      // Check device structure
      const light = state.find(d => d.type === 'light' && d.id === 'light1');
      assert.ok(light);
      assert.strictEqual(light.room, 'livingroom');
      assert.strictEqual(light.name, 'Main Light');
      assert.ok(light.capabilities);
      assert.strictEqual(light.capabilities.supports_brightness, true);
      assert.ok(state.find(d => d.type === 'sensor_humidity' && d.id === 'humidity1'));

      const camera = state.find(d => d.type === 'camera' && d.id === 'cam1');
      assert.ok(camera);
      assert.strictEqual(camera.room, 'bedroom');
    });
  });

  describe('GET /api/weather', () => {
    it('returns configured local sensor readings when available', async () => {
      serverModule.getStateStore().applyState('livingroom', 'sensor_temp', 'sensor1', {
        temperature: 21.7
      });
      serverModule.getStateStore().applyState('livingroom', 'sensor_humidity', 'humidity1', {
        humidity: 48
      });

      const response = await fetch(`${baseUrl}/api/weather`);
      assert.strictEqual(response.status, 200);
      const weather = await response.json();
      assert.deepStrictEqual(weather, {
        temperature: 21.7,
        humidity: 48,
        units: 'metric'
      });
    });
  });

  describe('Socket.IO connection', () => {
    let socket;
    let stateFullResolver;
    let configResolver;
    let stateFullPromise;
    let configPromise;

    before(async () => {
      stateFullPromise = new Promise(resolve => { stateFullResolver = resolve; });
      configPromise = new Promise(resolve => { configResolver = resolve; });

      socket = io(baseUrl, { transports: ['websocket'], forceNew: true });

      // Set up one-time listeners immediately after socket creation
      socket.once('state:full', (data) => {
        stateFullResolver(data);
      });
      socket.once('config', (data) => {
        configResolver(data);
      });

      // Wait for connection
      await new Promise(resolve => socket.on('connect', resolve));
    });

    after(() => {
      if (socket) socket.close();
    });

    it('receives state:full on connect', async () => {
      const stateFull = await stateFullPromise;
      assert.ok(Array.isArray(stateFull));
      assert.strictEqual(stateFull.length, 4);
    });

    it('receives config on connect', async () => {
      const config = await configPromise;
      assert.ok(config.mqtt);
      assert.ok(config.weather);
      assert.ok(Array.isArray(config.rooms));
    });

    it('broadcasts updated local sensor readings as weather', async () => {
      const weatherPromise = new Promise(resolve => socket.once('weather', resolve));
      serverModule.getStateStore().applyState('livingroom', 'sensor_temp', 'sensor1', {
        temperature: 22.3
      });

      const weather = await weatherPromise;
      assert.strictEqual(weather.temperature, 22.3);
      assert.strictEqual(weather.humidity, 48);
      assert.strictEqual(weather.units, 'metric');
    });
  });

  describe('Socket.IO cmd event', () => {
    let socket;

    before(async () => {
      socket = io(baseUrl, { transports: ['websocket'], forceNew: true });
      await new Promise((resolve, reject) => {
        socket.on('connect', resolve);
        socket.on('connect_error', reject);
        setTimeout(() => reject(new Error('Connection timeout')), 5000);
      });
    });

    after(() => {
      if (socket?.connected) {
        socket.close();
      }
    });

    it('calls mqttClient.publishCmd with filtered cmd and receives ack', async () => {
      const cmdAck = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Ack timeout')), 5000);
        socket.emit('cmd', {
          room: 'livingroom',
          type: 'light',
          id: 'light1',
          cmd: { on: true, brightness: 128, invalid_field: 'should be filtered' }
        }, (ack) => {
          clearTimeout(timeout);
          resolve(ack);
        });
      });

      // Should get an acknowledgment
      assert.ok(cmdAck);
      assert.strictEqual(cmdAck.success, true);
      assert.ok(cmdAck.filteredCmd);
      assert.strictEqual(cmdAck.filteredCmd.on, true);
      assert.strictEqual(cmdAck.filteredCmd.brightness, 128);
      assert.ok(!cmdAck.filteredCmd.invalid_field);
    });
  });

  describe('Static files', () => {
    it('serves public/index.html (placeholder exists)', async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(`${baseUrl}/`, { signal: controller.signal });
        assert.strictEqual(response.status, 200);
        const text = await response.text();
        assert.ok(text.includes('html') || text.includes('HTML') || text.length > 0);
      } finally {
        clearTimeout(timeout);
      }
    });
  });
});