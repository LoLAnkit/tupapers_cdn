import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./config.js";
import { logicalKeyForOutput } from "./keys.js";
import type { ManifestUploadTarget } from "./manifest.js";

const URLS_DIR = path.join(ROOT, "urls");
const HTTP_URL = /^https?:\/\/\S+$/;
const HEADING_PREFIX = "## ";
const urlOrder = new Intl.Collator("en", { numeric: true });

function titleFromSlug(slug: string): string {
  return slug.replaceAll("-", " ").replace(/(^|\s)[a-z]/g, (start) => start.toUpperCase());
}

function unitHeading(folders: string[]): string {
  const slug = folders[0] === "notes" ? (folders[1] ?? folders[0]) : folders[0];
  if (!slug) return "Subject links";

  const numbered = /^(unit|u|chapter|ch)-?(\d+)(?:-(.+))?$/i.exec(slug);
  if (!numbered) return titleFromSlug(slug);

  const [, kind, number, topic] = numbered;
  const label = `${kind.toLowerCase().startsWith("u") ? "Unit" : "Chapter"} ${number}`;
  return topic ? `${label} - ${titleFromSlug(topic)}` : label;
}

function formatUrlList(units: Map<string, Set<string>>): string {
  const sections = [...units]
    .sort(([left], [right]) => urlOrder.compare(left, right))
    .map(([heading, urls]) => {
      const links = [...urls].sort(urlOrder.compare);
      return [`${HEADING_PREFIX}${heading}`, ...links].join("\n");
    });
  return `${sections.join("\n\n")}\n`;
}

async function readIfPresent(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function writeUrlList(filePath: string, contents: string): Promise<void> {
  if ((await readIfPresent(filePath)) === contents) return;

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempPath, contents, "utf8");
    await fs.rename(tempPath, filePath);
  } finally {
    await fs.rm(tempPath, { force: true });
  }
}

function isSubjectUrlList(contents: string, subjectPrefix: string): boolean {
  return contents
    .trimEnd()
    .split(/\r?\n\r?\n/)
    .every((section) => {
      const lines = section.split(/\r?\n/);
      const links = lines[0].startsWith(HEADING_PREFIX) ? lines.slice(1) : lines;
      return (
        links.length > 0 && links.every((url) => HTTP_URL.test(url) && url.includes(subjectPrefix))
      );
    });
}

async function removeStaleUrlLists(currentPaths: ReadonlySet<string>): Promise<void> {
  for (const program of await fs.readdir(URLS_DIR, { withFileTypes: true })) {
    if (!program.isDirectory()) continue;
    const programDir = path.join(URLS_DIR, program.name);
    for (const term of await fs.readdir(programDir, { withFileTypes: true })) {
      if (!term.isDirectory()) continue;
      const termDir = path.join(programDir, term.name);
      for (const file of await fs.readdir(termDir, { withFileTypes: true })) {
        if (!file.isFile() || !file.name.endsWith(".txt")) continue;
        const filePath = path.join(termDir, file.name);
        if (currentPaths.has(filePath)) continue;

        const subject = path.basename(file.name, ".txt");
        const subjectPrefix = `/course/${program.name}/${term.name}/${subject}/`;
        const contents = await readIfPresent(filePath);
        if (contents && isSubjectUrlList(contents, subjectPrefix)) {
          await fs.rm(filePath, { force: true });
        }
      }
    }
  }
}

/** Export the build manifest URLs in one file per subject, grouped by unit. */
export async function writeSubjectUrlLists(targets: ManifestUploadTarget[]): Promise<number | null> {
  if (!targets.some((target) => target.built && target.r2Key.startsWith("course/"))) return null;

  const subjectUrls = new Map<string, Map<string, Set<string>>>();
  for (const { r2Key, manifest } of targets) {
    const folderPath = path.posix.dirname(r2Key);
    const [root, program, term, subject, ...folders] = folderPath.split("/");
    if (root !== "course" || !subject) continue;

    const entries = Object.values(manifest.assets);
    if (entries.length === 0) continue;

    const filePath = path.join(URLS_DIR, program, term, `${subject}.txt`);
    let units = subjectUrls.get(filePath);
    if (!units) {
      units = new Map();
      subjectUrls.set(filePath, units);
    }

    const heading = unitHeading(folders);
    let urls = units.get(heading);
    if (!urls) {
      urls = new Set();
      units.set(heading, urls);
    }
    for (const entry of entries) {
      if (typeof entry?.url !== "string" || !HTTP_URL.test(entry.url)) {
        throw new Error(`Invalid asset URL in manifest for ${r2Key}`);
      }
      urls.add(entry.url);
    }
  }

  await fs.mkdir(URLS_DIR, { recursive: true });
  for (const [filePath, units] of subjectUrls) {
    await writeUrlList(filePath, formatUrlList(units));
  }
  await removeStaleUrlLists(new Set(subjectUrls.keys()));
  return subjectUrls.size;
}

function syllabusUrlListPath(program: string, term?: string): string {
  return term
    ? path.join(URLS_DIR, "syllabus", program, `${term}.txt`)
    : path.join(URLS_DIR, "syllabus", `${program}.txt`);
}

/** Export syllabus URLs by program and term, matching the syllabus archive layout. */
export async function writeSyllabusUrlLists(targets: ManifestUploadTarget[]): Promise<number> {
  const terms = new Map<string, Set<string>>();
  for (const { r2Key, manifest, built } of targets) {
    const [root, program, term] = path.posix.dirname(r2Key).split("/");
    if (!built || root !== "syllabus" || !program) continue;
    const filePath = syllabusUrlListPath(program, term);

    for (const entry of Object.values(manifest.assets)) {
      if (entry.contentType !== "application/pdf") continue;
      let urls = terms.get(filePath);
      if (!urls) {
        urls = new Set();
        terms.set(filePath, urls);
      }
      if (!HTTP_URL.test(entry.url)) throw new Error(`Invalid PDF URL in ${r2Key}`);
      urls.add(entry.url);
    }
  }

  for (const [filePath, urls] of terms) {
    await writeUrlList(filePath, formatUrlList(new Map([["Syllabuses", urls]])));
  }
  return terms.size;
}

/** Remove links for one asset or subtree, even when there are no manifests left. */
export async function removeAssetUrls(key: string, recursive: boolean): Promise<void> {
  if (key === "syllabus" && recursive) {
    await fs.rm(path.join(URLS_DIR, "syllabus"), { recursive: true, force: true });
    return;
  }

  const [root, program, term, subject] = key.split("/");
  const filePath = root === "syllabus"
    ? syllabusUrlListPath(program, recursive || subject ? term : undefined)
    : path.join(URLS_DIR, program, term, `${subject}.txt`);
  const contents = await readIfPresent(filePath);
  if (!contents) return;

  let removed = false;
  const sections = contents.trimEnd().split(/\r?\n\r?\n/).flatMap((section) => {
    const lines = section.split(/\r?\n/);
    const kept = lines.filter((line) => {
      if (!HTTP_URL.test(line)) return true;
      let assetKey: string;
      try {
        const pathname = decodeURIComponent(new URL(line).pathname);
        const keyStart = pathname.indexOf(`/${root}/${program}/`);
        if (keyStart === -1) return true;
        assetKey = pathname.slice(keyStart + 1);
      } catch {
        return true;
      }
      const matches = recursive
        ? assetKey.startsWith(`${key}/`)
        : assetKey === key || (root === "course" && logicalKeyForOutput(assetKey) === key);
      if (matches) removed = true;
      return !matches;
    });
    if (kept.length === 0 || (kept.length < lines.length && kept.length === 1 && kept[0].startsWith(HEADING_PREFIX))) {
      return [];
    }
    return [kept.join("\n")];
  });

  if (!removed) return;
  if (sections.length === 0) await fs.rm(filePath, { force: true });
  else await writeUrlList(filePath, `${sections.join("\n\n")}\n`);
}
