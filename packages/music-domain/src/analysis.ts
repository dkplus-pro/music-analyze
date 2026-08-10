import { z } from "zod";

import { cinematicStyleValues, narrativeFunctionValues, primaryEmotionValues } from "./taxonomy.js";

const scoreSchema = z.number().int().min(1).max(10);

export const analysisResultSchema = z.object({
  primaryEmotion: z.enum(primaryEmotionValues),
  secondaryEmotions: z.array(z.enum(primaryEmotionValues)).default([]),
  valence: z.number().min(-5).max(5).optional(),
  arousal: scoreSchema.optional(),
  tension: scoreSchema.optional(),
  narrativeFunctions: z.array(z.enum(narrativeFunctionValues)),
  cinematicStyles: z.array(z.enum(cinematicStyleValues)),
  cinematicScore: scoreSchema,
  scale: scoreSchema.optional(),
  epicness: scoreSchema.optional(),
  intimacy: scoreSchema.optional(),
  summary: z.string().trim().min(1)
});

export type AnalysisResult = z.infer<typeof analysisResultSchema>;

export function effectiveValue<T>(manual: T | null | undefined, ai: T | null | undefined) {
  return manual ?? ai;
}
