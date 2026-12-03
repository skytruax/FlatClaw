# FlatClaw inference service

SGLang serving the tenant's model class on an OpenAI-compatible HTTP endpoint on `:8000`. **Flagship class:** Gemma 4 31B Dense (FP8) plus the bge-m3 embedder on a single NVIDIA H100 (80 GB, sm_90, native FP8), the lane scripted end to end today. **Small and mid classes:** a specialist model on one L4-class or L40S-class GPU with the same weights-server pattern, built per deployment. **Frontier class:** Amazon Ergo (a 1.1-trillion-parameter mixture of experts) across eight H200-class or B200-class GPUs; its published recipes use their own images (SGLang's on B200-class cards, vLLM's on H200), and it has not run on a tenant yet. Build sheets for every class are on [flatclaw.org/builds](https://flatclaw.org/builds/). Deployed as a Northflank service on the reference lane; the same containers run on Azure, AWS, Google Cloud or bare metal.

## Image

`ghcr.io/<org>/flatclaw-inference:latest` — public, ~18 GB.

The image carries the SGLang base + our entrypoint and **no model weights**. Weights live on a per-tenant Northflank-managed volume, served to the inference pod over the project's internal network by a small `weights-server` pod. New inference pods pull only the SGLang image externally; the weights stream over the project's internal network from the weights-server pod.

## Files

| Path | Purpose |
|---|---|
| [`Dockerfile`](Dockerfile) | Image definition (SGLang base + entrypoint, no weights) |
| [`entrypoint.sh`](entrypoint.sh) | Fetches weights from `weights-server` at boot, launches SGLang against `$MODEL_DIR/$GEMMA_DIR_NAME` |
| [`.dockerignore`](.dockerignore) | Build-context filter |

The CI build at [`.github/workflows/publish-inference.yml`](../../.github/workflows/publish-inference.yml) uses `crane mutate` to publish `:latest` registry-to-registry without a local Docker daemon — much faster than pushing a 16+ GB base from a laptop.

## Tenant deploy flow

Each customer follows the same three steps; the `provision-tenant.sh` script orchestrates all of them.

**1. Provision the per-tenant weights volume.** A 200 GB nvme volume is created in the tenant's Northflank project. Bound to the `weights-server` pod.

**2. Run the stager job.** A one-shot Northflank job mounts the volume, installs the Kaggle CLI, downloads `google/gemma-4/transformers/gemma-4-31b-it/1`, extracts the tar, lays files out under `gemma-4-31b-it/` on the volume. ~10–15 minutes, idempotent. Done once per tenant.

**3. Deploy the inference service.** Northflank creates a service on its H100 GPU plan with a custom entrypoint that fetches weights from `http://weights-server:80/gemma-4-31b-it/` at boot, then launches SGLang. `infra/scripts/inference-up.sh` creates the service with no public port: the tenant's gateway reaches it by service name over the project's internal network, and nothing on the internet can.

## Runtime contract

The service exposes:
- `POST /v1/chat/completions` — agent turns from OpenClaw
- `POST /v1/embeddings` — bge-m3 embeddings, used by the knowledge-search family (v0.6)
- `GET /v1/models` — health probe

Authentication: none on a tenant, because the service has no public port and only the project's own services can reach it. If you give the port a public address, for example to reach the model from a developer's machine, put a bearer token on it with the `--api-key` flag in `SGLANG_EXTRA_ARGS`. Northflank serves a public port over TLS.

## Cost notes

Flagship class, reference-lane list pricing: the H100 GPU plan is **$2.74 per GPU-hour** held warm 24/7, ≈ **$2,000 / month** with the CPU and RAM bundled; the 200 GB weights volume with its CPU pod ≈ **$30 / month**; the control plane (Portal plus one gateway per user, 4 vCPU / 16 GB) ≈ **$144 / month**. Committed-use or annual deals on any cloud typically reduce the GPU line.

The full per-tenant cost (GPU node + control plane + weights volume + observability) lands around **$2,200 / month all-in** at list on the reference lane for the flagship class. Other clouds price the same footprint differently: one H100 is about $5,000 a month at the on-demand list price of Azure or AWS (read December 3, 2026). The other classes on the reference lane: small, one L4-class GPU, about $584; mid, about $1,037 for the nearest plan (one A100 40 GB); frontier, 8 × H200 about $18,300 or 8 × B200 about $34,300, with an 8 vCPU / 32 GB control plane (about $288) and a 1 TB weights volume (about $120). See the root README's "Cost and tokenomics" section and [flatclaw.org/builds](https://flatclaw.org/builds/) for the dated estimates.

## Why H100 for the flagship class, and eight H200 or B200 for the frontier class

- **Native FP8 on Hopper (sm_90).** SGLang's FP8 path runs through cutlass / deep_gemm, never the Marlin fallback that breaks Gemma 4 31B's 8608-wide projection on Ampere (sm_80–88).
- **One vendor, one bill.** Northflank-managed H100 means a single signup, single account, single teardown command. No BYOC plumbing to maintain, no GKE cluster to debug.
- **Right-sized for one tenant.** 1× H100 holds Gemma 4 31B FP8 (~33 GB) + KV cache + bge-m3 with ~25 GB free for long contexts or a second small model, without provisioning a second GPU.
- **The frontier class is a memory problem.** Amazon Ergo's 4-bit release is 626 GB of weights, so it takes eight large cards: 8 × H200 (1,128 GB) with vLLM, or 8 × B200 (about 1,440 GB) with SGLang, whose Ergo recipe needs Blackwell-class cards. Eight H100s (640 GB) do not hold it.
- **Compliance posture.** Northflank carries SOC 2 Type II, ISO 27001, HIPAA-eligible with BAA — clears regulated-SMB procurement.
