#!/usr/bin/env bash
# Metriq's emails go out through Mailtrap. This sets, or changes, the Mailtrap token and the address the emails
# come from. Run on the server:
#
#   bash ~/pulsetrack/scripts/set-mailtrap.sh <your-email-for-a-test>
#       asks for the Mailtrap token (typing is hidden); the "from" address stays as it is
#
#   bash ~/pulsetrack/scripts/set-mailtrap.sh <your-email-for-a-test> noreply@metriqofficial.com
#       the same, and from now on the emails come from that address (a move to another sending domain)
#
# When it asks for the token: paste it and press Enter. Press Enter alone to keep the token in use now (right
# when that same token was given the new domain in Mailtrap, under Settings > API Tokens).
#
# 1. Sends one test email through Mailtrap, from the address asked for.
# 2. Only if Mailtrap takes it: backs up server/.env, saves the token and the address in it, restarts the app.
#    If Mailtrap says no, nothing is changed and the reason is shown.
set -euo pipefail

APP="${PT_APP:-/home/erp/pulsetrack}"   # PT_APP: only for trying the script out on another machine
ENV_FILE="$APP/server/.env"

# The older way of calling it (token first, then the test address) still works.
TOKEN=""
if [[ "${1:-}" != *@* && -n "${2:-}" ]]; then TOKEN="$1"; shift; fi
TEST_TO="${1:-}"
NEW_FROM="${2:-}"

if [[ ! "$TEST_TO" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { [ -n "$NEW_FROM" ] && [[ ! "$NEW_FROM" =~ ^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+$ ]]; }; then
  echo "Use it like this:  bash ~/pulsetrack/scripts/set-mailtrap.sh <your-email> [noreply@the-new-domain]"
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then echo "server/.env is missing. Nothing changed."; exit 1; fi
# The app runs under the erp user's pm2: with sudo this would change the settings and restart nothing.
if [[ -z "${PT_APP:-}" && $EUID -eq 0 ]]; then echo "Run it without sudo."; exit 1; fi

val() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'\$//" || true; }

KEEP_TOKEN=0
if [ -z "$TOKEN" ]; then
  read -rsp "Mailtrap API token (hidden; Enter alone = keep the one in use): " TOKEN; echo
  TOKEN=$(printf '%s' "$TOKEN" | tr -d '[:space:]')
fi
if [ -z "$TOKEN" ]; then TOKEN=$(val MAILTRAP_API_TOKEN); KEEP_TOKEN=1; fi
if [ -z "$TOKEN" ]; then echo "There is no Mailtrap token in server/.env and none was typed. Nothing changed."; exit 1; fi

# The "from" address (must be on a domain verified in Mailtrap).
if [ -n "$NEW_FROM" ]; then
  FROM_NAME="Metriq"; FROM_EMAIL="$NEW_FROM"
else
  FROM_RAW=$(val MAIL_FROM)
  [ -z "$FROM_RAW" ] && FROM_RAW='Metriq <noreply@metriqofficial.com>'
  if [[ "$FROM_RAW" =~ ^(.*)\<([^>]+)\>$ ]]; then
    FROM_NAME=$(echo "${BASH_REMATCH[1]}" | sed -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//')
    FROM_EMAIL="${BASH_REMATCH[2]}"
  else
    FROM_NAME="Metriq"; FROM_EMAIL="$FROM_RAW"
  fi
fi
FROM_NAME=$(printf '%s' "$FROM_NAME" | tr -d '"\\')
echo "== Sending a test email from $FROM_NAME <$FROM_EMAIL> to $TEST_TO"

BODY=$(printf '{"from":{"email":"%s","name":"%s"},"to":[{"email":"%s"}],"subject":"Metriq email test","text":"If you can read this, Metriq emails go out from %s through Mailtrap.","category":"Setup test"}' "$FROM_EMAIL" "$FROM_NAME" "$TEST_TO" "$FROM_EMAIL")
# The token goes to curl on its input, not on its command line (where other programs on the server could read it).
RESP=$(printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" | curl -sS -K - -w '\n%{http_code}' -X POST https://send.api.mailtrap.io/api/send -H "Content-Type: application/json" -d "$BODY" || true)
CODE=$(echo "$RESP" | tail -1)
TEXT=$(echo "$RESP" | sed '$d')

if [ "$CODE" != "200" ]; then
  echo "   Mailtrap said NO (code $CODE): $TEXT"
  case "$CODE" in
    401) echo "   -> The token is wrong or was copied with a missing piece. Copy it again from Mailtrap." ;;
    403) echo "   -> The domain of $FROM_EMAIL is not verified in Mailtrap yet, or this token is not allowed to send for it. Finish the DNS step and the checks in Mailtrap (Sending Domains), give the token that domain (Settings > API Tokens) or use the domain's own token, then run this again." ;;
    *)   echo "   -> Send this message to Claude." ;;
  esac
  echo "   Nothing was changed."
  exit 1
fi
echo "   Mailtrap accepted it: $TEXT"

if [ "$KEEP_TOKEN" = 1 ] && [ -z "$NEW_FROM" ]; then
  echo "The token and the address in use work. Nothing to change. Check $TEST_TO for the test email."
  exit 0
fi

echo "== Saving in server/.env"
BACKUP="$ENV_FILE.before-mailtrap.$(date +%Y%m%d%H%M%S)"
cp "$ENV_FILE" "$BACKUP"
chmod 600 "$BACKUP"
PT_TOKEN="$TOKEN" PT_KEEP="$KEEP_TOKEN" python3 - "$ENV_FILE" "$NEW_FROM" <<'PY'
import os, sys
path, new_from = sys.argv[1], sys.argv[2]
lines = open(path).read().split('\n')

def put(key, v):
    global lines
    line = '%s="%s"' % (key, v)
    at = next((i for i, l in enumerate(lines) if l.startswith(key + '=')), None)
    lines = [l for l in lines if not l.startswith(key + '=')]
    if at is None:
        while lines and lines[-1] == '':
            lines.pop()
        lines += [line, '']
    else:
        lines.insert(min(at, len(lines)), line)

if os.environ.get('PT_KEEP') != '1':
    put('MAILTRAP_API_TOKEN', os.environ['PT_TOKEN'])
    print('   MAILTRAP_API_TOKEN  (saved, %d characters)' % len(os.environ['PT_TOKEN']))
if new_from:
    put('MAIL_FROM', 'Metriq <%s>' % new_from)
    put('MAIL_REPLY_TO', new_from)
    print('   MAIL_FROM           Metriq <%s>' % new_from)
    print('   MAIL_REPLY_TO       %s' % new_from)
open(path, 'w').write('\n'.join(lines))
PY
chmod 600 "$ENV_FILE"

PORT=$(val PORT); PORT="${PORT:-4000}"
up() {
  for _ in $(seq 1 45); do
    if curl -s --max-time 3 "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"status":"ok"'; then return 0; fi
    sleep 2
  done
  return 1
}
undo() {
  echo "   $1 Putting the old settings back."
  cp "$BACKUP" "$ENV_FILE"; chmod 600 "$ENV_FILE"
  pm2 restart pulsetrack-api --update-env >/dev/null 2>&1 || true
  if up; then echo "   The app is running again as it was. Nothing is changed."; else echo "   The app is not answering. Look at: pm2 logs pulsetrack-api --lines 60 --nostream"; fi
  exit 1
}
echo "== Restarting the app"
if ! pm2 restart pulsetrack-api --update-env >/dev/null; then undo "pm2 could not restart the app."; fi
if ! up; then undo "The app did not come up in 90 seconds."; fi
echo "   The app is up."
echo "DONE. Check $TEST_TO for the test email (also look in Spam the first time). The settings before are kept in $BACKUP"
