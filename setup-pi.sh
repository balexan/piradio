#!/bin/bash
# =============================================================================
# PiRadio audio-architecture setup (Raspberry Pi OS Bookworm)
# Migrates the audio stack to PipeWire + WirePlumber and moves all players and
# the PiRadio service onto user `pi`'s PipeWire session.
#
# SAFE TO RE-RUN. Every file it modifies is backed up first to:
#   ~/piradio-backups/<timestamp>/
# See DEPLOY.md for what changes and how to revert.
#
# Run on the Pi as user `pi`:   bash setup-pi.sh
# =============================================================================
set -euo pipefail

PI_USER=pi
PI_UID=$(id -u "$PI_USER")
RUNTIME_DIR="/run/user/${PI_UID}"
TS=$(date +%Y%m%d-%H%M%S)
BACKUP="$HOME/piradio-backups/$TS"
mkdir -p "$BACKUP"

say() { echo -e "\n\033[1;36m==> $*\033[0m"; }
backup() { if [ -f "$1" ]; then sudo cp -a "$1" "$BACKUP/$(echo "$1" | tr / _)" && echo "backed up $1"; else echo "(no existing $1 to back up)"; fi; }

say "1. System inventory"
. /etc/os-release; echo "OS: $PRETTY_NAME"; echo "UID of $PI_USER: $PI_UID"
aplay -l || true

say "2. Install PipeWire, WirePlumber and ALSA/Pulse compatibility"
sudo apt-get update
sudo apt-get install -y pipewire pipewire-audio pipewire-pulse pipewire-alsa \
    wireplumber libspa-0.2-bluetooth

say "3. Enable lingering for $PI_USER (user services run at boot, no login needed)"
sudo loginctl enable-linger "$PI_USER"

say "4. Enable the PipeWire user session"
export XDG_RUNTIME_DIR="$RUNTIME_DIR"
systemctl --user enable --now pipewire.socket pipewire-pulse.socket wireplumber.service || true
systemctl --user enable pipewire.service pipewire-pulse.service wireplumber.service || true
sleep 2

say "5. Set the default sink to the onboard Headphones (card 0)"
# The old MPD/Shairport grab the ALSA card in exclusive mode, which stops
# PipeWire/WirePlumber from creating a sink for it. Stop them first so the
# onboard analog sink appears.
sudo systemctl stop mpd.socket mpd.service shairport-sync.service 2>/dev/null || true
systemctl --user restart wireplumber || true
sleep 4
# Pick the first sink id listed in the Audio section (the onboard analog sink;
# HDMI has no sink unless something is plugged in). Only parse the Audio block.
HP_ID=$(wpctl status | sed -n '/^Audio/,/^Video/p' \
        | awk '/Sinks:/{f=1;next} /Sink endpoints:/{f=0} f && match($0,/[0-9]+\./){s=substr($0,RSTART);sub(/\..*/,"",s);print s;exit}')
if [[ "${HP_ID:-}" =~ ^[0-9]+$ ]]; then
    if wpctl set-default "$HP_ID" 2>/dev/null; then
        echo "default sink set to id $HP_ID"
    else
        echo "set-default on id $HP_ID failed; relying on WirePlumber's saved default."
    fi
    wpctl set-volume @DEFAULT_AUDIO_SINK@ 40% 2>/dev/null || true
else
    echo "WARNING: no sink detected. Check 'wpctl status' and set it with 'wpctl set-default <id>'."
fi

say "6. MPD -> PipeWire, running as user $PI_USER, no MPD mixer"
backup /etc/mpd.conf
sudo systemctl stop mpd.socket mpd.service || true
# MPD state/db must be writable by pi now that MPD runs as pi.
sudo chown -R "$PI_USER":"$PI_USER" /var/lib/mpd /var/log/mpd 2>/dev/null || true
# Replace the audio_output block with a PipeWire output (no software/hardware mixer).
sudo python3 - "$PI_USER" <<'PY'
import re, sys, io
user = sys.argv[1]
p = "/etc/mpd.conf"
s = open(p).read()
# MPD runs as pi via the systemd override; drop user/group directives so it
# doesn't try to setuid/setgid (fails when not root, and package upgrades
# reintroduce them by replacing the conffile).
s = re.sub(r'(?m)^\s*user\s+".*"\s*$', '', s)
s = re.sub(r'(?m)^\s*group\s+".*"\s*$', '', s)
# remove existing active (non-commented) audio_output blocks
s = re.sub(r'(?ms)^audio_output\s*\{.*?\}\s*', '', s)
# strip our previously-appended mixer line + marker comment (idempotent re-run)
s = re.sub(r'(?m)^mixer_type\s+"none"\s*$', '', s)
s = re.sub(r'(?m)^# Volume is handled by PipeWire.*$', '', s)
block = '''audio_output {
\ttype\t\t"pipewire"
\tname\t\t"PipeWire Output"
}
# Volume is handled by PipeWire master volume (wpctl); MPD mixer disabled.
mixer_type\t\t\t"none"
'''
s = s.rstrip() + "\n\n" + block
open(p,"w").write(s)
print("mpd.conf updated")
PY
# MPD systemd override: run as pi with access to pi's PipeWire runtime dir.
sudo mkdir -p /etc/systemd/system/mpd.service.d
sudo tee /etc/systemd/system/mpd.service.d/override.conf >/dev/null <<EOF
[Service]
User=$PI_USER
Group=$PI_USER
Environment=XDG_RUNTIME_DIR=$RUNTIME_DIR
Environment=PIPEWIRE_RUNTIME_DIR=$RUNTIME_DIR
EOF

say "7. Shairport Sync -> PipeWire (ALSA default), as user $PI_USER, AirPlay->MQTT hooks"
backup /etc/shairport-sync.conf
# Shairport outputs via its ALSA backend to the "default" device, which
# pipewire-alsa routes into PipeWire. This build has no metadata support, so
# AirPlay activity is reported to PiRadio via session-control hooks that
# publish to an MQTT topic (improvements.md §9).
if [ -f /etc/shairport-sync.conf ]; then
    sudo python3 - <<'PY'
import re
p="/etc/shairport-sync.conf"; s=open(p).read()
# PipeWire owns volume: don't let shairport drive a hardware mixer.
s=re.sub(r'(?m)^(\s*)(mixer_control_name\s*=)', r'\1// \2', s)
# Publish AirPlay enter/exit active-state to MQTT (idempotent).
if 'piradio/airplay' not in s:
    hooks=('\n\trun_this_before_entering_active_state = "/usr/bin/mosquitto_pub -t piradio/airplay -m play";'
           '\n\trun_this_after_exiting_active_state = "/usr/bin/mosquitto_pub -t piradio/airplay -m stop";'
           '\n\twait_for_completion = "no";')
    if re.search(r'(?m)^sessioncontrol\s*=\s*\{', s):
        s=re.sub(r'(?m)^(sessioncontrol\s*=\s*\{)', lambda m: m.group(1)+hooks, s, count=1)
    else:
        s=s.rstrip()+'\n\nsessioncontrol = {'+hooks+'\n};\n'
open(p,"w").write(s)
print("shairport-sync.conf: mixer disabled, AirPlay MQTT hooks added")
PY
fi
sudo mkdir -p /etc/systemd/system/shairport-sync.service.d
sudo tee /etc/systemd/system/shairport-sync.service.d/override.conf >/dev/null <<EOF
[Service]
User=$PI_USER
Group=$PI_USER
Environment=XDG_RUNTIME_DIR=$RUNTIME_DIR
EOF

say "8. PiRadio Node service -> user $PI_USER, keep port 80 via CAP_NET_BIND_SERVICE"
backup /etc/systemd/system/piradio.service
( cd "$HOME/piradio" && npm install --omit=dev )
sudo tee /etc/systemd/system/piradio.service >/dev/null <<EOF
[Unit]
Description=Pi Radio
After=network-online.target zigbee2mqtt.service mpd.service mosquitto.service
Wants=network-online.target

[Service]
User=$PI_USER
Group=$PI_USER
WorkingDirectory=$HOME/piradio
Environment=XDG_RUNTIME_DIR=$RUNTIME_DIR
ExecStartPre=/bin/sleep 10
ExecStart=/usr/bin/node $HOME/piradio/piradio.js
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo chown -R "$PI_USER":"$PI_USER" "$HOME/piradio"

say "9. Spotify Connect via Soloist (Spotify's embedded player) preparation"
# You install the Soloist binary to /usr/local/bin/soloist and run
# `soloist setup-api-key` once to store your API key (see DEPLOY.md).
# Soloist outputs natively to PipeWire; --volume-passthrough keeps master
# volume with PipeWire. It logs in when you pick "PiRadio" in the Spotify app.
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/soloist.service" <<EOF
[Unit]
Description=Soloist Spotify Connect
After=pipewire.service wireplumber.service
Wants=pipewire.service

[Service]
ExecStart=/usr/local/bin/soloist -n PiRadio --integrator-name piradio --volume-passthrough -w 127.0.0.1:3678 -D %h/.local/share/soloist
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
echo "wrote soloist user service (after installing the binary + api key:"
echo "  systemctl --user enable --now soloist )"

say "10. Bluetooth A2DP source (BlueZ) + AVRCP->MPRIS proxy for PiRadio"
# libspa-0.2-bluetooth (step 2) lets PipeWire accept an A2DP source, so a paired
# phone streams into the same sink as every other player. mpris-proxy (bluez)
# republishes the phone's AVRCP player on MPRIS; playerctl (used by
# bluetooth.js) reads metadata and sends play/pause/next/prev back to the phone.
sudo apt-get install -y bluez playerctl
# Name shown to phones, and power the controller on at boot.
sudo bluetoothctl system-alias 'PiRadio' || true
backup /etc/bluetooth/main.conf
sudo mkdir -p /etc/bluetooth
sudo python3 - <<'PY'
import re, os
p = "/etc/bluetooth/main.conf"
s = open(p).read() if os.path.exists(p) else "[General]\n"
# Advertise as an audio device (speaker) so phones label it sensibly.
if re.search(r'(?m)^\s*#?\s*Class\s*=', s):
    s = re.sub(r'(?m)^\s*#?\s*Class\s*=.*$', 'Class = 0x20041C', s, count=1)
elif re.search(r'(?m)^\[General\]\s*$', s):
    s = re.sub(r'(?m)^\[General\]\s*$', '[General]\nClass = 0x20041C', s, count=1)
else:
    s = "[General]\nClass = 0x20041C\n\n" + s
# Power the controller on automatically at boot.
if re.search(r'(?m)^\s*#?\s*AutoEnable\s*=', s):
    s = re.sub(r'(?m)^\s*#?\s*AutoEnable\s*=.*$', 'AutoEnable=true', s, count=1)
elif re.search(r'(?m)^\[Policy\]\s*$', s):
    s = re.sub(r'(?m)^\[Policy\]\s*$', '[Policy]\nAutoEnable=true', s, count=1)
else:
    s = s.rstrip() + "\n\n[Policy]\nAutoEnable=true\n"
open(p, "w").write(s)
print("bluetooth main.conf: audio class + AutoEnable set")
PY
sudo systemctl enable bluetooth
sudo systemctl restart bluetooth || true
# mpris-proxy as a pi --user service (needs pi's session + the system bluez).
cat > "$HOME/.config/systemd/user/mpris-proxy.service" <<EOF
[Unit]
Description=Bluetooth AVRCP to MPRIS proxy
After=bluetooth.service pipewire.service
Wants=bluetooth.service

[Service]
ExecStart=$(command -v mpris-proxy || echo /usr/bin/mpris-proxy)
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
systemctl --user enable --now mpris-proxy || true
echo
echo "Bluetooth pairing is MANUAL (no auto-accept agent). To pair a phone, run:"
echo "    bluetoothctl"
echo "      power on"
echo "      agent on"
echo "      default-agent"
echo "      discoverable on"
echo "      pairable on"
echo "    # on the phone pick 'PiRadio' and confirm the passkey, then back here:"
echo "      trust <phone-MAC>     # optional: let it reconnect on its own"
echo "      discoverable off"

say "11. Reload and restart services"
sudo systemctl daemon-reload
sudo systemctl enable piradio.service
sudo systemctl restart mpd.socket mpd.service || sudo systemctl restart mpd.service
sudo systemctl restart shairport-sync.service
sudo systemctl restart piradio.service

say "DONE. Backups in: $BACKUP"
echo "Verify with:  wpctl status ; systemctl status piradio mpd shairport-sync ; systemctl --user status mpris-proxy"
echo "Reboot test:  sudo reboot   then re-check all services are active."
