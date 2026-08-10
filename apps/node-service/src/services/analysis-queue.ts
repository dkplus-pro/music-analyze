import { randomUUID } from "node:crypto";

import { analysisResultSchema } from "@analyze-music/music-domain";
import { analysisJobs, musicAnalysis, musicTracks, type Database } from "@analyze-music/database";
import { eq, sql } from "drizzle-orm";

import type { MusicAnalyzer } from "./analysis-service.js";

interface AnalysisQueueOptions {
  analyzer: MusicAnalyzer;
  database: Database;
}

export function createAnalysisQueue({ analyzer, database }: AnalysisQueueOptions) {
  return {
    enqueue: async (trackId: string) => {
      const id = randomUUID();
      await database.db.insert(analysisJobs).values({ id, status: "QUEUED", trackId });
      return { id, status: "QUEUED" as const, trackId };
    },

    processNext: async () => {
      const jobs = await database.db
        .select()
        .from(analysisJobs)
        .where(eq(analysisJobs.status, "QUEUED"))
        .limit(1);
      const job = jobs[0];
      if (!job) {
        return null;
      }

      await database.db
        .update(analysisJobs)
        .set({
          attempts: sql`${analysisJobs.attempts} + 1`,
          status: "EXTRACTING",
          updatedAt: new Date()
        })
        .where(eq(analysisJobs.id, job.id));

      try {
        const tracks = await database.db
          .select()
          .from(musicTracks)
          .where(eq(musicTracks.id, job.trackId))
          .limit(1);
        const track = tracks[0];
        if (!track) {
          throw new Error(`Music track ${job.trackId} does not exist`);
        }

        await updateStatus(database, job.id, "AI_ANALYZING");
        const result = analysisResultSchema.parse(
          await analyzer.analyze({
            filePath: track.managedPath,
            metadata: {
              bitRate: track.bitRate,
              channels: track.channels,
              durationMs: track.durationMs,
              format: track.format,
              sampleRate: track.sampleRate
            }
          })
        );
        await updateStatus(database, job.id, "VALIDATING");
        await database.db.insert(musicAnalysis).values({
          id: randomUUID(),
          musicId: track.id,
          primaryEmotion: result.primaryEmotion,
          secondaryEmotions: result.secondaryEmotions,
          narrativeFunctions: result.narrativeFunctions,
          cinematicStyles: result.cinematicStyles,
          cinematicScore: result.cinematicScore,
          summary: result.summary,
          rawAiResult: JSON.stringify(result)
        });
        await updateStatus(database, job.id, "COMPLETED");
        return { id: job.id, status: "COMPLETED" as const };
      } catch (error) {
        await database.db
          .update(analysisJobs)
          .set({
            errorMessage: error instanceof Error ? error.message : String(error),
            status: "FAILED",
            updatedAt: new Date()
          })
          .where(eq(analysisJobs.id, job.id));
        return { id: job.id, status: "FAILED" as const };
      }
    },

    retry: async (jobId: string) => {
      const jobs = await database.db
        .select()
        .from(analysisJobs)
        .where(eq(analysisJobs.id, jobId))
        .limit(1);
      const job = jobs[0];
      if (!job) {
        throw new Error(`Analysis job ${jobId} does not exist`);
      }
      if (job.status !== "FAILED") {
        throw new Error(`Analysis job ${jobId} cannot be retried from ${job.status}`);
      }
      await database.db
        .update(analysisJobs)
        .set({ errorMessage: null, status: "QUEUED", updatedAt: new Date() })
        .where(eq(analysisJobs.id, jobId));
      return { id: jobId, status: "QUEUED" as const };
    }
  };
}

async function updateStatus(database: Database, jobId: string, status: string) {
  await database.db
    .update(analysisJobs)
    .set({ status, updatedAt: new Date() })
    .where(eq(analysisJobs.id, jobId));
}
