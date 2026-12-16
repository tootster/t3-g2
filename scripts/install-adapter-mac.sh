#!/bin/sh
# Installs the t3-g2 adapter (Dashboard widget and glasses notifications) as a LaunchAgent on the Mac
# that runs T3 Code. Run it again to update. Settings (env vars, or from .env.personal.local / .env.local):
#   PORT, T3_ORIGIN, T3_CLI, T3_G2_STATE, ALLOWED_PEERS, INTERRUPT_POLICY_URL, LABEL, NODE (Node 22+)
# Undo with scripts/uninstall-adapter-mac.sh.
set -eu
cd "$(dirname "$0")/.."

read_env() {
  key="$1"
  for f in .env.personal.local .env.local; do
    [ -f "$f" ] || continue
    val="$(grep -E "^${key}=" "$f" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
    if [ -n "$val" ]; then
      printf '%s' "$val"
      return 0
    fi
  done
  return 1
}

LABEL="${LABEL:-$(read_env ADAPTER_LABEL || echo com.t3g2.adapter)}"
if [ -z "${NODE:-}" ]; then
  if [ -x /opt/homebrew/bin/node ]; then NODE=/opt/homebrew/bin/node
  elif [ -x /usr/local/bin/node ]; then NODE=/usr/local/bin/node
  else NODE="$(command -v node || true)"
  fi
fi
PORT="${PORT:-$(read_env PORT || echo 8796)}"
T3_ORIGIN="${T3_ORIGIN:-$(read_env T3_ORIGIN || echo http://127.0.0.1:3773)}"
T3_CLI="${T3_CLI:-$(read_env T3_CLI || echo "$HOME/.t3/bin/t3")}"
T3_G2_STATE="${T3_G2_STATE:-$(read_env T3_G2_STATE || echo "$HOME/Library/Application Support/t3-g2-adapter")}"
ALLOWED_PEERS="${ALLOWED_PEERS:-$(read_env ALLOWED_PEERS || true)}"
INTERRUPT_POLICY_URL="${INTERRUPT_POLICY_URL:-$(read_env INTERRUPT_POLICY_URL || true)}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/t3-g2-adapter.log"
BUNDLE="$T3_G2_STATE/t3-g2-adapter.mjs"
DOMAIN="gui/$(id -u)"

[ -x "$NODE" ] && "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || { echo "Needs Node 22 or newer at $NODE (set NODE=...)." >&2; exit 1; }
[ -x "$T3_CLI" ] || { echo "No T3 CLI at $T3_CLI (set T3_CLI=...). Open T3 Code once to install it." >&2; exit 1; }

npm run -s build:adapter
mkdir -p "$T3_G2_STATE" "$(dirname "$PLIST")" "$(dirname "$LOG")"
chmod 700 "$T3_G2_STATE"
cp dist-server/t3-g2-adapter.mjs "$BUNDLE"

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
EXTRA_ENV=""
if [ -n "$ALLOWED_PEERS" ]; then
  EXTRA_ENV="$EXTRA_ENV
    <key>ALLOWED_PEERS</key><string>$(xml "$ALLOWED_PEERS")</string>"
fi
if [ -n "$INTERRUPT_POLICY_URL" ]; then
  EXTRA_ENV="$EXTRA_ENV
    <key>INTERRUPT_POLICY_URL</key><string>$(xml "$INTERRUPT_POLICY_URL")</string>"
fi

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$(xml "$LABEL")</string>
  <key>ProgramArguments</key>
  <array><string>$(xml "$NODE")</string><string>$(xml "$BUNDLE")</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PORT</key><string>$(xml "$PORT")</string>
    <key>T3_ORIGIN</key><string>$(xml "$T3_ORIGIN")</string>
    <key>T3_CLI</key><string>$(xml "$T3_CLI")</string>
    <key>T3_G2_STATE</key><string>$(xml "$T3_G2_STATE")</string>${EXTRA_ENV}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict>
</plist>
EOF
plutil -lint "$PLIST" >/dev/null

# Replace a running copy: wait for the old one to go before loading the new one.
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
i=0
while launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 && [ $i -lt 50 ]; do sleep 0.2; i=$((i + 1)); done
launchctl bootstrap "$DOMAIN" "$PLIST"

i=0
until curl -fsS "http://127.0.0.1:$PORT/g2/health"; do
  i=$((i + 1))
  [ $i -lt 30 ] || { echo "The adapter did not answer. See $LOG" >&2; exit 1; }
  sleep 0.5
done
echo
echo "t3-g2 adapter ($LABEL) running on port $PORT. Log: $LOG"
