const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { cameraProxy } = require('../src/camera.js');
const { StateStore } = require('../src/state.js');

// Minimal in-memory store factory with a camera device seeded from config shape
function makeStore({ withCamera = true, streamUrl = 'http://localhost:PORT/stream' } = {}) {
  const rooms = [
    {
      id: 'livingroom',
      name: 'Living Room',
      icon: '🛋️',
      devices: withCamera ? [{ id: 'cam1', type: 'camera', name: 'Camera' }] : []
    }
  ];
  const store = new StateStore(rooms);
  if (withCamera) {
    store.applyDiscovery('livingroom', 'camera', 'cam1', {
      stream_url: streamUrl.replace('PORT', String(upstreamPort))
    });
  }
  return store;
}

// Mock upstream MJPEG server
let upstreamServer = null;
let upstreamPort = 0;
let upstreamRequests = 0;
let upstreamAborted = false;

function startUpstream(handler) {
  return new Promise((resolve) => {
    upstreamServer = http.createServer((req, res) => {
      upstreamRequests++;
      handler(req, res);
    });
    upstreamServer.listen(0, '127.0.0.1', () => {
      upstreamPort = upstreamServer.address().port;
      resolve();
    });
  });
}

function stopUpstream() {
  return new Promise((resolve) => {
    if (!upstreamServer) return resolve();
    upstreamServer.close(() => resolve());
    upstreamServer = null;
    upstreamPort = 0;
    upstreamRequests = 0;
  });
}

// Fetch-like request helper against a raw handler (simulates express req/res enough for the proxy)
function requestViaServer(handler, path) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handler);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      const req = http.get({ host: '127.0.0.1', port, path }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          srv.close(() => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
      });
      req.on('error', (e) => {
        srv.close(() => reject(e));
      });
    });
  });
}

describe('camera mjpeg proxy', () => {
  beforeEach(async () => {
    upstreamRequests = 0;
    upstreamAborted = false;
  });

  afterEach(async () => {
    await stopUpstream();
  });

  it('returns 502 JSON when device is missing from the store', async () => {
    const store = makeStore({ withCamera: false });
    const { status, headers, body } = await requestViaServer(
      (req, res) => cameraProxy(req, res, store),
      '/api/camera/livingroom/cam1'
    );
    assert.strictEqual(status, 502);
    assert.match(headers['content-type'], /application\/json/);
    const parsed = JSON.parse(body.toString());
    assert.ok(parsed.error, 'should have error field');
  });

  it('returns 502 JSON when discovery.stream_url is empty', async () => {
    const store = makeStore();
    store.applyDiscovery('livingroom', 'camera', 'cam1', { resolution: 'UXGA' }); // no stream_url
    const { status, headers, body } = await requestViaServer(
      (req, res) => cameraProxy(req, res, store),
      '/api/camera/livingroom/cam1'
    );
    assert.strictEqual(status, 502);
    assert.match(headers['content-type'], /application\/json/);
    const parsed = JSON.parse(body.toString());
    assert.ok(parsed.error, 'should have error field');
  });

  it('pipes upstream MJPEG stream and forwards Content-Type', async () => {
    await startUpstream((req, res) => {
      res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frameboundary' });
      res.write('--frameboundary\r\n');
      setTimeout(() => {
        if (!res.writableEnded) {
          res.write('Content-Type: image/jpeg\r\n\r\nJPEGDATA\r\n--frameboundary\r\n');
          res.end();
        }
      }, 30);
    });

    const store = makeStore();
    const { status, headers, body } = await requestViaServer(
      (req, res) => cameraProxy(req, res, store),
      '/api/camera/livingroom/cam1'
    );
    assert.strictEqual(status, 200);
    assert.match(headers['content-type'], /multipart\/x-mixed-replace/);
    assert.match(headers['content-type'], /frameboundary/);
    assert.ok(body.toString().includes('JPEGDATA'), 'should contain upstream frame data');
    assert.strictEqual(upstreamRequests, 1);
  });

  it('returns 502 JSON when upstream is unreachable', async () => {
    const store = makeStore({ streamUrl: 'http://127.0.0.1:1/stream' }); // port 1: nothing listens
    const { status, headers, body } = await requestViaServer(
      (req, res) => cameraProxy(req, res, store),
      '/api/camera/livingroom/cam1'
    );
    assert.strictEqual(status, 502);
    assert.match(headers['content-type'], /application\/json/);
    const parsed = JSON.parse(body.toString());
    assert.ok(parsed.error, 'should have error field');
  });

  it('aborts upstream request when client closes connection', async () => {
    await startUpstream((req, res) => {
      upstreamAborted = false;
      req.on('close', () => { upstreamAborted = true; });
      res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=b' });
      // never end — stream stays open until client disconnects
    });

    const store = makeStore();

    await new Promise((resolve) => {
      const srv = http.createServer((req, res) => cameraProxy(req, res, store));
      srv.listen(0, '127.0.0.1', () => {
        const port = srv.address().port;
        const req = http.get({ host: '127.0.0.1', port, path: '/api/camera/livingroom/cam1' }, (res) => {
          // Read a bit, then destroy the client connection
          res.once('data', () => {
            req.destroy();
            srv.close(() => resolve());
          });
        });
      });
    });

    // Give the abort signal a moment to propagate to upstream
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(upstreamAborted, 'upstream request should have been closed after client disconnect');
  });
});
