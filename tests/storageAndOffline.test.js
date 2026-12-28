const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createMMKVTokenStorage,
  createMMKVStorage,
  offlineQueue,
} = require('../dist');

test('MMKV adapters support both v3 (.delete) and v4 Nitro (.remove) instances', async () => {
  const v3Store = new Map();
  const v3Mock = {
    getString: k => v3Store.get(k),
    set: (k, v) => v3Store.set(k, v),
    delete: k => v3Store.delete(k),
  };

  const v4Store = new Map();
  const v4Mock = {
    getString: k => v4Store.get(k),
    set: (k, v) => v4Store.set(k, v),
    remove: k => v4Store.delete(k),
  };

  for (const mock of [v3Mock, v4Mock]) {
    const tok = createMMKVTokenStorage(mock);
    await tok.setToken('abc');
    assert.equal(await tok.getToken(), 'abc');
    await tok.removeToken();
    assert.equal(await tok.getToken(), null);

    const kv = createMMKVStorage(mock);
    kv.setItem('key1', 'val1');
    assert.equal(kv.getItem('key1'), 'val1');
    kv.removeItem('key1');
    assert.equal(kv.getItem('key1'), null);
  }
});

test('offlineQueue preserves 5xx/timeout mutations, passes idempotencyKey + offlineQueue:false, and notifies subscribers', async () => {
  await offlineQueue.clear();
  offlineQueue.setMaxRetries(3);

  const counts = [];
  const unsub = offlineQueue.subscribe(pending => counts.push(pending.length));

  await offlineQueue.add({ url: '/posts', method: 'POST', data: { title: 'Hi' }, idempotencyKey: 'post-1' });
  assert.deepEqual(counts, [1]);

  const captured = [];
  // First sync encounters 503 -> should retain mutation, NOT drop it
  const firstResults = await offlineQueue.sync({
    request: async cfg => {
      captured.push(cfg);
      return { data: null, error: { message: 'Service Unavailable', status: 503 } };
    },
  });
  assert.equal(firstResults[0].success, false);
  assert.equal(captured[0].idempotencyKey, 'post-1');
  assert.equal(captured[0].offlineQueue, false);
  assert.equal((await offlineQueue.getPending()).length, 1);

  // Second sync succeeds -> queue empties
  const secondResults = await offlineQueue.sync({
    request: async () => ({ data: { id: 99 }, error: null }),
  });
  assert.equal(secondResults[0].success, true);
  assert.equal((await offlineQueue.getPending()).length, 0);

  unsub();
  await offlineQueue.clear();
});
