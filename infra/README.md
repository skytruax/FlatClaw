# infra/

What it takes to run a FlatClaw tenant: the control image, the inference image, and the scripts that deploy and operate them.

## What a tenant is made of

A tenant owns one project on the platform it runs on, and everything lives inside it. The reference deployment is a Northflank project with these services:

| Service | What it runs | Reachable from |
|---|---|---|
| `control` | The Portal, the OpenClaw gateway and the MCP servers, in one container with one data volume | The internet, on the Portal's port only |
| `inference` | The model server (SGLang) on the GPU plan of the tenant's model class | The project's internal network only |
| `weights-server` | A small file server over the volume that holds the model weights; the model server fetches from it at boot | The project's internal network only |

The model server has no public port. The gateway listens on loopback inside the control container. People reach the Portal and nothing else.

## Layout

```
infra/
  control/            the control image: Dockerfile, entry point, MCP discovery, the tenant file example
  inference/          the model server image (SGLang with the flagship model's settings)
  inference-dev/      a small model on a small GPU, for development
  scripts/
    lib/northflank.sh     sign-in and API helper shared by the scripts
    lib/tenant.sh         reads infra/tenant/tenant.conf: which project and services to act on
    control-deploy.sh     build one commit of the control image, deploy it, wait for the rollout
    inference-up.sh       start the model server (creates it, internal only, the first time)
    inference-down.sh     stop the model server and the weights server; GPU billing stops
    install-openclaw.sh   install OpenClaw at the pinned version on a development machine
    dev-up.sh, dev-down.sh, prod-up.sh, prod-down.sh
                          bring a model server up for a gateway on a development machine
    provision-tenant.sh, destroy-tenant.sh
                          not implemented yet (see below)
```

`infra/control/README.md` covers the control image: how it is built, what it needs at run time, and how an OpenClaw upgrade goes.

## Deploying a tenant today

Creating the project is still done by hand. Once it exists, the scripts do the rest.

1. Create the project, a volume for the weights, and a `weights-server` service that serves that volume over HTTP inside the project. Stage the model's weights onto the volume (`infra/inference/README.md` describes the layout the model server expects).
2. Create the `control` service as a combined service that builds from your repository with `infra/control/Dockerfile`, with a data volume at `/data` and the variables listed in `infra/control/README.md`. Leave CI off.
3. Copy `infra/control/tenant.conf.example` to `infra/tenant/tenant.conf` and fill it in.
4. `./infra/scripts/control-deploy.sh <sha-or-ref>` builds and deploys the control image.
5. `./infra/scripts/inference-up.sh` creates the model server with no public port, starts it, and points the control service at it.
6. `./infra/scripts/inference-down.sh` stops the GPU when it is not needed.

`provision-tenant.sh` (one command for steps 1 and 2) and `destroy-tenant.sh` are stubs that exit with a message. They will replace the manual steps once they have created and removed a real tenant end to end.

## Signing in to Northflank

The scripts use `NORTHFLANK_API_TOKEN` (from the environment or `.env.local`) when the API accepts it. Otherwise they use the Northflank CLI's saved sign-in (`northflank login`). Before changing anything they check that the sign-in can see the project named in the tenant file, and stop if it cannot. The token never appears on a command line or in a log.
