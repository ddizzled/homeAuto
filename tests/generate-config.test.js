const { it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');

const generatorPath = path.join(__dirname, '..', 'firmware', 'scripts', 'generate_config.js');

it('uses the Raspberry Pi mDNS name for generated ESP32 broker settings', (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'homeauto-firmware-config-'));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const configPath = path.join(tempDir, 'config.yaml');
  const outputPath = path.join(tempDir, 'dashboard_config.h');
  const config = {
    wifi: { ssid: 'build-network', password: 'build-password' },
    mqtt: { port: 1883, username: '', password: '' },
    rooms: []
  };

  config.mqtt.host = 'localhost';
  fs.writeFileSync(configPath, yaml.dump(config));
  const result = spawnSync(process.execPath, [generatorPath, configPath, outputPath], {
    encoding: 'utf8'
  });
  assert.strictEqual(result.status, 0, result.stderr);
  assert.match(fs.readFileSync(outputPath, 'utf8'), /#define MQTT_HOST "raspberrypi\.local"/);
});
