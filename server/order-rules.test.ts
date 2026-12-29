import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { clearedFields, completionFields, mocktailProblem } from "./order-rules";

const SENTENCE = "This drink has no mocktail version. Untick the mocktail option and try again.";
const spirit = { isMocktail: false, canBeMocktail: false };

describe("mocktailProblem", () => {
  it("refuses a mocktail order for a drink with no mocktail version", () => {
    expect(mocktailProblem(spirit, true)).toBe(SENTENCE);
  });

  it("accepts a drink that can be made as a mocktail, or already is one", () => {
    expect(mocktailProblem({ isMocktail: false, canBeMocktail: true }, true)).toBeUndefined();
    expect(mocktailProblem({ isMocktail: true, canBeMocktail: false }, true)).toBeUndefined();
  });

  it("says nothing when no mocktail was asked for", () => {
    expect(mocktailProblem(spirit, false)).toBeUndefined();
    expect(mocktailProblem(spirit, undefined)).toBeUndefined();
  });

  // The dashboard's edit form sends asMocktail on every save and hides the
  // box for a drink without the option, so refusing a value the order already
  // has would leave its name and notes impossible to edit.
  it("lets an order that is already a mocktail keep the flag", () => {
    expect(mocktailProblem(spirit, true, true)).toBeUndefined();
    expect(mocktailProblem(spirit, true, false)).toBe(SENTENCE);
  });
});

describe("completionFields", () => {
  it("stamps served and cancelled orders with the database's clock", () => {
    for (const status of ["served", "cancelled"]) {
      const { completedAt } = completionFields(status);
      expect(new PgDialect().sqlToQuery(completedAt!).sql).toBe("now()");
    }
  });

  it("leaves completedAt alone for open statuses", () => {
    expect(completionFields("requested")).toEqual({});
    expect(completionFields("in_progress")).toEqual({});
  });
});

describe("clearedFields", () => {
  it("writes only the time cleared, from the database's clock", () => {
    const fields = clearedFields();
    expect(Object.keys(fields)).toEqual(["clearedAt"]);
    expect(new PgDialect().sqlToQuery(fields.clearedAt).sql).toBe("now()");
  });
});
