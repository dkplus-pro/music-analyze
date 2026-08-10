import type { AnalysisResult } from "@analyze-music/music-domain";

export interface MusicAnalyzerInput {
  filePath: string;
  metadata: Record<string, number | string | null | undefined>;
}

export interface MusicAnalyzer {
  analyze(input: MusicAnalyzerInput): Promise<AnalysisResult>;
}
