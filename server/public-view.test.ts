import { describe, expect, it } from "vitest";
import { publicDrink, publicSettings } from "./public-view";

describe("publicDrink", () => {
  const drink = {
    id: "d1",
    name: "Martini",
    description: "Cold and clear",
    recipe: "2.5 oz gin\n0.5 oz vermouth",
    ingredientIds: ["i1", "i2"],
    missingIngredients: ["Lemons"],
    isMakeable: false,
    isOutOfStock: false,
  };

  it("drops the recipe and ingredient ids, keeps what the guest menu shows", () => {
    expect(publicDrink(drink)).toEqual({
      id: "d1",
      name: "Martini",
      description: "Cold and clear",
      missingIngredients: ["Lemons"],
      isMakeable: false,
      isOutOfStock: false,
    });
  });

  it("does not change the object it was given", () => {
    publicDrink(drink);
    expect(drink.recipe).toBe("2.5 oz gin\n0.5 oz vermouth");
  });
});

describe("publicSettings", () => {
  it("keeps branding and QR style, drops thresholds and the rate limit", () => {
    const settings = {
      id: "default",
      waitingWarningMinutes: 3,
      waitingUrgentMinutes: 5,
      brandingLogoUrl: "/objects/uploads/x",
      welcomeMessage: "Hello",
      headlineFont: "playfair",
      bodyFont: "inter",
      qrDotStyle: "dots",
      qrEyeStyle: "rounded",
      orderRateLimitPerHour: 10,
      updatedAt: "2026-12-27T00:00:00.000Z",
    };
    expect(publicSettings(settings)).toEqual({
      id: "default",
      brandingLogoUrl: "/objects/uploads/x",
      welcomeMessage: "Hello",
      headlineFont: "playfair",
      bodyFont: "inter",
      qrDotStyle: "dots",
      qrEyeStyle: "rounded",
    });
  });
});
