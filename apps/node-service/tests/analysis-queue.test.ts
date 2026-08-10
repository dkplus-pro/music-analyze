import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  analysisJobs,
  createDatabase,
  musicAnalysis,
  musicFeatures,
  musicSegments,
  musicTracks
} from "@analyze-music/database";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createAnalysisQueue } from "../src/services/analysis-queue.js";

describe("analysis queue", () => {
  let database: Awaited<ReturnType<typeof createDatabase>>;
  let temporaryRoot: string;

  beforeEach(async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), "analyze-music-analysis-"));
    database = await createDatabase({ url: `file:${join(temporaryRoot, "music.db")}` });
    await database.db.insert(musicTracks).values({
      id: randomUUID(),
      fileHash: randomUUID(),
      fileSize: 1,
      format: "mp3",
      managedPath: join(temporaryRoot, "sample.mp3"),
      originalFilename: "sample.mp3",
      sourcePath: join(temporaryRoot, "sample.mp3"),
      title: "sample"
    });
  });

  afterEach(async () => {
    database.close();
    await rm(temporaryRoot, { force: true, recursive: true });
  });

  it("records a failed analysis and completes it after an explicit retry", async () => {
    const [track] = await database.db.select().from(musicTracks);
    let attempts = 0;
    const queue = createAnalysisQueue({
      analyzer: {
        analyze: async () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error("temporary analyzer failure");
          }
          return {
            cinematicScore: 8,
            cinematicStyles: ["Drama"],
            dialogueFriendly: 9,
            instrumentation: ["Piano", "Strings"],
            narrativeFunctions: ["Memory"],
            primaryEmotion: "Nostalgic",
            recommendedScenes: ["人物回忆"],
            secondaryEmotions: [],
            segments: [
              { description: "Piano opening", endMs: 14_000, startMs: 0, type: "Intro" },
              { description: "Emotional arrival", endMs: 80_000, startMs: 14_000, type: "Climax" }
            ],
            summary: "Warm piano"
          };
        }
      },
      database,
      featureAnalyzer: {
        analyze: async () => ({
          beatPositions: [0.4, 1.2],
          bpm: 76.4,
          dynamicRange: 12.1,
          energyCurve: [0.1, 0.9],
          extractor: "test",
          key: "D",
          loudness: -16.3,
          mode: "minor"
        })
      }
    });

    const job = await queue.enqueue(track!.id);
    await queue.processNext();

    expect(await database.db.select().from(analysisJobs)).toMatchObject([
      { errorMessage: "temporary analyzer failure", id: job.id, status: "FAILED" }
    ]);

    await queue.retry(job.id);
    await queue.processNext();

    expect(await database.db.select().from(analysisJobs)).toMatchObject([
      { id: job.id, status: "COMPLETED" }
    ]);
    expect(await database.db.select().from(musicAnalysis)).toMatchObject([
      {
        dialogueFriendly: 9,
        instrumentation: ["Piano", "Strings"],
        musicId: track!.id,
        primaryEmotion: "Nostalgic",
        recommendedScenes: ["人物回忆"],
        summary: "Warm piano"
      }
    ]);
    expect(await database.db.select().from(musicTracks)).toMatchObject([
      { bpm: 76.4, id: track!.id, musicalKey: "D", musicalMode: "minor" }
    ]);
    expect(await database.db.select().from(musicFeatures)).toMatchObject([
      { bpm: 76.4, extractor: "test", musicId: track!.id }
    ]);
    expect(await database.db.select().from(musicSegments)).toMatchObject([
      { musicId: track!.id, startMs: 0, type: "Intro" },
      { endMs: 80_000, musicId: track!.id, type: "Climax" }
    ]);
  });

  it("still completes AI analysis when local feature extraction is unavailable", async () => {
    const [track] = await database.db.select().from(musicTracks);
    const queue = createAnalysisQueue({
      analyzer: {
        analyze: async () => ({
          cinematicScore: 8,
          cinematicStyles: ["Drama"],
          narrativeFunctions: ["Memory"],
          primaryEmotion: "Nostalgic",
          secondaryEmotions: [],
          summary: "Warm piano"
        })
      },
      database,
      featureAnalyzer: {
        analyze: async () => {
          throw new Error("No module named 'librosa'");
        }
      }
    });

    const job = await queue.enqueue(track!.id);
    await queue.processNext();

    expect(await database.db.select().from(analysisJobs)).toMatchObject([
      { errorMessage: null, id: job.id, status: "COMPLETED" }
    ]);
    expect(await database.db.select().from(musicAnalysis)).toMatchObject([
      { musicId: track!.id, primaryEmotion: "Nostalgic" }
    ]);
  });
});
