#!/usr/bin/env bash
# provision-tenant.sh: one command to create a tenant. NOT IMPLEMENTED YET.
#
# What it will do, given a tenant name:
#
#   1. Create a Northflank project for the tenant.
#   2. Create the weights volume and the weights-server service over it, and
#      stage the model's weights onto the volume.
#   3. Create the control service (infra/control/Dockerfile) with its data
#      volume and a secret group holding freshly generated secrets.
#   4. Create the model server with no public port.
#   5. Print the Portal address and the first admin sign-in.
#
# Until then those steps are done by hand once per tenant; infra/README.md
# lists them, and the scripts beside this one (control-deploy.sh,
# inference-up.sh, inference-down.sh) do everything after the project exists.
set -euo pipefail

cat >&2 <<'MSG'
provision-tenant.sh is not implemented yet.

Create the project by hand (infra/README.md, "Deploying a tenant today"),
then use control-deploy.sh, inference-up.sh and inference-down.sh.
MSG
exit 2
