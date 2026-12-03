#!/usr/bin/env bash
# destroy-tenant.sh: remove a tenant completely. NOT IMPLEMENTED YET.
#
# What it will do: delete the tenant's Northflank project, which takes every
# service, volume, secret and public address with it, and then confirm that
# nothing of the tenant is left.
#
# Deleting a project cannot be undone. Until this script exists, delete the
# project in the Northflank UI after taking whatever backups you need.
set -euo pipefail

cat >&2 <<'MSG'
destroy-tenant.sh is not implemented yet.

Delete the tenant's project in the Northflank UI. Take backups first:
deleting a project removes its volumes and cannot be undone.
MSG
exit 2
