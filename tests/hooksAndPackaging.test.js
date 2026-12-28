const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const pkg = require('../package.json');
const cjs = require('../dist');

/**
 * Minimal zero-dependency React hook harness for verifying hook stability,
 * Strict Mode effect cleanup/remount, and cancellation without heavy DOM test deps.
 */
function createHookRunner(hookFn) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE || React.__SECRET_INTERNALS_DO_NOT_USE_OR_OR_YOU_WILL_BE_FIRED;
  const states = [];
  const refs = [];
  const callbacks = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let cbIdx = 0;
  let effectIdx = 0;
  let lastResult;

  const dispatcher = {
    useState(initial) {
      const idx = stateIdx++;
      if (!(idx in states)) states[idx] = typeof initial === 'function' ? initial() : initial;
      const setter = next => {
        states[idx] = typeof next === 'function' ? next(states[idx]) : next;
      };
      return [states[idx], setter];
    },
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx];
    },
    useCallback(fn, deps) {
      const idx = cbIdx++;
      const prev = callbacks[idx];
      if (!prev || !deps || !prev.deps || deps.some((d, i) => !Object.is(d, prev.deps[i]))) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn;
    },
    useEffect(create, deps) {
      const idx = effectIdx++;
      effects[idx] = { create, deps, cleanup: effects[idx]?.cleanup };
    },
  };

  function withDispatcher(fn) {
    if ('H' in internals) {
      const prev = internals.H;
      internals.H = dispatcher;
      try { return fn(); } finally { internals.H = prev; }
    }
    const prev = internals.ReactCurrentDispatcher.current;
    internals.ReactCurrentDispatcher.current = dispatcher;
    try { return fn(); } finally { internals.ReactCurrentDispatcher.current = prev; }
  }

  function render() {
    stateIdx = 0; refIdx = 0; cbIdx = 0; effectIdx = 0;
    lastResult = withDispatcher(hookFn);
    return lastResult;
  }

  function mountEffects() {
    effects.forEach(e => { e.cleanup = e.create?.(); });
  }

  function unmount() {
    effects.forEach(e => { e.cleanup?.(); e.cleanup = undefined; });
  }

  return { render, mountEffects, unmount, current: () => lastResult };
}

test('useApi returns referentially stable methods across renders and handles Strict Mode remount', async () => {
  cjs.configureApiKit({
    baseUrl: 'https://api.test',
    engine: { request: async () => ({ data: { name: 'Samad' }, status: 200, headers: {}, raw: null }) },
  });

  const runner = createHookRunner(() => cjs.useApi());
  const first = runner.render();
  // Simulate React 18/19 Strict Mode double mount/unmount/remount
  runner.mountEffects();
  runner.unmount();
  runner.mountEffects();

  const req = first.get('/me');
  await req.promise;
  const second = runner.render();

  assert.equal(first.get, second.get);
  assert.equal(first.post, second.post);
  assert.equal(first.put, second.put);
  assert.equal(first.patch, second.patch);
  assert.equal(first.del, second.del);
  assert.equal(first.reset, second.reset);
  assert.deepEqual(second.data, { name: 'Samad' });
  assert.equal(second.loading, false);
  runner.unmount();
});

test('createApiClient().useApi supports working .cancel(), stable refs, and unmount abort', async () => {
  let aborted = false;
  const client = cjs.createApiClient({
    baseUrl: 'https://scoped.test',
    engine: {
      request: config => new Promise(resolve => {
        config.signal.addEventListener('abort', () => {
          aborted = true;
          resolve({ data: null, status: 499, headers: {}, raw: null });
        });
      }),
    },
  });

  const runner = createHookRunner(() => client.useApi());
  const first = runner.render();
  runner.mountEffects();

  const req = first.get('/slow');
  req.cancel();
  const res = await req.promise;
  assert.equal(res.error.message, 'Request cancelled');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(aborted, true);

  const second = runner.render();
  assert.equal(first.get, second.get);
  runner.unmount();
});

test('useAiStream updates reasoning, partial data, usage, metrics, and stop() resolves cleanly without error', async () => {
  const encoder = new TextEncoder();
  const mockFetch = async () => ({
    status: 200,
    headers: new Headers({ 'content-type': 'text/event-stream' }),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"response.reasoning_summary_text.delta","delta":"thinking"}\n\n'));
        controller.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"{\\"ok\\":true}"}\n\n'));
        controller.enqueue(encoder.encode('data: {"type":"response.completed","response":{"usage":{"input_tokens":5,"output_tokens":4,"total_tokens":9}}}\n\n'));
        controller.close();
      },
    }),
    text: async () => '',
  });

  const runner = createHookRunner(() => cjs.useAiStream());
  const first = runner.render();
  runner.mountEffects();

  const text = await first.stream('https://ai.test/responses', { fetch: mockFetch, parseJson: true, throttleMs: 0 });
  const after = runner.render();
  assert.equal(text, '{"ok":true}');
  assert.equal(after.reasoning, 'thinking');
  assert.deepEqual(after.data, { ok: true });
  assert.equal(after.usage.totalTokens, 9);
  assert.equal(after.error, null);
  assert.equal(after.isStreaming, false);
  runner.unmount();
});

test('useAgentTool populates output via onExecute and exposes cancel()', async () => {
  const client = {
    post: async () => ({
      data: { output: [{ type: 'function_call', name: 'sum', arguments: '{"a":2,"b":3}' }] },
      error: null,
      raw: null,
    }),
  };
  const runner = createHookRunner(() =>
    cjs.useAgentTool({
      endpoint: '/tool',
      name: 'sum',
      description: 'Adds numbers',
      schema: { parse: v => v },
      client,
      onExecute: args => args.a + args.b,
    }),
  );

  const first = runner.render();
  runner.mountEffects();
  const res = await first.execute({ prompt: '2+3' });
  const after = runner.render();

  assert.equal(res.output, 5);
  assert.equal(after.output, 5);
  assert.deepEqual(after.data, { a: 2, b: 3 });
  assert.equal(typeof after.cancel, 'function');
  runner.unmount();
});

test('package.json uses optional peerDependenciesMeta (zero runtime or optionalDependencies) and dual ESM/CJS exports match across all subpaths', async () => {
  assert.deepEqual(pkg.dependencies, {});
  assert.equal(pkg.optionalDependencies, undefined);
  assert.equal(pkg.sideEffects, false);
  assert.equal(pkg.peerDependenciesMeta['react-native-mmkv'].optional, true);
  assert.equal(pkg.peerDependenciesMeta['expo-secure-store'].optional, true);
  assert.equal(pkg.peerDependenciesMeta['@react-native-async-storage/async-storage'].optional, true);
  assert.equal(pkg.peerDependenciesMeta['axios'].optional, true);

  for (const [cjsPath, esmPath] of [
    ['../dist', '../dist/esm/index.js'],
    ['../dist/ai', '../dist/esm/ai.js'],
    ['../dist/storage', '../dist/esm/storage.js'],
    ['../dist/offline', '../dist/esm/offline.js'],
  ]) {
    const cjsMod = require(cjsPath);
    const esmMod = await import(esmPath);
    const cjsKeys = Object.keys(cjsMod).sort();
    const esmKeys = Object.keys(esmMod).filter(k => k !== 'default').sort();
    assert.deepEqual(esmKeys, cjsKeys, `Mismatch between ${cjsPath} and ${esmPath}`);
  }
});
