#!/usr/bin/env bash
# nginx for Metriq's move to another domain (pulsetrack.online -> metriqofficial.com, Dec 2026).
# Run on the server, with sudo:
#
#   sudo bash ~/pulsetrack/scripts/nginx-domain.sh check metriqofficial.com   look and report, change nothing
#   sudo bash ~/pulsetrack/scripts/nginx-domain.sh add   metriqofficial.com   1. nginx also answers on the new name.
#                                                                                Nothing changes for anyone: the old
#                                                                                address works exactly as before.
#   sudo bash ~/pulsetrack/scripts/nginx-domain.sh move  metriqofficial.com   2. the evening of the move, AFTER
#                                                                                set-address.sh: a page opened on the
#                                                                                old address goes to the same page on
#                                                                                the new one.
#   sudo bash ~/pulsetrack/scripts/nginx-domain.sh off   metriqofficial.com   instead of "move", for a clean cut,
#                                                                                AFTER "set-address.sh ... only": the
#                                                                                old address is switched off. Nothing
#                                                                                is answered on it, not even the API.
#   sudo bash ~/pulsetrack/scripts/nginx-domain.sh back                       undo "move" or "off" (the old address
#                                                                                shows the app itself again).
#
# What "move" leaves alone on the old address, so nothing that was set up with it breaks: everything under /api/
# (apps connected to /api/mcp, lead forms posted from other websites, dialer hooks, file downloads), the built files,
# /.well-known/, requests that are not a person opening a page (a tab that is already open keeps working and moves by
# itself at its next reload), and the phone app.
#
# Safe: every change backs up the site file, is checked with "nginx -t", and the backup is put back if nginx says
# no or if the check after "move" does not see what it should. Running a step twice changes nothing.
set -euo pipefail

# PT_SITE and PT_APP: only for trying the script out on another machine (a copy of a site file, no sudo).
if [[ -z "${PT_SITE:-}" && $EUID -ne 0 ]]; then echo "Run it with sudo: sudo bash $0 ${*:-}"; exit 1; fi

HERE=$(cd "$(dirname "$0")" && pwd)
PY="$HERE/nginx-domain.py"
ENV_FILE="${PT_APP:-/home/erp/pulsetrack}/server/.env"
MODE="${1:-}"
NEW=$(echo "${2:-}" | sed -e 's#^https\?://##' -e 's#/.*$##' | tr 'A-Z' 'a-z')

usage() { sed -n '4,18p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }
case "$MODE" in
  check|back) ;;
  add|move|off) [[ "$NEW" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || usage ;;
  *) usage ;;
esac

SITE="${PT_SITE:-}"
[[ -n "$SITE" ]] || SITE=$(grep -lE "root[[:space:]]+/var/www/pulsetrack" /etc/nginx/sites-enabled/* 2>/dev/null | head -1 || true)
if [[ -z "$SITE" ]]; then echo "Could not find Metriq's site in /etc/nginx/sites-enabled. Nothing changed."; exit 1; fi
SITE=$(readlink -f "$SITE")
TLS=0; grep -qE "^[[:space:]]*listen[^;#]*443" "$SITE" && TLS=1

# Ask this server's own nginx as if the request came for <host> (no DNS and no Cloudflare in between).
# Prints "<status> <where it sends the browser>".
probe() {
  local host="$1" path="$2" accept="${3:-*/*}" agent="${4:-metriq-check}"
  if [ "$TLS" = 1 ]; then
    curl -sk -o /dev/null --max-time 10 -w '%{http_code} %{redirect_url}' --resolve "$host:443:127.0.0.1" -H "Accept: $accept" -A "$agent" "https://$host$path" 2>/dev/null || true
  else
    curl -s -o /dev/null --max-time 10 -w '%{http_code} %{redirect_url}' -H "Host: $host" -H "Accept: $accept" -A "$agent" "http://127.0.0.1$path" 2>/dev/null || true
  fi
}

report() {
  echo "== nginx now: $SITE"
  python3 "$PY" report "$SITE" "$NEW" | while IFS= read -r line; do
    if [[ "$line" == CERT\ * ]]; then
      local f="${line#CERT }" names from until
      names=$(openssl x509 -in "$f" -noout -text 2>/dev/null | grep -A1 'Subject Alternative Name' | tail -1 | sed -e 's/DNS://g' -e 's/^ *//' || true)
      from=$(openssl x509 -in "$f" -noout -issuer 2>/dev/null | sed -e 's/^issuer= *//' | cut -c1-80 || true)
      until=$(openssl x509 -in "$f" -noout -enddate 2>/dev/null | sed -e 's/^notAfter=//' || true)
      echo "   certificate $f"
      echo "      names: ${names:-could not be read}"
      echo "      from: ${from:-?}   good until: ${until:-?}"
      if [ -n "$NEW" ] && [ -n "$names" ]; then
        if echo "$names" | tr ',' '\n' | tr -d ' ' | grep -qxE "$(echo "$NEW" | sed 's/\./\\./g')|\*\.$(echo "$NEW" | sed 's/\./\\./g')"; then echo "      names $NEW: yes"
        else echo "      names $NEW: NO. With Cloudflare's SSL/TLS mode \"Full\" the site still opens; with \"Full (strict)\" it shows error 526. Send these lines to Claude."; fi
      fi
    else
      echo "$line"
    fi
  done
  if [ -n "$NEW" ]; then echo "   this server's nginx, asked for https://$NEW/api/health: $(probe "$NEW" /api/health)   (200 = it answers)"; fi
}

apply() { # the word for the backup's name, then what nginx-domain.py is asked to do
  local word="$1"; shift
  # This runs inside an "if", where bash does not stop at a failing command by itself: every step is checked here.
  BACKUP="$SITE.before-$word.$(date +%Y%m%d%H%M%S)"
  if ! cp "$SITE" "$BACKUP" || ! cmp -s "$SITE" "$BACKUP"; then echo "Could not back up $SITE. Nothing changed."; exit 1; fi
  local out
  if ! out=$(python3 "$PY" "$@" 2>&1); then restore; echo "$out"; echo "Nothing changed."; exit 1; fi
  if [ "$out" = "SAME" ]; then rm -f "$BACKUP"; BACKUP=""; return 1; fi
  if ! nginx -t 2>/tmp/pt-nginx-test.txt; then
    restore
    echo "nginx did not accept the change, so the old setup was put back. Details:"
    cat /tmp/pt-nginx-test.txt
    exit 1
  fi
  if ! reload; then
    restore; reload || true
    echo "nginx could not be told to read its setup again, so the old setup was put back. Nothing changed."
    exit 1
  fi
  return 0
}

reload() { systemctl reload nginx 2>/dev/null || nginx -s reload 2>/dev/null; }

# The site file as it was before this run.
restore() {
  if ! cp "$BACKUP" "$SITE"; then echo "COULD NOT put the backup back. Do it by hand:  sudo cp $BACKUP $SITE && sudo nginx -t && sudo systemctl reload nginx"; exit 1; fi
}

put_back() {
  restore
  (nginx -t 2>/dev/null && reload) || echo "nginx was not told to read the old setup again. Do it by hand:  sudo nginx -t && sudo systemctl reload nginx"
}

case "$MODE" in
  check)
    report
    ;;

  add)
    if apply add-name add "$SITE" "$NEW"; then echo "Done: nginx now also answers on $NEW (backup of the setup before: $BACKUP)."; sleep 2
    else echo "nginx already answers on $NEW. Nothing to do."; fi
    report
    ;;

  move)
    APP_URL=$(grep -E '^APP_URL=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d "\"'" || true)
    if [ "${APP_URL%/}" != "https://$NEW" ]; then
      echo "Metriq does not call itself https://$NEW yet (it is ${APP_URL:-not set})."
      echo "First:  bash ~/pulsetrack/scripts/set-address.sh https://$NEW      Nothing changed."
      exit 1
    fi
    if ! python3 "$PY" report "$SITE" "$NEW" | grep -q "nginx knows $NEW: yes"; then
      echo "nginx does not know $NEW yet. First:  sudo bash $0 add $NEW      Nothing changed."
      exit 1
    fi
    if ! curl -sS --max-time 20 "https://$NEW/api/health" 2>/dev/null | grep -q '"status":"ok"'; then
      echo "https://$NEW/api/health does not answer as Metriq over the internet. Sending people there now would lock them out. Nothing changed."
      exit 1
    fi
    OLD=$(python3 "$PY" old-names "$SITE" "$NEW" | awk '{print $1}')
    if [ -z "$OLD" ]; then echo "Found no old name in $SITE. Nothing changed."; exit 1; fi
    if ! apply move move "$SITE" "$NEW"; then echo "Pages of the old address already go to $NEW. Nothing to do."; report; exit 0; fi

    echo "== Checking (this server's own nginx, old name $OLD)"
    # nginx takes a moment to hand over to its new workers: ask for up to 15 seconds before judging.
    PAGE=""
    for _ in $(seq 1 15); do
      PAGE=$(probe "$OLD" "/app/dashboard?x=1" "text/html,application/xhtml+xml" "Mozilla/5.0")
      [ "$PAGE" = "302 https://$NEW/app/dashboard?x=1" ] && break
      sleep 1
    done
    API=$(probe "$OLD" "/api/health" "text/html,application/xhtml+xml" "Mozilla/5.0")
    TAB=$(probe "$OLD" "/" "*/*" "Mozilla/5.0")
    PHONE=$(probe "$OLD" "/app/dashboard" "text/html,application/xhtml+xml" "Mozilla/5.0 MetriqApp/1.0")
    HERE_NEW=$(probe "$NEW" "/app/dashboard" "text/html,application/xhtml+xml" "Mozilla/5.0")
    echo "   a page on the old address          -> $PAGE     (wanted: 302 https://$NEW/app/dashboard?x=1)"
    echo "   the API on the old address         -> $API     (wanted: 200, not sent on)"
    echo "   an open tab's version check        -> $TAB     (wanted: 200, not sent on)"
    echo "   the phone app on the old address   -> $PHONE     (wanted: 200, not sent on)"
    echo "   the same page on the new address   -> $HERE_NEW     (wanted: 200)"
    if [ "$PAGE" != "302 https://$NEW/app/dashboard?x=1" ] || [ "${API%% *}" != "200" ] || [ "${TAB%% *}" != "200" ] || [ "${PHONE%% *}" != "200" ] || [ "${HERE_NEW%% *}" != "200" ]; then
      put_back
      echo "That is not what was wanted, so the setup before was put back: the old address shows the app itself again."
      echo "Send these lines to Claude."
      exit 1
    fi
    echo "Done: pages of the old address now go to https://$NEW (backup of the setup before: $BACKUP)."
    echo "To undo:  sudo bash $0 back"
    ;;

  off)
    APP_URL=$(grep -E '^APP_URL=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d "\"'" || true)
    FORMER=$(grep -E '^APP_URL_FORMER=' "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d "\"' " || true)
    if [ "${APP_URL%/}" != "https://$NEW" ] || [ -n "$FORMER" ]; then
      echo "Metriq still knows the old address (it calls itself ${APP_URL:-nothing}${FORMER:+, and keeps $FORMER})."
      echo "First:  bash ~/pulsetrack/scripts/set-address.sh https://$NEW only      Nothing changed."
      exit 1
    fi
    if ! python3 "$PY" report "$SITE" "$NEW" | grep -q "nginx knows $NEW: yes"; then
      echo "nginx does not know $NEW yet. First:  sudo bash $0 add $NEW      Nothing changed."
      exit 1
    fi
    if ! curl -sS --max-time 20 "https://$NEW/api/health" 2>/dev/null | grep -q '"status":"ok"'; then
      echo "https://$NEW/api/health does not answer as Metriq over the internet. Switching the old address off now would leave no way in. Nothing changed."
      exit 1
    fi
    OLD=$(python3 "$PY" old-names "$SITE" "$NEW" | awk '{print $1}')
    if [ -z "$OLD" ]; then echo "Found no old name in $SITE. Nothing changed."; exit 1; fi
    if ! apply off off "$SITE" "$NEW"; then echo "The old address is already switched off. Nothing to do."; report; exit 0; fi

    echo "== Checking (this server's own nginx, old name $OLD)"
    # nginx takes a moment to hand over to its new workers: ask for up to 15 seconds before judging.
    PAGE=""
    for _ in $(seq 1 15); do
      PAGE=$(probe "$OLD" "/app/dashboard" "text/html,application/xhtml+xml" "Mozilla/5.0")
      [ "${PAGE%% *}" = "000" ] && break
      sleep 1
    done
    API=$(probe "$OLD" "/api/health" "*/*" "Mozilla/5.0")
    HERE_NEW=$(probe "$NEW" "/app/dashboard" "text/html,application/xhtml+xml" "Mozilla/5.0")
    API_NEW=$(probe "$NEW" "/api/health" "*/*" "Mozilla/5.0")
    echo "   a page on the old address          -> ${PAGE%% *}     (wanted: 000, no answer)"
    echo "   the API on the old address         -> ${API%% *}     (wanted: 000, no answer)"
    echo "   a page on the new address          -> ${HERE_NEW%% *}     (wanted: 200)"
    echo "   the API on the new address         -> ${API_NEW%% *}     (wanted: 200)"
    if [ "${PAGE%% *}" != "000" ] || [ "${API%% *}" != "000" ] || [ "${HERE_NEW%% *}" != "200" ] || [ "${API_NEW%% *}" != "200" ]; then
      put_back
      echo "That is not what was wanted, so the setup before was put back: the old address shows the app itself again."
      echo "Send these lines to Claude."
      exit 1
    fi
    echo "Done: the old address is switched off; Metriq answers only on https://$NEW (backup of the setup before: $BACKUP)."
    echo "To undo:  sudo bash $0 back"
    ;;

  back)
    if apply move-back back "$SITE"; then echo "Done: the old address shows the app itself again (backup of the setup before: $BACKUP)."
    else echo "The old address was not being sent on or switched off. Nothing to do."; fi
    ;;
esac
