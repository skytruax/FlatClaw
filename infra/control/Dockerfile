# syntax=docker/dockerfile:1
#
# FlatClaw control container: the Portal (Next.js standalone), the OpenClaw
# gateway and the selected MCP servers in ONE image. The
# Portal and the gateway share the filesystem (workspace files, openclaw.json,
# the gateway token), so they run in the same container. See infra/control/README.md.
#
# Build context = repo root:  docker build -f infra/control/Dockerfile .
#
# Nothing in this file names a tenant or a customer. What differs
# between deployments comes from the repository the image is built from:
#   - the servers under mcp/public/ and mcp/private/ (discovered, built and wired
#     in by infra/control/gen-image-env.mjs);
#   - the service plugins under portal/lib/openclaw/services/ (discovered by the
#     Portal's prebuild step);
#   - an optional infra/tenant/prepare-control.mjs to narrow the build and
#     optional extras under infra/tenant/image/ (see the runtime stage).
# Works with plain `docker build` and with kaniko (no BuildKit-only features).

# OpenClaw 2026.9.3+ requires Node >=24.16 (<25) or >=26.1 — Node 22's
# node:sqlite truncates TEXT at embedded NULs, and openclaw now keeps sessions
# in SQLite. The Portal and the MCP entry points run on the same Node.
#
# 24.22.3 is the Node 24 security release of 2026-11-10. Stay at 24.22.1 or
# later: earlier 24.x builds still trust a certificate authority whose keys
# were compromised in October 2026, and OpenClaw 2026.12 warns about it at
# every start.
ARG NODE_VERSION=24.22.3

# ───────────────────────────── builder ──────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS builder
# native-module toolchain (better-sqlite3) + git for any git: deps
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src

# Portal deps first (cache layer keyed on the lockfile).
COPY portal/package.json portal/package-lock.json ./portal/
RUN cd portal && npm ci

# Portal source + standalone build. prebuild regenerates the plugin barrel from
# whatever *.plugin.ts files are present in this repository.
COPY portal ./portal
COPY infra ./infra
COPY mcp ./mcp
RUN if [ -f infra/tenant/prepare-control.mjs ]; then node infra/tenant/prepare-control.mjs; fi
# The build loads every route in several workers at once, and each opens the
# portal's database. On one new file they collide now and then ("database is
# locked") and the build fails, so each worker gets its own in memory.
RUN cd portal && PORTAL_DB_PATH=:memory: npm run build

# Portal scripts as single files (the standalone Portal build carries neither
# tsx nor the script sources):
#   - the gateway contract probe, so the check that gates an OpenClaw pin bump
#     can be run inside the container after a deploy;
#   - the tenant baseline applier, which start-control.sh runs on the gateway
#     config before the gateway starts;
#   - the per-user gateway check and the shared to per-user migration.
#     Everything is bundled in except the
#     native better-sqlite3, which they take from the Portal's node_modules
#     at /app/portal, so they run from that directory.
RUN cd portal && mkdir -p tools \
    && node_modules/.bin/esbuild scripts/gateway-contract-probe.ts \
         --bundle --platform=node --format=cjs --external:better-sqlite3 --outfile=tools/gateway-contract-probe.cjs \
    && cp scripts/fixtures/contract-probe-mcp.mjs tools/ \
    && node_modules/.bin/esbuild scripts/apply-tenant-baseline.ts \
         --bundle --platform=node --format=cjs --external:better-sqlite3 --outfile=tools/apply-tenant-baseline.cjs \
    && node_modules/.bin/esbuild scripts/per-user-gateways-check.ts \
         --bundle --platform=node --format=cjs --external:better-sqlite3 --outfile=tools/per-user-gateways-check.cjs \
    && node_modules/.bin/esbuild scripts/migrate-to-per-user-gateways.ts \
         --bundle --platform=node --format=cjs --external:better-sqlite3 --outfile=tools/migrate-to-per-user-gateways.cjs

# Build every selected MCP server (mcp/public/*, and mcp/private/* when
# the repository has any). Each is a self-contained package.
RUN set -eux; for d in mcp/public/* mcp/private/*; do \
      [ -f "$d/package.json" ] || continue; \
      ( cd "$d"; case "$d" in \
          mcp/public/upstream|mcp/public/business) npm ci --ignore-scripts ;; \
          *) if [ -f package-lock.json ]; then npm ci; else npm install; fi ;; \
        esac; npm run build ); \
    done

# What the runtime stage takes from here besides the builds:
#   /out/flatclaw.env   one FLATCLAW_<NAME>_MCP_ENTRY line per server just built,
#                       plus the defaults a server declares in its package.json;
#   /out/tenant-image/  the repository's optional image extras (empty when it
#                       has none; the directory always exists, because kaniko
#                       cannot copy a path that may be missing).
RUN set -eux; mkdir -p /out/tenant-image; \
    node infra/control/gen-image-env.mjs /src /app > /out/flatclaw.env; \
    cat /out/flatclaw.env; \
    if [ -d infra/tenant/image ]; then cp -r infra/tenant/image/. /out/tenant-image/; fi

# ───────────────────────────── runtime ──────────────────────────────
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
# git: openclaw runtime; tini: PID1 signal handling; python3/make/g++: native
# npm modules without a prebuilt binary, and agent-installed packages;
# wget/curl: fetch/health.
# The rest is document tooling for agents (reading drawings and PDFs, producing
# documents):
#   poppler-utils  -> pdftotext / pdftoppm / pdfinfo / pdfimages (vector-PDF drawings)
#   mupdf-tools    -> mutool (fast PDF render/extract)
#   qpdf, ghostscript -> PDF manipulation / normalization
#   imagemagick    -> raster image conversion
#   python3-pip/venv -> agents can install Python packages (see the pip layer below)
# DWG (AutoCAD) support via libredwg-tools is best-effort (dwgread / dwg2dxf); if
# the distro doesn't carry it, DXF still works through ezdxf (pip).
#   chromium -> headless HTML->PDF printing, for agents and for MCP servers
#   that render documents (run it with --headless --no-sandbox).
#   pandoc + wkhtmltopdf (+ weasyprint via pip) -> agents reach for these by
#   instinct when asked to produce documents; meet them where they are.
RUN apt-get update && apt-get install -y --no-install-recommends \
      git tini wget curl ca-certificates python3 python3-pip python3-venv make g++ \
      poppler-utils mupdf-tools qpdf ghostscript imagemagick \
      chromium pandoc wkhtmltopdf \
      texlive-latex-base texlive-fonts-recommended lmodern \
      tesseract-ocr tesseract-ocr-eng \
      graphviz jq sqlite3 zip unzip p7zip-full \
      ffmpeg libimage-exiftool-perl ripgrep \
      fonts-liberation fonts-dejavu \
    && (apt-get install -y --no-install-recommends libreoffice \
        || echo "[build] libreoffice unavailable; office-doc conversion via pandoc only") \
    && (apt-get install -y --no-install-recommends fonts-inter \
        || echo "[build] fonts-inter unavailable") \
    && (apt-get install -y --no-install-recommends libredwg-tools \
        || echo "[build] libredwg-tools unavailable; DWG via ezdxf/pip only") \
    && rm -rf /var/lib/apt/lists/*

# Keep the Portal-authorized Google reader separate from agent and tenant pip
# packages. Its script is copied with the rest of mcp/public/google-workspace below.
COPY mcp/public/google-workspace/requirements.txt /tmp/workspace-mcp-requirements.txt
RUN python3 -m venv /opt/flatclaw/workspace-mcp \
    && /opt/flatclaw/workspace-mcp/bin/python -I -m pip --isolated install \
       --no-cache-dir --only-binary=:all: --require-hashes -r /tmp/workspace-mcp-requirements.txt \
    && /opt/flatclaw/workspace-mcp/bin/python -I -m pip check \
    && rm /tmp/workspace-mcp-requirements.txt

# Common document/blueprint Python libs so agents don't have to install them:
#   pymupdf (fitz) text+render+image extraction; pdfplumber text/tables with
#   coordinates (equipment-tag/schedule takeoff); pdf2image (needs poppler);
#   pillow imaging; ezdxf reads DXF CAD. bookworm python is PEP 668
#   externally-managed, so --break-system-packages installs into the system
#   python the agents' `python3` uses.
RUN pip3 install --no-cache-dir --break-system-packages \
      pymupdf pdfplumber pypdf pdf2image pillow ezdxf weasyprint \
      pandas openpyxl xlsxwriter python-docx python-pptx matplotlib reportlab markdown

# Optional extras from the repository this image is built from
# (infra/tenant/image/, collected by the builder stage):
#   apt.txt    Debian packages, one per line (# starts a comment)
#   pip.txt    pip requirements, installed into the system python the agents use
#   setup.sh   anything else; run once as root, at build time
COPY --from=builder /out/tenant-image /opt/flatclaw/tenant-image
RUN set -eu; T=/opt/flatclaw/tenant-image; \
    if [ -s "$T/apt.txt" ]; then \
      apt-get update \
      && grep -Ev '^[[:space:]]*(#|$)' "$T/apt.txt" | xargs -r apt-get install -y --no-install-recommends \
      && rm -rf /var/lib/apt/lists/*; \
    fi; \
    if [ -s "$T/pip.txt" ]; then pip3 install --no-cache-dir --break-system-packages -r "$T/pip.txt"; fi; \
    if [ -f "$T/setup.sh" ]; then sh "$T/setup.sh"; fi

# OpenClaw at the pinned version (single source of truth: version-pin.ts).
#
# --allow-scripts=openclaw: npm 12 blocks package lifecycle scripts unless they
# are allowed by name, and openclaw's own are part of a working install (npm
# 11.16+ accepts the flag; without it npm 11 only warns).
#
# The DuckDuckGo web-search provider is no longer bundled with openclaw (since
# 2026.8 it is the separate @openclaw/duckduckgo-plugin). Its tarball is baked
# in here, at the same version, so start-control.sh can install it into the
# state volume without reaching the npm registry at boot.
COPY portal/lib/openclaw/version-pin.ts /tmp/version-pin.ts
RUN VERSION="$(grep -E 'OPENCLAW_VERIFIED_VERSION[[:space:]]*=' /tmp/version-pin.ts | sed -E 's/.*"([^"]+)".*/\1/')" \
    && case "$VERSION" in [0-9]*.[0-9]*.[0-9]*) ;; *) echo "[build] could not read the openclaw pin: '$VERSION'" >&2; exit 1 ;; esac \
    && echo "[build] installing openclaw@$VERSION" \
    && npm i -g "openclaw@$VERSION" --allow-scripts=openclaw \
    && openclaw --version \
    && mkdir -p /opt/flatclaw/openclaw-plugins \
    && npm pack "@openclaw/duckduckgo-plugin@$VERSION" --pack-destination /opt/flatclaw/openclaw-plugins \
    && echo "$VERSION" > /opt/flatclaw/openclaw-version \
    && rm -f /tmp/version-pin.ts

ENV HOME=/data
WORKDIR /app

# Portal standalone (server.js + traced node_modules + .next), static assets,
# public/, and the SQL migration files (instrumentation.ts applies them on boot).
COPY --from=builder /src/portal/.next/standalone ./portal/
COPY --from=builder /src/portal/.next/static ./portal/.next/static
COPY --from=builder /src/portal/public ./portal/public
COPY --from=builder /src/portal/lib/db/migrations ./portal/lib/db/migrations
# tools/gateway-contract-probe.cjs (the check to run after an OpenClaw upgrade)
# and tools/apply-tenant-baseline.cjs (start-control.sh).
COPY --from=builder /src/portal/tools ./portal/tools

# Built MCP servers + their runtime node_modules (gateway spawns `node <entry>`).
COPY --from=builder /src/mcp ./mcp

# The MCP entry points and server defaults found at build time. start-control.sh
# loads this file and exports each name that is not already set, so a value set
# on the service at run time wins.
COPY --from=builder /out/flatclaw.env /opt/flatclaw/flatclaw.env

COPY infra/control/start-control.sh /usr/local/bin/start-control.sh
RUN chmod +x /usr/local/bin/start-control.sh

# Portal DB path and ports. Secrets (AUTH_SECRET, PORTAL_SECRETS_KEY, the admin
# login, the gateway token, the inference URL) come from the platform's secret
# store at run time and are never baked in here.
ENV PORTAL_DB_PATH=/data/.openclaw-portal/portal.db \
    PORTAL_GATEWAY_URL=ws://127.0.0.1:18789 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# 3000 = Portal (the one port to publish). 18789 = gateway (the dashboard is
# reached through the Portal's proxy; raw RPC stays inside the container).
EXPOSE 3000 18789
ENTRYPOINT ["tini","--"]
CMD ["/usr/local/bin/start-control.sh"]
