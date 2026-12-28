const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { useAiChat, buildChatRequestBody } = require('../dist');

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

function makeSseFetch(turns) {
  const encoder = new TextEncoder();
  const capturedBodies = [];
  let callIndex = 0;
  const fetchImpl = async (_url, init) => {
    capturedBodies.push(JSON.parse(init.body));
    const chunks = turns[callIndex++] || [];
    return {
      status: 200,
      headers: new Headers({ 'content-type': 'text/event-stream' }),
      body: new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      }),
      text: async () => chunks.join(''),
    };
  };
  return { fetchImpl, capturedBodies };
}

test('buildChatRequestBody formats payloads for OpenAI, Responses API, Anthropic, and Gemini presets', () => {
  const msgs = [
    { id: '1', role: 'user', content: 'Hi', createdAt: 1 },
    { id: '2', role: 'assistant', content: 'Hello!', createdAt: 2 },
  ];

  const openai = buildChatRequestBody('openai', msgs, { model: 'gpt-4o-mini', systemPrompt: 'Be concise.' });
  assert.equal(openai.messages[0].role, 'system');
  assert.equal(openai.messages.length, 3);
  assert.equal(openai.stream, true);

  const responses = buildChatRequestBody('responses', msgs, { model: 'gpt-5', systemPrompt: 'Helpful' });
  assert.equal(responses.instructions, 'Helpful');
  assert.equal(responses.input.length, 2);

  const anthropic = buildChatRequestBody('anthropic', msgs, { model: 'claude-sonnet-4-5', systemPrompt: 'Direct' });
  assert.equal(anthropic.system, 'Direct');
  assert.equal(anthropic.messages.length, 2);

  const gemini = buildChatRequestBody('gemini', msgs, { systemPrompt: 'Friendly' });
  assert.equal(gemini.systemInstruction.parts[0].text, 'Friendly');
  assert.equal(gemini.contents[1].role, 'model');
});

test('useAiChat streams multi-turn chat, persists to storage, and supports regenerate & editAndResend', async () => {
  const kvStore = new Map();
  const storage = {
    getItem: k => kvStore.get(k) ?? null,
    setItem: (k, v) => kvStore.set(k, v),
    removeItem: k => kvStore.delete(k),
  };

  const { fetchImpl } = makeSseFetch([
    [
      'data: {"choices":[{"delta":{"reasoning_content":"Thinking..."}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Karachi is sunny."}}]}\n\n',
      'data: {"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n',
    ],
    [
      'data: {"choices":[{"delta":{"content":"Karachi is 32C."}}]}\n\n',
    ],
    [
      'data: {"choices":[{"delta":{"content":"Lahore is 28C."}}]}\n\n',
    ],
  ]);

  const runner = createHookRunner(() =>
    useAiChat({
      endpoint: 'https://ai.test/v1/chat/completions',
      model: 'gpt-4o-mini',
      systemPrompt: 'Weather bot',
      persistKey: 'chat:weather',
      storage,
      fetch: fetchImpl,
      throttleMs: 0,
    }),
  );

  const hook = runner.render();
  runner.mountEffects();

  const reply = await hook.send('Weather in Karachi?');
  assert.equal(reply.content, 'Karachi is sunny.');
  assert.equal(reply.reasoning, 'Thinking...');
  let state = runner.render();
  assert.equal(state.messages.length, 2);
  assert.equal(state.usage.totalTokens, 15);
  assert.equal(JSON.parse(kvStore.get('chat:weather')).length, 2);

  // Regenerate replaces last assistant response without duplicating user turn
  const regen = await state.regenerate();
  assert.equal(regen.content, 'Karachi is 32C.');
  state = runner.render();
  assert.equal(state.messages.length, 2);
  assert.equal(state.messages[1].content, 'Karachi is 32C.');

  // editAndResend edits earlier user message and re-streams
  const userId = state.messages[0].id;
  const edited = await state.editAndResend(userId, 'Weather in Lahore?');
  assert.equal(edited.content, 'Lahore is 28C.');
  state = runner.render();
  assert.equal(state.messages[0].content, 'Weather in Lahore?');
  assert.equal(state.messages[1].content, 'Lahore is 28C.');

  // Clear wipes state & storage
  state.clear();
  state = runner.render();
  assert.equal(state.messages.length, 0);
  assert.equal(kvStore.has('chat:weather'), false);
  runner.unmount();
});

test('useAiChat automatically executes client-side tools in a multi-turn loop', async () => {
  const { fetchImpl, capturedBodies } = makeSseFetch([
    // Turn 1: model requests `get_weather` tool call
    [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_w1","function":{"name":"get_weather","arguments":"{\\"city\\":\\"Karachi\\"}"}}]}}]}\n\n',
      'data: [DONE]\n\n',
    ],
    // Turn 2: model receives tool result and streams final answer
    [
      'data: {"choices":[{"delta":{"content":"It is 31C in Karachi!"}}]}\n\n',
      'data: [DONE]\n\n',
    ],
  ]);

  let toolInvokedWith = null;
  const runner = createHookRunner(() =>
    useAiChat({
      endpoint: 'https://ai.test/v1/chat/completions',
      model: 'gpt-4o-mini',
      fetch: fetchImpl,
      throttleMs: 0,
      tools: {
        get_weather: async args => {
          toolInvokedWith = args;
          return { tempC: 31, condition: 'Clear' };
        },
      },
    }),
  );

  const hook = runner.render();
  runner.mountEffects();

  const finalMsg = await hook.send('Check Karachi weather');
  const state = runner.render();

  assert.deepEqual(toolInvokedWith, { city: 'Karachi' });
  assert.equal(finalMsg.content, 'It is 31C in Karachi!');
  assert.equal(capturedBodies.length, 2);
  // Second turn body contains user + assistant(tool_calls) + tool(result)
  assert.equal(capturedBodies[1].messages.some(m => m.role === 'tool' && m.tool_call_id === 'call_w1'), true);
  assert.equal(state.messages.length, 4);
  runner.unmount();
});
