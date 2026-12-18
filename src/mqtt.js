const mqtt = require('mqtt');
const { filterCmd, isKnownType } = require('./devices.js');

const TOPIC_RE = /^home\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/;

function parseTopic(topic) {
  const m = TOPIC_RE.exec(topic);
  if (!m) return null;
  return { room: m[1], type: m[2], id: m[3], kind: m[4] };
}

class MqttClient {
  constructor(store, config, options = {}) {
    this.store = store;
    this.config = config;
    this.client = null;
    this.reconnectDelay = 1000;
    this.maxReconnectDelay = 30000;
    this.shouldReconnect = options.autoReconnect !== false;
    this._connect();
  }

  _connect() {
    const { host, port, username, password } = this.config.mqtt;
    const url = `mqtt://${host}:${port}`;
    const options = {};
    if (username) options.username = username;
    if (password) options.password = password;
    // In test mode, let the mqtt library handle it but never retry
    if (!this.shouldReconnect) options.reconnectPeriod = 0;

    this.client = mqtt.connect(url, options);

    this.client.on('connect', () => {
      console.log('[MQTT] Connected');
      this.reconnectDelay = 1000;
      this.client.subscribe('home/+/+/+/+', (err) => {
        if (err) console.error('[MQTT] Subscribe error:', err.message);
      });
    });

    this.client.on('message', (topic, payload) => {
      this.onMessage(topic, payload.toString());
    });

    this.client.on('error', (err) => {
      console.error('[MQTT] Error:', err.message);
    });

    this.client.on('close', () => {
      console.log('[MQTT] Disconnected');
      if (this.shouldReconnect) {
        this._scheduleReconnect();
      }
    });

    this.client.on('offline', () => {
      console.log('[MQTT] Offline');
    });
  }

  _scheduleReconnect() {
    setTimeout(() => {
      if (this.shouldReconnect) {
        console.log(`[MQTT] Reconnecting in ${this.reconnectDelay}ms...`);
        this._connect();
        this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay);
      }
    }, this.reconnectDelay);
  }

  onMessage(topic, payload) {
    const parsed = parseTopic(topic);
    if (!parsed) return;

    const { room, type, id, kind } = parsed;

    if (!isKnownType(type)) {
      console.warn(`[MQTT] Unknown device type: ${type} on topic ${topic}`);
      return;
    }

    let data;
    try {
      data = JSON.parse(payload);
    } catch (e) {
      console.warn(`[MQTT] Invalid JSON on ${topic}: ${e.message}`);
      return;
    }

    switch (kind) {
      case 'discovery':
        this.store.applyDiscovery(room, type, id, data);
        break;
      case 'state':
        this.store.applyState(room, type, id, data);
        break;
      case 'stream_url':
        this.store.applyDiscovery(room, type, id, { stream_url: data.url });
        break;
      case 'cmd':
        // Outgoing only — we never receive cmd from broker
        break;
      default:
        // Ignore unknown kinds
        break;
    }
  }

  publishCmd(room, type, id, cmd) {
    const filtered = filterCmd(type, cmd);
    if (Object.keys(filtered).length === 0) return;
    const topic = `home/${room}/${type}/${id}/cmd`;
    this.client.publish(topic, JSON.stringify(filtered));
  }

  publishOta(deviceKey, payload) {
    const topic = `home/ota/${deviceKey}/firmware`;
    this.client.publish(topic, JSON.stringify(payload));
  }

  close() {
    this.shouldReconnect = false;
    if (this.client) {
      this.client.end();
    }
  }
}

module.exports = { MqttClient, parseTopic };