const { CAPABILITIES, isKnownType } = require('./devices.js');

class StateStore {
  constructor(configRooms) {
    this.devices = new Map();
    this.changeCallbacks = [];

    // Seed from config rooms
    for (const room of configRooms) {
      for (const device of room.devices || []) {
        const key = `${room.id}/${device.type}/${device.id}`;
        const caps = CAPABILITIES[device.type] || {};
        this.devices.set(key, {
          room: room.id,
          type: device.type,
          id: device.id,
          name: device.name,
          capabilities: { ...caps },
          config: { ...device },
          online: false,
          state: {},
          discovery: {},
          lastSeen: 0,
          meta: { version: '', rssi: 0 }
        });
      }
    }
  }

  _makeKey(room, type, id) {
    return `${room}/${type}/${id}`;
  }

  _fireChange(key) {
    for (const cb of this.changeCallbacks) {
      cb(key);
    }
  }

  applyDiscovery(room, type, id, disc) {
    const key = this._makeKey(room, type, id);
    const entry = this.devices.get(key);
    if (!entry) {
      return undefined;
    }

    entry.discovery = { ...entry.discovery, ...disc };
    entry.online = true;
    entry.lastSeen = Date.now();

    this._fireChange(key);
    return entry;
  }

  applyState(room, type, id, state) {
    const key = this._makeKey(room, type, id);
    const entry = this.devices.get(key);
    if (!entry) {
      return undefined;
    }

    entry.state = { ...entry.state, ...state };
    entry.online = true;
    entry.lastSeen = Date.now();

    this._fireChange(key);
    return entry;
  }

  get(room, type, id) {
    const key = this._makeKey(room, type, id);
    return this.devices.get(key);
  }

  getAll() {
    return Array.from(this.devices.values());
  }

  getByRoom() {
    const result = {};
    for (const entry of this.devices.values()) {
      if (!result[entry.room]) {
        result[entry.room] = [];
      }
      result[entry.room].push(entry);
    }
    return result;
  }

  sweepOffline(maxAge = 90000) {
    const now = Date.now();
    const flipped = [];

    for (const [key, entry] of this.devices.entries()) {
      if (entry.online === true && (now - entry.lastSeen) > maxAge) {
        entry.online = false;
        flipped.push(key);
        this._fireChange(key);
      }
    }

    return flipped;
  }

  onChange(cb) {
    this.changeCallbacks.push(cb);
  }
}

module.exports = { StateStore };