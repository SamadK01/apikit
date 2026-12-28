import { SchemaValidator } from '../types';

export interface SchemaValidationResult<T> {
  success: boolean;
  data?: T;
  error?: unknown;
}

function formatIssuePath(path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>): string {
  if (!path || path.length === 0) return '';
  return path
    .map(segment => (typeof segment === 'object' && segment !== null && 'key' in segment ? String(segment.key) : String(segment)))
    .join('.');
}

/**
 * Formats any schema validation error (Standard Schema issues, ZodError, Error, or plain value)
 * into a concise, model-friendly description.
 */
export function formatSchemaError(error: unknown): string {
  if (typeof error === 'string') return error;
  if (Array.isArray(error)) {
    const formatted = error
      .map(issue => {
        if (typeof issue === 'string') return issue;
        if (issue && typeof issue === 'object') {
          const path = formatIssuePath((issue as any).path);
          const msg = (issue as any).message || JSON.stringify(issue);
          return path ? `${path}: ${msg}` : String(msg);
        }
        return String(issue);
      })
      .filter(Boolean);
    if (formatted.length > 0) return formatted.join('; ');
  }
  if (error && typeof error === 'object') {
    const err = error as any;
    if (Array.isArray(err.issues)) {
      return formatSchemaError(err.issues);
    }
    if (typeof err.message === 'string' && err.message) {
      return err.message;
    }
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

/**
 * Validates unknown data against Standard Schema v1 (`~standard`), `safeParse`, or `parse`.
 */
export async function validateSchema<T>(
  schema: SchemaValidator<T>,
  value: unknown,
): Promise<SchemaValidationResult<T>> {
  if (!schema || typeof schema !== 'object') {
    return { success: false, error: 'Invalid schema validator.' };
  }

  const standard = (schema as any)['~standard'];
  if (standard && typeof standard.validate === 'function') {
    try {
      const result = await standard.validate(value);
      if (result && 'issues' in result && result.issues) {
        return { success: false, error: result.issues };
      }
      return { success: true, data: result.value as T };
    } catch (error) {
      return { success: false, error };
    }
  }

  if (typeof (schema as any).safeParse === 'function') {
    try {
      const result = (schema as any).safeParse(value);
      return result.success ? { success: true, data: result.data as T } : { success: false, error: result.error };
    } catch (error) {
      return { success: false, error };
    }
  }

  if (typeof (schema as any).parse === 'function') {
    try {
      return { success: true, data: (schema as any).parse(value) as T };
    } catch (error) {
      return { success: false, error };
    }
  }

  return { success: false, error: 'Schema must implement Standard Schema (~standard), safeParse, or parse.' };
}
