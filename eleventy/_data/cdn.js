/**
 * Eleventy global data loader — TUpapers folder-structured asset CDN.
 *
 * Reads `<folderPath>/assets.json` manifests matching the source structure.
 * Manifests are loaded lazily per directory and cached in memory.
 *
 * Copy to: _src/_data/cdn.js in your Eleventy site.
 * Set CDN_MANIFEST_DIR to this asset project's dist/ or your copied manifest directory.
 * The default checks for a local manifests/ directory and otherwise reads dist/.
 *
 * Usage in templates (Nunjucks):
 *   {% cdnImg "course/bca/fifth-semester/computer-networking/notes/chapter-1/dda-vsbresenham-line.webp",
 *             "DDA vs Bresenham Line", "rounded" %}
 */

import fs from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------------------
// Paths & Cache
// ---------------------------------------------------------------------------

const COPIED_MANIFEST_DIR = path.resolve("manifests");
const MANIFEST_DIR = process.env.CDN_MANIFEST_DIR
  ? path.resolve(process.env.CDN_MANIFEST_DIR)
  : fs.existsSync(COPIED_MANIFEST_DIR)
    ? COPIED_MANIFEST_DIR
    : path.resolve("dist");
const legacyPath = path.resolve(MANIFEST_DIR, "../src/legacy-manifests.json");
const legacy = fs.existsSync(legacyPath) ? JSON.parse(fs.readFileSync(legacyPath, "utf8")) : null;

const CDN_BASE = (process.env.CDN_BASE || "https://cdn.tupapers.com").replace(/\/+$/, "");

const folderCache = new Map();

/**
 * Load the assets from one folder manifest.
 */
function loadFolderManifest(dirPath) {
  if (folderCache.has(dirPath)) return folderCache.get(dirPath);

  const filePath = path.join(MANIFEST_DIR, dirPath, "assets.json");
  const archivedAssets = legacy?.folders[dirPath]?.assets;
  let assets = archivedAssets ?? {};
  try {
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const superseded = legacy?.supersededDist[dirPath];
    if (!superseded || superseded !== data.generatedAt) assets = data.assets ?? {};
  } catch {
    if (!archivedAssets) console.warn(`[cdn] could not load folder manifest: ${filePath}`);
  }
  folderCache.set(dirPath, assets);
  return assets;
}

function getDirPath(logicalKey) {
  const lastSlash = logicalKey.lastIndexOf("/");
  if (lastSlash === -1) return "";
  return logicalKey.substring(0, lastSlash);
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

/**
 * Resolve a logical key to its full CDN URL (normal or preserved legacy hash).
 *
 * @param {string} logicalKey  e.g. "course/bca/fifth-semester/computer-networking/notes/chapter-1/dda-vsbresenham-line.webp"
 * @returns {string}           Full URL stored in the folder manifest.
 */
function resolve(logicalKey) {
  const dirPath = getDirPath(logicalKey);
  const assets = loadFolderManifest(dirPath);
  const fileName = path.basename(logicalKey);
  const entry = assets[fileName] ?? assets[logicalKey];
  if (!entry) {
    throw new Error(`[cdn] asset not in folder manifest (${dirPath}): ${logicalKey}`);
  }
  return entry.url;
}

/**
 * Get metadata for an asset: { key, url, width, height, bytes, contentType }.
 * Returns empty object if not found.
 */
function meta(logicalKey) {
  const dirPath = getDirPath(logicalKey);
  const assets = loadFolderManifest(dirPath);
  const fileName = path.basename(logicalKey);
  return assets[fileName] ?? assets[logicalKey] ?? {};
}

/**
 * List all assets in a folder.
 * @param {string} dirPath  e.g. "course/bca/fifth-semester/computer-networking/notes/chapter-1"
 * @returns {Record<string, object>}
 */
function listFolder(dirPath) {
  return loadFolderManifest(dirPath);
}

export default {
  base: CDN_BASE,
  resolve,
  meta,
  listFolder,
};
