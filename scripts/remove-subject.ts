import fs from "node:fs/promises";
import path from "node:path";
import { DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { getR2, SOURCE_DIR, DIST_DIR, SHARP_BUILD_CACHE_PATH } from "../src/config.js";
import { listAllObjects } from "../src/prune.js";
import { buildNormalKey, logicalKeyForOutput } from "../src/keys.js";
import { removeLegacyManifestEntries, type FolderManifest } from "../src/manifest.js";
import { removeAssetUrls } from "../src/urls.js";

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function verifyLocalTarget(root: string, key: string): Promise<string | null> {
  const target = path.resolve(root, key);
  const relative = path.relative(root, target);
  if (
    !relative ||
    relative.startsWith(`..${path.sep}`) ||
    relative === ".." ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`Target is outside ${root}: ${key}`);
  }

  try {
    const actual = await fs.realpath(target);
    if (actual !== target) throw new Error(`Target resolves to ${actual}: ${target}`);
    return target;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function deleteR2Assets(key: string, recursive: boolean): Promise<void> {
  const { client, bucket } = getR2();
  const prefix = recursive ? `${key}/` : key;
  const keys = (await listAllObjects(prefix)).filter((candidate) =>
    recursive ? candidate.startsWith(prefix) : candidate === key,
  );
  for (let i = 0; i < keys.length; i += 1000) {
    const objects = keys.slice(i, i + 1000).map((Key) => ({ Key }));
    const result = await client.send(
      new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }),
    );
    if (result.Errors?.length) {
      throw new Error(
        `R2 deletion failed: ${result.Errors.map(({ Key, Code }) => `${Key} (${Code})`).join(", ")}`,
      );
    }
  }
  console.log(`R2: ${keys.length} object(s) deleted`);
}

async function removeAsset(clean: string, syllabus: boolean): Promise<boolean> {
  const assetExt = path.posix.extname(clean).toLowerCase();
  const imageExtensions = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".tiff", ".svg"];
  if (syllabus ? assetExt !== ".pdf" : !imageExtensions.includes(assetExt)) return false;

  const outputExt = assetExt === ".svg" ? ".svg" : ".webp";
  const requestedKey = syllabus ? clean : buildNormalKey(clean, outputExt);
  const outputKey = syllabus ? requestedKey : logicalKeyForOutput(requestedKey);
  const outputKeys = [...new Set([outputKey, requestedKey])];
  const dirKey = path.posix.dirname(outputKey);
  const filename = path.posix.basename(outputKey);

  console.log(`\n========================================`);
  console.log(`Removing Asset: ${outputKey}`);
  console.log(`========================================\n`);

  const stem = clean.slice(0, -assetExt.length);
  const sourceKeys =
    assetExt === ".webp"
      ? [clean, ...imageExtensions.filter((ext) => ext !== ".webp").map((ext) => `${stem}${ext}`)]
      : [clean];
  const sourcePaths = await Promise.all(
    sourceKeys.map((key) => verifyLocalTarget(SOURCE_DIR, key)),
  );
  const distPaths = await Promise.all(outputKeys.map((key) => verifyLocalTarget(DIST_DIR, key)));
  const manifestPath = await verifyLocalTarget(DIST_DIR, `${dirKey}/assets.json`);
  const manifest = manifestPath
    ? (JSON.parse(await fs.readFile(manifestPath, "utf8")) as FolderManifest)
    : null;

  for (const key of outputKeys) {
    await deleteR2Assets(key, false);
  }
  for (const localPath of [...sourcePaths, ...distPaths]) {
    if (localPath) await fs.rm(localPath, { force: true });
  }

  if (manifestPath && manifest && Object.hasOwn(manifest.assets, filename)) {
    delete manifest.assets[filename];
    manifest.totalAssets = Object.keys(manifest.assets).length;
    manifest.urls = Object.values(manifest.assets).map((asset) => asset.url);
    if (manifest.totalAssets === 0) {
      await fs.rm(manifestPath, { force: true });
    } else {
      await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    }
  }
  if (!syllabus) await removeLegacyManifestEntries(dirKey, filename);
  await removeAssetUrls(outputKey, false);

  if (!syllabus && (await exists(SHARP_BUILD_CACHE_PATH))) {
    try {
      const cache = JSON.parse(await fs.readFile(SHARP_BUILD_CACHE_PATH, "utf8"));
      let removedCache = 0;
      if (cache.entries && typeof cache.entries === "object") {
        for (const [key, val] of Object.entries(cache.entries as Record<string, any>)) {
          if (
          outputKeys.includes(key) ||
            (val?.sourceRelPath &&
              val.sourceRelPath.replace(/\\/g, "/").replace(/\.[^.]+$/, "") ===
                clean.replace(/\.[^.]+$/, ""))
          ) {
            delete cache.entries[key];
            removedCache++;
          }
        }
        await fs.writeFile(SHARP_BUILD_CACHE_PATH, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
      }
      console.log(`5. Build cache: removed ${removedCache} entry/entries`);
    } catch (error) {
      console.warn(`   ⚠ Could not update cache: ${(error as Error).message}`);
    }
  }

  console.log(`\n✅ Removed asset "${outputKey}" and its generated URLs.\n`);
  return true;
}

async function removeSubject(targetInput: string) {
  if (!targetInput) {
    console.error("Usage:");
    console.error("  npm run remove -- course/<program>/<term>/<subject>[/<folder>/<image>]");
    console.error("  npm run remove -- syllabus");
    console.error("  npm run remove -- syllabus/<program>/<term-or-pdf>[/<folder-or-pdf>]");
    process.exit(1);
  }

  // Normalize: remove leading 'source/', 'dist/', 'manifests/', and strip slashes
  const clean = targetInput
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(source|dist|manifests)\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");

  const segments = clean.split("/");
  const syllabus = segments[0] === "syllabus";
  const syllabusRoot = syllabus && segments.length === 1;
  if (
    segments.some(
      (segment) =>
        !segment ||
        /[:]|[. ]$/.test(segment) ||
        [...segment].some((char) => char.charCodeAt(0) < 32),
    ) ||
    (!syllabus && segments[0] !== "course") ||
    (!syllabusRoot && segments.length < (syllabus ? 3 : 4))
  ) {
    throw new Error(`Specify a course subject or a syllabus term, folder, or PDF: ${clean}`);
  }

  if (/\.[a-z0-9]+$/i.test(clean)) {
    if (await removeAsset(clean, syllabus)) return;
  }

  const dirs = await Promise.all(
    [SOURCE_DIR, DIST_DIR].map((dir) => verifyLocalTarget(dir, clean)),
  );
  for (const dir of dirs) {
    if (dir && !(await fs.stat(dir)).isDirectory()) throw new Error(`Unsupported file: ${dir}`);
  }
  const prefix = `${clean}/`;
  console.log(`\n========================================`);
  console.log(`Removing Folder: ${clean}`);
  console.log(`========================================\n`);

  await deleteR2Assets(clean, true);
  for (const dir of dirs) {
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
  if (!syllabus) await removeLegacyManifestEntries(clean);
  await removeAssetUrls(clean, true);

  if (!syllabus && (await exists(SHARP_BUILD_CACHE_PATH))) {
    try {
      const raw = await fs.readFile(SHARP_BUILD_CACHE_PATH, "utf8");
      const cache = JSON.parse(raw);
      let removedCount = 0;
      if (cache.entries && typeof cache.entries === "object") {
        for (const [key, val] of Object.entries(cache.entries as Record<string, any>)) {
          if (key.startsWith(prefix) || val?.sourceRelPath?.startsWith(prefix)) {
            delete cache.entries[key];
            removedCount++;
          }
        }
        await fs.writeFile(SHARP_BUILD_CACHE_PATH, JSON.stringify(cache, null, 2) + "\n", "utf8");
      }
      console.log(`   ✓ Removed ${removedCount} entry/entries from cache.`);
    } catch (err: any) {
      console.warn(`   ⚠ Could not update cache file: ${err.message}`);
    }
  }

  console.log(`\n✅ Removed "${clean}" and its generated URLs.\n`);
}

const target = process.argv[2];
removeSubject(target).catch((err) => {
  console.error(`\n❌ Error:`, err.message);
  process.exit(1);
});
