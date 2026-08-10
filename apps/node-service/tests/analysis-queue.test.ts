import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { analysisJobs, createDatabase, musicAnalysis, musicTracks } from "@analyze-music/database";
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
            narrativeFunctions: ["Memory"],
            primaryEmotion: "Nostalgic",
            secondaryEmotions: [],
            summary: "Warm piano"
          };
        }
      },
      database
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
      { musicId: track!.id, primaryEmotion: "Nostalgic", summary: "Warm piano" }
    ]);
  });
});
