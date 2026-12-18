const { parseTopic } = require('../src/mqtt.js');
const { StateStore } = require('../src/state.js');
const { CAPABILITIES, isKnownType, filterCmd } = require('../src/devices.js');

module.exports = {
  'mqtt client': {
    'parseTopic state': () => {
      const result = parseTopic('home/livingroom/light/main/state');
      if (!result) throw new Error('parseTopic returned null');
      if (result.room !== 'livingroom') throw new Error('room mismatch');
      if (result.type !== 'light') throw new Error('type mismatch');
      if (result.id !== 'main') throw new Error('id mismatch');
      if (result.kind !== 'state') throw new Error('kind mismatch');
    },

    'parseTopic cmd': () => {
      const result = parseTopic('home/livingroom/light/main/cmd');
      if (!result) throw new Error('parseTopic returned null');
      if (result.kind !== 'cmd') throw new Error('kind should be cmd');
    },

    'parseTopic discovery': () => {
      const result = parseTopic('home/livingroom/light/main/discovery');
      if (!result) throw new Error('parseTopic returned null');
      if (result.kind !== 'discovery') throw new Error('kind should be discovery');
    },

    'parseTopic stream_url': () => {
      const result = parseTopic('home/livingroom/camera/front/stream_url');
      if (!result) throw new Error('parseTopic returned null');
      if (result.kind !== 'stream_url') throw new Error('kind should be stream_url');
    },

    'parseTopic ota returns null (different base)': () => {
      const result = parseTopic('home/ota/light_main/firmware');
      if (result !== null) throw new Error('ota topic should return null');
    },

    'parseTopic invalid topic returns null': () => {
      const result = parseTopic('invalid/topic');
      if (result !== null) throw new Error('invalid topic should return null');
    },

    'onMessage with bad JSON logs warning, does not throw': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);
      const logs = [];
      const originalLog = console.warn;
      console.warn = (...args) => logs.push(args.join(' '));

      // Create a mock MqttClient to test onMessage handling
      const { MqttClient } = require('../src/mqtt.js');
      const client = new MqttClient(store, { mqtt: { host: 'localhost', port: 1883 } });

      // Call onMessage directly with invalid JSON
      client.onMessage('home/livingroom/light/main/state', 'not valid json');

      console.warn = originalLog;
      if (logs.length === 0) throw new Error('Should have logged warning for bad JSON');
    },

    'onMessage with unknown type logs warning, does not throw': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);
      const logs = [];
      const originalLog = console.warn;
      console.warn = (...args) => logs.push(args.join(' '));

      const { MqttClient } = require('../src/mqtt.js');
      const client = new MqttClient(store, { mqtt: { host: 'localhost', port: 1883 } });

      // Unknown device type
      client.onMessage('home/livingroom/unknown_type/main/state', JSON.stringify({ on: true }));

      console.warn = originalLog;
      if (logs.length === 0) throw new Error('Should have logged warning for unknown type');
    },

    'onMessage discovery calls store.applyDiscovery': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);
      const { MqttClient } = require('../src/mqtt.js');
      const client = new MqttClient(store, { mqtt: { host: 'localhost', port: 1883 } });

      client.onMessage('home/livingroom/light/main/discovery', JSON.stringify({ version: '1.0', rssi: -50 }));

      const entry = store.get('livingroom', 'light', 'main');
      if (!entry) throw new Error('Entry should exist');
      if (entry.discovery.version !== '1.0') throw new Error('Discovery not applied');
      if (entry.online !== true) throw new Error('Should be online after discovery');
    },

    'onMessage state calls store.applyState': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);
      const { MqttClient } = require('../src/mqtt.js');
      const client = new MqttClient(store, { mqtt: { host: 'localhost', port: 1883 } });

      client.onMessage('home/livingroom/light/main/state', JSON.stringify({ on: true, brightness: 75 }));

      const entry = store.get('livingroom', 'light', 'main');
      if (!entry) throw new Error('Entry should exist');
      if (entry.state.on !== true) throw new Error('State not applied');
      if (entry.state.brightness !== 75) throw new Error('Brightness not applied');
      if (entry.online !== true) throw new Error('Should be online after state');
    },

    'onMessage stream_url merges into discovery': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'front', type: 'camera', name: 'Camera' }] }
      ];
      const store = new StateStore(configRooms);
      const { MqttClient } = require('../src/mqtt.js');
      const client = new MqttClient(store, { mqtt: { host: 'localhost', port: 1883 } });

      client.onMessage('home/livingroom/camera/front/stream_url', JSON.stringify({ url: 'http://cam/stream' }));

      const entry = store.get('livingroom', 'camera', 'front');
      if (!entry) throw new Error('Entry should exist');
      if (entry.discovery.stream_url !== 'http://cam/stream') throw new Error('stream_url not merged');
    }
  }
};