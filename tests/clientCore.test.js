const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiClient, createMemoryCache, axiosEngine } = require('../dist');

test('401 single-flight refresh works across concurrent requests even without tokenStorage', async () => {
  let refreshCalls = 0;
  const seenAuth = [];
  const client = createApiClient({
    baseUrl: 'https://api.test',
    dedupe: false,
    refreshToken: async () => {
      refreshCalls += 1;
      await new Promise(r => setTimeout(r, 15));
      return 'fresh_token';
    },
    engine: {
      request: async config => {
        seenAuth.push(config.headers.Authorization || null);
        if (config.headers.Authorization !== 'Bearer fresh_token') {
          return { data: { error: 'expired' }, status: 401, headers: {}, raw: null };
        }
        return { data: { ok: true }, status: 200, headers: {}, raw: null };
      },
    },
  });

  const results = await Promise.all([client.get('/a'), client.get('/b'), client.get('/c')]);
  assert.equal(refreshCalls, 1);
  assert.ok(results.every(r => r.error === null && r.data.ok === true));
  assert.equal(seenAuth.filter(h => h === 'Bearer fresh_token').length, 3);
});

test('onTokenRefreshFailed and onUnauthorized are called when refreshToken returns null', async () => {
  let refreshFailed = 0;
  let unauthorized = 0;
  const client = createApiClient({
    baseUrl: 'https://api.test',
    refreshToken: async () => null,
    onTokenRefreshFailed: () => { refreshFailed += 1; },
    onUnauthorized: () => { unauthorized += 1; },
    engine: {
      request: async () => ({ data: { message: 'nope' }, status: 401, headers: {}, raw: null }),
    },
  });

  const res = await client.get('/secret');
  assert.equal(res.status, 401);
  assert.equal(res.error.isUnauthorized, true);
  assert.equal(refreshFailed, 1);
  assert.equal(unauthorized, 1);
});

test('schema validation runs only on 2xx responses and supports Standard Schema v1', async () => {
  const schema = {
    '~standard': {
      version: 1,
      vendor: 'test',
      async validate(val) {
        if (val && typeof val.id === 'number') return { value: { ...val, checked: true } };
        return { issues: [{ message: 'id must be a number' }] };
      },
    },
  };

  const client = createApiClient({
    baseUrl: 'https://api.test',
    engine: {
      request: async config => {
        if (config.url.endsWith('/missing')) {
          return { data: { error: 'Not found' }, status: 404, headers: {}, raw: null };
        }
        return { data: { id: 7 }, status: 200, headers: {}, raw: null };
      },
    },
  });

  const notFound = await client.get('/missing', { schema });
  assert.equal(notFound.status, 404);
  assert.equal(notFound.error.status, 404);
  assert.equal(notFound.error.message, 'Request failed with status 404');

  const ok = await client.get('/user', { schema });
  assert.equal(ok.error, null);
  assert.deepEqual(ok.data, { id: 7, checked: true });
});

test('aborting during a 429 retry wait cancels immediately without waiting full Retry-After', async () => {
  let calls = 0;
  const client = createApiClient({
    baseUrl: 'https://api.test',
    retry: 2,
    engine: {
      request: async () => {
        calls += 1;
        return { data: { error: 'rate limited' }, status: 429, headers: { 'retry-after': '60' }, raw: null };
      },
    },
  });

  const controller = new AbortController();
  const started = Date.now();
  const promise = client.get('/limited', { signal: controller.signal });
  setTimeout(() => controller.abort(), 15);
  const res = await promise;
  const elapsed = Date.now() - started;

  assert.equal(calls, 1);
  assert.equal(res.error.message, 'Request cancelled');
  assert.ok(elapsed < 500, `Expected immediate abort, got ${elapsed}ms`);
});

test('createMemoryCache enforces bounded LRU eviction and TTL expiration', async () => {
  const cache = createMemoryCache(2);
  cache.set('k1', 'v1', 10000);
  cache.set('k2', 'v2', 10000);
  // Touch k1 so k2 becomes least recently used
  assert.equal(cache.get('k1'), 'v1');
  cache.set('k3', 'v3', 10000);
  assert.equal(cache.get('k2'), undefined);
  assert.equal(cache.get('k1'), 'v1');
  assert.equal(cache.get('k3'), 'v3');

  cache.set('short', 'bye', 10);
  await new Promise(r => setTimeout(r, 25));
  assert.equal(cache.get('short'), undefined);
});

test('upload fires onUploadProgress, runs interceptors, and performs 401 token refresh', async () => {
  const OriginalXHR = global.XMLHttpRequest;
  let attempts = 0;
  const sentHeaders = [];

  class MockUploadXHR {
    constructor() {
      this.headers = {};
      this.upload = {};
      this.status = 200;
      this.responseText = '';
    }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    getAllResponseHeaders() { return 'content-type: application/json\r\n'; }
    abort() { this.onabort?.(); }
    send() {
      attempts += 1;
      sentHeaders.push({ ...this.headers });
      setTimeout(() => {
        if (attempts === 1) {
          this.status = 401;
          this.responseText = '{"error":"expired"}';
          this.onload?.();
          return;
        }
        this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
        this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
        this.status = 200;
        this.responseText = '{"url":"https://cdn.test/avatar.jpg"}';
        this.onload?.();
      }, 5);
    }
  }
  global.XMLHttpRequest = MockUploadXHR;

  try {
    const progressEvents = [];
    let interceptorRan = false;
    const client = createApiClient({
      baseUrl: 'https://api.test',
      refreshToken: async () => 'refreshed_upload_token',
      onRequest: cfg => {
        interceptorRan = true;
        return { ...cfg, headers: { ...cfg.headers, 'X-Upload-Trace': 'yes' } };
      },
    });

    const result = await client.upload('/avatar', { fake: 'form' }, {
      onUploadProgress: p => progressEvents.push(p.percent),
    });

    assert.equal(result.error, null);
    assert.deepEqual(result.data, { url: 'https://cdn.test/avatar.jpg' });
    assert.deepEqual(progressEvents, [50, 100]);
    assert.equal(interceptorRan, true);
    assert.equal(attempts, 2);
    assert.equal(sentHeaders[1].Authorization, 'Bearer refreshed_upload_token');
    assert.equal(sentHeaders[1]['X-Upload-Trace'], 'yes');
  } finally {
    global.XMLHttpRequest = OriginalXHR;
  }
});

test('axiosEngine sets validateStatus: () => true and normalizes response headers for 401/429 handling', async () => {
  const Module = require('module');
  const originalLoad = Module._load;
  let capturedConfig = null;
  Module._load = function (request, parent, isMain) {
    if (request === 'axios') {
      return async cfg => {
        capturedConfig = cfg;
        return {
          status: 429,
          data: { message: 'slow down' },
          headers: { 'Retry-After': '1', 'X-Custom': 'ok' },
        };
      };
    }
    return originalLoad.apply(this, arguments);
  };

  try {
    const res = await axiosEngine.request({ url: 'https://api.test/x', method: 'GET' });
    assert.equal(typeof capturedConfig.validateStatus, 'function');
    assert.equal(capturedConfig.validateStatus(401), true);
    assert.equal(capturedConfig.validateStatus(500), true);
    assert.equal(res.status, 429);
    assert.equal(res.headers['retry-after'], '1');
    assert.equal(res.headers['x-custom'], 'ok');
  } finally {
    Module._load = originalLoad;
  }
});
