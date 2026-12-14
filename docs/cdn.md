# TUpapers CDN

The Node.js 20+ TypeScript CLI builds course images locally with Sharp, copies syllabus PDFs, and publishes both to the `tupapers` Cloudflare R2 bucket. TUpapers serves them from `https://cdn.tupapers.com`. The separate Eleventy site resolves image URLs from manifests during its build.

## Setup

Run `npm install`, then copy [`.env.example`](../.env.example) to `.env` (`Copy-Item .env.example .env` in PowerShell or `cp .env.example .env` in Bash). Keep `.env` and its credentials local.

1. In Cloudflare R2, create or select `tupapers`. Under **Settings → Public access → Custom Domains**, connect `cdn.tupapers.com` and verify it is active. Cloudflare manages the DNS mapping and TLS. [Custom domain setup](https://developers.cloudflare.com/r2/buckets/public-buckets/#connect-a-custom-domain)
2. From the R2 overview, open **API Tokens**, create a token with **Object Read & Write** scoped to `tupapers`, and save the access key ID and secret when they appear. The secret is shown once. [R2 S3 credentials](https://developers.cloudflare.com/r2/get-started/s3/#2-generate-api-credentials)

| Variable | Value |
| --- | --- |
| `R2_ACCOUNT_ID` | 32-character hex account ID from the R2 overview. |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Credentials for the scoped token. |
| `R2_BUCKET`, `CDN_BASE` | `tupapers` and `https://cdn.tupapers.com` respectively. Local builds default to that CDN base. |
| `R2_ENDPOINT` | Optional S3 endpoint override. An unset value or the template placeholder resolves to `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`. |
| `CONCURRENCY` | Parallel Sharp and upload workers, default `6`. |

## Add and publish images

1. Place inputs under `source/course/<program>/<semester-or-year>/<subject>/<asset-folder>/`. Reuse the existing folder slugs, including `notes/<category>` where applicable, and give files descriptive kebab-case names. `npm run scaffold:bca` creates the standard eight-semester `notes/diagram` tree in [the scaffold script](../scripts/scaffold-bca.ts). Check the live `source/` tree before adding folders to an existing subject.
2. Run `npm run sync` to build and publish, or `npm run build` followed by `npm run upload` to inspect local output first. Pass `--publish-manifest` to publish each folder's `assets.json` at the corresponding R2 key.
3. For example, `source/course/bca/second-semester/microprocessor/u2-8085-microprocessor/8085-addressing-modes.png` builds to the same relative path in `dist/` with a `.webp` extension. R2 uses that relative path as the key. The image URL also appears in [the Microprocessor URL list](../urls/bca/second-semester/microprocessor.txt).

| Command | Behavior |
| --- | --- |
| `npm run build` | Process images, copy new or changed PDFs, update the cache and manifests in `dist/`, and refresh `urls/`. Works offline. |
| `npm run urls` | Regenerate course and syllabus URL lists from existing manifests. Works offline. |
| `npm run upload` | Upload manifest-referenced local files. Lists the R2 bucket once, skips existing keys, and warns about unreadable or missing local files. Requires R2 access, including with `--dry-run`. |
| `npm run sync` | Build, then upload. `--dry-run` still builds locally and previews only the upload. |
| `npm run migrate:hashed-source` | Preview copying manifest-referenced hashed files from `dist/` to `source/`. `--apply` copies and verifies bytes. `--apply --remove-originals` also removes superseded raw inputs after verification. |
| `npm run prune` | Preview unreferenced R2 objects outside `syllabus/`. Requires a current image build manifest. Add `--prefix course/bca/` to narrow the scan and `--yes` to delete the listed objects. |
| `npm run remove -- <path>` | Delete a course subject, a syllabus term, a subfolder, or an individual asset from source, dist, and R2. Updates local manifests, the image build cache as applicable, and the affected URL list. |
| `npm run typecheck` and `npm run lint` | Run `tsc --noEmit` and ESLint on `src/`, respectively. |

Pass npm script options after `--`. For example, `npm run upload -- --dry-run -v` shows upload decisions. Build and sync accept `--quality <1-100>`, `--max-width <px>`, `--watermark <path>`, `--no-watermark`, `--watermark-position <position>` (`bottom-right`, `bottom-left`, `top-right`, `top-left`, `center`), `--force`, `--adopt-existing`, and `-v` / `--verbose`. Upload and sync accept `--dry-run`, `--publish-manifest`, and `-v` / `--verbose`. `--adopt-existing` records the existing output bytes and metadata, so use it when those files already have the intended processing.

## Publish and update syllabus PDFs

1. Place the publish-ready PDF in `source/syllabus/<program>/<term>/` or a subfolder. PDFs filed directly in `source/syllabus/<program>/` are also supported. Build copies each PDF byte-for-byte under `dist/syllabus/` and skips copies whose size and modification time match. `--force` also recopies PDFs.
2. Run `npm run sync` or `npm run build` followed by `npm run upload`. Find the URL in `urls/syllabus/<program>/<term>.txt` or `urls/syllabus/<program>.txt` for program-level PDFs. The upload sets `application/pdf` with inline disposition and skips keys already in R2.
3. For a revision, use a new filename such as `digital-logic-v2.pdf`. Verify the CDN URL and update `Syllabus_pdf_url` on the existing page. Keep the older version for rollback.

To retire a PDF or a term, run `npm run remove -- syllabus/csit/first-semester/digital-logic.pdf` or `npm run remove -- syllabus/csit/first-semester`. The command removes the target from the source, build outputs, R2, and the generated syllabus URL list.

### Implementation details

- [`src/syllabus.ts`](../src/syllabus.ts) discovers PDFs in `source/syllabus/`, copies changed files to the same path under `dist/syllabus/`, and writes folder manifests. It compares file size and modification time to skip unchanged copies. PDFs are not compressed or watermarked during the build.
- [`src/index.ts`](../src/index.ts) runs the image build, syllabus copy, and URL generation in sequence. Upload reads folder manifests and checks R2 for existing keys. New PDFs use `application/pdf`, inline disposition, and a conditional create. Existing keys are skipped, so publish revisions with a new filename.
- [`src/urls.ts`](../src/urls.ts) writes syllabus links by program and term from built manifests. [`scripts/remove-subject.ts`](../scripts/remove-subject.ts) removes the selected target from R2 and local source and build outputs, then updates its manifests and URL list. Removing a course image or folder also removes the corresponding generated image URLs.
- [`src/prune.ts`](../src/prune.ts) excludes `syllabus/` from orphan deletion. Use the remove command for syllabus objects. Builds retain old dist files and manifests for folders no longer present in source. When moving PDFs between folders, update the old manifest and generated URL list so a later upload cannot publish the old paths.

## Build outputs and compatibility

- **Images.** Sharp auto-orients PNG, JPG/JPEG, WebP, GIF, AVIF, and TIFF, strips source metadata, and encodes WebP at quality `82` and effort `4` by default. Width can be capped without upscaling. The default `watermark.webp` goes bottom-right, sized to about 14% of output width with a 50–180 px target range and no upscaling. SVGs are copied byte-for-byte.
- **Build cache.** `.sharp-build-cache.json` reuses outputs when the source path, size, modification time, build settings, and local output still match. `--force` bypasses cache hits. Builds leave stale files in `dist/`, so use the manifests to determine the active outputs.
- **Filenames.** Current output keys use normalized folder and file slugs, `.webp` for raster and `.svg` for vector. The build creates no new content hashes. Deployed eight-character hash URLs remain valid as long as those objects remain in R2. A preserved hashed source takes precedence over a raw input with the same logical name, and the current build emits the unhashed logical name. Old manifest records can still resolve an unhashed logical name to a hashed R2 key.
- **Manifests.** Each asset folder has `dist/<folder>/assets.json`. It contains `version`, `generatedAt`, `cdnBase`, `path`, `totalAssets`, an `assets` map keyed by logical filename, and `urls`. Each entry has the actual R2 `key`, complete CDN `url`, `contentType`, `bytes`, `width` and `height` when known, and optional `contentHashed`. Use the stored URL for HTML and the dimensions to reserve image space.
- **Legacy records.** [`src/legacy-manifests.json`](../src/legacy-manifests.json) holds older folder records and identifies superseded build manifests by their generation timestamp. A current build manifest takes precedence over the legacy record for the same folder. Legacy-only folders can still supply links to consumers.
- **URL lists.** `urls/<program>/<semester-or-year>/<subject>.txt` contains one URL per line under unit or chapter headings, with blank lines between groups. Build and `npm run urls` derive them from the active manifests, including retained legacy folders.

## Eleventy integration

Copy `eleventy/_data/cdn.js` to the site's `_src/_data/cdn.js`. Copy `eleventy/cdnImg.eleventy.cjs` to `_src/cdnImg.eleventy.cjs` so its relative import reaches `_src/_data/cdn.js`. Set `CDN_MANIFEST_DIR` to this project's `dist/` or a directory containing copied folder manifests with their paths intact. Without an override the loader checks a local `manifests/` directory, then `dist/`. The legacy fallback reads `../src/legacy-manifests.json` relative to the manifest root.

In the site's CommonJS `.eleventy.js`, add the registration inside the existing config function. The shortcode loads an ES module with `require()`. On Node 20, use 20.19+ for that interop. [Node.js 20.19 release notes](https://nodejs.org/en/blog/release/v20.19.0)

```js
const registerCdnImg = require("./_src/cdnImg.eleventy.cjs");

module.exports = function (eleventyConfig) {
  registerCdnImg(eleventyConfig);
};
```

```njk
{% cdnImg "course/bca/second-semester/microprocessor/u2-8085-microprocessor/8085-addressing-modes.webp",
          "8085 addressing modes", "rounded shadow" %}
```

The helper lazily reads and caches the relevant local folder manifest. It resolves the logical filename to `entry.url` without an R2 request or hash calculation. The shortcode renders an escaped `<img>` with `alt`, optional `class` and dimensions, `loading="lazy"`, and `decoding="async"`. The data loader also exposes `cdn.resolve()`, `cdn.meta()`, and `cdn.listFolder()`.

For a site that vendors manifests, copy the updated `assets.json` files into its manifest directory, commit them in the site repo, and run the site build before deploying. In CI, provision the same manifest inputs and supply R2 credentials as secrets for any job that runs `sync`. The asset repo ignores `dist/`, the local build cache, `.env`, `node_modules/`, logs, and common media files. Back up any local-only inputs needed by CI or for recovery.

## Cache and CORS

| Published object | Cache-Control |
| --- | --- |
| Normal asset filename | `public, max-age=300, must-revalidate` |
| Asset classified as content-hashed | `public, max-age=31536000, immutable` |
| Folder `assets.json` | `public, max-age=60, must-revalidate` |

If using a Cloudflare Cache Rule for `cdn.tupapers.com`, match the hostname and preserve the per-object cache policy. A one-year override for the whole host would also affect normal images and manifests. [R2 cache setup](https://developers.cloudflare.com/cache/interaction-cloudflare-products/r2/)

Plain `<img>` display needs no CORS rule. For cross-origin `fetch()` or pixel access with canvas or WebGL, add a read-only policy under the bucket's **Settings → CORS Policy**. Cached responses may need a purge after policy changes. [R2 CORS configuration](https://developers.cloudflare.com/r2/buckets/cors/)

```json
[
  {
    "AllowedOrigins": ["https://tupapers.com", "https://www.tupapers.com"],
    "AllowedMethods": ["GET"],
    "AllowedHeaders": []
  }
]
```

## Troubleshooting and maintenance

| Symptom | What to check |
| --- | --- |
| Build finds no images | Check the path under `source/` and the supported extensions. If the CLI fails to start, check `node --version` and install dependencies. |
| Missing or placeholder environment variable | Check `.env` and the scope of the bucket's R2 credentials. |
| Upload skips an updated asset | An existing R2 key is skipped even if the bytes changed. Use a new filename or deliberately replace the exact R2 object. To replace it with this CLI, back up the remote object, delete that key, and upload the rebuilt file. |
| `missing dist file` | Check the manifest key against `dist/` and `source/`. Rebuild an asset that should still exist locally. If the asset was intentionally retired, remove its stale local manifest and URL-list references. Confirm the CDN link is unused before deleting the R2 object. |
| `assets.json` appears stale | Run `npm run build` for local manifests. Publish with `--publish-manifest` if R2 serves the manifest, or update the copied files for Eleventy. |
| Eleventy cannot resolve an image | Verify `CDN_MANIFEST_DIR`, the exact folder and logical filename, and the `.webp` extension for raster images. |

Preview orphans monthly with `npm run prune` and confirm that the site has no active links to the candidate keys before deleting. Review `cdn.tupapers.com` cache analytics quarterly (the original guide's hit-rate target was above 95%) and check cache rules if the rate drops. Review manifest backups periodically. Asset builds do not clean up R2.

## Repository reference and history

- [`README.md`](../README.md) covers daily use. [`src/`](../src) contains the CLI, configuration, discovery, Sharp processing, key generation, upload, manifest and URL-list handling, and prune logic. [`scripts/`](../scripts) holds scaffolding, migration, and removal. `source/`, `dist/`, `urls/`, and [`eleventy/`](../eleventy) hold inputs, outputs, link lists, and site helpers. `package.json`, `tsconfig.json`, `eslint.config.js`, and `.prettierrc.json` configure the toolchain.
- [`r2.md`](../r2.md) and the previous guide record the earlier flat `manifest.json`, semester shards (`manifests/index.json` and `course.<program>.<semester>.json`), hash-generation proposals, and graphic/photo processing modes. The full original also preserves the setup tree, compression and timing examples, CI notes, and example prompts.

```bash
git show 2552becb4fb7af5947524d841c7a744c8d488ee0:docs/cdn.md
```
