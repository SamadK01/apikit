const test = require('node:test');
const assert = require('node:assert/strict');
const { createApiClient } = require('../dist');

function deferred() {
  let resolve;
  const promise = new Promise(nextResolve => { resolve = nextResolve; });
  return { promise, resolve };
}

test('shares identical concurrent GET requests', async () => {
  const pending = deferred();
  let calls = 0;
  const client = createApiClient({
    baseUrl: 'https://api.test',
    engine: { request: async () => { calls += 1; return pending.promise; } },
  });
  const first = client.get('/users', { params: { page: 1, limit: 20 } });
  const second = client.get('/users', { params: { limit: 20, page: 1 } });
  assert.equal(calls, 1);
  pending.resolve({ data: [{ id: 1 }], status: 200, headers: {}, raw: null });
  assert.deepEqual((await first).data, [{ id: 1 }]);
  assert.deepEqual((await second).data, [{ id: 1 }]);
});

test('shares failures without retaining a failed request', async () => {
  let calls = 0;
  const client = createApiClient({
    baseUrl: 'https://api.test',
    engine: { request: async () => { calls += 1; return { data: { message: 'down' }, status: 503, headers: {}, raw: null }; } },
  });
  const [first, second] = await Promise.all([client.get('/health'), client.get('/health')]);
  assert.equal(calls, 1);
  assert.equal(first.error.status, 503);
  assert.equal(second.error.status, 503);
  await client.get('/health');
  assert.equal(calls, 2);
});

test('one caller can abort without cancelling other subscribers', async () => {
  const pending = deferred();
  let aborted = false;
  const client = createApiClient({
    baseUrl: 'https://api.test',
    engine: { request: async config => {
      config.signal.addEventListener('abort', () => { aborted = true; });
      return pending.promise;
    } },
  });
  const controller = new AbortController();
  const first = client.get('/profile', { signal: controller.signal });
  const second = client.get('/profile');
  controller.abort();
  assert.equal((await first).error.message, 'Request cancelled');
  assert.equal(aborted, false);
  pending.resolve({ data: { id: 1 }, status: 200, headers: {}, raw: null });
  assert.deepEqual((await second).data, { id: 1 });
  assert.equal(aborted, false);
});

test('aborts the shared transport after every subscriber cancels', async () => {
  let aborted = false;
  const client = createApiClient({
    baseUrl: 'https://api.test',
    engine: { request: config => new Promise(resolve => {
      config.signal.addEventListener('abort', () => { aborted = true; resolve({ data: null, status: 499, headers: {}, raw: null }); });
    }) },
  });
  const controller = new AbortController();
  const result = client.get('/slow', { signal: controller.signal });
  controller.abort();
  assert.equal((await result).error.message, 'Request cancelled');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(aborted, true);
});

test('does not share in-flight GETs across skipToken differences', async () => {
  const firstPending = deferred();
  const secondPending = deferred();
  let calls = 0;
  const client = createApiClient({
    baseUrl: 'https://api.test',
    engine: {
      request: async () => {
        calls += 1;
        return calls === 1 ? firstPending.promise : secondPending.promise;
      },
    },
  });

  const authed = client.get('/me');
  const anon = client.get('/me', { skipToken: true });
  assert.equal(calls, 2);
  firstPending.resolve({ data: { role: 'user' }, status: 200, headers: {}, raw: null });
  secondPending.resolve({ data: { role: 'guest' }, status: 200, headers: {}, raw: null });
  assert.deepEqual((await authed).data, { role: 'user' });
  assert.deepEqual((await anon).data, { role: 'guest' });
});
