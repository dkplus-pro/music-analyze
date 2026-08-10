import { mkdtemp, readFile, rm } from "node:fs/promises";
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
            dialogueFriendly: 9,
            instrumentation: ["Piano"],
            narrativeFunctions: ["Memory"],
            primaryEmotion: "Nostalgic",
            recommendedScenes: ["人物回忆"],
            secondaryEmotions: [],
            segments: [{ description: "Piano opening", endMs: 20_000, startMs: 0, type: "Intro" }],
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
      },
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

    const waveform = await app.inject({
      method: "GET",
      url: `/api/music/${importResult.trackId}/waveform`
    });
    expect(waveform.statusCode).toBe(200);
    expect(waveform.json()).toMatchObject({ durationMs: expect.any(Number), sampleRate: 8_000 });
    expect((waveform.json() as { peaks: number[] }).peaks.length).toBeGreaterThan(100);

    expect(
      (await app.inject({ method: "DELETE", url: `/api/music/${importResult.trackId}` })).statusCode
    ).toBe(204);
    expect(
      (await app.inject({ method: "GET", url: `/api/music/${importResult.trackId}` })).statusCode
    ).toBe(404);
  });

  it("imports an audio file supplied by the browser as multipart form data", async () => {
    const boundary = "----analyze-music-boundary";
    const audio = await readFile(samplePath);
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="10 希望.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n`
      ),
      audio,
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ]);

    const response = await app.inject({
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      method: "POST",
      payload,
      url: "/api/import"
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ kind: "IMPORTED" });
  });

  it("tracks a browser import session across its manifest and file upload", async () => {
    const audio = await readFile(samplePath);
    const session = await app.inject({ method: "POST", url: "/api/import-sessions" });
    expect(session.statusCode).toBe(201);
    const { id: sessionId } = session.json() as { id: string };

    const manifest = await app.inject({
      method: "POST",
      payload: { files: [{ clientId: "cue-001", name: "10 希望.mp3", size: audio.length }] },
      url: `/api/import-sessions/${sessionId}/manifest`
    });
    expect(manifest.statusCode).toBe(200);
    expect(manifest.json()).toMatchObject({ accepted: 1, rejected: 0, status: "IMPORTING" });

    const uploaded = await app.inject({
      headers: { "content-type": "multipart/form-data; boundary=----session-boundary" },
      method: "POST",
      payload: multipartPayload("----session-boundary", audio, "10 希望.mp3"),
      url: `/api/import-sessions/${sessionId}/files/cue-001`
    });
    expect(uploaded.statusCode).toBe(201);
    expect(uploaded.json()).toMatchObject({ kind: "IMPORTED" });

    const progress = await app.inject({ method: "GET", url: `/api/import-jobs/${sessionId}` });
    expect(progress.json()).toMatchObject({
      counts: { completed: 1, duplicate: 0, failed: 0, total: 1 },
      files: [{ clientId: "cue-001", name: "10 希望.mp3", status: "IMPORTED" }],
      id: sessionId,
      status: "COMPLETED"
    });

    const duplicateManifest = await app.inject({
      method: "POST",
      payload: { files: [{ clientId: "cue-001", name: "10 希望.mp3", size: audio.length }] },
      url: `/api/import-sessions/${sessionId}/manifest`
    });
    expect(duplicateManifest.statusCode).toBe(409);
  });

  it("sends the current import-session state over SSE", async () => {
    const session = await app.inject({ method: "POST", url: "/api/import-sessions" });
    const { id: sessionId } = session.json() as { id: string };
    const origin = await app.listen({ host: "127.0.0.1", port: 0 });

    const response = await fetch(`${origin}/api/import-jobs/${sessionId}/events`);
    const reader = response.body?.getReader();
    const event = await reader?.read();
    await reader?.cancel();

    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(new TextDecoder().decode(event?.value)).toContain("event: progress");
    expect(new TextDecoder().decode(event?.value)).toContain(`"id":"${sessionId}"`);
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

    const resolvedTrack = (
      await app.inject({ method: "GET", url: `/api/music/${trackId}` })
    ).json();
    expect(resolvedTrack).toMatchObject({
      analysisStatus: "COMPLETED",
      cinematicScore: 8,
      cinematicStyles: ["Drama"],
      bpm: 76.4,
      dialogueFriendly: 9,
      instrumentation: ["Piano"],
      musicalKey: "D",
      narrativeFunctions: ["Memory"],
      primaryEmotion: "Nostalgic",
      recommendedScenes: ["人物回忆"],
      segments: [{ type: "Intro" }],
      summary: "Warm piano"
    });

    const filtered = await app.inject({
      method: "GET",
      url: "/api/music?primaryEmotion=Nostalgic&cinematicStyle=Drama&narrative=Memory&status=COMPLETED"
    });
    expect(filtered.json()).toMatchObject({ items: [{ id: trackId }], total: 1 });

    await app.inject({
      method: "PATCH",
      url: `/api/music/${trackId}`,
      payload: { manualPrimaryEmotion: "Warm" }
    });
    expect(
      (await app.inject({ method: "GET", url: "/api/music?primaryEmotion=Warm" })).json()
    ).toMatchObject({ items: [{ id: trackId }], total: 1 });

    const repeated = await app.inject({ method: "POST", url: `/api/music/${trackId}/analyze` });
    expect(repeated.statusCode).toBe(409);
    expect(repeated.json()).toMatchObject({
      error: "Music has already been analyzed successfully"
    });

    const repeatedBatch = await app.inject({
      method: "POST",
      payload: { trackIds: [trackId] },
      url: "/api/music/batch-analyze"
    });
    expect(repeatedBatch.statusCode).toBe(202);
    expect(repeatedBatch.json()).toMatchObject({ jobs: [], queued: 0, skipped: 1 });
  });

  it("queues a selected batch of tracks through one endpoint", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/api/import",
      payload: { originalFilename: "10 希望.mp3", sourcePath: samplePath }
    });
    const firstTrack = (first.json() as { trackId: string }).trackId;

    const batch = await app.inject({
      method: "POST",
      payload: { trackIds: [firstTrack] },
      url: "/api/music/batch-analyze"
    });

    expect(batch.statusCode).toBe(202);
    expect(batch.json()).toMatchObject({ jobs: [{ trackId: firstTrack }], queued: 1 });
  });

  it("reports when Feishu synchronization has not been configured", async () => {
    expect((await app.inject({ method: "GET", url: "/api/feishu/status" })).json()).toMatchObject({
      configured: false
    });
    expect((await app.inject({ method: "POST", url: "/api/feishu/sync" })).statusCode).toBe(503);
  });
});

function multipartPayload(boundary: string, audio: Buffer, filename: string) {
  return Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="${filename}"\r\nContent-Type: audio/mpeg\r\n\r\n`
    ),
    audio,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
}
