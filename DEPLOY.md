# PiRadio — Audio Architecture Upgrade

Migration to **PipeWire + WirePlumber** as the central audio router, with MPD
(radio), Shairport Sync (AirPlay) and Spotify Connect (Soloist, Spotify's
embedded player) all feeding one sink, master volume via `wpctl`, centralized
amplifier control, and automatic single-source switching.

## Target architecture

```
                 ┌──────────── PiRadio (Node, user pi) ────────────┐
 IKEA remote ──► │  source switching · master volume · amp policy  │
 Web UI (:80) ─► │  socket.io live state + metadata                │
                 └───┬─────────┬──────────────┬────────────┬───────┘
          wpctl/MQTT │   mpc   │ MQTT hooks    │ soloist ctl / trace
                     ▼         ▼               ▼
            PipeWire sink ◄── MPD ◄── Shairport ◄── Soloist
                     │        (radio) (AirPlay)    (Spotify Connect)
                     ▼
            Onboard Headphones (card 0)  → amp via Zigbee smart plug (MQTT)
```

MPD, Shairport and PiRadio run under **user `pi`**; Soloist runs as a `--user`
service. All share `pi`'s PipeWire session.

## Node.js code changes (this repo)

| File | Change |
|------|--------|
| `config.js` | **New.** Central config (ports, stations, MQTT topics, amp timeout, Spotify API/WS URLs, sink). Env-overridable. |
| `piradio.js` | Rewritten orchestrator: tracks active `source`, `activate()` stops other players (`stopothers`), unified `play`/`pause`/`resume` with source tags to prevent feedback loops, metadata handling. Enables all modules. |
| `volume.js` | **New.** PipeWire master volume via `wpctl` (`set-volume`/`get-volume`/`set-mute`), capped at 100%, syncs `state.volume`/`muted`. Replaces MPD volume. |
| `amp.js` | **New.** Centralized amplifier control over MQTT. On any `activity` → amp ON + cancel off-timer; on `pause` → start inactivity timer (`ampOffMinutes`, default 15); de-dupes commands (no power cycling); learns current plug state from MQTT. |
| `mpc.js` | Radio + file playback. **No volume** (moved to PipeWire). Responds to `stopothers`, reports now-playing title as metadata, tolerant of missing `mpc`. |
| `airplay.js` | **Rewritten.** Subscribes to MQTT topic `piradio/airplay`; Shairport's session-control hooks publish `play`/`stop` there (this shairport build has no metadata support). Reports active/inactive for source-switching + amp. No track metadata. |
| `spotify.js` | **Rewritten.** Drives Soloist (Spotify's embedded Connect player) via the `soloist ctl` CLI (play/pause/next/prev); reads authoritative state/metadata from `soloist ctl now --json`, triggered by the `soloist ctl trace` event stream. Volume stays with PipeWire. |
| `zigbee.js` | Remote input only (amp logic moved to `amp.js`). |
| `webinterface.js` | Added `/next` `/prev` `/mute`; port from config; unchanged UI contract. |
| `tango.js` | Uses `config.musicDir`. |
| `views/index.html` | Now-playing panel (active source + metadata + cover art), prev/next buttons, master-volume slider. Dropped the old Spotify-cloud favourites grid (depended on hardcoded OAuth tokens / cloud-control model now replaced by the local Connect receiver). |
| `package.json` | Dropped `spotify-web-api-node` (old cloud Spotify) — no new runtime deps. |

New dependency: none added. Run `npm install` on the Pi to sync.

## System changes (applied by `setup-pi.sh`)

Each edited file is backed up to `~/piradio-backups/<timestamp>/` first.

1. **Install** `pipewire pipewire-audio pipewire-pulse pipewire-alsa wireplumber`.
2. **`loginctl enable-linger pi`** — user services start at boot without login.
3. **Enable** `pipewire`, `pipewire-pulse`, `wireplumber` user units.
4. **Default sink** → onboard Headphones (card 0), master volume set to 40%.
5. **MPD**: `/etc/mpd.conf` audio_output → `type "pipewire"`, `mixer_type "none"`, **no user/group directives**; runs as `pi` (drop-in `mpd.service.d/override.conf` with `XDG_RUNTIME_DIR=/run/user/1000`); `/var/lib/mpd` chowned to `pi`.
6. **Shairport Sync**: ALSA `output_device = "default"` (routed to PipeWire by pipewire-alsa); hardware mixer disabled (PipeWire owns volume); **session-control hooks** publish AirPlay enter/exit-active-state to MQTT topic `piradio/airplay` (this build lacks metadata support, so there is no track metadata); runs as `pi` (drop-in override).
7. **PiRadio service**: `User=pi`, `AmbientCapabilities=CAP_NET_BIND_SERVICE` (keeps port 80), `XDG_RUNTIME_DIR=/run/user/1000`, `ExecStart=node piradio.js`.
8. **Soloist** (Spotify): writes a `--user` systemd unit running `soloist -n PiRadio --volume-passthrough -w 127.0.0.1:3678 -D ~/.local/share/soloist`. **You install the binary + API key** (below) then `systemctl --user enable --now soloist`.

### Installing Soloist (the Spotify Connect player)

Soloist is Spotify's official embedded Connect player; it outputs **natively to
PipeWire**. The OS userland here is 32-bit (`dpkg --print-architecture = armhf`,
binary is `ELF 32-bit ARM`).

```bash
# On the Pi: place the soloist binary and store your Spotify API key.
sudo install -m 0755 ~/soloist /usr/local/bin/soloist     # or however you obtained it
soloist setup-api-key                                     # paste your API key when prompted
systemctl --user enable --now soloist
```
Then pick **PiRadio** as the playback device in the Spotify app (that logs
Soloist in). PiRadio controls it with `soloist ctl` and reads state from
`soloist ctl now --json`. `--volume-passthrough` keeps master volume with
PipeWire.

## Verification

```bash
wpctl status                                   # PipeWire running, default sink = Headphones
systemctl status piradio mpd shairport-sync nqptp   # all active, piradio/mpd/shairport as user pi
systemctl --user status pipewire wireplumber soloist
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
systemctl --user disable --now soloist pipewire pipewire-pulse wireplumber || true
sudo loginctl disable-linger pi
sudo systemctl daemon-reload
sudo systemctl restart mpd shairport-sync piradio
# (optional) sudo apt-get remove pipewire pipewire-pulse pipewire-alsa wireplumber
```

The Node.js code can be reverted with `git checkout` of this repo.

## Debian 13 (trixie) upgrade notes

A dist-upgrade from bookworm to trixie broke three things (all fixable):

1. **`/etc/mpd.conf` reset to the package default** (reintroduces `user "mpd"`,
   which fails under `User=pi` with *"Failed to set group 29"*). Re-run the
   step-6 transform (or re-run `setup-pi.sh`).
2. **shairport-sync binary broke** (`libavcodec.so.59` → trixie has `.61`).
   **Rebuild from source** — extra trixie build deps: `libplist-utils`,
   `libavcodec-dev libavformat-dev libavutil-dev libswresample-dev`,
   `libsodium-dev libgcrypt-dev libplist-dev`:
   ```bash
   cd /tmp && git clone --depth 1 https://github.com/mikebrady/shairport-sync.git
   cd shairport-sync && autoreconf -fi
   ./configure --sysconfdir=/etc --with-alsa --with-soxr --with-avahi \
       --with-ssl=openssl --with-systemd --with-airplay-2
   make -j4 && sudo make install
   ```
3. **nqptp too old** for the rebuilt shairport (needs SMI v11). Rebuild it, and
   add a capability drop-in (it runs as user `nqptp` and binds PTP port 319):
   ```bash
   cd /tmp && git clone --depth 1 https://github.com/mikebrady/nqptp.git
   cd nqptp && autoreconf -fi && ./configure --with-systemd-startup && make && sudo make install
   sudo mkdir -p /etc/systemd/system/nqptp.service.d
   printf '[Service]\nAmbientCapabilities=CAP_NET_BIND_SERVICE\n' \
       | sudo tee /etc/systemd/system/nqptp.service.d/override.conf
   sudo systemctl daemon-reload && sudo systemctl restart nqptp shairport-sync
   ```

