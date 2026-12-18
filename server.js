const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

io.on('connection', (socket) => {
  console.log('Dashboard connected');

  // Example: Listen for a button click from your website
  socket.on('toggle-light', (state) => {
    console.log('Light toggled to:', state);
    // Trigger your GPIO pin or smart device API here
  });
});

// Example: Push fake sensor data to the webpage every 3 seconds
setInterval(() => {
  const temp = (68 + Math.random() * 4).toFixed(1);
  io.emit('sensor-update', { temperature: temp });
}, 3000);

server.listen(3000, () => {
  console.log('Home dashboard running on port 3000');
});