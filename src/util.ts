/**
 * Exhaustive switch guard; throws if an unhandled union member is reached at runtime.
 */
export function assertNever(value: never, context = "Unexpected value"): never {
  throw new Error(`${context}: ${String(value)}`);
}

/**
 * Type guard for plain key/value objects (excluding null and arrays).
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
