const { StateStore } = require('../src/state.js');
const { DEVICE_TYPES, CAPABILITIES, isKnownType, filterCmd } = require('../src/devices.js');

module.exports = {
  'state store': {
    'seed from config rooms creates entries with online=false': () => {
      const configRooms = [
        {
          id: 'livingroom',
          name: 'Living Room',
          icon: '🛋️',
          devices: [
            { id: 'main', type: 'light', name: 'Light' },
            { id: 'temp', type: 'sensor_temp', name: 'Temperature' }
          ]
        },
        {
          id: 'bedroom',
          name: 'Bedroom',
          icon: '🛏️',
          devices: [
            { id: 'main', type: 'switch', name: 'Switch' }
          ]
        }
      ];

      const store = new StateStore(configRooms);
      const all = store.getAll();

      if (all.length !== 3) {
        throw new Error(`Expected 3 devices, got ${all.length}`);
      }

      for (const entry of all) {
        if (entry.online !== false) {
          throw new Error('All devices should start offline');
        }
        if (entry.lastSeen !== 0) {
          throw new Error('lastSeen should be 0 initially');
        }
      }

      // Check device keys
      const keys = all.map(e => `${e.room}/${e.type}/${e.id}`).sort();
      const expectedKeys = ['bedroom/switch/main', 'livingroom/light/main', 'livingroom/sensor_temp/temp'].sort();
      if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) {
        throw new Error(`Keys mismatch: ${JSON.stringify(keys)} vs ${JSON.stringify(expectedKeys)}`);
      }
    },

    'applyDiscovery sets online=true, lastSeen>0, merges discovery': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);

      const entry = store.applyDiscovery('livingroom', 'light', 'main', { stream_url: 'http://cam', version: '1.0', rssi: -50, uptime: 123 });

      if (entry.online !== true) throw new Error('Should be online after discovery');
      if (entry.lastSeen <= 0) throw new Error('lastSeen should be > 0');
      if (entry.discovery.stream_url !== 'http://cam') throw new Error('stream_url not merged');
      if (entry.discovery.version !== '1.0') throw new Error('version not merged');
      if (entry.discovery.rssi !== -50) throw new Error('rssi not merged');
      if (entry.discovery.uptime !== 123) throw new Error('uptime not merged');
    },

    'applyState merges state, sets online=true, lastSeen>0': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);

      const entry = store.applyState('livingroom', 'light', 'main', { on: true, brightness: 80 });

      if (entry.online !== true) throw new Error('Should be online after state');
      if (entry.lastSeen <= 0) throw new Error('lastSeen should be > 0');
      if (entry.state.on !== true) throw new Error('state.on not merged');
      if (entry.state.brightness !== 80) throw new Error('state.brightness not merged');
    },

    'sweepOffline flips devices with stale lastSeen': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);

      // Set one device online with old lastSeen
      store.applyDiscovery('livingroom', 'light', 'main', { version: '1.0' });
      const entry = store.get('livingroom', 'light', 'main');
      entry.lastSeen = 0; // Force stale

      const flipped = store.sweepOffline(1); // 1ms threshold

      if (flipped.length !== 1) throw new Error(`Expected 1 flipped, got ${flipped.length}`);
      if (flipped[0] !== 'livingroom/light/main') throw new Error(`Wrong key flipped: ${flipped[0]}`);

      const updated = store.get('livingroom', 'light', 'main');
      if (updated.online !== false) throw new Error('Should be offline after sweep');
    },

    'getByRoom groups entries by room id': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] },
        { id: 'bedroom', name: 'Bedroom', icon: '🛏️', devices: [{ id: 'main', type: 'switch', name: 'Switch' }] }
      ];
      const store = new StateStore(configRooms);

      const byRoom = store.getByRoom();

      if (!byRoom.livingroom || !byRoom.bedroom) throw new Error('Missing room in getByRoom');
      if (byRoom.livingroom.length !== 1) throw new Error('livingroom should have 1 device');
      if (byRoom.bedroom.length !== 1) throw new Error('bedroom should have 1 device');
      if (byRoom.livingroom[0].type !== 'light') throw new Error('Wrong device in livingroom');
      if (byRoom.bedroom[0].type !== 'switch') throw new Error('Wrong device in bedroom');
    },

    'get returns entry or undefined': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);

      const entry = store.get('livingroom', 'light', 'main');
      if (!entry) throw new Error('Should find existing device');
      if (entry.type !== 'light') throw new Error('Wrong device returned');

      const missing = store.get('livingroom', 'light', 'nonexistent');
      if (missing !== undefined) throw new Error('Should return undefined for missing');
    },

    'onChange callback fires on mutations': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [{ id: 'main', type: 'light', name: 'Light' }] }
      ];
      const store = new StateStore(configRooms);

      let callCount = 0;
      let lastKey = null;
      store.onChange((key) => {
        callCount++;
        lastKey = key;
      });

      store.applyDiscovery('livingroom', 'light', 'main', { version: '1.0' });
      if (callCount !== 1) throw new Error('onChange should fire on discovery');
      if (lastKey !== 'livingroom/light/main') throw new Error('Wrong key in callback');

      store.applyState('livingroom', 'light', 'main', { on: true });
      if (callCount !== 2) throw new Error('onChange should fire on state');
    },

    'entries have correct capabilities from device type': () => {
      const configRooms = [
        { id: 'livingroom', name: 'Living Room', icon: '🛋️', devices: [
          { id: 'main', type: 'light', name: 'Light' },
          { id: 'temp', type: 'sensor_temp', name: 'Temperature' }
        ]}
      ];
      const store = new StateStore(configRooms);

      const light = store.get('livingroom', 'light', 'main');
      if (light.capabilities.supports_brightness !== true) throw new Error('Light missing brightness capability');
      if (light.capabilities.supports_color_temp !== true) throw new Error('Light missing color_temp capability');

      const sensor = store.get('livingroom', 'sensor_temp', 'temp');
      if (Object.keys(sensor.capabilities).length !== 0) throw new Error('Sensor should have no capabilities');
    }
  }
};