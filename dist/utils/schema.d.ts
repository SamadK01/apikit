import { SchemaValidator } from '../types';
export interface SchemaValidationResult<T> {
    success: boolean;
    data?: T;
    error?: unknown;
}
/**
 * Formats any schema validation error (Standard Schema issues, ZodError, Error, or plain value)
 * into a concise, model-friendly description.
 */
export declare function formatSchemaError(error: unknown): string;
/**
 * Validates unknown data against Standard Schema v1 (`~standard`), `safeParse`, or `parse`.
 */
export declare function validateSchema<T>(schema: SchemaValidator<T>, value: unknown): Promise<SchemaValidationResult<T>>;
