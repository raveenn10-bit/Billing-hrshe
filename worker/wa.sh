#!/data/data/com.termux/files/usr/bin/bash
# Harsh Apex WhatsApp worker manager for Android Termux (no root / Docker / VPS).
# Usage: ./wa.sh setup | start | stop | restart | status | logs | qr | pair 94771234567 | update
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"; cd "$DIR"
LOG="$DIR/logs/worker.log"; PIDF="$DIR/.supervisor.pid"
mkdir -p "$DIR/logs"

running() { [ -f "$PIDF" ] && kill -0 "$(cat "$PIDF")" 2>/dev/null; }

setup() {
  command -v node >/dev/null || pkg install -y nodejs-lts
  command -v git  >/dev/null || pkg install -y git
  echo "Installing worker dependencies (no native builds)..."
  npm install --omit=dev --legacy-peer-deps --no-audit --no-fund || exit 1
  if [ ! -f .env ]; then
    read -rp "Dashboard URL [https://harsh-apex-billing.vercel.app]: " URL
    URL="${URL:-https://harsh-apex-billing.vercel.app}"
    SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
    KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
    umask 077
    printf 'API_BASE_URL=%s\nWA_WORKER_SECRET=%s\nSESSION_ENCRYPTION_KEY=%s\nPOLL_INTERVAL_MS=10000\n' "$URL" "$SECRET" "$KEY" > .env
    chmod 600 .env
    echo; echo "=== Add this to Vercel > Project > Settings > Environment Variables, then redeploy ==="
    echo "WA_WORKER_SECRET=$SECRET"
    echo "(Keep it private. SESSION_ENCRYPTION_KEY stays only on this tablet – back up .env safely.)"
  else echo ".env already exists – kept."; fi
  command -v termux-wake-lock >/dev/null && termux-wake-lock
  echo "Setup done. Next: ./wa.sh start"
}

supervise() {   # restart loop with backoff after unexpected exits
  local delay=3
  while true; do
    echo "$(date -Is) [supervisor] starting worker" >> "$LOG"
    node index.js "$@" >> "$LOG" 2>&1; code=$?
    echo "$(date -Is) [supervisor] worker exited ($code), restart in ${delay}s" >> "$LOG"
    [ -f "$DIR/.stop" ] && break
    sleep "$delay"; delay=$(( delay < 60 ? delay * 2 : 60 )); [ $code -eq 0 ] && delay=3
    # keep log under ~5 MB
    [ "$(wc -c < "$LOG")" -gt 5000000 ] && tail -c 1000000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
  done
}

start() {
  [ -f .env ] || { echo "Run ./wa.sh setup first"; exit 1; }
  if running; then echo "Already running (pid $(cat "$PIDF"))"; return; fi
  rm -f "$DIR/.stop"
  command -v termux-wake-lock >/dev/null && termux-wake-lock
  nohup "$0" _supervise "$@" >/dev/null 2>&1 &
  echo $! > "$PIDF"; echo "Worker started (pid $!). Logs: ./wa.sh logs"
}

stop() {
  touch "$DIR/.stop"
  if running; then pkill -TERM -P "$(cat "$PIDF")" 2>/dev/null; kill "$(cat "$PIDF")" 2>/dev/null; fi
  pkill -f "node index.js" 2>/dev/null; rm -f "$PIDF"; echo "Worker stopped."
}

case "${1:-}" in
  setup) setup ;;
  start) start ;;
  stop) stop ;;
  restart) stop; sleep 1; start ;;
  status) running && echo "RUNNING (pid $(cat "$PIDF"))" || echo "STOPPED"; tail -n 5 "$LOG" 2>/dev/null ;;
  logs) tail -n 100 -f "$LOG" ;;
  qr) stop >/dev/null; rm -f "$DIR/.stop"; node index.js --qr ;;              # foreground QR in terminal; Ctrl+C after "connected", then ./wa.sh start
  pair) stop >/dev/null; rm -f "$DIR/.stop"; node index.js --pair "${2:?phone e.g. 94771234567}" ;;
  update) stop; git -C "$DIR/.." pull --ff-only && npm install --omit=dev --legacy-peer-deps --no-audit --no-fund && start ;;
  _supervise) shift; supervise "$@" ;;
  *) echo "Usage: ./wa.sh setup|start|stop|restart|status|logs|qr|pair <phone>|update" ;;
esac
