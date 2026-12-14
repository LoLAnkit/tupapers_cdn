import fs from "node:fs/promises";
import path from "node:path";
import { DIST_DIR, ROOT, MANIFEST_CACHE_CONTROL } from "./config.js";

const LEGACY_MANIFESTS_PATH = path.join(ROOT, "src", "legacy-manifests.json");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AssetEntry {
  /** Actual R2 key. */
  key: string;
  /** Pre-built full CDN URL — ready to drop into an <img src>. */
  url: string;
  contentType: string;
  width?: number;
  height?: number;
  bytes: number;
  /** True when the canonical source filename already contains a legacy content hash. */
  contentHashed?: boolean;
}

/** Hierarchical manifest covering a single folder (e.g., chapter-1 or diagram folder). */
export interface FolderManifest {
  version: number;
  generatedAt: string;
  cdnBase: string;
  /** Directory relative path, e.g. "course/bca/fifth-semester/computer-networking/notes/chapter-1" */
  path: string;
  totalAssets: number;
  /**
   * Short filename key → AssetEntry.
   * Format:
   *   "dda-vsbresenham-line.webp": { ... }
   */
  assets: Record<string, AssetEntry>;
  /** Array of all asset URLs for easy copy-paste. */
  urls: string[];
}

export interface ManifestUploadTarget {
  r2Key: string;
  cacheControl: string;
  manifest: FolderManifest;
  built: boolean;
}

interface LegacyManifests {
  /** Older build records with no local dist/ copy. */
  folders: Record<string, FolderManifest>;
  /** Skip these dist/ versions until a new build replaces them. */
  supersededDist: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function readJson<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    if (error instanceof SyntaxError) {
      throw new Error(`Invalid JSON in ${filePath}`, { cause: error });
    }
    throw error;
  }
}

async function readLegacyManifests(): Promise<LegacyManifests> {
  const legacy = await readJson<LegacyManifests>(LEGACY_MANIFESTS_PATH);
  if (!legacy) throw new Error(`Missing legacy manifests: ${LEGACY_MANIFESTS_PATH}`);
  return legacy;
}

function isSuperseded(legacy: LegacyManifests, dirPath: string, manifest: FolderManifest): boolean {
  return (
    Object.hasOwn(legacy.supersededDist, dirPath) &&
    legacy.supersededDist[dirPath] === manifest.generatedAt
  );
}

/** Windows can briefly lock a generated JSON file; retry those transient writes. */
async function writeJsonWithRetry(filePath: string, data: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await fs.writeFile(filePath, data, "utf8");
      return;
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

/**
 * Write folder-level `assets.json` manifests for all folders containing assets.
 * Outputs to `dist/<dirPath>/assets.json` alongside the images.
 */
export async function writeFolderManifests(
  allAssets: Record<string, AssetEntry>,
  cdnBase: string,
  { skipUnchanged = false } = {},
): Promise<string[]> {
  // Group assets by directory path
  const folderMap = new Map<string, Record<string, AssetEntry>>();

  for (const [logicalKey, entry] of Object.entries(allAssets)) {
    const lastSlash = logicalKey.lastIndexOf("/");
    if (lastSlash === -1) continue;

    const dirPath = logicalKey.substring(0, lastSlash);
    if (!folderMap.has(dirPath)) {
      folderMap.set(dirPath, {});
    }

    const folderAssets = folderMap.get(dirPath)!;
    const filename = logicalKey.substring(lastSlash + 1);
    folderAssets[filename] = entry;
  }

  const writtenFolders: string[] = [];

  for (const [dirPath, assets] of folderMap.entries()) {
    // Sort keys alphabetically
    const sortedAssets: Record<string, AssetEntry> = {};
    for (const key of Object.keys(assets).sort()) {
      sortedAssets[key] = assets[key]!;
    }

    // Collect all URLs in order
    const urls = Object.values(sortedAssets).map((asset) => asset.url);

    const folderManifest: FolderManifest = {
      version: 1,
      generatedAt: new Date().toISOString(),
      cdnBase,
      path: dirPath,
      totalAssets: Object.keys(sortedAssets).length,
      assets: sortedAssets,
      urls,
    };

    const distPath = path.join(DIST_DIR, dirPath, "assets.json");
    if (skipUnchanged) {
      const existing = await readJson<FolderManifest>(distPath);
      if (existing && JSON.stringify(existing) === JSON.stringify({ ...folderManifest, generatedAt: existing.generatedAt })) {
        continue;
      }
    }
    const jsonStr = `${JSON.stringify(folderManifest, null, 2)}\n`;
    await fs.mkdir(path.dirname(distPath), { recursive: true });
    await writeJsonWithRetry(distPath, jsonStr);

    writtenFolders.push(dirPath);
  }

  return writtenFolders;
}

/**
 * Read the built manifests and the legacy records held outside dist/.
 */
export async function collectFolderUploadTargets(): Promise<ManifestUploadTarget[]> {
  const legacy = await readLegacyManifests();
  const targets = new Map<string, ManifestUploadTarget>();
  for (const [dirPath, manifest] of Object.entries(legacy.folders)) {
    const r2Key = path.posix.join(dirPath, "assets.json");
    targets.set(r2Key, { r2Key, manifest, cacheControl: MANIFEST_CACHE_CONTROL, built: false });
  }

  async function walk(dir: string): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (dir === DIST_DIR && (error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name === "assets.json") {
        const dirPath = path.relative(DIST_DIR, dir).split(path.sep).join("/");
        const manifest = await readJson<FolderManifest>(full);
        if (!manifest?.assets) throw new Error(`Could not read folder manifest: ${full}`);
        if (isSuperseded(legacy, dirPath, manifest)) continue;

        const r2Key = path.posix.join(dirPath, entry.name);
        targets.set(r2Key, { r2Key, manifest, cacheControl: MANIFEST_CACHE_CONTROL, built: true });
      }
    }
  }

  await walk(DIST_DIR);
  return [...targets.values()];
}

/** Read one folder manifest from disk. */
export async function readFolderManifest(dirPath: string): Promise<FolderManifest | null> {
  const legacy = await readLegacyManifests();
  const manifest = await readJson<FolderManifest>(path.join(DIST_DIR, dirPath, "assets.json"));
  if (manifest && !isSuperseded(legacy, dirPath, manifest)) return manifest;
  return legacy.folders[dirPath] ?? null;
}

/** Keep retained legacy records in step with the remove command. */
export async function removeLegacyManifestEntries(
  dirPath: string,
  filename?: string,
): Promise<void> {
  const legacy = await readLegacyManifests();
  if (filename) {
    const manifest = legacy.folders[dirPath];
    if (!manifest || !Object.hasOwn(manifest.assets, filename)) return;
    delete manifest.assets[filename];
    manifest.urls = Object.values(manifest.assets).map((asset) => asset.url);
    manifest.totalAssets = manifest.urls.length;
    if (manifest.totalAssets === 0) delete legacy.folders[dirPath];
  } else {
    const folders = Object.keys(legacy.folders).filter(
      (folder) => folder === dirPath || folder.startsWith(`${dirPath}/`),
    );
    if (folders.length === 0) return;
    for (const folder of folders) delete legacy.folders[folder];
  }

  const tempPath = `${LEGACY_MANIFESTS_PATH}.${process.pid}.tmp`;
  try {
    await writeJsonWithRetry(tempPath, `${JSON.stringify(legacy, null, 2)}\n`);
    await fs.rename(tempPath, LEGACY_MANIFESTS_PATH);
  } finally {
    await fs.rm(tempPath, { force: true });
  }
}

/** Resolve a logical key by reading its folder `assets.json`. */
export async function resolve(logicalKey: string): Promise<string> {
  const lastSlash = logicalKey.lastIndexOf("/");
  if (lastSlash === -1) {
    throw new Error(`Invalid logical key: ${logicalKey}`);
  }

  const dirPath = logicalKey.substring(0, lastSlash);
  const filename = logicalKey.substring(lastSlash + 1);
  const manifest = await readFolderManifest(dirPath);

  if (!manifest) {
    throw new Error(`[manifest] asset not found in folder manifest "${dirPath}": ${logicalKey}`);
  }

  const entry = manifest.assets[filename] ?? manifest.assets[logicalKey];
  if (!entry) {
    throw new Error(`[manifest] asset not found in folder manifest "${dirPath}": ${logicalKey}`);
  }

  return entry.url;
}
