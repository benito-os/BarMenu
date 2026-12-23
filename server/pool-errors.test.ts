import { EventEmitter } from "events";
import { describe, expect, it } from "vitest";
import { keepAliveOnPoolError } from "./pool-errors";

describe("keepAliveOnPoolError", () => {
  it("shows the problem: an unhandled pool error is thrown, which would end the process", () => {
    const pool = new EventEmitter();
    expect(() => pool.emit("error", new Error("Connection terminated unexpectedly"))).toThrow(
      "Connection terminated unexpectedly",
    );
  });

  it("with the handler attached, the error is logged and nothing is thrown", () => {
    const pool = new EventEmitter();
    const lines: string[] = [];
    keepAliveOnPoolError(pool, (line) => lines.push(line));

    expect(() => pool.emit("error", new Error("Connection terminated unexpectedly"))).not.toThrow();
    expect(() => pool.emit("error", "socket hang up")).not.toThrow();

    expect(lines).toEqual([
      "[db] idle connection dropped (Error: Connection terminated unexpectedly). The pool will reconnect on the next query.",
      "[db] idle connection dropped (Error: socket hang up). The pool will reconnect on the next query.",
    ]);
  });

  it("logs the message only, not other fields on the error", () => {
    const pool = new EventEmitter();
    const lines: string[] = [];
    keepAliveOnPoolError(pool, (line) => lines.push(line));
    const error = Object.assign(new Error("terminated"), { connectionString: "postgresql://user:hunter2@host/db" });
    pool.emit("error", error);
    expect(lines[0]).not.toContain("hunter2");
  });
});
