import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";

export * from "./schema.js";

export interface Database {
  db: LibSQLDatabase;
  close: () => void;
}

export async function createDatabase({
  url = "file:data/analyze-music.db"
}: { url?: string } = {}): Promise<Database> {
  const client = createClient({ url });
  await initializeSchema(client);

  return {
    db: drizzle({ client }),
    close: () => client.close()
  };
}

async function initializeSchema(client: Client) {
  await client.executeMultiple(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS music_tracks (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      source_path TEXT NOT NULL,
      managed_path TEXT NOT NULL,
      file_hash TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      format TEXT NOT NULL,
      duration_ms INTEGER,
      sample_rate INTEGER,
      bit_rate INTEGER,
      channels INTEGER,
      manual_primary_emotion TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS music_tracks_file_hash_unique ON music_tracks(file_hash);

    CREATE TABLE IF NOT EXISTS music_analysis (
      id TEXT PRIMARY KEY NOT NULL,
      music_id TEXT NOT NULL REFERENCES music_tracks(id) ON DELETE CASCADE,
      primary_emotion TEXT NOT NULL,
      secondary_emotions TEXT NOT NULL,
      narrative_functions TEXT NOT NULL,
      cinematic_styles TEXT NOT NULL,
      cinematic_score INTEGER NOT NULL,
      summary TEXT NOT NULL,
      raw_ai_result TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analysis_jobs (
      id TEXT PRIMARY KEY NOT NULL,
      track_id TEXT NOT NULL REFERENCES music_tracks(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      error_message TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS import_jobs (
      id TEXT PRIMARY KEY NOT NULL,
      source_path TEXT NOT NULL,
      status TEXT NOT NULL,
      error_message TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS import_files (
      id TEXT PRIMARY KEY NOT NULL,
      import_job_id TEXT NOT NULL REFERENCES import_jobs(id) ON DELETE CASCADE,
      source_path TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      status TEXT NOT NULL,
      track_id TEXT REFERENCES music_tracks(id) ON DELETE SET NULL,
      duplicate_of TEXT REFERENCES music_tracks(id) ON DELETE SET NULL,
      error_message TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}
