#!/usr/bin/env bash
# Host adapter: rollback (SPEC.md §13.4). Implemented in phase 0b once the container host is chosen
# and recorded in DECISIONS.md. The deploy workflow only calls this when DEPLOY_TARGET is set.
set -euo pipefail
echo "::error::scripts/deploy/rollback.sh is not implemented for DEPLOY_TARGET=${DEPLOY_TARGET:-unset}" >&2
exit 1
