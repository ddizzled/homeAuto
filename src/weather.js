let cache = null;
let cacheExpires = 0;
const CACHE_TTL = 600000; // 10 minutes

async function getWeather(configWeather) {
  const { api_key, latitude, longitude, units } = configWeather;

  if (!api_key) {
    return null;
  }

  const now = Date.now();
  if (cache && now < cacheExpires) {
    return cache;
  }

  const url = `https://api.openweathermap.org/data/2.5/weather?lat=${latitude}&lon=${longitude}&units=${units}&appid=${api_key}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      cache = null;
      cacheExpires = 0;
      return null;
    }

    const data = await response.json();
    if (!data || !data.main || typeof data.main.temp !== 'number' || typeof data.main.humidity !== 'number') {
      cache = null;
      cacheExpires = 0;
      return null;
    }

    cache = {
      temperature: data.main.temp,
      humidity: data.main.humidity
    };
    cacheExpires = now + CACHE_TTL;
    return cache;
  } catch (e) {
    cache = null;
    cacheExpires = 0;
    return null;
  }
}

module.exports = { getWeather };