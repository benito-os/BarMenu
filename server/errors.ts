export type StorageErrorCode =
  | "DRINK_NOT_FOUND"
  | "MENU_MISMATCH"
  | "DRINK_INACTIVE"
  | "DRINK_OUT_OF_STOCK"
  | "DRINK_INGREDIENTS_UNAVAILABLE"
  | "MOCKTAIL_NOT_OFFERED"
  | "ORDER_INSERT_FAILED"
  | "DRINK_UPDATE_MISMATCH"
  | "DRINK_DELETE_MISMATCH"
  | "MENU_SLUG_TAKEN"
  | "MENU_NOT_FOUND"
  | "INGREDIENT_NOT_FOUND";

export class StorageError extends Error {
  constructor(
    message: string,
    public readonly options: {
      status: number;
      code: StorageErrorCode;
      context?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = "StorageError";
  }
}

export function isStorageError(error: unknown): error is StorageError {
  return error instanceof StorageError;
}

/**
 * True when a database error is a unique-constraint violation (Postgres
 * SQLSTATE 23505). Drizzle wraps the driver's error and keeps the original
 * in `cause`, so both levels are checked. Pass `constraint` to match one
 * constraint by name.
 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (candidate.code === "23505") {
      return constraint === undefined || candidate.constraint === constraint;
    }
    current = candidate.cause;
  }
  return false;
}

/**
 * The name of the foreign-key constraint a database error violated (Postgres
 * SQLSTATE 23503), or undefined if it is not that kind of error. Like
 * isUniqueViolation, it looks at the error and at Drizzle's `cause`.
 */
export function foreignKeyViolation(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (candidate.code === "23503") {
      return typeof candidate.constraint === "string" ? candidate.constraint : "";
    }
    current = candidate.cause;
  }
  return undefined;
}
