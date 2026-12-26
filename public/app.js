/* Home Automation Dashboard - Client-side logic
 * Socket.IO listeners, room/card rendering, command emission.
 */
/* global io */

(function () {
  'use strict';

  const socket = io();

  // ---------- Module state ----------
  let config = null;          // sanitized config from server
  let devices = [];           // flat array of device entries from state:full
  const deviceByKey = new Map(); // key -> entry (state:delta patching)
  const roomEls = new Map();  // room.id -> <section class="room">
  const cardEls = new Map();  // deviceKey -> card element

  // ---------- Helpers ----------
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function deviceKeyOf(d) {
    return `${d.room}/${d.type}/${d.id}`;
  }

  function fmtVal(v) {
    if (v == null || v === '') return '--';
    if (typeof v === 'number') return (Math.round(v * 10) / 10).toString();
    return String(v);
  }

  function fmtClock(d) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  // ---------- Clock ----------
  const clockEl = document.getElementById('clock');
  function tick() { clockEl.textContent = fmtClock(new Date()); }
  tick();
  setInterval(tick, 10000);

  // ---------- Weather widget ----------
  const weatherTextEl = document.getElementById('weather-text');
  const weatherIconEl = document.querySelector('.header__weather-icon');

  const WEATHER_ICONS = {
    Clear: '☀️', Clouds: '☁️', Rain: '🌧️', Drizzle: '🌦️',
    Thunderstorm: '⛈️', Snow: '❄️', Mist: '🌫️', Smoke: '🌫️',
    Haze: '🌫️', Dust: '🌫️', Fog: '🌫️', Sand: '🌫️',
    Ash: '🌫️', Squall: '🌪️', Tornado: '🌪️'
  };

  function renderWeather(w) {
    if (!w || (w.temperature == null && w.temp == null)) {
      weatherTextEl.textContent = 'Weather unavailable';
      weatherIconEl.textContent = '🚫';
      return;
    }
    const temp = w.temperature != null ? w.temperature : w.temp;
    const units = w.units || (config && config.weather && config.weather.units) || 'metric';
    const unitChar = units === 'imperial' ? 'F' : 'C';
    const humidity = w.humidity != null ? ` · ${Math.round(w.humidity)}%` : '';
    weatherIconEl.textContent = '🌡️';
    weatherTextEl.textContent = `${Math.round(temp)}°${unitChar}${humidity}`;
  }

  // ---------- Rooms rendering ----------
  const roomsEl = document.getElementById('rooms');

  function getRoomEl(roomId) {
    let el = roomEls.get(roomId);
    if (!el) {
      el = document.createElement('section');
      el.className = 'room';
      el.dataset.room = roomId;
      roomsEl.appendChild(el);
      roomEls.set(roomId, el);
    }
    return el;
  }

  function renderRoomHeader(roomEl, room) {
    let header = roomEl.querySelector('.room__header');
    if (!header) {
      header = document.createElement('div');
      header.className = 'room__header';
      roomEl.insertBefore(header, roomEl.firstChild);
    }
    const icon = room.icon || '🏠';
    const name = room.name || room.id;
    if (header.dataset.rendered !== `${icon}|${name}`) {
      header.innerHTML =
        `<h2 class="room__name"><span class="room__icon">${esc(icon)}</span>${esc(name)}</h2>`;
      header.dataset.rendered = `${icon}|${name}`;
    }
  }

  function getCardsEl(roomEl) {
    let cards = roomEl.querySelector('.room__cards');
    if (!cards) {
      cards = document.createElement('div');
      cards.className = 'room__cards';
      roomEl.appendChild(cards);
    }
    return cards;
  }

  // ---------- Card builders ----------
  function baseCardShell(d) {
    const card = document.createElement('article');
    card.className = `card card--${d.type}`;
    card.dataset.key = deviceKeyOf(d);
    card.innerHTML =
      `<div class="card__header">
         <span class="card__name">${esc(d.name || d.id)}</span>
         <span class="card__status">
           <span class="card__status-dot"></span>
           <span class="card__status-text"></span>
         </span>
       </div>
       <div class="card__body"></div>`;
    return card;
  }

  function updateStatusBadge(card, entry) {
    const dot = card.querySelector('.card__status-dot');
    const txt = card.querySelector('.card__status-text');
    if (!dot || !txt) return;
    dot.classList.toggle('card__status-dot--online', !!entry.online);
    txt.textContent = entry.online ? 'Online' : 'Offline';
  }

  function buildLightCard(d, entry) {
    const card = baseCardShell(d);
    const controls = document.createElement('div');
    controls.className = 'card__controls';

    const row = document.createElement('div');
    row.className = 'card__toggle';
    row.innerHTML =
      `<span class="card__toggle-label">Power</span>
       <label class="switch">
         <input type="checkbox" data-cmd="on">
         <span class="switch__slider"></span>
       </label>`;
    const toggle = row.querySelector('input');
    toggle.checked = !!(entry.state && entry.state.on);
    toggle.addEventListener('change', () => {
      sendCmd(d, { on: toggle.checked });
    });
    controls.appendChild(row);

    if (d.capabilities && d.capabilities.supports_brightness) {
      const wrap = document.createElement('div');
      wrap.className = 'slider-wrap';
      wrap.innerHTML =
        `<label for="bright-${esc(deviceKeyOf(d))}">Brightness</label>
         <input type="range" class="slider" min="0" max="100" data-cmd="brightness"
                 id="bright-${esc(deviceKeyOf(d))}">`;
      const slider = wrap.querySelector('input');
      const b = entry.state && entry.state.brightness;
      slider.value = b != null ? b : 0;
      slider.addEventListener('change', () => sendCmd(d, { brightness: Number(slider.value) }));
      controls.appendChild(wrap);
    }

    if (d.capabilities && d.capabilities.supports_color_temp) {
      const wrap = document.createElement('div');
      wrap.className = 'slider-wrap';
      wrap.innerHTML =
        `<label for="ct-${esc(deviceKeyOf(d))}">Color temp</label>
         <input type="range" class="slider" min="153" max="500" data-cmd="color_temp"
                 id="ct-${esc(deviceKeyOf(d))}">`;
      const slider = wrap.querySelector('input');
      const ct = entry.state && entry.state.color_temp;
      slider.value = ct != null ? ct : 350;
      slider.addEventListener('change', () => sendCmd(d, { color_temp: Number(slider.value) }));
      controls.appendChild(wrap);
    }

    card.querySelector('.card__body').appendChild(controls);
    return card;
  }

  function buildSwitchCard(d, entry) {
    const card = baseCardShell(d);
    const controls = document.createElement('div');
    controls.className = 'card__controls card__controls--switch';
    controls.innerHTML =
      `<span class="card__toggle-label">Power</span>
       <label class="switch">
         <input type="checkbox" data-cmd="on">
         <span class="switch__slider"></span>
       </label>`;
    const toggle = controls.querySelector('input');
    toggle.checked = !!(entry.state && entry.state.on);
    toggle.addEventListener('change', () => sendCmd(d, { on: toggle.checked }));
    card.querySelector('.card__body').appendChild(controls);
    return card;
  }

  function buildSensorCard(d, entry, unit) {
    const card = baseCardShell(d);
    const body = card.querySelector('.card__body');
    const icon = d.type === 'sensor_temp' ? '🌡️' : '💧';
    const stateKey = d.type === 'sensor_temp' ? 'temperature' : 'humidity';
    const val = entry.state && (entry.state[stateKey] != null ? entry.state[stateKey] : entry.state.value);
    body.innerHTML =
      `<div class="card__icon">${icon}</div>
       <div class="card__value">${esc(fmtVal(val))}<span class="card__unit"> ${unit}</span></div>`;
    return card;
  }

  function buildMotionCard(d, entry) {
    const card = baseCardShell(d);
    const active = !!(entry.state && (entry.state.motion === true || entry.state.value === true));
    card.querySelector('.card__body').innerHTML =
      `<div class="card__icon">🚶</div>
       <div class="card__state ${active ? 'card__state--active' : 'card__state--inactive'}">
         ${active ? 'Motion' : 'Clear'}
       </div>`;
    return card;
  }

  function buildCameraCard(d, entry) {
    const card = baseCardShell(d);
    const body = card.querySelector('.card__body');
    const url = `/api/camera/${encodeURIComponent(d.room)}/${encodeURIComponent(d.id)}`;
    body.innerHTML =
      `<div class="camera__wrapper">
         <img class="camera__img" src="${esc(url)}" alt="${esc(d.name || d.id)} stream">
         <div class="camera__overlay camera__overlay--offline">OFFLINE</div>
         <button class="camera__fullscreen-btn" aria-label="Fullscreen">⛶</button>
       </div>`;

    const img = body.querySelector('.camera__img');
    const overlay = body.querySelector('.camera__overlay');

    img.addEventListener('load', () => {
      overlay.className = 'camera__overlay camera__overlay--live';
      overlay.textContent = 'LIVE';
    });
    img.addEventListener('error', () => {
      overlay.className = 'camera__overlay camera__overlay--offline';
      overlay.textContent = 'OFFLINE';
    });

    const openModal = () => {
      const modal = document.getElementById('camera-modal');
      const modalImg = document.getElementById('camera-modal-img');
      modalImg.src = url;
      modal.classList.add('modal--open');
    };
    body.querySelector('.camera__fullscreen-btn').addEventListener('click', openModal);
    body.querySelector('.camera__wrapper').addEventListener('dblclick', openModal);

    return card;
  }

  function buildCoverCard(d, entry) {
    const card = baseCardShell(d);
    const controls = document.createElement('div');
    controls.className = 'slider-wrap';
    controls.innerHTML =
      `<label for="pos-${esc(deviceKeyOf(d))}">Position</label>
       <input type="range" class="slider" min="0" max="100" data-cmd="position"
               id="pos-${esc(deviceKeyOf(d))}">`;
    const slider = controls.querySelector('input');
    const p = entry.state && entry.state.position;
    slider.value = p != null ? p : 0;
    slider.addEventListener('change', () => sendCmd(d, { position: Number(slider.value) }));
    card.querySelector('.card__body').appendChild(controls);
    return card;
  }

  function buildFanCard(d, entry) {
    const card = baseCardShell(d);
    const controls = document.createElement('div');
    controls.className = 'card__controls';

    const row = document.createElement('div');
    row.className = 'card__toggle';
    row.innerHTML =
      `<span class="card__toggle-label">Power</span>
       <label class="switch">
         <input type="checkbox" data-cmd="on">
         <span class="switch__slider"></span>
       </label>`;
    const toggle = row.querySelector('input');
    toggle.checked = !!(entry.state && entry.state.on);
    toggle.addEventListener('change', () => sendCmd(d, { on: toggle.checked }));
    controls.appendChild(row);

    if (d.capabilities && d.capabilities.supports_speed) {
      const wrap = document.createElement('div');
      wrap.className = 'slider-wrap';
      wrap.innerHTML =
        `<label for="spd-${esc(deviceKeyOf(d))}">Speed</label>
         <input type="range" class="slider" min="1" max="3" data-cmd="speed"
                 id="spd-${esc(deviceKeyOf(d))}">`;
      const slider = wrap.querySelector('input');
      const s = entry.state && entry.state.speed;
      slider.value = s != null ? s : 1;
      slider.addEventListener('change', () => sendCmd(d, { speed: Number(slider.value) }));
      controls.appendChild(wrap);
    }

    card.querySelector('.card__body').appendChild(controls);
    return card;
  }

  const CARD_BUILDERS = {
    light: buildLightCard,
    switch: buildSwitchCard,
    sensor_temp: (d, e) => buildSensorCard(d, e, '°C'),
    sensor_humidity: (d, e) => buildSensorCard(d, e, '%'),
    sensor_motion: buildMotionCard,
    camera: buildCameraCard,
    cover: buildCoverCard,
    fan: buildFanCard
  };

  function buildGenericCard(d) {
    const card = baseCardShell(d);
    card.querySelector('.card__body').innerHTML =
      `<div class="card__state card__state--inactive">Unknown device type</div>`;
    return card;
  }

  function buildCard(d) {
    const builder = CARD_BUILDERS[d.type];
    const card = builder ? builder(d, d) : buildGenericCard(d);
    updateStatusBadge(card, d);
    return card;
  }

  // ---------- Full render & patch ----------
  function renderAll() {
    if (!config || !devices) return;

    const byRoom = new Map();
    for (const d of devices) {
      if (!byRoom.has(d.room)) byRoom.set(d.room, []);
      byRoom.get(d.room).push(d);
    }

    // Ensure rooms exist for every configured room (even empty ones)
    for (const room of (config.rooms || [])) {
      getRoomEl(room.id);
    }
    for (const [roomId] of byRoom) {
      getRoomEl(roomId);
    }

    // Populate cards
    for (const [roomId, devs] of byRoom) {
      const roomCfg = (config.rooms || []).find(r => r.id === roomId) || {};
      const roomEl = getRoomEl(roomId);
      renderRoomHeader(roomEl, { id: roomId, icon: roomCfg.icon, name: roomCfg.name || devs[0].room });
      const cardsEl = getCardsEl(roomEl);
      cardsEl.innerHTML = '';

      for (const d of devs) {
        const card = buildCard(d);
        cardEls.set(deviceKeyOf(d), card);
        cardsEl.appendChild(card);
      }
    }

    // Mark configured-but-empty rooms
    for (const room of (config.rooms || [])) {
      const roomEl = roomEls.get(room.id);
      if (roomEl) {
        roomEl.classList.toggle('room--empty', !byRoom.has(room.id) || byRoom.get(room.id).length === 0);
      }
    }
  }

  function patchCard(key, entry) {
    const card = cardEls.get(key);
    if (!card) {
      // Device not rendered yet (e.g. first delta before full render) — re-render all
      renderAll();
      return;
    }

    // Update badge
    updateStatusBadge(card, entry);

    // Update value/state bits per type
    const body = card.querySelector('.card__body');
    const st = entry.state || {};

    switch (entry.type) {
      case 'light':
      case 'switch':
      case 'fan': {
        const toggle = body.querySelector('input[data-cmd="on"]');
        if (toggle) toggle.checked = !!st.on;
        const bSlider = body.querySelector('input[data-cmd="brightness"]');
        if (bSlider && st.brightness != null) bSlider.value = st.brightness;
        const ctSlider = body.querySelector('input[data-cmd="color_temp"]');
        if (ctSlider && st.color_temp != null) ctSlider.value = st.color_temp;
        const sSlider = body.querySelector('input[data-cmd="speed"]');
        if (sSlider && st.speed != null) sSlider.value = st.speed;
        break;
      }
      case 'cover': {
        const pos = body.querySelector('input[data-cmd="position"]');
        if (pos && st.position != null) pos.value = st.position;
        break;
      }
      case 'sensor_temp':
      case 'sensor_humidity': {
        const valEl = body.querySelector('.card__value');
        if (valEl) {
          const unitEl = valEl.querySelector('.card__unit');
          const unit = unitEl ? unitEl.textContent : '';
          const stateKey = entry.type === 'sensor_temp' ? 'temperature' : 'humidity';
          valEl.innerHTML = `${esc(fmtVal(st[stateKey] != null ? st[stateKey] : st.value))}<span class="card__unit">${esc(unit)}</span>`;
        }
        break;
      }
      case 'sensor_motion': {
        const stateEl = body.querySelector('.card__state');
        const active = st.motion === true || st.value === true;
        if (stateEl) {
          stateEl.textContent = active ? 'Motion' : 'Clear';
          stateEl.className = `card__state ${active ? 'card__state--active' : 'card__state--inactive'}`;
        }
        break;
      }
      // camera: stream updates handled by <img> itself; nothing to patch
    }
  }

  // ---------- Commands ----------
  function sendCmd(d, cmd) {
    socket.emit('cmd', { room: d.room, type: d.type, id: d.id, cmd }, (res) => {
      if (!res || !res.success) {
        console.warn('cmd rejected', d, cmd, res);
      }
    });
  }

  // ---------- Socket.IO wiring ----------
  socket.on('connect', () => {
    // On reconnect the server re-emits state:full
  });

  socket.on('state:full', (all) => {
    devices = Array.isArray(all) ? all : [];
    deviceByKey.clear();
    for (const d of devices) deviceByKey.set(deviceKeyOf(d), d);
    renderAll();
  });

  socket.on('state:delta', ({ key, entry }) => {
    if (!entry) return;
    deviceByKey.set(key, entry);
    patchCard(key, entry);
  });

  socket.on('config', (cfg) => {
    config = cfg;
    renderAll();
    // Re-fetch weather now that units from config are known
    fetch('/api/weather')
      .then(r => (r.ok ? r.json() : null))
      .then(renderWeather)
      .catch(() => {});
  });

  socket.on('weather', (w) => {
    renderWeather(w);
  });

  // Also fetch weather via REST once at boot (in case no interval fired yet)
  fetch('/api/weather')
    .then(r => (r.ok ? r.json() : null))
    .then(renderWeather)
    .catch(() => {});

  // ---------- Camera modal ----------
  const modal = document.getElementById('camera-modal');
  const modalClose = document.getElementById('camera-modal-close');
  const modalImg = document.getElementById('camera-modal-img');

  function closeModal() {
    modal.classList.remove('modal--open');
    modalImg.src = '';
  }

  modalClose.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
})();