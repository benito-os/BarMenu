import { describe, expect, it } from "vitest";
import { apiErrorMessage } from "./apiError";

const failed = (body: string) => new Error(body);

describe("apiErrorMessage", () => {
  it("shows the server's error text, not the JSON around it", () => {
    const body = JSON.stringify({ error: 'Another menu already uses the slug "fall". Choose a different slug.', code: "MENU_SLUG_TAKEN" });
    expect(apiErrorMessage(failed(body), "Failed to create menu")).toBe(
      'Another menu already uses the slug "fall". Choose a different slug.',
    );
  });

  it("prefers the first validation detail, which names the field", () => {
    const body = JSON.stringify({ error: "Invalid menu data", details: [{ message: "Slug is required." }, { message: "second" }] });
    expect(apiErrorMessage(failed(body), "fallback")).toBe("Slug is required.");
  });

  it("falls back when the body has nothing usable", () => {
    expect(apiErrorMessage(failed(JSON.stringify({ error: "  " })), "fallback")).toBe("fallback");
    expect(apiErrorMessage(failed(JSON.stringify({ details: [] })), "fallback")).toBe("fallback");
    expect(apiErrorMessage(failed("<!doctype html><title>502</title>"), "fallback")).toBe("fallback");
    expect(apiErrorMessage(failed("x".repeat(500)), "fallback")).toBe("fallback");
    expect(apiErrorMessage(new Error(""), "fallback")).toBe("fallback");
    expect(apiErrorMessage(undefined, "fallback")).toBe("fallback");
  });

  it("passes through a short plain-text body", () => {
    expect(apiErrorMessage(failed("Too many requests"), "fallback")).toBe("Too many requests");
  });

  // Real bodies from server/routes.ts.
  it("handles the login 401 body", () => {
    const body = JSON.stringify({ error: "Invalid credentials" });
    expect(apiErrorMessage(failed(body), "Invalid password")).toBe("Invalid credentials");
  });

  it("handles the login rate-limit 429 body", () => {
    const body = JSON.stringify({ error: "Too many login attempts. Please try again in 15 minutes." });
    expect(apiErrorMessage(failed(body), "Invalid password")).toBe(
      "Too many login attempts. Please try again in 15 minutes.",
    );
  });

  it("handles the import 400 bodies, including the extra rows field", () => {
    const body = JSON.stringify({ error: "CSV exceeds row limit of 5000", rows: 6000 });
    expect(apiErrorMessage(failed(body), "Unknown error")).toBe("CSV exceeds row limit of 5000");
    expect(apiErrorMessage(failed(JSON.stringify({ error: "CSV is empty" })), "Unknown error")).toBe("CSV is empty");
  });
});
