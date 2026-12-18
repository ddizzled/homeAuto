// PM2 process config for the dashboard server.
// Start with:  pm2 start ecosystem.config.js
// Logs:        pm2 logs homeauto
// Restart:     pm2 restart homeauto
// Stop:        pm2 stop homeauto
module.exports = {
  apps: [{
    name: 'homeauto',
    script: 'src/server.js',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '200M',   // OOM guard: if heap ever balloons (see
                                  // mqtt reconnection fix), PM2 restarts
                                  // instead of the OS killing the process
    env: {
      NODE_ENV: 'production',
      PORT: 3000,
    },
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
  }],
};
