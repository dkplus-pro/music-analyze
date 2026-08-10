import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

import { createDatabase } from "@analyze-music/database";

import { buildApp } from "./app.js";
import { createBailianAnalyzer } from "./services/bailian-analyzer.js";

const databaseUrl = process.env["DATABASE_URL"] ?? "file:data/analyze-music.db";
if (databaseUrl.startsWith("file:")) {
  await mkdir(dirname(databaseUrl.slice("file:".length)), { recursive: true });
}

const database = await createDatabase({ url: databaseUrl });
const app = await buildApp({
  analyzer: createBailianAnalyzer({ apiKey: process.env["BAILIAN_API_KEY"] }),
  database,
  processAnalysisImmediately: true,
  storageRoot: process.env["MUSIC_STORAGE_PATH"] ?? "data/music"
});

const close = async () => {
  await app.close();
  database.close();
};

process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());

await app.listen({ host: "127.0.0.1", port: Number(process.env["PORT"] ?? 3001) });
