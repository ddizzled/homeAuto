const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const {
  loadConfig,
  saveConfig,
  validateConfig,
  CONFIG_PATH
} = require('./config.js');
const { runWizard } = require('./setup.js');
const { StateStore } = require('./state.js');
const { MqttClient } = require('./mqtt.js');
const { getWeather } = require('./weather.js');
const { OtaManager } = require('./ota.js');
const { cameraProxy } = require('./camera.js');
const { filterCmd } = require('./devices.js');

let app;
let server;
let io;
let stateStore;
let mqttClient;
let otaManager;
let weatherInterval;
let sweepInterval;
let configCache = null;
let lastWeather = null;

function sanitizeConfig(config) {
  const sanitized = JSON.parse(JSON.stringify(config));
  if (sanitized.mqtt) {
    sanitized.mqtt.password = '';
  }
  if (sanitized.wifi) {
    sanitized.wifi.ssid = '';
    sanitized.wifi.password = '';
  }
  if (sanitized.weather) {
    sanitized.weather.api_key = '';
  }
  return sanitized;
}

function getLocalSensorWeather(rooms, store) {
  for (const room of rooms) {
    const devices = room.devices || [];
    const temperatureDevice = devices.find(device => device.type === 'sensor_temp');
    const humidityDevice = devices.find(device => device.type === 'sensor_humidity');
    if (!temperatureDevice || !humidityDevice) continue;

    const temperatureState = store.get(room.id, 'sensor_temp', temperatureDevice.id)?.state || {};
    const humidityState = store.get(room.id, 'sensor_humidity', humidityDevice.id)?.state || {};
    const temperature = temperatureState.temperature ?? temperatureState.value;
    const humidity = humidityState.humidity ?? humidityState.value;
    if (typeof temperature !== 'number' || !Number.isFinite(temperature)) continue;

    return {
      temperature,
      ...(typeof humidity === 'number' && Number.isFinite(humidity) ? { humidity } : {}),
      units: 'metric'
    };
  }

  return null;
}

async function startServer() {
  // Load configuration (check env var for test override)
  const configPath = process.env.CONFIG_PATH || CONFIG_PATH;
  const config = loadConfig(configPath);

  // First-run check: if no config, run wizard and exit
  if (!config) {
    console.log('No configuration found. Starting first-time setup...\n');
    await runWizard();
    console.log('Config created. Run again to start.');
    process.exit(0);
  }

  // Validate config
  const validation = validateConfig(config);
  if (!validation.ok) {
    console.error('❌ Configuration validation failed:');
    validation.errors.forEach(e => console.error('  -', e));
    process.exit(1);
  }

  configCache = sanitizeConfig(config);

  // Initialize StateStore with config rooms
  stateStore = new StateStore(config.rooms);

  // Initialize MQTT client (disable auto-reconnect in tests)
  const isTest = process.env.NODE_ENV === 'test' || process.env.CONFIG_PATH?.includes('server-test');
  mqttClient = new MqttClient(stateStore, config, { autoReconnect: !isTest });

  // Initialize OTA manager
  otaManager = new OtaManager(mqttClient, config);

  // Create Express app
  app = express();
  app.use(express.json());

  // Serve static files from /public
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // Health check endpoint
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', uptime: process.uptime() });
  });

  // GET /api/config - sanitized config
  app.get('/api/config', (req, res) => {
    res.json(configCache);
  });

  // GET /api/state - all devices state
  app.get('/api/state', (req, res) => {
    res.json(stateStore.getAll());
  });

  // GET /api/weather - current weather
  app.get('/api/weather', async (req, res) => {
    const weather = getLocalSensorWeather(config.rooms, stateStore) ||
      await getWeather(config.weather);
    res.json(weather);
  });

  // GET /api/camera/:room/:deviceId - camera MJPEG proxy
  app.get('/api/camera/:room/:deviceId', (req, res) => {
    cameraProxy(req, res, stateStore);
  });

  // POST /api/cmd - device commands
  app.post('/api/cmd', (req, res) => {
    const { room, type, id, cmd } = req.body;

    if (!room || !type || !id || !cmd) {
      return res.status(400).json({ error: 'Missing required fields: room, type, id, cmd' });
    }

    if (!mqttClient) {
      return res.status(503).json({ error: 'MQTT client not initialized' });
    }

    // Filter and validate command
    const filteredCmd = filterCmd(type, cmd);
    if (Object.keys(filteredCmd).length === 0) {
      return res.status(400).json({ error: 'No valid command fields for device type' });
    }

    // Publish via MQTT
    mqttClient.publishCmd(room, type, id, filteredCmd);

    res.json({ success: true, filteredCmd });
  });

  // POST /api/ota/request - firmware request
  app.post('/api/ota/request', async (req, res) => {
    const { deviceKey, deviceType, version } = req.body;

    if (!deviceKey || !deviceType || !version) {
      return res.status(400).json({ error: 'Missing required fields: deviceKey, deviceType, version' });
    }

    try {
      const result = await otaManager.requestFirmware(deviceKey, deviceType, version);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Create HTTP server
  server = http.createServer(app);

  // Initialize Socket.IO
  io = new Server(server, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST']
    }
  });

  // Socket.IO connection handling
  io.on('connection', (socket) => {
    console.log(`[Socket.IO] Client connected: ${socket.id}`);

    // Send full state on connect
    socket.emit('state:full', stateStore.getAll());

    // Send sanitized config on connect
    socket.emit('config', configCache);

    // Handle cmd events from client
    socket.on('cmd', (data, ack) => {
      const { room, type, id, cmd } = data;

      if (!room || !type || !id || !cmd) {
        if (ack) ack({ success: false, error: 'Missing required fields' });
        return;
      }

      const filteredCmd = filterCmd(type, cmd);
      if (Object.keys(filteredCmd).length === 0) {
        if (ack) ack({ success: false, error: 'No valid command fields for device type' });
        return;
      }

      mqttClient.publishCmd(room, type, id, filteredCmd);

      if (ack) ack({ success: true, filteredCmd });
    });

    // Handle OTA request from client
    socket.on('ota:request', async (data, ack) => {
      const { deviceKey, deviceType, version } = data;

      if (!deviceKey || !deviceType || !version) {
        if (ack) ack({ success: false, error: 'Missing required fields' });
        return;
      }

      try {
        const result = await otaManager.requestFirmware(deviceKey, deviceType, version);
        if (ack) ack({ success: true, ...result });
      } catch (err) {
        if (ack) ack({ success: false, error: err.message });
      }
    });

    // Handle OTA progress subscription
    socket.on('ota:progress', (data, ack) => {
      const { deviceKey } = data;
      if (!deviceKey) {
        if (ack) ack({ success: false, error: 'Missing deviceKey' });
        return;
      }

      const unsubscribe = otaManager.trackProgress(deviceKey, (progress) => {
        socket.emit('ota:progress', { deviceKey, ...progress });
      });

      // Store unsubscribe function on socket for cleanup
      socket._otaUnsubscribe = unsubscribe;

      if (ack) ack({ success: true });
    });

    // Handle disconnect
    socket.on('disconnect', () => {
      console.log(`[Socket.IO] Client disconnected: ${socket.id}`);
      if (socket._otaUnsubscribe) {
        socket._otaUnsubscribe();
      }
    });
  });

  // Set up StateStore change listener -> broadcast state:delta
  stateStore.onChange((key) => {
    const entry = stateStore.get(key.split('/')[0], key.split('/')[1], key.split('/')[2]);
    if (entry) {
      io.emit('state:delta', { key, entry });
      if (entry.type === 'sensor_temp' || entry.type === 'sensor_humidity') {
        const weather = getLocalSensorWeather(config.rooms, stateStore);
        if (weather && JSON.stringify(weather) !== JSON.stringify(lastWeather)) {
          lastWeather = weather;
          io.emit('weather', weather);
        }
      }
    }
  });

  // Periodic sweep (every 30s, check for devices offline > 90s)
  sweepInterval = setInterval(() => {
    const flipped = stateStore.sweepOffline(90000);
    if (flipped.length > 0) {
      console.log(`[Sweep] ${flipped.length} device(s) marked offline`);
      for (const key of flipped) {
        const [room, type, id] = key.split('/');
        const entry = stateStore.get(room, type, id);
        if (entry) {
          io.emit('state:delta', { key, entry });
        }
      }
    }
  }, 30000);

  // Periodic weather fetch (every 10 minutes)
  async function fetchAndBroadcastWeather() {
    const weather = getLocalSensorWeather(config.rooms, stateStore) ||
      await getWeather(config.weather);
    if (JSON.stringify(weather) !== JSON.stringify(lastWeather)) {
      lastWeather = weather;
      io.emit('weather', weather);
    }
  }

  // Initial weather fetch
  fetchAndBroadcastWeather();

  weatherInterval = setInterval(fetchAndBroadcastWeather, 600000); // 10 minutes

  // Start server
  const port = process.env.PORT || 3000;
  server.listen(port, () => {
    console.log(`🚀 Server running on port ${port}`);
    console.log(`   Local:   http://localhost:${port}`);
    console.log(`   Health:  http://localhost:${port}/api/health`);
  });

  // Graceful shutdown
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return server;
}

function shutdown() {
  console.log('\n🛑 Shutting down...');

  if (sweepInterval) clearInterval(sweepInterval);
  if (weatherInterval) clearInterval(weatherInterval);
  if (mqttClient) mqttClient.close();
  if (server) server.close(() => {
    console.log('✅ Server closed');
    process.exit(0);
  });

  // Force exit after 5 seconds
  setTimeout(() => {
    console.error('❌ Force exit');
    process.exit(1);
  }, 5000);
}

// Export for testing
module.exports = {
  startServer,
  getApp: () => app,
  getServer: () => server,
  getIO: () => io,
  getStateStore: () => stateStore,
  getMqttClient: () => mqttClient,
  getPort: () => server?.address()?.port || (process.env.PORT || 3000),
  shutdown
};

// Start if run directly
if (require.main === module) {
  startServer().catch(err => {
    console.error('❌ Failed to start server:', err);
    process.exit(1);
  });
}