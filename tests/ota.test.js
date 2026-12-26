const fs = require('fs');
const path = require('path');
const { OtaManager } = require('../src/ota.js');
const { StateStore } = require('../src/state.js');

module.exports = {
  'ota manager': {
    'requestFirmware with existing file publishes correct payload with sha256': async () => {
      // Create a test firmware file
      const firmwareDir = path.join(__dirname, '..', 'public', 'firmware');
      fs.mkdirSync(firmwareDir, { recursive: true });
      const firmwarePath = path.join(firmwareDir, 'light_v1.0.0.bin');
      const testData = Buffer.from('fake firmware content');
      fs.writeFileSync(firmwarePath, testData);

      const store = new StateStore([]);
      const mockMqtt = {
        published: [],
        publishOta(deviceKey, payload) {
          this.published.push({ deviceKey, payload });
        }
      };
      const config = { mqtt: { host: 'localhost', port: 1883 } };
      const ota = new OtaManager(mockMqtt, config);

      const result = await ota.requestFirmware('livingroom_light_main', 'light', '1.0.0');

      if (!result.published) throw new Error('Should be published');
      if (!result.url) throw new Error('Should have url');
      if (!result.checksum) throw new Error('Should have checksum');
      if (!result.checksum.startsWith('sha256:')) throw new Error('Checksum should start with sha256:');

      const expectedUrl = 'http://raspberrypi.local:3000/firmware/light_v1.0.0.bin';
      if (result.url !== expectedUrl) throw new Error(`URL mismatch: ${result.url} vs ${expectedUrl}`);

      if (mockMqtt.published.length !== 1) throw new Error('Should have published once');
      const pub = mockMqtt.published[0];
      if (pub.deviceKey !== 'livingroom_light_main') throw new Error('Wrong deviceKey');
      if (pub.payload.url !== expectedUrl) throw new Error('Wrong URL in payload');
      if (pub.payload.version !== '1.0.0') throw new Error('Wrong version in payload');
      if (pub.payload.checksum !== result.checksum) throw new Error('Checksum mismatch in payload');

      // Cleanup
      fs.unlinkSync(firmwarePath);
    },

    'requestFirmware with missing file returns published:false with error': async () => {
      const store = new StateStore([]);
      const mockMqtt = {
        published: [],
        publishOta(deviceKey, payload) {
          this.published.push({ deviceKey, payload });
        }
      };
      const config = { mqtt: { host: 'localhost', port: 1883 } };
      const ota = new OtaManager(mockMqtt, config);

      const result = await ota.requestFirmware('livingroom_light_main', 'light', '9.9.9');

      if (result.published !== false) throw new Error('Should be published:false');
      if (!result.error) throw new Error('Should have error message');
    },

    'trackProgress subscribes to correct topic': async () => {
      const store = new StateStore([]);
      const mockMqtt = {
        subscribed: [],
        subscribe(topic, cb) {
          this.subscribed.push({ topic, callback: cb });
        }
      };
      const config = { mqtt: { host: 'localhost', port: 1883 } };
      const ota = new OtaManager(mockMqtt, config);

      const callbacks = [];
      const unsubscribe = ota.trackProgress('livingroom_light_main', (progress) => {
        callbacks.push(progress);
      });

      if (mockMqtt.subscribed.length !== 1) throw new Error('Should have subscribed once');
      if (mockMqtt.subscribed[0].topic !== 'home/ota/livingroom_light_main/progress') throw new Error('Wrong topic');

      // Simulate incoming progress message
      const cb = mockMqtt.subscribed[0].callback;
      cb({ progress: 50, status: 'downloading' });

      if (callbacks.length !== 1) throw new Error('Callback should have been called');
      if (callbacks[0].progress !== 50) throw new Error('Wrong progress');
      if (callbacks[0].status !== 'downloading') throw new Error('Wrong status');

      // Unsubscribe
      unsubscribe();
    }
  }
};