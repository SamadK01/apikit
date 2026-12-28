/**
 * Zero-dependency incremental JSON repair & parser for streaming LLM structured outputs.
 * Safely parses incomplete JSON objects/arrays as tokens arrive, including markdown code fences.
 */

function stripMarkdownFence(input: string): string {
  const trimmed = input.trimStart();
  if (!trimmed.startsWith('```')) return trimmed;
  const firstNewline = trimmed.indexOf('\n');
  if (firstNewline === -1) return '';
  let content = trimmed.slice(firstNewline + 1);
  const closingIndex = content.lastIndexOf('```');
  if (closingIndex !== -1 && content.slice(closingIndex + 3).trim() === '') {
    content = content.slice(0, closingIndex);
  }
  return content.trimStart();
}

function findJsonStart(input: string): string {
  const stripped = stripMarkdownFence(input);
  if (!stripped) return '';
  if (stripped[0] === '{' || stripped[0] === '[') return stripped;
  const objIdx = stripped.indexOf('{');
  const arrIdx = stripped.indexOf('[');
  if (objIdx === -1 && arrIdx === -1) return '';
  if (objIdx === -1) return stripped.slice(arrIdx);
  if (arrIdx === -1) return stripped.slice(objIdx);
  return stripped.slice(Math.min(objIdx, arrIdx));
}

function repairPartialJson(source: string): string | null {
  const trimmed = findJsonStart(source);
  if (!trimmed) return null;

  let out = '';
  const stack: Array<'{' | '['> = [];
  let inString = false;
  let escapeNext = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inString) {
      if (escapeNext) {
        out += ch;
        escapeNext = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escapeNext = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
      out += ch;
      continue;
    }
    if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '[';
      if (stack.length > 0 && stack[stack.length - 1] === expected) {
        stack.pop();
      }
      out += ch;
      if (stack.length === 0) break;
      continue;
    }
    out += ch;
  }

  if (inString) {
    if (escapeNext) out = out.slice(0, -1);
    out += '"';
  }

  let candidate = out.trimEnd();

  // Remove incomplete trailing literal/number tokens or dangling separators outside strings
  for (let pass = 0; pass < 4; pass += 1) {
    const before = candidate;
    // Complete or drop dangling partial primitives like `: tru`, `: fal`, `: nul`, `: -`, `: 12.`
    candidate = candidate.replace(/([:,\[]\s*)(?:t(?:r(?:u)?)?|f(?:a(?:l(?:s)?)?)?|n(?:u(?:l)?)?)$/i, '$1null');
    candidate = candidate.replace(/([:,\[]\s*)-$/, '$10');
    candidate = candidate.replace(/([:,\[]\s*-?\d+)(?:\.|[eE][+-]?)$/, '$1');
    // Dangling colon after key: `"key":` -> `"key":null`
    candidate = candidate.replace(/("\s*:\s*)$/, '$1null');
    // Dangling key without colon inside an object: `{ "a": 1, "b"` -> `{ "a": 1`
    if (stack[stack.length - 1] === '{') {
      candidate = candidate.replace(/,\s*"(?:\\.|[^"\\])*"\s*$/, '');
      candidate = candidate.replace(/^\{\s*"(?:\\.|[^"\\])*"\s*$/, '{');
    }
    // Remove trailing commas before closing brackets
    candidate = candidate.replace(/,\s*$/, '');
    if (candidate === before) break;
  }

  // Close all open containers
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    candidate += stack[i] === '{' ? '}' : ']';
  }

  return candidate;
}

/**
 * Attempts to parse complete or partial JSON emitted by a streaming LLM.
 * Returns `null` when the text does not yet contain a parseable JSON value.
 */
export function parsePartialJson<T = unknown>(input: string): T | null {
  if (!input || typeof input !== 'string') return null;

  const direct = findJsonStart(input);
  if (!direct) return null;

  try {
    return JSON.parse(direct) as T;
  } catch {
    // Fall through to partial repair
  }

  const repaired = repairPartialJson(direct);
  if (!repaired) return null;

  try {
    return JSON.parse(repaired) as T;
  } catch {
    return null;
  }
}
