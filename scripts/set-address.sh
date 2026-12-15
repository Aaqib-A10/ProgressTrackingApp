#!/usr/bin/env bash
# Tell Metriq its new address (a move to another domain), or go back to the one before.
# Run on the server:
#
#   bash ~/pulsetrack/scripts/set-address.sh https://metriqofficial.com        the old address is kept beside it
#   bash ~/pulsetrack/scripts/set-address.sh https://metriqofficial.com only   a clean cut: the old address is
#                                                                             forgotten (see the end of this note)
#
# What it does:
#   1. Asks the new address for /api/health over the internet. Only when Metriq answers there is anything changed,
#      so running this before the domain points at the server does nothing.
#   2. Backs up server/.env, then sets three lines in it:
#        APP_URL         the new address (every link in an email, a notification and a page is built from it)
#        APP_URL_FORMER  the address before (apps connected on it, old links and forms keep working)
#        CLIENT_ORIGIN   both
#   3. Restarts the app and checks that it answers and still knows the old address. If the app does not come
#      up, the backup is put back and the app is started again as it was.
#
# It does not touch email (set-mailtrap.sh) and not nginx (nginx-domain.sh). Running it twice changes nothing.
# To go back, run it with the old address: the two change places.
#
# With "only": APP_URL_FORMER is emptied and the old address is taken out of CLIENT_ORIGIN. From then on Metriq
# knows one address. Apps (Claude, ChatGPT) that were connected on the old address stop and have to be connected
# again on the new one, and pop-ups registered on the old address are no longer sent.
set -euo pipefail

APP="${PT_APP:-/home/erp/pulsetrack}"   # PT_APP: only for trying the script out on another machine
ENV_FILE="$APP/server/.env"
NEW=$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z')
NEW="${NEW%/}"
ONLY=0; if [ "${2:-}" = "only" ]; then ONLY=1; elif [ -n "${2:-}" ]; then echo "The second word can only be: only"; exit 1; fi

# The app runs under the erp user's pm2: with sudo this would change the settings and restart nothing.
if [[ -z "${PT_APP:-}" && $EUID -eq 0 ]]; then echo "Run it without sudo:  bash $0 ${1:-}"; exit 1; fi

if [[ ! "$NEW" =~ ^https://[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
  echo "Use it like this:  bash ~/pulsetrack/scripts/set-address.sh https://metriqofficial.com"
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then echo "server/.env is missing. Nothing changed."; exit 1; fi

# One setting's value from server/.env (the last line that sets it), without its quotes.
val() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'\$//" || true; }
OLD=$(val APP_URL); OLD="${OLD%/}"
PORT=$(val PORT); PORT="${PORT:-4000}"
LOCAL="http://127.0.0.1:$PORT"

FORMER_NOW=$(val APP_URL_FORMER | tr -d ' ')
if [ "$OLD" = "$NEW" ] && { [ "$ONLY" = 0 ] || [ -z "$FORMER_NOW" ]; }; then
  echo "Metriq already calls itself $NEW. Nothing to do."
  echo "   Addresses it had before: ${FORMER_NOW:-none}"
  exit 0
fi

echo "== Is Metriq answering on $NEW ?"
ANSWER=$(curl -sS --max-time 20 "$NEW/api/health" 2>&1 || true)
if ! echo "$ANSWER" | grep -q '"status":"ok"'; then
  echo "   No. $NEW/api/health did not answer as Metriq:"
  echo "   $(echo "$ANSWER" | head -c 300)"
  echo "   The domain must point at this server first (Cloudflare), and nginx must know the name"
  echo "   (sudo bash ~/pulsetrack/scripts/nginx-domain.sh add). Nothing was changed."
  exit 1
fi
echo "   Yes."

BACKUP="$ENV_FILE.before-address.$(date +%Y%m%d%H%M%S)"
cp "$ENV_FILE" "$BACKUP"
chmod 600 "$BACKUP"

python3 - "$ENV_FILE" "$NEW" "$ONLY" <<'PY'
import sys
path, new, only = sys.argv[1], sys.argv[2], sys.argv[3] == '1'
lines = open(path).read().split('\n')

def value(key):
    v = ''
    for l in lines:
        if l.startswith(key + '='):
            v = l[len(key) + 1:].strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in '"\'':
        v = v[1:-1]
    return v

def parts(v):
    return [p.strip().rstrip('/') for p in v.split(',') if p.strip()]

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

def unique(xs):
    out = []
    for x in xs:
        if x and x not in out:
            out.append(x)
    return out

old = value('APP_URL').rstrip('/')
former = unique([old] + parts(value('APP_URL_FORMER')))
former = [f for f in former if f != new]
origins = unique([new] + [o for o in parts(value('CLIENT_ORIGIN'))] + ([old] if old else []))
if only:
    # A clean cut: the addresses from before are forgotten, with their www twins. Other origins (the phone app's) stay.
    gone = set()
    for f in former:
        gone.add(f)
        gone.add(f.replace('://www.', '://', 1) if '://www.' in f else f.replace('://', '://www.', 1))
    origins = [o for o in origins if o not in gone]
    dropped, former = former, []
else:
    dropped = []
put('APP_URL', new)
put('APP_URL_FORMER', ','.join(former))
put('CLIENT_ORIGIN', ','.join(origins))
open(path, 'w').write('\n'.join(lines))
print('   APP_URL         %s' % new)
print('   APP_URL_FORMER  %s' % (','.join(former) or '(none)'))
print('   CLIENT_ORIGIN   %s' % ','.join(origins))
if dropped:
    print('   forgotten       %s' % ','.join(dropped))
PY
chmod 600 "$ENV_FILE"

up() {
  for _ in $(seq 1 45); do
    if curl -s --max-time 3 "$LOCAL/api/health" 2>/dev/null | grep -q '"status":"ok"'; then return 0; fi
    sleep 2
  done
  return 1
}

# The settings as they were, and the app started again with them.
undo() {
  echo "   $1 Putting the old settings back."
  cp "$BACKUP" "$ENV_FILE"; chmod 600 "$ENV_FILE"
  pm2 restart pulsetrack-api --update-env >/dev/null 2>&1 || true
  if up; then echo "   The app is running again as it was. Nothing is changed. Send Claude the lines above, and those of: pm2 logs pulsetrack-api --lines 60 --nostream"
  else echo "   The app is not answering. Look at: pm2 logs pulsetrack-api --lines 60 --nostream"; fi
  exit 1
}

echo "== Restarting the app"
if ! pm2 restart pulsetrack-api --update-env >/dev/null; then undo "pm2 could not restart the app."; fi
if ! up; then undo "The app did not come up in 90 seconds."; fi
echo "   The app is up."

host_of() { echo "$1" | sed -e 's#^https\?://##' -e 's#/.*$##'; }
echo "== What the app says about itself"
SAYS_NEW=$(curl -s --max-time 5 -H "Host: $(host_of "$NEW")" "$LOCAL/.well-known/oauth-protected-resource" || true)
if echo "$SAYS_NEW" | grep -q "\"resource\":\"$NEW/api/mcp\""; then echo "   on $(host_of "$NEW"): $NEW  (ok)"; else echo "   on $(host_of "$NEW"): NOT the new address: $(echo "$SAYS_NEW" | head -c 200)"; undo "The app does not call itself the new address."; fi
if [ "$ONLY" = 1 ]; then
  # A clean cut: asked on an address from before, the app must answer with its one address.
  for GONE in $(echo "$OLD,$FORMER_NOW" | tr ',' ' '); do
    [ "${GONE%/}" = "$NEW" ] && continue
    SAYS_GONE=$(curl -s --max-time 5 -H "Host: $(host_of "$GONE")" "$LOCAL/.well-known/oauth-protected-resource" || true)
    if echo "$SAYS_GONE" | grep -q "\"resource\":\"$NEW/api/mcp\""; then echo "   on $(host_of "$GONE"): $NEW  (ok: the old address is forgotten)"; else echo "   on $(host_of "$GONE"): still the old address: $(echo "$SAYS_GONE" | head -c 200)"; undo "The app still knows the old address."; fi
  done
elif [ -n "$OLD" ]; then
  SAYS_OLD=$(curl -s --max-time 5 -H "Host: $(host_of "$OLD")" "$LOCAL/.well-known/oauth-protected-resource" || true)
  if echo "$SAYS_OLD" | grep -q "\"resource\":\"$OLD/api/mcp\""; then echo "   on $(host_of "$OLD"): $OLD  (ok: apps connected on the old address keep working)"; else echo "   on $(host_of "$OLD"): NOT the old address: $(echo "$SAYS_OLD" | head -c 200)"; undo "The app no longer knows the old address (is the newest version deployed?), so apps connected on it would stop."; fi
fi

echo "DONE. Metriq now calls itself $NEW. The settings before are kept in $BACKUP"
if [ "$OLD" != "$NEW" ]; then echo "To go back:  bash ~/pulsetrack/scripts/set-address.sh $OLD"; else echo "To go back:  cp $BACKUP $ENV_FILE && pm2 restart pulsetrack-api --update-env"; fi
