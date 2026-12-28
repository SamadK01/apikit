const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parsePartialJson,
  parseAiStreamLine,
  executeAiStream,
  createApiClient,
} = require('../dist');

function makeReadableFetch(chunks, status = 200, headers = { 'content-type': 'text/event-stream' }) {
  const encoder = new TextEncoder();
  return async () => ({
    status,
    headers: new Headers(headers),
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    }),
    text: async () => chunks.join(''),
  });
}

test('parsePartialJson repairs incomplete JSON, nested structures, and markdown fences', () => {
  assert.deepEqual(parsePartialJson('{"title":"Pasta","steps":["Boil'), { title: 'Pasta', steps: ['Boil'] });
  assert.deepEqual(parsePartialJson('```json\n{"city":"Karachi","temp":32,'), { city: 'Karachi', temp: 32 });
  assert.deepEqual(parsePartialJson('Here is the JSON:\n{"ok":tru'), { ok: null });
  assert.deepEqual(parsePartialJson('{"a":1,"incomplete_key"'), { a: 1 });
  assert.deepEqual(parsePartialJson('{"msg":"hello\\"wor'), { msg: 'hello"wor' });
  assert.deepEqual(parsePartialJson('{"score":12.'), { score: 12 });
  assert.equal(parsePartialJson('plain text without json'), null);
});

test('parseAiStreamLine handles OpenAI Chat Completions, Responses API, Anthropic, Gemini, Vercel, and Ollama', () => {
  // OpenAI Chat Completions + reasoning + tool calls
  assert.deepEqual(
    parseAiStreamLine('data: {"choices":[{"delta":{"reasoning_content":"think ","content":"Hi"}}]}').map(e => [e.type, e.reasoning || e.text]),
    [['reasoning', 'think '], ['text', 'Hi']],
  );

  // OpenAI Responses API
  assert.deepEqual(
    parseAiStreamLine('data: {"type":"response.output_text.delta","delta":"Hello"}')[0],
    { type: 'text', text: 'Hello', raw: { type: 'response.output_text.delta', delta: 'Hello' } },
  );
  assert.deepEqual(
    parseAiStreamLine('data: {"type":"response.reasoning_summary_text.delta","delta":"Step 1"}')[0].reasoning,
    'Step 1',
  );
  const completed = parseAiStreamLine('data: {"type":"response.completed","response":{"usage":{"input_tokens":10,"output_tokens":20,"total_tokens":30}}}');
  assert.equal(completed[0].type, 'usage');
  assert.equal(completed[0].usage.totalTokens, 30);

  // Anthropic Messages API
  assert.equal(
    parseAiStreamLine('data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"plan"}}')[0].reasoning,
    'plan',
  );
  assert.equal(
    parseAiStreamLine('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Answer"}}')[0].text,
    'Answer',
  );

  // Gemini SSE with thought + text + usageMetadata
  const geminiEvents = parseAiStreamLine('data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"hmm"},{"text":"42"}]}}],"usageMetadata":{"promptTokenCount":5,"candidatesTokenCount":3,"totalTokenCount":8}}');
  assert.equal(geminiEvents[0].type, 'reasoning');
  assert.equal(geminiEvents[0].reasoning, 'hmm');
  assert.equal(geminiEvents[1].type, 'text');
  assert.equal(geminiEvents[1].text, '42');
  assert.equal(geminiEvents[2].usage.totalTokens, 8);

  // Vercel AI SDK Data Stream & UI Stream
  assert.equal(parseAiStreamLine('0:"Hello"', 'vercel')[0].text, 'Hello');
  assert.equal(parseAiStreamLine('g:"Reasoning"', 'vercel')[0].reasoning, 'Reasoning');
  assert.equal(parseAiStreamLine('data: {"type":"text-delta","delta":"World"}', 'vercel')[0].text, 'World');

  // Ollama NDJSON
  const ollama = parseAiStreamLine('{"message":{"thinking":"calc","content":"Done"},"done":true,"prompt_eval_count":4,"eval_count":6}', 'ndjson');
  assert.equal(ollama[0].reasoning, 'calc');
  assert.equal(ollama[1].text, 'Done');
  assert.equal(ollama[2].usage.totalTokens, 10);
});

test('executeAiStream streams via ReadableStream with reasoning, partial JSON, Standard Schema, tool calls, and metrics', async () => {
  const partials = [];
  const sseChunks = [
    'data: {"choices":[{"delta":{"reasoning_content":"Checking..."}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"{\\"city\\":\\"Kara"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"chi\\",\\"temp\\":31}"}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"log","arguments":"{\\"ok\\":true}"}}]}}]}\n\n',
    'data: {"usage":{"prompt_tokens":12,"completion_tokens":18,"total_tokens":30}}\n\n',
    'data: [DONE]\n\n',
  ];

  const standardSchema = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value) {
        if (value && typeof value.city === 'string' && typeof value.temp === 'number') {
          return { value: { ...value, validated: true } };
        }
        return { issues: [{ message: 'Invalid weather object' }] };
      },
    },
  };

  const result = await executeAiStream(
    'https://ai.test/stream',
    {
      fetch: makeReadableFetch(sseChunks),
      throttleMs: 0,
      schema: standardSchema,
      onPartialData: partial => partials.push(partial),
    },
  );

  assert.equal(result.error, null);
  assert.equal(result.cancelled, false);
  assert.equal(result.reasoning, 'Checking...');
  assert.equal(result.text, '{"city":"Karachi","temp":31}');
  assert.deepEqual(result.data, { city: 'Karachi', temp: 31, validated: true });
  assert.ok(partials.length >= 1);
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].name, 'log');
  assert.deepEqual(result.toolCalls[0].parsedArguments, { ok: true });
  assert.equal(result.usage.totalTokens, 30);
  assert.equal(result.tokenCount, 18);
  assert.equal(typeof result.metrics.ttftMs, 'number');
});

test('executeAiStream performs single-flight 401 refresh and retries stream automatically', async () => {
  let attempts = 0;
  const authHeaders = [];
  const mockFetch = async (_url, init) => {
    attempts += 1;
    authHeaders.push(init.headers.Authorization);
    if (attempts === 1) {
      return { status: 401, headers: new Headers(), text: async () => '{"error":{"message":"Expired"}}' };
    }
    return makeReadableFetch(['data: {"type":"response.output_text.delta","delta":"Refreshed!"}\n\n'])();
  };

  let storedToken = 'old-tok';
  const customConfig = {
    baseUrl: 'https://ai.test',
    tokenStorage: {
      getToken: async () => storedToken,
      setToken: async t => { storedToken = t; },
      removeToken: async () => { storedToken = null; },
    },
    refreshToken: async () => 'new-tok',
  };

  const result = await executeAiStream('/responses', { fetch: mockFetch, throttleMs: 0 }, {}, customConfig);
  assert.equal(result.error, null);
  assert.equal(result.text, 'Refreshed!');
  assert.deepEqual(authHeaders, ['Bearer old-tok', 'Bearer new-tok']);
});

test('executeAiStream supports XHR fallback transport and incremental progress', async () => {
  const OriginalXHR = global.XMLHttpRequest;
  class MockXHR {
    constructor() {
      this.headers = {};
      this.status = 200;
      this.responseText = '';
    }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    abort() { this.onabort?.(); }
    send() {
      setTimeout(() => {
        this.responseText = 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n';
        this.onprogress?.();
        this.responseText += 'data: {"choices":[{"delta":{"content":"lo"}}]}\n';
        this.onprogress?.();
        this.onload?.();
      }, 5);
    }
  }
  global.XMLHttpRequest = MockXHR;

  try {
    const tokens = [];
    const result = await executeAiStream(
      'https://ai.test/xhr-stream',
      { transport: 'xhr', throttleMs: 0, onToken: t => tokens.push(t) },
    );
    assert.equal(result.error, null);
    assert.equal(result.text, 'Hello');
    assert.deepEqual(tokens, ['Hel', 'lo']);
  } finally {
    global.XMLHttpRequest = OriginalXHR;
  }
});

test('executeAiStream respects external AbortSignal cancellation', async () => {
  const controller = new AbortController();
  const mockFetch = async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
  });

  const promise = executeAiStream('https://ai.test/slow', { fetch: mockFetch, signal: controller.signal });
  setTimeout(() => controller.abort(), 10);
  const result = await promise;
  assert.equal(result.cancelled, true);
  assert.equal(result.error, null);
});
