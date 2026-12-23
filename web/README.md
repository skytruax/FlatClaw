# FlatClaw — web

The [FlatClaw website](https://flatclaw.org/) is a static export. It explains setup and links to public releases. It does not host a Portal, sign users in, issue device keys or run the Gateway API.

## Release information

**v0.4.17 preview | December 23, 2026**

| Page | Source of truth |
|---|---|
| [Downloads](https://flatclaw.org/downloads/) | [Site constants](lib/site.ts) identify the public repository and site tag. [Download helpers](lib/downloads.ts) build links from the corresponding product release, not necessarily the newest tag. |
| [FlatCode](https://flatclaw.org/flatcode/#download) | The [VSIX manifest](data/flatcode.json) supplies the Linux x64 preview and the previous packages for other targets. Link each group to its own release and `SHA256SUMS`. Describe selectable project memory as a source feature until the current Linux x64 VSIX is listed. The [PyCharm manifest](data/flatcode-pycharm.json) is separate. |
| [FlatCoworker](https://flatclaw.org/flatcoworker/) | [Native 0.3.7 preview](../flatcoworker/README.md#build-from-source): source only, no public installers. The single GitHub source ZIP includes the complete tagged tree needed to build on Windows x64/ARM64, macOS ARM64/Intel and Linux x64. |
| [FlatClaw Gateway](https://flatclaw.org/gateway/) | [Portal setup and migration](../portal/README.md#flatclaw-gateway) and [service capabilities](../mcp/public/README.md). Browser chat uses the signed-in Portal session. Installed apps use individual device keys. FlatCrates set file and service access per member. [Team tool reviews](../portal/README.md#human-approvals) are optional, off by default and never grant access. |
| [Public Marketplace](https://flatclaw.org/gateway/#services) | Count the 121 bundled integrations separately from private tools: [38 pinned upstream kits](../mcp/public/upstream/catalog.json), [78 fixed vendor adapters](../mcp/public/business/catalog.mjs) and [5 managed connectors](../mcp/public/README.md#managed-service-capabilities). Count supplemental vendor actions under their existing service, not as new integrations. |

The [FlatCode release script](../flatcode/build/release.py) prepares eligible VSIX files, `SHA256SUMS` and the website manifest. It does not upload packages. Check that every asset on the tagged public release matches the manifest before publishing links. Do not advertise a platform just because a build script supports it.

Keep [the native download manifest](data/flatcoworker.json) empty until trusted signing, native verification and checksum validation succeed. The [desktop release verifier](scripts/desktop-release.mjs) checks signed build evidence against public assets. Never substitute personal download URLs, local builds, old preview archives or a private repository link.

When updating walkthroughs, use synthetic accounts, conversations, projects and files. Check images and metadata for real names, private hosts, device keys, pairing codes and credentials. Verify that links resolve to the intended tagged README, section and public asset. Keep direct-provider instructions distinct from member authorization in the Portal.

## Pages

- `/`: desktop apps, Gateway, platform, deployment options and use cases.
- `/use-cases` — use case spotlights: anonymized FlatClaw workflows, filterable
  by use case and by industry. Data lives in `lib/useCases.ts`; the selector
  is `components/UseCaseExplorer.tsx` (client component, pure local state).
- `/partners` — cloud partners (Azure, AWS, Google Cloud, Northflank, your own
  hardware; data in `lib/clouds.ts`) and implementation partners.
- `/tokenomics/` and `/builds/`: hardware and inference cost comparisons.
- `/services/`: services and implementation information.
- `/about`, `/contributors`.

## Design system

Navy + signal-blue palette aligned with the Kirk Tech Solutions brand system:
navy `#22314A` for dark grounds (header, hero, footer), signal blue `#0099FF`
for CTAs and highlights, dark blue `#006BB2` for hover states and eyebrows on
light backgrounds, slate `#415A80` / mute `#7F91A8` for secondary text. Tokens
are HSL components in `styles/globals.css` and composed with Tailwind's
`hsl(var(--x))`. Branding assets (`mark.svg`, `wordmark.svg`,
`wordmark-white.svg`) are copies from `branding/` so the site stays
self-contained and deployable independently.

## Run

Next.js 16, React 19 and Tailwind 4. From the repository root:

```bash
cd web
npm ci
npm run dev       # runs on :3001
```

## Build for cPanel / any static host

`next build` writes static HTML, CSS and JS to `out/`. No Node runtime is required on the host. Do not commit the generated output.

```bash
cd web
npm ci
npm run build      # produces ./out/
```

Then upload the **contents of `out/`** (not the folder itself) to the
cPanel `public_html` directory for the domain. URLs use trailing-slash style
(`/about/`, `/use-cases/`), which Apache's `mod_dir` resolves to
`index.html` automatically — no `.htaccess` needed. The same `out/` works on
GitHub Pages, Netlify, Cloudflare Pages, S3 + CloudFront, Vercel — anywhere
that serves static files.

> Caveat: this only works because the site has zero server-only features
> (no API routes, no DB, no auth). If we add any of those later we'll have
> to drop the static export and move to a host that runs Node.

## Adding a spotlight or a cloud lane

- Spotlight: add an entry to `SPOTLIGHTS` in `lib/useCases.ts` with at least
  one use-case tag and one industry tag from the filter lists in the same
  file. Keep it anonymized; describe the pattern, not the customer.
- Cloud lane: add an entry to `CLOUD_PARTNERS` in `lib/clouds.ts`. `scripted`
  is only `true` for lanes whose bring-up scripts ship in the repo.
Run `npm ci` in `../portal` first for the shared ESLint configuration, then `npm run lint` here.
