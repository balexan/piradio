# PiRadio — Audio Architecture Upgrade

Migration to **PipeWire + WirePlumber** as the central audio router, with MPD
(radio), Shairport Sync (AirPlay) and a Spotify Connect receiver (go-librespot)
all feeding one sink, master volume via `wpctl`, centralized amplifier control,
and automatic single-source switching.

## Target architecture

```
                 ┌──────────── PiRadio (Node, user pi) ────────────┐
 IKEA remote ──► │  source switching · master volume · amp policy  │
 Web UI (:80) ─► │  socket.io live state + metadata                │
                 └───┬─────────┬──────────────┬────────────┬───────┘
          wpctl/MQTT │   mpc   │ shairport     │ go-librespot (WS+HTTP)
                     ▼         ▼  metadata     ▼ events
            PipeWire sink ◄── MPD ◄── Shairport ◄── go-librespot
                     │        (radio) (AirPlay)    (Spotify Connect)
                     ▼
            Onboard Headphones (card 0)  → amp via Zigbee smart plug (MQTT)
```

All three players run under **user `pi`** so they share `pi`'s PipeWire session.

## Node.js code changes (this repo)

| File | Change |
|------|--------|
| `config.js` | **New.** Central config (ports, stations, MQTT topics, amp timeout, Spotify API/WS URLs, sink). Env-overridable. |
| `piradio.js` | Rewritten orchestrator: tracks active `source`, `activate()` stops other players (`stopothers`), unified `play`/`pause`/`resume` with source tags to prevent feedback loops, metadata handling. Enables all modules. |
| `volume.js` | **New.** PipeWire master volume via `wpctl` (`set-volume`/`get-volume`/`set-mute`), capped at 100%, syncs `state.volume`/`muted`. Replaces MPD volume. |
| `amp.js` | **New.** Centralized amplifier control over MQTT. On any `activity` → amp ON + cancel off-timer; on `pause` → start inactivity timer (`ampOffMinutes`, default 15); de-dupes commands (no power cycling); learns current plug state from MQTT. |
| `mpc.js` | Radio + file playback. **No volume** (moved to PipeWire). Responds to `stopothers`, reports now-playing title as metadata, tolerant of missing `mpc`. |
| `airplay.js` | **Rewritten.** Subscribes to MQTT topic `piradio/airplay`; Shairport's session-control hooks publish `play`/`stop` there (this shairport build has no metadata support). Reports active/inactive for source-switching + amp. No track metadata. |
| `spotify.js` | **Rewritten.** go-librespot WebSocket events (play/pause/metadata) + HTTP transport control (resume/pause/next/prev). Auto-reconnects; safe before the receiver is installed. Volume stays with PipeWire. |
| `zigbee.js` | Remote input only (amp logic moved to `amp.js`). |
| `webinterface.js` | Added `/next` `/prev` `/mute`; port from config; unchanged UI contract. |
| `tango.js` | Uses `config.musicDir`. |
| `views/index.html` | Now-playing panel (active source + metadata + cover art), prev/next buttons, master-volume slider. Dropped the old Spotify-cloud favourites grid (depended on hardcoded OAuth tokens / cloud-control model now replaced by the local Connect receiver). |
| `package.json` | Added `ws` (WebSocket client for go-librespot). |

New dependency: run `npm install` on the Pi.

## System changes (applied by `setup-pi.sh`)

Each edited file is backed up to `~/piradio-backups/<timestamp>/` first.

1. **Install** `pipewire pipewire-audio pipewire-pulse pipewire-alsa wireplumber`.
2. **`loginctl enable-linger pi`** — user services start at boot without login.
3. **Enable** `pipewire`, `pipewire-pulse`, `wireplumber` user units.
4. **Default sink** → onboard Headphones (card 0), master volume set to 40%.
5. **MPD**: `/etc/mpd.conf` audio_output → `type "pipewire"`, `mixer_type "none"`; runs as `pi` (drop-in `mpd.service.d/override.conf` with `XDG_RUNTIME_DIR=/run/user/1000`); `/var/lib/mpd` chowned to `pi`.
6. **Shairport Sync**: ALSA `output_device = "default"` (routed to PipeWire by pipewire-alsa); hardware mixer disabled (PipeWire owns volume); **session-control hooks** publish AirPlay enter/exit-active-state to MQTT topic `piradio/airplay` (this build lacks metadata support, so there is no track metadata); runs as `pi` (drop-in override).
7. **PiRadio service**: `User=pi`, `AmbientCapabilities=CAP_NET_BIND_SERVICE` (keeps port 80), `XDG_RUNTIME_DIR=/run/user/1000`, `ExecStart=node piradio.js`.
8. **go-librespot** (Spotify): writes `~/.config/go-librespot/config.yml` (PipeWire backend, API server on `localhost:3678`) and a `--user` systemd unit. **You install the binary** then `systemctl --user enable --now go-librespot`.

### Installing go-librespot (the Spotify receiver)

```bash
# On the Pi. The OS userland here is 32-bit (dpkg --print-architecture = armhf),
# even though the kernel is aarch64 — so grab the 32-bit ARM asset, NOT arm64.
# Check the releases page for the exact asset name (e.g. linux_armv7 / linux_arm):
mkdir -p ~/bin && cd /tmp
# example (verify the asset name on the releases page first):
curl -L -o go-librespot.tar.gz \
  https://github.com/devgianlu/go-librespot/releases/latest/download/go-librespot_linux_armv7.tar.gz
tar xzf go-librespot.tar.gz -C ~/bin go-librespot
systemctl --user enable --now go-librespot
```
Then pick **PiRadio** as the playback device in the Spotify app. PiRadio reads
its WebSocket at `ws://localhost:3678/events` and controls it via HTTP. The
generated `config.yml` routes audio through ALSA→PipeWire (the `default`
device), the same path Shairport uses.

## Verification

```bash
wpctl status                                   # PipeWire running, default sink = Headphones
systemctl status piradio mpd shairport-sync    # all active, piradio as user pi
systemctl --user status pipewire wireplumber go-librespot
sudo reboot                                    # then re-check everything is active
```

Test: internet radio (3 presets), AirPlay, Spotify individually; source
switching (starting one pauses the others); master volume from web slider and
IKEA remote (independent of source); amp turns on with playback and off after
~15 min idle.

## Reverting

```bash
B=~/piradio-backups/<timestamp>        # the run you want to undo
sudo cp -a "$B/_etc_mpd.conf" /etc/mpd.conf
sudo cp -a "$B/_etc_shairport-sync.conf" /etc/shairport-sync.conf
sudo cp -a "$B/_etc_systemd_system_piradio.service" /etc/systemd/system/piradio.service
sudo rm -f /etc/systemd/system/mpd.service.d/override.conf \
           /etc/systemd/system/shairport-sync.service.d/override.conf
sudo chown -R mpd:audio /var/lib/mpd
systemctl --user disable --now go-librespot pipewire pipewire-pulse wireplumber || true
sudo loginctl disable-linger pi
sudo systemctl daemon-reload
sudo systemctl restart mpd shairport-sync piradio
# (optional) sudo apt-get remove pipewire pipewire-pulse pipewire-alsa wireplumber
```

The Node.js code can be reverted with `git checkout` of this repo.
