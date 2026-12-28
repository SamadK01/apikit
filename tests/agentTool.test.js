const test = require('node:test');
const assert = require('node:assert/strict');
const { executeAgentTool } = require('../dist');

test('corrects invalid tool arguments and captures provider telemetry', async () => {
  const payloads = [];
  const client = {
    post: async (_url, payload) => {
      payloads.push(payload);
      const argumentsValue = payloads.length === 1 ? '{bad json' : '{"city":"Karachi"}';
      return {
        data: { choices: [{ message: { tool_calls: [{ function: { arguments: argumentsValue } }] } }] },
        error: null,
        raw: { headers: { 'x-usage-total-tokens': '21', 'x-request-id': 'req_123' } },
      };
    },
  };
  const schema = {
    jsonSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false },
    safeParse(value) {
      return typeof value?.city === 'string' ? { success: true, data: value } : { success: false, error: 'city required' };
    },
  };
  const result = await executeAgentTool({ endpoint: '/agent', name: 'weather', description: 'Get weather', schema }, { prompt: 'weather?' }, {}, client);
  assert.deepEqual(result.data, { city: 'Karachi' });
  assert.equal(result.attempts, 2);
  assert.equal(result.telemetry.totalTokens, 21);
  assert.equal(payloads[1].correction.tool_name, 'weather');
});

test('supports Standard Schema v1, structured error formatting, multi-provider extraction, body telemetry, and onExecute', async () => {
  const payloads = [];
  const client = {
    post: async (_url, payload) => {
      payloads.push(payload);
      if (payloads.length === 1) {
        // Anthropic tool_use shape with invalid args
        return {
          data: {
            id: 'msg_01',
            model: 'claude-sonnet-4-5',
            content: [{ type: 'tool_use', name: 'book_flight', input: { city: '' } }],
            usage: { input_tokens: 15, output_tokens: 9 },
          },
          error: null,
          raw: null,
        };
      }
      // OpenAI Responses API function_call shape with valid args
      return {
        data: {
          id: 'resp_02',
          model: 'gpt-5',
          output: [
            { type: 'function_call', name: 'other_tool', arguments: '{"ignored":true}' },
            { type: 'function_call', name: 'book_flight', arguments: '{"city":"Lahore"}' },
          ],
          usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 },
        },
        error: null,
        raw: null,
      };
    },
  };

  const standardSchema = {
    jsonSchema: { type: 'object', properties: { city: { type: 'string', minLength: 1 } }, required: ['city'] },
    '~standard': {
      version: 1,
      vendor: 'custom',
      async validate(value) {
        if (value && typeof value.city === 'string' && value.city.length > 0) {
          return { value: { city: value.city.toUpperCase() } };
        }
        return { issues: [{ path: ['city'], message: 'must not be empty' }] };
      },
    },
  };

  const result = await executeAgentTool(
    {
      endpoint: '/agent',
      name: 'book_flight',
      description: 'Book a flight',
      schema: standardSchema,
      client,
      onExecute: async args => ({ bookingId: `BK-${args.city}` }),
    },
    { prompt: 'Fly to Lahore' },
  );

  assert.equal(result.error, null);
  assert.deepEqual(result.data, { city: 'LAHORE' });
  assert.deepEqual(result.output, { bookingId: 'BK-LAHORE' });
  assert.equal(result.attempts, 2);
  assert.equal(payloads[1].correction.validation_error, 'city: must not be empty');
  assert.equal(result.telemetry.totalTokens, 30);
  assert.equal(result.telemetry.requestId, 'resp_02');
  assert.equal(result.telemetry.model, 'gpt-5');
  assert.equal(typeof result.telemetry.latencyMs, 'number');
});

test('extracts Gemini functionCall arguments and usageMetadata', async () => {
  const client = {
    post: async () => ({
      data: {
        candidates: [{ content: { parts: [{ functionCall: { name: 'get_time', args: { tz: 'Asia/Karachi' } } }] } }],
        usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 },
      },
      error: null,
      raw: null,
    }),
  };

  const schema = { parse: v => v };
  const result = await executeAgentTool({ endpoint: '/gemini', name: 'get_time', description: 'Time', schema, client }, {});
  assert.deepEqual(result.data, { tz: 'Asia/Karachi' });
  assert.equal(result.telemetry.inputTokens, 11);
  assert.equal(result.telemetry.outputTokens, 7);
  assert.equal(result.telemetry.totalTokens, 18);
});
