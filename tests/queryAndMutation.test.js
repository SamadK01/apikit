const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const {
  configureApiKit,
  createApiClient,
  useQuery,
  useMutation,
  useOfflineQueue,
  prefetchQuery,
  invalidateQueries,
  setQueryData,
  getQueryData,
  queryStore,
  offlineQueue,
} = require('../dist');

function createHookRunner(hookFn) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE || React.__SECRET_INTERNALS_DO_NOT_USE_OR_OR_YOU_WILL_BE_FIRED;
  const states = [];
  const refs = [];
  const callbacks = [];
  const effects = [];
  let stateIdx = 0, refIdx = 0, cbIdx = 0, effectIdx = 0, lastResult;

  const dispatcher = {
    useState(initial) {
      const idx = stateIdx++;
      if (!(idx in states)) states[idx] = typeof initial === 'function' ? initial() : initial;
      return [states[idx], next => { states[idx] = typeof next === 'function' ? next(states[idx]) : next; }];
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
      const prev = internals.H; internals.H = dispatcher;
      try { return fn(); } finally { internals.H = prev; }
    }
    const prev = internals.ReactCurrentDispatcher.current; internals.ReactCurrentDispatcher.current = dispatcher;
    try { return fn(); } finally { internals.ReactCurrentDispatcher.current = prev; }
  }

  return {
    render() { stateIdx = 0; refIdx = 0; cbIdx = 0; effectIdx = 0; lastResult = withDispatcher(hookFn); return lastResult; },
    mountEffects() { effects.forEach(e => { e.cleanup = e.create?.(); }); },
    unmount() { effects.forEach(e => { e.cleanup?.(); e.cleanup = undefined; }); },
    current: () => lastResult,
  };
}

test('useQuery serves prefetched cache immediately, respects staleTime, and revalidates on tag invalidation', async () => {
  queryStore.clear();
  let calls = 0;
  const client = createApiClient({
    baseUrl: 'https://swr.test',
    engine: {
      request: async () => {
        calls += 1;
        return { data: { version: calls, name: 'ApiKit' }, status: 200, headers: {}, raw: null };
      },
    },
  });

  // 1. Prefetch warms query store
  await prefetchQuery('/profile', { client, tags: ['profile'], staleTime: 60_000 });
  assert.equal(calls, 1);
  assert.deepEqual(getQueryData('/profile'), { version: 1, name: 'ApiKit' });

  // 2. Mount useQuery with staleTime -> instant cache hit, NO extra network call
  const runner = createHookRunner(() => useQuery('/profile', { client, tags: ['profile'], staleTime: 60_000 }));
  let state = runner.render();
  assert.deepEqual(state.data, { version: 1, name: 'ApiKit' });
  runner.mountEffects();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(calls, 1);

  // 3. invalidateQueries('profile') triggers background revalidation automatically
  invalidateQueries('profile');
  await new Promise(r => setTimeout(r, 20));
  state = runner.render();
  assert.equal(calls, 2);
  assert.deepEqual(state.data, { version: 2, name: 'ApiKit' });

  // 4. Optimistic update via setQueryData updates subscriber immediately
  const prev = setQueryData('/profile', old => ({ ...old, name: 'Optimistic' }));
  assert.equal(prev.name, 'ApiKit');
  state = runner.render();
  assert.equal(state.data.name, 'Optimistic');

  runner.unmount();
  queryStore.clear();
});

test('useMutation runs optimistic onMutate, rolls back on error, and invalidates tags on success', async () => {
  queryStore.clear();
  let queryCalls = 0;
  let shouldFail = true;

  const client = createApiClient({
    baseUrl: 'https://mut.test',
    engine: {
      request: async cfg => {
        if (cfg.method === 'GET') {
          queryCalls += 1;
          return { data: { count: queryCalls }, status: 200, headers: {}, raw: null };
        }
        if (shouldFail) {
          return { data: { error: 'boom' }, status: 500, headers: {}, raw: null };
        }
        return { data: { saved: true }, status: 200, headers: {}, raw: null };
      },
    },
  });

  const qRunner = createHookRunner(() => useQuery('/stats', { client, tags: ['stats'], staleTime: 60_000 }));
  qRunner.render();
  qRunner.mountEffects();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(qRunner.render().data.count, 1);

  const mRunner = createHookRunner(() =>
    useMutation(
      { url: '/stats/increment', method: 'POST', client },
      {
        invalidateTags: ['stats'],
        onMutate: () => setQueryData('/stats', prev => ({ count: (prev?.count || 0) + 10 })),
        onError: (_err, _vars, previous) => {
          if (previous) setQueryData('/stats', previous);
        },
      },
    ),
  );
  const mut = mRunner.render();
  mRunner.mountEffects();

  // First call fails -> optimistic +10 rolls back to 1
  const failed = await mut.mutateAsync({});
  assert.equal(failed.error.status, 500);
  assert.equal(qRunner.render().data.count, 1);

  // Second call succeeds -> invalidates 'stats' tag -> query refetches to count: 2
  shouldFail = false;
  const ok = await mRunner.render().mutateAsync({});
  assert.equal(ok.error, null);
  assert.deepEqual(ok.data, { saved: true });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(queryCalls, 2);
  assert.equal(qRunner.render().data.count, 2);

  mRunner.unmount();
  qRunner.unmount();
  queryStore.clear();
});

test('useOfflineQueue reactively tracks pending mutations and syncs them', async () => {
  await offlineQueue.clear();
  configureApiKit({ baseUrl: 'https://offline.test' });

  const runner = createHookRunner(() => useOfflineQueue());
  runner.render();
  runner.mountEffects();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(runner.render().pendingCount, 0);

  await offlineQueue.add({ url: '/likes', method: 'POST', idempotencyKey: 'like-99' });
  assert.equal(runner.render().pendingCount, 1);

  const results = await runner.render().sync({
    request: async () => ({ data: { ok: true }, error: null }),
  });
  assert.equal(results[0].success, true);
  assert.equal(runner.render().pendingCount, 0);

  runner.unmount();
  await offlineQueue.clear();
});
