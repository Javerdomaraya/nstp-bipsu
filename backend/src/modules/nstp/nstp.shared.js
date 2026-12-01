

class DatabaseUnavailableError extends Error {
  constructor(resource, cause) {
    super(`The ${resource} data service is temporarily unavailable.`);
    this.name = 'DatabaseUnavailableError';
    this.statusCode = 503;
    this.code = 'DATABASE_UNAVAILABLE';
    this.cause = cause;
  }
}

export function classifyDatabaseError(error, resource) {
  if (error?.statusCode) return error;
  // Prisma's connection/pool failures are the only errors that should become 503.
  if (['P1000', 'P1001', 'P1002', 'P1008', 'P1017', 'P2024'].includes(error?.code)) return new DatabaseUnavailableError(resource, error);
  if (/\b(connection|database)\b.*\b(lost|unavailable|refused|timeout)\b/i.test(error?.message || '')) return new DatabaseUnavailableError(resource, error);
  if (error?.code === 'P2002') {
    const conflict = new Error('A record with one of these unique values already exists.');
    conflict.statusCode = 409;
    return conflict;
  }
  if (error?.name === 'PrismaClientValidationError') {
    const invalid = new Error('Invalid account data. Please review the required fields.');
    invalid.statusCode = 400;
    return invalid;
  }
  return error;
}

/**
 * The five values the Prisma `NSTPComponentType` enum defines
 * (prisma/schema.prisma). Nothing outside this set may reach the database.
 */
export const NSTP_COMPONENT_TYPES = Object.freeze(['CWTS', 'CWTS_COAST_GUARD', 'LTS', 'MTS_ARMY', 'MTS_NAVY']);

/** Canonical display name for each type, used when a component row must be created. */
export const NSTP_COMPONENT_NAMES = Object.freeze({
  CWTS: 'CWTS',
  CWTS_COAST_GUARD: 'CWTS (Coast Guard)',
  LTS: 'LTS',
  MTS_ARMY: 'MTS (Army)',
  MTS_NAVY: 'MTS (Navy)',
});

/**
 * Resolves a component to its canonical enum value, or `null` when the value is
 * blank or unrecognised.
 *
 * Aliases are intentional, not guessed: the key is normalised by upper-casing,
 * collapsing whitespace to underscores and dropping parentheses, so the five
 * display names the API already accepts on module writes ('MTS (Army)',
 * 'CWTS (Coast Guard)', …) and the five enum spellings map onto the same key.
 * Anything else — blank, 'MTS' with no branch, 'ROTC', a typo — resolves to
 * `null`.
 *
 * This function used to end in an unconditional `return 'CWTS'`. Because CWTS is
 * also the schema default, that turned any unrecognised component in an admin
 * import into a genuine CWTS record, which then appeared on the CWTS
 * coordinator's roster as legitimate data. Callers must now treat `null` as a
 * validation failure; see `requireComponentType`.
 */
export const toComponentType = (component) => {
  if (typeof component !== 'string') return null;
  const key = component.trim().toUpperCase().replace(/\s+/g, '_').replace(/[()]/g, '');
  return NSTP_COMPONENT_TYPES.includes(key) ? key : null;
};

/**
 * Same resolution as `toComponentType`, but raises a 400 instead of returning
 * `null`. Every write path that persists a component uses this so an invalid
 * value can never be silently filed under a real program.
 */
export function requireComponentType(component, field = 'component') {
  const type = toComponentType(component);
  if (type) return type;
  const supplied = typeof component === 'string' ? component.trim() : '';
  const error = new Error(
    `"${supplied || '(blank)'}" is not a recognised NSTP component. Use one of: ${Object.values(NSTP_COMPONENT_NAMES).join(', ')}.`,
  );
  error.statusCode = 400;
  error.code = 'INVALID_COMPONENT';
  error.field = field;
  throw error;
}

export const withDatabase = async (name, operation) => {
  try {
    return await operation();
  } catch (error) {
    // Never substitute empty or in-memory data for official academic records.
    // The error handler deliberately returns a safe, structured 503 response.
    console.warn(`Prisma ${name} operation failed: ${error?.message || error}`);
    throw classifyDatabaseError(error, name);
  }
};
