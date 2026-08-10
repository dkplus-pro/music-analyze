import { describe, expect, it } from "vitest";

import { analysisResultSchema, effectiveValue } from "../src/index";

describe("analysisResultSchema", () => {
  it("accepts a fixed-taxonomy analysis result", () => {
    expect(
      analysisResultSchema.safeParse({
        primaryEmotion: "Nostalgic",
        narrativeFunctions: ["Memory"],
        cinematicStyles: ["Drama"],
        cinematicScore: 8,
        summary: "Warm piano"
      }).success
    ).toBe(true);
  });

  it("rejects an invented primary emotion", () => {
    expect(
      analysisResultSchema.safeParse({
        primaryEmotion: "Invented",
        narrativeFunctions: [],
        cinematicStyles: [],
        cinematicScore: 8,
        summary: "x"
      }).success
    ).toBe(false);
  });
});

describe("effectiveValue", () => {
  it("uses an operator override instead of the AI value", () => {
    expect(effectiveValue("Nostalgic", "Sad")).toBe("Nostalgic");
  });
});
