const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchEngine } = require('../dist');

test('fetch engine applies a timeout even with a caller signal', async () => {
  const originalFetch = global.fetch;
  global.fetch = (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  try {
    await assert.rejects(fetchEngine.request({ url: 'https://example.test', timeout: 5, signal: new AbortController().signal }), error => error.isTimeout === true);
  } finally {
    global.fetch = originalFetch;
  }
});

test('fetch engine handles empty JSON responses and malformed JSON without crashing', async () => {
  const originalFetch = global.fetch;
  try {
    global.fetch = async () => ({
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => '   ',
    });
    const empty = await fetchEngine.request({ url: 'https://example.test/empty' });
    assert.equal(empty.status, 200);
    assert.equal(empty.data, null);

    global.fetch = async () => ({
      status: 502,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => '<html>Bad Gateway</html>',
    });
    const malformed = await fetchEngine.request({ url: 'https://example.test/bad' });
    assert.equal(malformed.status, 502);
    assert.equal(malformed.data, '<html>Bad Gateway</html>');
  } finally {
    global.fetch = originalFetch;
  }
});
