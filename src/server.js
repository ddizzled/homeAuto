const { loadConfig, CONFIG_PATH } = require('./config.js');
const { runWizard } = require('./setup.js');

async function main() {
  const config = loadConfig();

  if (!config) {
    console.log('No configuration found. Starting first-time setup...\n');
    await runWizard();
    return;
  }

  console.log('Configuration loaded.');
  console.log('Server placeholder — full implementation coming in Task 9.');
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});