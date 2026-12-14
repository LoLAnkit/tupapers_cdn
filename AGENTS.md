# TUpapers CDN

This repository manages educational images for tupapers.com. A Node.js 20+ TypeScript CLI processes assets locally and uploads them to Cloudflare R2 for delivery at `https://cdn.tupapers.com`.

## Project layout

- `source/course/<program>/<semester-or-year>/<subject>/`: source images, organized by subject and chapter.
- `src/`: build, image processing, manifest, upload, and prune code; `scripts/`: maintenance utilities.
- `dist/`: generated images and folder-level `assets.json` files; `urls/`: one plain-text CDN URL list per subject, grouped by unit.
- `eleventy/`: integration helpers for the separate TUpapers website.

Use existing folder names and descriptive kebab-case filenames. Images are generally ignored by Git; check ignore rules when reporting newly added assets. Do not expose or commit `.env` credentials.

## Image and manifest conventions

- Place source images in the existing course, semester or year, subject, and chapter structure. Check the actual folder names before creating new ones; do not rename paths that might be used by the website.
- The build converts supported raster images to WebP using Sharp (default quality 82), applies `watermark.webp` at the bottom right, and copies SVGs unchanged. Build options can change quality, size, and watermark settings; preserve the defaults unless requested.
- Builds generate `dist/<asset-folder>/assets.json`. Entries contain the R2 key, CDN URL, content type, dimensions, and byte size. The Eleventy helpers resolve images using these folder manifests. `src/legacy-manifests.json` keeps older records that have no local build copy.
- The current build uses normal output filenames and does not create new content hashes. Legacy hashed source files need special handling; inspect `src/keys.ts` and `src/index.ts` before changing their behavior. Preserve existing CDN links and manifest compatibility.

## Commands and publishing

- `npm run build` processes raster images with Sharp into watermarked WebP, copies SVGs, and updates local outputs, cache, folder manifests, and subject URL lists. `npm run urls` refreshes the URL lists from the existing build outputs.
- `npm run upload` uploads manifest-referenced assets and skips keys already in R2; it does not replace an existing object. `npm run sync` builds and then uploads. `--publish-manifest` also uploads folder manifests.
- Uploads use short revalidating cache headers for normal filenames; entries identified as content-hashed use immutable caching. Manifests use a short cache. Check the implementation before changing cache policy or URLs.
- `npm run upload -- --dry-run` previews uploads and needs R2 access. `npm run sync -- --dry-run` still performs a local build. `npm run prune` previews orphaned objects; `--yes` deletes them. `npm run remove` deletes a subject locally and from R2. Treat remote deletion and replacement with care.
- The build cache skips unchanged images; `--force` reprocesses them. Avoid unnecessary full builds: they can alter many generated files. For code changes, run `npm run typecheck` and `npm run lint` as appropriate.

`README.md` is the practical starting point; `docs/cdn.md` and `r2.md` contain historical plans and conflicting details. Check the current implementation in `src/` before relying on claims about hashing, caching, manifests, or CLI flags. Preserve existing work and avoid unrelated changes.
