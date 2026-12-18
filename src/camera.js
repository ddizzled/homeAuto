/**
 * Camera MJPEG proxy.
 *
 * GET /api/camera/:room/:deviceId
 * Looks up the camera device in the StateStore; if the device exists and
 * discovery.stream_url is set, pipes the upstream MJPEG stream to the client.
 * Otherwise responds 502 JSON. Aborts the upstream fetch when the client
 * disconnects.
 */

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('./state.js').StateStore} store
 */
async function cameraProxy(req, res, store) {
  // Express provides req.params; raw http.IncomingMessage does not.
  // Parse from req.url (/api/camera/:room/:deviceId) when params missing.
  let room, deviceId;
  if (req.params && req.params.room && req.params.deviceId) {
    room = req.params.room;
    deviceId = req.params.deviceId;
  } else {
    const m = req.url?.match(/\/api\/camera\/([^/]+)\/([^/]+)/);
    if (!m) {
      res.status(400).json({ error: 'Invalid camera path' });
      return;
    }
    room = m[1];
    deviceId = m[2];
  }
  const type = 'camera';

  const entry = store.get(room, type, deviceId);
  const streamUrl = entry && entry.discovery && entry.discovery.stream_url;

  if (!streamUrl) {
    writeJson(res, 502, { error: 'Camera stream URL not configured' });
    return;
  }

  let upstream;
  try {
    upstream = await fetch(streamUrl, {
      signal: AbortSignal.timeout(10000),
      headers: { Accept: 'multipart/x-mixed-replace' }
    });
  } catch (err) {
    writeJson(res, 502,{ error: 'Camera stream unavailable' });
    return;
  }

  if (!upstream.ok || !upstream.body) {
    writeJson(res, 502,{ error: 'Camera stream unavailable' });
    return;
  }

  const contentType = upstream.headers.get('content-type') ||
    'multipart/x-mixed-replace; boundary=frame';
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');

  let clientGone = false;
  const abortController = new AbortController();

  // Abort the upstream fetch if the client disconnects
  req.on('close', () => {
    clientGone = true;
    abortController.abort();
  });

  const reader = upstream.body.getReader();
  try {
    for (;;) {
      if (clientGone) break;
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) {
        await new Promise((resolve) => res.once('drain', resolve));
      }
    }
  } catch (err) {
    // Upstream error mid-stream (network drop, abort): nothing to send —
    // headers are already written, so just end the response.
  } finally {
    try { reader.releaseLock(); } catch (e) { /* already released */ }
    try { upstream.body.cancel(); } catch (e) { /* stream already closed */ }
    res.end();
  }
}

function writeJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(obj));
}

module.exports = { cameraProxy };
