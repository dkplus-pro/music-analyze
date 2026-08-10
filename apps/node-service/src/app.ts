import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";

import { patchMusicRequestSchema, importMusicRequestSchema } from "@analyze-music/contracts";
import { analysisJobs, musicTracks, type Database } from "@analyze-music/database";
import { count, eq, like, or } from "drizzle-orm";
import Fastify from "fastify";

import { createAnalysisQueue } from "./services/analysis-queue.js";
import type { MusicAnalyzer } from "./services/analysis-service.js";
import { createImportService } from "./services/import-service.js";

interface BuildAppOptions {
  analyzer?: MusicAnalyzer;
  database: Database;
  processAnalysisImmediately?: boolean;
  storageRoot: string;
}

export async function buildApp({
  analyzer,
  database,
  processAnalysisImmediately = false,
  storageRoot
}: BuildAppOptions) {
  const app = Fastify({ logger: false });
  const importer = createImportService({ database, storageRoot });
  const analysisQueue = analyzer ? createAnalysisQueue({ analyzer, database }) : undefined;

  app.get("/api/health", async () => ({ status: "ok" }));

  app.post("/api/import", async (request, reply) => {
    const parsed = importMusicRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid import request", issues: parsed.error.issues });
    }

    const result = await importer.importFile(parsed.data);
    return reply.code(result.kind === "IMPORTED" ? 201 : 200).send(result);
  });

  app.get("/api/music", async (request) => {
    const query = request.query as { limit?: string; offset?: string; search?: string };
    const limit = withinRange(query.limit, 50, 1, 100);
    const offset = withinRange(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const search = query.search?.trim();
    const where = search
      ? or(
          like(musicTracks.title, `%${search}%`),
          like(musicTracks.originalFilename, `%${search}%`)
        )
      : undefined;
    const listQuery = database.db.select().from(musicTracks);
    const totalQuery = database.db.select({ total: count() }).from(musicTracks);
    const [items, totals] = await Promise.all([
      where
        ? listQuery.where(where).limit(limit).offset(offset)
        : listQuery.limit(limit).offset(offset),
      where ? totalQuery.where(where) : totalQuery
    ]);

    return {
      items: items.map((track) => ({ ...track, analysisStatus: "NONE" as const })),
      total: Number(totals[0]?.total ?? 0)
    };
  });

  app.get("/api/music/:id", async (request, reply) => {
    const track = await findTrack(database, (request.params as { id: string }).id);
    if (!track) {
      return reply.code(404).send({ error: "Music track not found" });
    }
    return { ...track, analysisStatus: "NONE" as const };
  });

  app.patch("/api/music/:id", async (request, reply) => {
    const parsed = patchMusicRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid music update", issues: parsed.error.issues });
    }
    const id = (request.params as { id: string }).id;
    const track = await findTrack(database, id);
    if (!track) {
      return reply.code(404).send({ error: "Music track not found" });
    }

    await database.db
      .update(musicTracks)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(musicTracks.id, id));
    const updated = await findTrack(database, id);
    return { ...updated!, analysisStatus: "NONE" as const };
  });

  app.delete("/api/music/:id", async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const track = await findTrack(database, id);
    if (!track) {
      return reply.code(404).send({ error: "Music track not found" });
    }

    await rm(track.managedPath, { force: true });
    await database.db.delete(musicTracks).where(eq(musicTracks.id, id));
    return reply.code(204).send();
  });

  app.post("/api/music/:id/analyze", async (request, reply) => {
    if (!analysisQueue) {
      return reply.code(503).send({ error: "Music analysis is not configured" });
    }
    const trackId = (request.params as { id: string }).id;
    if (!(await findTrack(database, trackId))) {
      return reply.code(404).send({ error: "Music track not found" });
    }
    const job = await analysisQueue.enqueue(trackId);
    const outcome = processAnalysisImmediately ? await analysisQueue.processNext() : job;
    return reply.code(202).send(outcome ?? job);
  });

  app.get("/api/analysis-jobs", async () => database.db.select().from(analysisJobs));

  app.post("/api/analysis-jobs/:id/retry", async (request, reply) => {
    if (!analysisQueue) {
      return reply.code(503).send({ error: "Music analysis is not configured" });
    }
    const jobId = (request.params as { id: string }).id;
    try {
      const job = await analysisQueue.retry(jobId);
      const outcome = processAnalysisImmediately ? await analysisQueue.processNext() : job;
      return reply.code(202).send(outcome ?? job);
    } catch (error) {
      return reply
        .code(409)
        .send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/music/:id/audio", async (request, reply) => {
    const track = await findTrack(database, (request.params as { id: string }).id);
    if (!track) {
      return reply.code(404).send({ error: "Music track not found" });
    }

    const file = await stat(track.managedPath);
    const range = parseRange(request.headers.range, file.size);
    if (range === "invalid") {
      return reply.code(416).header("content-range", `bytes */${file.size}`).send();
    }

    if (!range) {
      return reply
        .code(200)
        .header("accept-ranges", "bytes")
        .header("content-length", file.size)
        .type(contentType(track.format))
        .send(createReadStream(track.managedPath));
    }

    return reply
      .code(206)
      .header("accept-ranges", "bytes")
      .header("content-length", range.end - range.start + 1)
      .header("content-range", `bytes ${range.start}-${range.end}/${file.size}`)
      .type(contentType(track.format))
      .send(createReadStream(track.managedPath, range));
  });

  return app;
}

async function findTrack(database: Database, id: string) {
  const tracks = await database.db
    .select()
    .from(musicTracks)
    .where(eq(musicTracks.id, id))
    .limit(1);
  return tracks[0];
}

function withinRange(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number
) {
  const number = Number(value);
  if (!Number.isInteger(number)) {
    return fallback;
  }
  return Math.min(Math.max(number, minimum), maximum);
}

function parseRange(header: string | undefined, size: number) {
  if (!header) {
    return null;
  }
  const matched = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!matched) {
    return "invalid" as const;
  }
  const start = matched[1] === "" ? 0 : Number(matched[1]);
  const end = matched[2] === "" ? size - 1 : Math.min(Number(matched[2]), size - 1);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    start >= size
  ) {
    return "invalid" as const;
  }
  return { end, start };
}

function contentType(format: string) {
  return format === "mp3" ? "audio/mpeg" : "application/octet-stream";
}
