/**
 * Keep the server alive when the database drops an idle connection.
 *
 * A connection pool emits an "error" event when a client that is sitting
 * idle in the pool fails, which is routine on serverless Postgres: the
 * database closes idle connections and suspends itself. In Node, an "error"
 * event with no listener is thrown as an uncaught exception, which ends the
 * process. With a listener the pool simply discards that client and opens a
 * new one on the next query.
 *
 * Only the error's name and message are logged, never the error object: it
 * can carry connection details.
 */
export interface ErrorEmitter {
  on(event: "error", listener: (error: unknown) => void): unknown;
}

export function keepAliveOnPoolError(
  pool: ErrorEmitter,
  log: (line: string) => void = console.error,
): void {
  pool.on("error", (error) => {
    const name = error instanceof Error ? error.name : "Error";
    const message = error instanceof Error ? error.message : String(error);
    log(`[db] idle connection dropped (${name}: ${message}). The pool will reconnect on the next query.`);
  });
}
