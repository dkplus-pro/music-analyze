import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createDatabase } from "@analyze-music/database";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";

const samplePath = fileURLToPath(
  new URL("../../../tests/sample/10%20%E5%B8%8C%E6%9C%9B.mp3", import.meta.url)
);

describe("music HTTP API", () => {
  let temporaryRoot: string;
  let database: Awaited<ReturnType<typeof createDatabase>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeEach(async () => {
    temporaryRoot = await mkdtemp(join(tmpdir(), "analyze-music-api-"));
    database = await createDatabase({ url: `file:${join(temporaryRoot, "music.db")}` });
    let analysisAttempts = 0;
    app = await buildApp({
      analyzer: {
        analyze: async () => {
          analysisAttempts += 1;
          if (analysisAttempts === 1) {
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
      database,
      processAnalysisImmediately: true,
      storageRoot: join(temporaryRoot, "music")
    });
  });

  afterEach(async () => {
    await app.close();
    database.close();
    await rm(temporaryRoot, { force: true, recursive: true });
  });

  it("imports, filters, and serves a requested audio byte range", async () => {
    expect((await app.inject({ method: "GET", url: "/api/health" })).json()).toEqual({
      status: "ok"
    });

    const imported = await app.inject({
      method: "POST",
      url: "/api/import",
      payload: { originalFilename: "10 希望.mp3", sourcePath: samplePath }
    });
    expect(imported.statusCode).toBe(201);
    const importResult = imported.json() as { trackId: string };

    const music = await app.inject({ method: "GET", url: "/api/music?search=10" });
    expect(music.statusCode).toBe(200);
    expect(music.json()).toMatchObject({
      items: [{ id: importResult.trackId, title: "10 希望" }],
      total: 1
    });

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/music/${importResult.trackId}`,
      payload: { manualPrimaryEmotion: "Nostalgic" }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      id: importResult.trackId,
      manualPrimaryEmotion: "Nostalgic"
    });

    const audio = await app.inject({
      method: "GET",
      url: `/api/music/${importResult.trackId}/audio`,
      headers: { range: "bytes=0-31" }
    });
    expect(audio.statusCode).toBe(206);
    expect(audio.headers["content-range"]).toMatch(/^bytes 0-31\/\d+$/);
    expect(audio.rawPayload).toHaveLength(32);

    expect(
      (await app.inject({ method: "DELETE", url: `/api/music/${importResult.trackId}` })).statusCode
    ).toBe(204);
    expect(
      (await app.inject({ method: "GET", url: `/api/music/${importResult.trackId}` })).statusCode
    ).toBe(404);
  });

  it("retries a failed analysis job through the API", async () => {
    const imported = await app.inject({
      method: "POST",
      url: "/api/import",
      payload: { originalFilename: "10 希望.mp3", sourcePath: samplePath }
    });
    const { trackId } = imported.json() as { trackId: string };

    const queued = await app.inject({ method: "POST", url: `/api/music/${trackId}/analyze` });
    expect(queued.statusCode).toBe(202);
    const { id: jobId } = queued.json() as { id: string };
    expect((await app.inject({ method: "GET", url: "/api/analysis-jobs" })).json()).toMatchObject([
      { id: jobId, status: "FAILED" }
    ]);

    expect(
      (await app.inject({ method: "POST", url: `/api/analysis-jobs/${jobId}/retry` })).json()
    ).toMatchObject({
      id: jobId,
      status: "COMPLETED"
    });
    expect((await app.inject({ method: "GET", url: "/api/analysis-jobs" })).json()).toMatchObject([
      { id: jobId, status: "COMPLETED" }
    ]);
  });
});
