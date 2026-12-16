#!/bin/sh
# Removes the t3-g2 adapter LaunchAgent and its folder (bundle, T3 token, widget keys). The log stays.
# The adapter's T3 session lapses by itself within 30 days.
set -eu

LABEL="${LABEL:-com.t3g2.adapter}"
T3_G2_STATE="${T3_G2_STATE:-$HOME/Library/Application Support/t3-g2-adapter}"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
rm -rf "$T3_G2_STATE"
echo "t3-g2 adapter ($LABEL) removed. Its log is still at $HOME/Library/Logs/t3-g2-adapter.log"
