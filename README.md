# tupapers-assets

Build and publish course images and syllabus PDFs at `https://cdn.tupapers.com`. See the [CDN guide](./docs/cdn.md) for setup, cache policy, maintenance, and troubleshooting. The original design is in [r2.md](./r2.md).

## Quick start

1. Use Node.js 20+ and run `npm install`. For publishing, copy [`.env.example`](./.env.example) to `.env` and fill in the credentials for the `tupapers` R2 bucket with `cdn.tupapers.com` connected. Keep `.env` local. [R2 setup and environment variables](./docs/cdn.md#setup)
2. Add images under `source/course/<program>/<semester-or-year>/<subject>/<asset-folder>/`, using existing folder names and descriptive kebab-case filenames. Use `notes/<category>` where the subject already follows that layout. For example, `source/course/bca/second-semester/microprocessor/u2-8085-microprocessor/8085-addressing-modes.png`.
   Add ready-to-publish PDFs under `source/syllabus/<program>/<semester-or-year>/`. Subfolders are supported.
3. Run `npm run sync` to build and upload in one step, or run `npm run build` then `npm run upload` to inspect the local outputs first. Build works offline. Upload requires R2 access and skips existing asset keys.

## Commands

| Command | Use |
| --- | --- |
| `npm run build` | Build images, copy new or changed PDFs, and refresh folder manifests and URL lists. |
| `npm run urls` | Refresh course and syllabus URL lists from existing manifests. |
| `npm run upload` | Upload manifest-referenced files whose keys are absent from R2. |
| `npm run sync` | Build, then upload. `--dry-run` still runs the local build. |
| `npm run scaffold:bca` | Create the standard eight-semester BCA folder tree. |
| `npm run migrate:hashed-source` | Preview copying manifest-referenced hashed outputs back into `source/`. Add `-- --apply` to copy and verify the bytes, and `--remove-originals` with `--apply` to also remove superseded raw inputs. |
| `npm run prune` | Preview unreferenced R2 objects outside `syllabus/`. Requires local image build manifests. Add `-- --yes` to delete after reviewing the preview. |
| `npm run remove -- <path>` | Delete a course or syllabus target and refresh its generated links. See [Remove assets](#remove-assets). |
| `npm run typecheck` / `npm run lint` | Run `tsc --noEmit` or lint `src/` with ESLint. |

```bash
npm run build -- --quality 78 --max-width 1600  # Change WebP quality and cap width
npm run build -- --no-watermark                 # Build without a watermark
npm run build -- --force                        # Bypass the build cache
npm run upload -- --dry-run -v                  # Preview upload decisions with R2 access
npm run sync -- --publish-manifest              # Build and upload folder assets.json files too
```

## Remove assets

These commands delete from R2 and update local source, build outputs, manifests, and the build cache as applicable. They remove the target's generated URLs and delete its list when it has no links left.

```bash
npm run remove -- 'course/<program>/<semester>/<subject>'
npm run remove -- 'source/course/<program>/<semester>/<subject>/<chapter>/<asset>.png'
npm run remove -- 'syllabus/csit/first-semester/digital-logic.pdf'
npm run remove -- 'syllabus/csit/first-semester'
```

## Build outputs and links

- Sharp converts raster images to WebP at quality 82 with `watermark.webp` at bottom-right and copies SVGs unchanged. `.sharp-build-cache.json` reuses unchanged outputs. The build creates no new content hashes and prefers a migrated hashed source over a superseded raw input with the same logical name.
- R2 keys use the relative asset path. Gitignored `dist/` holds the built files and one `assets.json` per asset folder, with keys, full CDN URLs, content types, dimensions when available, and byte sizes. Normal keys use a five-minute revalidating cache, content-hashed keys are immutable for one year, and published manifests revalidate after one minute.
- Copy CDN URLs from `urls/<program>/<semester-or-year>/<subject>.txt`. Each unit has a heading and one URL per line, with a blank line between groups. Retained records in [`src/legacy-manifests.json`](./src/legacy-manifests.json) also supply URLs for older assets without local build copies. [Operating System URL list](./urls/csit/fourth-semester/operating-system.txt)
- Syllabus PDFs are copied byte-for-byte into `dist/syllabus/`. Find their links in `urls/syllabus/<program>/<semester-or-year>.txt`, or `urls/syllabus/<program>.txt` for PDFs filed directly under a program. Publish a revised PDF under a new versioned filename and update `Syllabus_pdf_url` after verifying the new CDN URL. Keep the earlier file for rollback.

See the [syllabus implementation and publishing workflow](./docs/cdn.md#publish-and-update-syllabus-pdfs) for copy caching, manifests, upload, removal, and prune behavior.

## Eleventy integration

Copy the data loader and register the shortcode from [`eleventy/`](./eleventy). Set `CDN_MANIFEST_DIR` to this project's `dist/` or to the directory containing copied folder manifests. [Installation and registration](./docs/cdn.md#eleventy-integration)

```njk
{% cdnImg "course/bca/second-semester/microprocessor/u2-8085-microprocessor/8085-addressing-modes.webp",
          "8085 addressing modes", "rounded shadow" %}
```

## Project layout
## Project layout
## Project layout

[`src/`](./src) contains the CLI, configuration, discovery, image processing, key generation, upload, manifests, URL lists, and prune code. [`scripts/`](./scripts) contains scaffolding, migration, and removal. `source/` holds canonical inputs, `dist/` holds build outputs and manifests, and `urls/` holds the link lists. Back up the gitignored syllabus PDFs outside the repository.
