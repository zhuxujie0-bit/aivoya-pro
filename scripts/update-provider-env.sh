#!/usr/bin/env bash
set -Eeuo pipefail

# Atomically install the four verification-provider settings into the root-owned production dotenv.
# Secrets arrive in a mode-600 staging file over SSH; they never appear in argv, Git, or logs.

[[ $# == 2 ]] || { printf '%s\n' 'usage: update-provider-env.sh INPUT TARGET' >&2; exit 2; }
INPUT="$1"
TARGET="$2"
TEST_MODE="${AIVOYA_PROVIDER_ENV_TEST_MODE:-0}"

if [[ "$TEST_MODE" != 1 ]]; then
  [[ $EUID == 0 ]] || { printf '%s\n' 'provider env update must run as root' >&2; exit 1; }
  [[ "$TARGET" == /opt/aivoya/shared/.env ]] || { printf '%s\n' 'invalid production env target' >&2; exit 1; }
  [[ -z "${AIVOYA_PROVIDER_ENV_TEST_MODE:-}" ]] || { printf '%s\n' 'test mode is forbidden in production' >&2; exit 1; }
fi

[[ -f "$INPUT" && ! -L "$INPUT" ]] || { printf '%s\n' 'provider env input is missing or unsafe' >&2; exit 1; }
[[ -f "$TARGET" && ! -L "$TARGET" ]] || { printf '%s\n' 'production env target is missing or unsafe' >&2; exit 1; }

# Always remove the staged secret material, including validation failures.
cleanup() {
  rm -f -- "$INPUT" "${TEMP:-}" 2>/dev/null || true
}
trap cleanup EXIT

EXPECTED_KEYS=(
  EMAIL_VERIFY_MCP_URL
  EMAIL_VERIFY_MCP_TOKEN
  PHONE_VERIFY_MCP_URL
  PHONE_VERIFY_MCP_TOKEN
)
EMAIL_URL=
EMAIL_TOKEN=
PHONE_URL=
PHONE_TOKEN=
SEEN_EMAIL_URL=0
SEEN_EMAIL_TOKEN=0
SEEN_PHONE_URL=0
SEEN_PHONE_TOKEN=0
while IFS='=' read -r key value || [[ -n "$key$value" ]]; do
  [[ -n "$key" ]] || continue
  [[ -n "$value" && "$value" != *[$'\r\n']* ]] || { printf '%s\n' 'provider env value is empty or malformed' >&2; exit 1; }
  case "$key" in
    EMAIL_VERIFY_MCP_URL)
      [[ "$SEEN_EMAIL_URL" == 0 ]] || { printf '%s\n' 'provider env input contains a duplicate key' >&2; exit 1; }
      EMAIL_URL="$value"; SEEN_EMAIL_URL=1 ;;
    EMAIL_VERIFY_MCP_TOKEN)
      [[ "$SEEN_EMAIL_TOKEN" == 0 ]] || { printf '%s\n' 'provider env input contains a duplicate key' >&2; exit 1; }
      EMAIL_TOKEN="$value"; SEEN_EMAIL_TOKEN=1 ;;
    PHONE_VERIFY_MCP_URL)
      [[ "$SEEN_PHONE_URL" == 0 ]] || { printf '%s\n' 'provider env input contains a duplicate key' >&2; exit 1; }
      PHONE_URL="$value"; SEEN_PHONE_URL=1 ;;
    PHONE_VERIFY_MCP_TOKEN)
      [[ "$SEEN_PHONE_TOKEN" == 0 ]] || { printf '%s\n' 'provider env input contains a duplicate key' >&2; exit 1; }
      PHONE_TOKEN="$value"; SEEN_PHONE_TOKEN=1 ;;
    *) printf '%s\n' 'provider env input contains an unexpected key' >&2; exit 1 ;;
  esac
done <"$INPUT"

[[ -n "$EMAIL_URL" ]] || { printf '%s\n' 'provider env input is missing EMAIL_VERIFY_MCP_URL' >&2; exit 1; }
[[ -n "$EMAIL_TOKEN" ]] || { printf '%s\n' 'provider env input is missing EMAIL_VERIFY_MCP_TOKEN' >&2; exit 1; }
[[ -n "$PHONE_URL" ]] || { printf '%s\n' 'provider env input is missing PHONE_VERIFY_MCP_URL' >&2; exit 1; }
[[ -n "$PHONE_TOKEN" ]] || { printf '%s\n' 'provider env input is missing PHONE_VERIFY_MCP_TOKEN' >&2; exit 1; }
[[ "$EMAIL_URL" =~ ^https?://[^[:space:]]+$ ]] || { printf '%s\n' 'invalid email MCP URL' >&2; exit 1; }
[[ "$PHONE_URL" =~ ^https?://[^[:space:]]+$ ]] || { printf '%s\n' 'invalid phone MCP URL' >&2; exit 1; }
[[ "$EMAIL_TOKEN" =~ ^[^[:space:]]{20,}$ ]] || { printf '%s\n' 'invalid email MCP token' >&2; exit 1; }
[[ "$PHONE_TOKEN" =~ ^[^[:space:]]{20,}$ ]] || { printf '%s\n' 'invalid phone MCP token' >&2; exit 1; }

TEMP="${TARGET}.next.$$.$RANDOM"
umask 077
# Keep every unrelated setting and replace all existing occurrences of the four managed keys.
awk '
  !/^(EMAIL_VERIFY_MCP_URL|EMAIL_VERIFY_MCP_TOKEN|PHONE_VERIFY_MCP_URL|PHONE_VERIFY_MCP_TOKEN)=/
' "$TARGET" >"$TEMP"
printf '%s=%s\n' EMAIL_VERIFY_MCP_URL "$EMAIL_URL" >>"$TEMP"
printf '%s=%s\n' EMAIL_VERIFY_MCP_TOKEN "$EMAIL_TOKEN" >>"$TEMP"
printf '%s=%s\n' PHONE_VERIFY_MCP_URL "$PHONE_URL" >>"$TEMP"
printf '%s=%s\n' PHONE_VERIFY_MCP_TOKEN "$PHONE_TOKEN" >>"$TEMP"

if [[ "$TEST_MODE" == 1 ]]; then
  # Test runners cover both GNU/Linux and macOS (BSD stat). Production uses GNU coreutils.
  if TARGET_MODE="$(stat -c '%a' "$TARGET" 2>/dev/null)"; then
    :
  else
    TARGET_MODE="$(stat -f '%Lp' "$TARGET")"
  fi
  [[ "$TARGET_MODE" =~ ^[0-7]{3,4}$ ]] || { printf '%s\n' 'could not preserve env file mode' >&2; exit 1; }
  chmod "$TARGET_MODE" "$TEMP"
else
  chown --reference="$TARGET" "$TEMP"
  chmod --reference="$TARGET" "$TEMP"
fi
mv -f -- "$TEMP" "$TARGET"
TEMP=

# Fixed output only — never print a value, URL, token, line count, or file content.
printf '%s\n' 'verification provider environment updated'
