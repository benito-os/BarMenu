import { describe, it, expect } from "vitest";
import { ingredientUpdateSchema } from "@shared/validation";
import { ingredientUpdatePayload, type IngredientFormValues } from "./ingredientForm";

const opened: IngredientFormValues = {
  name: "Campari",
  category: "Liqueur",
  unit: "bottles",
  onHand: 4,
  parLevel: 2,
};

describe("ingredientUpdatePayload", () => {
  it("leaves out stock and par level the owner did not touch", () => {
    const payload = ingredientUpdatePayload({ ...opened, name: "Campari 1L" }, opened);
    expect(payload).toEqual({ name: "Campari 1L", category: "Liqueur", unit: "bottles" });
    expect(ingredientUpdateSchema.safeParse(payload).success).toBe(true);
  });

  it("sends a changed stock count", () => {
    const payload = ingredientUpdatePayload({ ...opened, onHand: 0 }, opened);
    expect(payload).toHaveProperty("onHand", 0);
    expect(payload).not.toHaveProperty("parLevel");
    expect(ingredientUpdateSchema.safeParse(payload).success).toBe(true);
  });

  it("sends a changed par level", () => {
    const payload = ingredientUpdatePayload({ ...opened, parLevel: 6 }, opened);
    expect(payload).toHaveProperty("parLevel", 6);
    expect(payload).not.toHaveProperty("onHand");
  });

  it("leaves out a count changed and then put back", () => {
    const edited = { ...opened, onHand: 9 };
    const payload = ingredientUpdatePayload({ ...edited, onHand: 4 }, opened);
    expect(payload).not.toHaveProperty("onHand");
  });

  it("sends the text fields even when nothing changed", () => {
    expect(ingredientUpdatePayload(opened, opened)).toEqual({
      name: "Campari",
      category: "Liqueur",
      unit: "bottles",
    });
  });

  it("sends a cleared category as null", () => {
    const payload = ingredientUpdatePayload({ ...opened, category: "" }, opened);
    expect(payload.category).toBeNull();
    expect(ingredientUpdateSchema.safeParse(payload).success).toBe(true);
  });
});
