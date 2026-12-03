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
    prod-up.sh, prod-down.sh
                          the developer lane: start the tenant's model server, reach it from this
                          machine through the CLI's port forward (it has no public port), and
                          register it with the local gateway; and the way back down
    lib/fetch-folder.py   copies a model folder from a file server with retries; the weights
                          server and the model server both embed it in their start command
    provision-tenant.sh   create a tenant from nothing: project, weights, control, model server
    destroy-tenant.sh     not implemented (see below)
```

`infra/control/README.md` covers the control image: how it is built, what it needs at run time, and how an OpenClaw upgrade goes.

## Deploying a tenant

One command creates a tenant from nothing, and three more operate it.

1. Copy `infra/control/tenant.conf.example` to `infra/tenant/tenant.conf` and fill it in: the project name, the repository the control image is built from, the first admin's sign-in, and where the model's weights are copied from the first time.
2. `./infra/scripts/provision-tenant.sh` creates the project, the weights volume and its server, the control service with its data volume and generated secrets, builds and deploys the control image, and creates the model server with no public port. It prints the Portal's address and where the admin's password is. Every step looks first and creates only what is missing, so it can be run again after a failure, and it never deletes anything.
3. `./infra/scripts/control-deploy.sh <sha-or-ref>` builds and deploys another commit of the control image.
4. `./infra/scripts/inference-up.sh` starts the model server, and `./infra/scripts/inference-down.sh` stops it when the GPU is not needed.

What the provisioning script does not do: a custom domain for the Portal (add it in Northflank and point `TENANT_PORTAL_URL` at it), staging weights from a model hub (it copies the model folder from a file server you name in `TENANT_WEIGHTS_SOURCE`, for example another tenant's weights server; without one it leaves the volume empty for you to fill), and other clouds.

The secrets it generates are written to one local file (`.env.<project>` at the repository root, mode 600, ignored by git) and set on the control service's own environment. They are not put in a project-wide secret group: every service in a project inherits such a group, and the model server runs a third-party image.

`destroy-tenant.sh` is a stub that exits with a message. Removing a tenant is done by hand, on purpose.

## Signing in to Northflank

The scripts use `NORTHFLANK_API_TOKEN` (from the environment or `.env.local`) when the API accepts it. Otherwise they use the Northflank CLI's saved sign-in (`northflank login`). Before changing anything they check that the sign-in can see the project named in the tenant file, and stop if it cannot. The token never appears on a command line or in a log.
