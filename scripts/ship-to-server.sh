#!/usr/bin/env bash
# Runner-side delivery. Ships an already-built release tree to one server
# (dev or prod) and activates it. Shared by the deploy-dev and promote-prod
# jobs so both targets receive the byte-identical artifact.
#
# Required env:
#   DEPLOY_HOST      target hostname / IP
#   DEPLOY_USER      ssh user (root, or a user able to write /opt/aivoya)
#   DEPLOY_SSH_KEY   private key contents
#   DEPLOY_SHA       commit sha being deployed
#   ARTIFACT_DIR     local directory holding the extracted build tree
set -Eeuo pipefail

: "${DEPLOY_HOST:?DEPLOY_HOST is required}"
: "${DEPLOY_USER:?DEPLOY_USER is required}"
: "${DEPLOY_SSH_KEY:?DEPLOY_SSH_KEY is required}"
: "${DEPLOY_SHA:?DEPLOY_SHA is required}"
: "${ARTIFACT_DIR:?ARTIFACT_DIR is required}"
[[ -d "$ARTIFACT_DIR" ]] || { echo "ARTIFACT_DIR does not exist: $ARTIFACT_DIR" >&2; exit 1; }
[[ "$DEPLOY_SHA" =~ ^[0-9a-f]{7,40}$ ]] || { echo "invalid DEPLOY_SHA" >&2; exit 1; }
[[ "$DEPLOY_HOST" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "invalid DEPLOY_HOST" >&2; exit 1; }
[[ "$DEPLOY_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || { echo "invalid DEPLOY_USER" >&2; exit 1; }

TMP="$(mktemp -d)"
KEY="$TMP/key"
KNOWN_HOSTS="$TMP/known_hosts"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

printf '%s\n' "$DEPLOY_SSH_KEY" >"$KEY"
chmod 600 "$KEY"
ssh-keyscan -H "$DEPLOY_HOST" >"$KNOWN_HOSTS" 2>/dev/null
chmod 600 "$KNOWN_HOSTS"

SSH_OPTS=(-i "$KEY" -o IdentitiesOnly=yes -o UserKnownHostsFile="$KNOWN_HOSTS" \
  -o StrictHostKeyChecking=yes -o BatchMode=yes \
  -o ConnectTimeout=15 -o ServerAliveInterval=10 -o ServerAliveCountMax=3)
TARGET="$DEPLOY_USER@$DEPLOY_HOST"
RELEASE_NAME="${DEPLOY_SHA}-$(date -u +%Y%m%dT%H%M%SZ)"
RELEASE_DIR="/opt/aivoya/releases/$RELEASE_NAME"
REMOTE_ENV="env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

echo "ship: preparing $TARGET:$RELEASE_DIR"
timeout 60 ssh "${SSH_OPTS[@]}" "$TARGET" "install -d -m 755 /opt/aivoya/releases '$RELEASE_DIR'"

# Incremental transfer: only changed files cross the wire; unchanged files are
# hard-linked from the currently deployed release on the server.
echo "ship: rsync (incremental, --link-dest=current)"
timeout 600 rsync --archive --delete --compress \
  --exclude='.git' --exclude='.env' --exclude='.env.*' \
  --exclude='docs' --exclude='.worktrees' \
  --link-dest=/opt/aivoya/current \
  -e "ssh ${SSH_OPTS[*]}" \
  "$ARTIFACT_DIR"/ "$TARGET:$RELEASE_DIR/"

echo "ship: activating on server"
timeout 600 ssh "${SSH_OPTS[@]}" "$TARGET" \
  "$REMOTE_ENV bash '$RELEASE_DIR/scripts/deploy-remote.sh' '$DEPLOY_SHA' '$RELEASE_DIR'"

echo "ship: done"
