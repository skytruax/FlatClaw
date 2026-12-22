# The control image

One Linux container runs the Portal (including FlatClaw Gateway), OpenClaw and the local MCP servers. The Portal and OpenClaw share a data volume. Hosted tools and desktop apps run separately.

| File | What it is |
|---|---|
| `Dockerfile` | Builds the image. Build context is the repository root. |
| `start-control.sh` | Loads image defaults. In shared mode it migrates OpenClaw state on a version change, applies the tenant baseline and starts the gateway before the Portal. In per-user mode the Portal supervises the gateways. |
| `gen-image-env.mjs` | Runs during the build. Finds the MCP servers that were built and writes their entry points to a file the entry point loads. |
| `tenant.conf.example` | The file the scripts in `infra/scripts/` read to know which deployment they act on. |

## Build

```bash
docker build -f infra/control/Dockerfile -t flatclaw-control .
```

Build from the repository root. Keep tenant credentials out of the build context.

- **MCP servers.** Every package under `mcp/public/` and `mcp/private/` is built and copied in. For each one the build writes `FLATCLAW_<FOLDER>_MCP_ENTRY=/app/mcp/<scope>/<folder>/<main>` (folder name in upper case, `-` as `_`), which is the variable that server's service plugin reads. A server that needs a different variable name, a different entry file, or defaults of its own declares them in its `package.json`:

  ```json
  "flatclaw": {
    "entryEnv": "FLATCLAW_OTHER_NAME_MCP_ENTRY",
    "entry": "dist/server.js",
    "env": { "FLATCLAW_EXAMPLE_DB": "/data/example/data.sqlite" }
  }
  ```

- **Google reader.** The [Dockerfile](Dockerfile) also installs `workspace-mcp==2.10.2` and its dependencies in `/opt/flatclaw/workspace-mcp`, separate from system and tenant Python packages. It requires binary wheels and verifies the hashes in [requirements.txt](../../mcp/public/google-workspace/requirements.txt), then runs `pip check`. Keep the lock file and [worker](../../mcp/public/google-workspace/workspace.py) in the build context. The worker checks the upstream version at runtime.
- **Bundled integrations.** Review the [upgrade checklist](../../mcp/public/README.md#upgrade) before changing images. The Portal and servers use one build-time inventory. Do not mount third-party server directories over the packaged entrypoints.
- **Service plugins.** The Portal's build picks up every `portal/lib/openclaw/services/*.plugin.ts`.
- **Extras.** A repository that needs more in its image adds any of these under `infra/tenant/image/`: `apt.txt` (Debian packages, one per line), `pip.txt` (pip requirements) and `setup.sh` (run once as root at build time).

The build works with plain `docker build` and with kaniko. It installs OpenClaw at the version pinned in `portal/lib/openclaw/version-pin.ts`.

## Run

Mount a persistent volume at `/data`. Route trusted HTTPS ingress to Portal port 3000. Keep OpenClaw RPC and the internal credential bridge private. Run one Portal instance. Before upgrading to **v0.4.14**, [back up the volume and review migration 0015](../../portal/README.md#upgrade-and-migration). Include `flatcode-workspaces/crates/` under the Portal data directory in backups, not just SQLite. Review expanded service reads, enabled built-in tools and existing device access to scheduled tasks before restoring service.

| Variable | Needed | What it does |
|---|---|---|
| `AUTH_SECRET` | yes | Signs Portal sessions. `openssl rand -base64 32`. |
| `PORTAL_SECRETS_KEY` | yes | Key for the credential vault. Generate it the same way and never change it afterwards: stored credentials are sealed with it. |
| `PORTAL_ADMIN_EMAIL`, `PORTAL_ADMIN_PASSWORD` | yes | The first admin, created on first boot when there is none. |
| `PROD_INFERENCE_URL` | for agent turns | The OpenAI-compatible endpoint of the model server, for example `http://inference:8000/v1`. Without it the Portal runs and agents have no model. |
| `PROD_MODEL_ID` | no | The model's served name. Default `gemma-4-31b-it`. |
| `PROD_INFERENCE_API`, `PROD_INFERENCE_API_KEY` | no | For an endpoint that is not the default `openai-completions` or that needs a key. |
| `OPENCLAW_GATEWAY_TOKEN` | no | The gateway's token. Generated on first boot when unset. |
| `PORTAL_SEED_USERS` | no | A JSON list of `{email, password, name?, role?}` to create and provision at boot. |
| `PORTAL_PUBLIC_URL` | for Google outside loopback | The exact public HTTPS origin without a path. Register the generated [Google web callback](../../portal/README.md#google-workspace). |
| `FLATCLAW_GOOGLE_MCP_ENTRY` | image default | Node entry point `/app/mcp/public/google-workspace/build/index.js`. This is still the MCP server, not the Python worker. |
| `FLATCLAW_GOOGLE_WORKSPACE_PYTHON` | image default | [Google package default](../../mcp/public/google-workspace/package.json): `/opt/flatclaw/workspace-mcp/bin/python`. Override only with a trusted absolute path to a matching environment. |
| `FLATCLAW_GATEWAY_MODE` | no | Default: one shared gateway. For `per-user`, [migrate existing state](../../portal/README.md#upgrade-and-migration) and verify distinct Unix accounts. |
| `FLATCLAW_TOOL_SEARCH` | no | `0` offers MCP tools to the model by name. Default: OpenClaw's Tool Search. |
| `FLATCLAW_SUBAGENT_TOOLS` | no | `0` takes the sub-agent tools away from every agent. |

Keep the secrets in the platform's secret store, not in the image and not in the repository. An admin can also set the inference endpoint on the Portal's Settings page; a saved setting wins over the two variables. That page has two more settings, which belong to the model saved there:

- **Longest answer.** The most tokens the model may write in one response, reasoning included. 8,192 unless it is set. A provider refuses a request above its model's own maximum.
- **Model for images.** A second model on the same endpoint, for when the main model reads only text. The gateway sends it the picture and gives the main model its description.

Saving also removes any login stored in a gateway's own store for the Portal's provider, because OpenClaw would send that key first, to the new address too.

Container settings override image defaults. See the [connector guide](../../mcp/public/README.md#google-workspace-reader) for Google read routing, approval checks and local setup. The container's PDF utilities do not provide PDF reading to FlatCoworker. Install Poppler on the workstation separately.

## On Northflank

`./infra/scripts/provision-tenant.sh` creates all of it from the tenant file: a combined service that builds from your repository with Dockerfile path `/infra/control/Dockerfile` and build context `/`, a volume at `/data`, port 3000 published, the variables above set on the service, and CI off, so that a push builds nothing and a rollout is one command.

Set the secrets on the control service itself. If you keep them in a secret group, restrict the group to the control service: an unrestricted group is inherited by every service in the project, the model server's third-party image included.

```bash
cp infra/control/tenant.conf.example infra/tenant/tenant.conf   # then fill it in
./infra/scripts/provision-tenant.sh                              # create the tenant (safe to run again)
./infra/scripts/control-deploy.sh <sha-or-ref>                  # build another commit, deploy it, wait
./infra/scripts/inference-up.sh                                  # start the model server
./infra/scripts/inference-down.sh                                # stop it, which stops the GPU billing
```

The scripts sign in with `NORTHFLANK_API_TOKEN` (environment or `.env.local`) when it works, and otherwise with the Northflank CLI's saved sign-in (`northflank login`). They refuse to run when that sign-in cannot see the project in the tenant file.

Give the health check room. On the first boot after an OpenClaw version change the Portal does not answer until the state migration has finished: about a minute on a small volume, longer with more history.

## Upgrading OpenClaw

A new pin changes what is on the volume. On its first boot the new image runs `openclaw doctor --fix`, which migrates the config, sessions and schedules to the new format. **That migration is one-way.** The previous image cannot read the migrated volume, so going back means the previous image and a backup of the volume, never the image alone.

1. Pick a time when nobody is mid-task. The restart aborts runs in flight.
2. Back up the data volume and wait until the backup is complete.
3. Note the commit the service runs now.
4. Deploy. In the logs you should see, in order: `migrating OpenClaw state for <version>`, `Doctor complete.`, `[tenant-baseline] …`, `gateway is up`, `starting portal`.
5. Run the contract probe inside the container while the tenant is quiet (it writes gateway config and removes what it created):

   ```bash
   cd /app/portal && HOME=/data node tools/gateway-contract-probe.cjs --yes
   ```

   Every line should start with `PASS`. A `FAIL` on `tools.builtin-roster` or `tools.catalog-decided` names a built-in tool this OpenClaw offers that nobody has decided on; decide it in `portal/lib/openclaw/tenant-baseline.ts`.
6. Send a real message, use a tool, and open an old conversation.

Before deploying, run the same checks on a development machine: `npm run typecheck && npm test`, `npm run test:gateway`, and `npx tsx scripts/real-model-check.ts --yes` against a real model (all from `portal/`). The last one is the only check that shows how the model reads the new version's prompt.

## Stopping

`start-control.sh` forwards the stop signal to the gateway and waits for it. A gateway that is killed instead leaves its ownership lease on the volume, and the next one refuses to start for up to five minutes. Stop the container normally and let it finish; do not force-kill it.
