import { describe, expect, it } from "vitest";

import { createBailianAnalyzer } from "../src/services/bailian-analyzer.js";

describe("Bailian analyzer", () => {
  it("rejects an unsupported taxonomy value inside fenced JSON", async () => {
    const analyzer = createBailianAnalyzer({
      complete: async () =>
        '```json\n{"primaryEmotion":"Invented","narrativeFunctions":[],"cinematicStyles":[],"cinematicScore":8,"summary":"x"}\n```'
    });

    await expect(
      analyzer.analyze({ filePath: "/tmp/sample.mp3", metadata: { format: "mp3" } })
    ).rejects.toThrow("primaryEmotion");
  });
});
