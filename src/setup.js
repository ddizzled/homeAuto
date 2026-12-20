const prompts = require('prompts');
const { loadConfig, saveConfig, validateConfig, buildConfig, CONFIG_PATH } = require('./config.js');

const DEVICE_TYPES = [
  { value: 'light', title: 'Light', description: 'On/off + brightness + color temp' },
  { value: 'switch', title: 'Switch', description: 'Simple on/off relay' },
  { value: 'sensor_temp', title: 'Temperature Sensor', description: 'Reports °C/°F' },
  { value: 'sensor_humidity', title: 'Humidity Sensor', description: 'Reports %' },
  { value: 'sensor_motion', title: 'Motion Sensor', description: 'Reports motion/clear' },
  { value: 'camera', title: 'Camera (ESP32-CAM)', description: 'MJPEG stream' },
  { value: 'cover', title: 'Cover/Blind', description: 'Position 0-100%' },
  { value: 'fan', title: 'Fan', description: 'On/off + speed' }
];

// Weather questions are exported so tests can drive the real prompt elements.
// Note: the number prompts need float:true — prompts' NumberPrompt silently
// drops '.' and parseInts without it (decimal lat/lon would become integers).
const WEATHER_QUESTIONS = [
  { type: 'password', name: 'api_key', message: 'OpenWeatherMap API Key (leave empty to skip)', initial: '' },
  { type: 'number', name: 'latitude', message: 'Latitude', initial: 0, float: true, round: 6 },
  { type: 'number', name: 'longitude', message: 'Longitude', initial: 0, float: true, round: 6 },
  { type: 'select', name: 'units', message: 'Units', choices: [{ title: 'Metric (°C)', value: 'metric' }, { title: 'Imperial (°F)', value: 'imperial' }], initial: 0 }
];

async function runWizard() {
  console.log('\n🏠 Home Automation Dashboard — First-Time Setup\n');

  // MQTT
  console.log('MQTT Broker:');
  const mqttAnswers = await prompts([
    { type: 'text', name: 'host', message: 'Host', initial: 'localhost' },
    { type: 'number', name: 'port', message: 'Port', initial: 1883, min: 1, max: 65535 },
    { type: 'text', name: 'username', message: 'Username (optional)', initial: '' },
    { type: 'password', name: 'password', message: 'Password (optional)', initial: '' }
  ], { onCancel: () => process.exit(1) });

  // Weather
  console.log('\nWeather (optional — for fallback when no local sensors):');
  const weatherAnswers = await prompts(WEATHER_QUESTIONS, { onCancel: () => process.exit(1) });

  // Rooms
  console.log('\nRooms:');
  const roomCountAnswer = await prompts({
    type: 'number',
    name: 'count',
    message: 'How many rooms?',
    initial: 7,
    min: 1,
    max: 20
  }, { onCancel: () => process.exit(1) });

  const rooms = [];
  for (let i = 1; i <= roomCountAnswer.count; i++) {
    console.log(`\n  Room ${i}:`);
    const roomAnswers = await prompts([
      { type: 'text', name: 'name', message: 'Name', initial: `Room ${i}` },
      { type: 'text', name: 'icon', message: 'Icon (emoji)', initial: '🏠' },
      {
        type: 'multiselect',
        name: 'deviceTypes',
        message: 'Devices in this room (space to select, enter to confirm)',
        choices: DEVICE_TYPES,
        hint: 'Select all that apply',
        initial: [0, 2, 3] // light, sensor_temp, sensor_humidity by default
      }
    ], { onCancel: () => process.exit(1) });

    rooms.push({
      id: roomAnswers.name.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, ''),
      name: roomAnswers.name,
      icon: roomAnswers.icon,
      deviceTypes: roomAnswers.deviceTypes
    });
  }

  const answers = {
    mqtt: mqttAnswers,
    weather: weatherAnswers,
    rooms
  };

  const cfg = buildConfig(answers);
  const validation = validateConfig(cfg);

  if (!validation.ok) {
    console.error('\n❌ Configuration validation failed:');
    validation.errors.forEach(e => console.error('  -', e));
    process.exit(1);
  }

  saveConfig(cfg);
  console.log('\n✅ Configuration saved to config.yaml');
  console.log('🚀 Run "npm start" to start the server.\n');
}

module.exports = { runWizard, WEATHER_QUESTIONS };