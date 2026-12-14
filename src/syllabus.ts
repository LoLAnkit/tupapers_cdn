import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import pLimit from "p-limit";
import { concurrency, DIST_DIR, SYLLABUS_SOURCE_DIR } from "./config.js";
import { discover } from "./discover.js";
import { writeFolderManifests, type AssetEntry } from "./manifest.js";

export async function buildSyllabuses(cdnBase: string, force = false): Promise<void> {
  const files = await discover(SYLLABUS_SOURCE_DIR, { extensions: new Set([".pdf"]) });
  if (files.length === 0) return;

  const limit = pLimit(concurrency());
  const assets: Record<string, AssetEntry> = {};
  let copied = 0;
  for (const file of files) {
    if (!file.relPath.includes("/")) {
      throw new Error(`Place syllabus PDFs under a program: syllabus/${file.relPath}`);
    }
  }

  await Promise.all(
    files.map((file) =>
      limit(async () => {
        const key = `syllabus/${file.relPath}`;
        const distPath = path.join(DIST_DIR, key);
        const source = await fs.stat(file.absPath);
        const output = await fs.stat(distPath).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });

        // Keep the source mtime on each copy. Filesystem timestamp rounding can cost a fraction of a millisecond.
        if (
          force ||
          output?.size !== source.size ||
          Math.abs(output.mtimeMs - source.mtimeMs) >= 1
        ) {
          await fs.mkdir(path.dirname(distPath), { recursive: true });
          const tempPath = `${distPath}.${randomUUID()}.tmp`;
          try {
            await fs.copyFile(file.absPath, tempPath);
            await fs.utimes(tempPath, source.atimeMs / 1000, source.mtimeMs / 1000);
            await fs.rename(tempPath, distPath);
          } finally {
            await fs.rm(tempPath, { force: true });
          }
          copied += 1;
        }

        assets[key] = {
          key,
          url: `${cdnBase}/${key.split("/").map(encodeURIComponent).join("/")}`,
          contentType: "application/pdf",
          bytes: source.size,
          contentHashed: false,
        };
      }),
    ),
  );

  await writeFolderManifests(assets, cdnBase, { skipUnchanged: true });
  console.log(`✓ syllabuses: ${copied} copied, ${files.length - copied} skipped → dist/syllabus/`);
}
