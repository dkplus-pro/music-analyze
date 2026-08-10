import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const timestamps = {
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date())
};

export const musicTracks = sqliteTable(
  "music_tracks",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    originalFilename: text("original_filename").notNull(),
    sourcePath: text("source_path").notNull(),
    managedPath: text("managed_path").notNull(),
    fileHash: text("file_hash").notNull(),
    fileSize: integer("file_size").notNull(),
    format: text("format").notNull(),
    durationMs: integer("duration_ms"),
    sampleRate: integer("sample_rate"),
    bitRate: integer("bit_rate"),
    channels: integer("channels"),
    manualPrimaryEmotion: text("manual_primary_emotion"),
    ...timestamps
  },
  (table) => [uniqueIndex("music_tracks_file_hash_unique").on(table.fileHash)]
);

export const musicAnalysis = sqliteTable("music_analysis", {
  id: text("id").primaryKey(),
  musicId: text("music_id")
    .notNull()
    .references(() => musicTracks.id, { onDelete: "cascade" }),
  primaryEmotion: text("primary_emotion").notNull(),
  secondaryEmotions: text("secondary_emotions", { mode: "json" }).$type<string[]>().notNull(),
  narrativeFunctions: text("narrative_functions", { mode: "json" }).$type<string[]>().notNull(),
  cinematicStyles: text("cinematic_styles", { mode: "json" }).$type<string[]>().notNull(),
  cinematicScore: integer("cinematic_score").notNull(),
  summary: text("summary").notNull(),
  rawAiResult: text("raw_ai_result"),
  ...timestamps
});

export const analysisJobs = sqliteTable("analysis_jobs", {
  id: text("id").primaryKey(),
  trackId: text("track_id")
    .notNull()
    .references(() => musicTracks.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  errorMessage: text("error_message"),
  attempts: integer("attempts").notNull().default(0),
  ...timestamps
});

export const importJobs = sqliteTable("import_jobs", {
  id: text("id").primaryKey(),
  sourcePath: text("source_path").notNull(),
  status: text("status").notNull(),
  errorMessage: text("error_message"),
  ...timestamps
});

export const importFiles = sqliteTable("import_files", {
  id: text("id").primaryKey(),
  importJobId: text("import_job_id")
    .notNull()
    .references(() => importJobs.id, { onDelete: "cascade" }),
  sourcePath: text("source_path").notNull(),
  originalFilename: text("original_filename").notNull(),
  status: text("status").notNull(),
  trackId: text("track_id").references(() => musicTracks.id, { onDelete: "set null" }),
  duplicateOf: text("duplicate_of").references(() => musicTracks.id, { onDelete: "set null" }),
  errorMessage: text("error_message"),
  ...timestamps
});
