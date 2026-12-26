const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DEVICE_MQTT_HOST } = require('./config.js');

class OtaManager {
  constructor(mqttClient, config) {
    this.mqttClient = mqttClient;
    this.config = config;
    const port = process.env.PORT || 3000;
    this.baseUrl = `http://${DEVICE_MQTT_HOST}:${port}`;
  }

  async requestFirmware(deviceKey, deviceType, version) {
    const firmwareFileName = `${deviceType}_v${version}.bin`;
    const firmwarePath = path.join(__dirname, '..', 'public', 'firmware', firmwareFileName);

    try {
      const fileBuffer = await fs.promises.readFile(firmwarePath);
      const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');
      const checksum = `sha256:${hash}`;
      const url = `${this.baseUrl}/firmware/${firmwareFileName}`;

      const payload = { url, version, checksum };
      this.mqttClient.publishOta(deviceKey, payload);

      return { published: true, url, checksum };
    } catch (err) {
      if (err.code === 'ENOENT') {
        return { published: false, error: `Firmware file not found: ${firmwareFileName}` };
      }
      return { published: false, error: err.message };
    }
  }

  trackProgress(deviceKey, progressCb) {
    const topic = `home/ota/${deviceKey}/progress`;

    const handler = (progress) => {
      progressCb(progress);
    };

    this.mqttClient.client.subscribe(topic);
    this.mqttClient.client.on('message', (msgTopic, payload) => {
      if (msgTopic === topic) {
        try {
          const data = JSON.parse(payload.toString());
          handler(data);
        } catch (e) {
          // Ignore parse errors
        }
      }
    });

    return () => {
      this.mqttClient.client.unsubscribe(topic);
    };
  }
}

module.exports = { OtaManager };