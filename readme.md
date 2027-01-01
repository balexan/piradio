# PiRadio — Raspberry Pi reconstruction guide

How to rebuild the PiRadio box from a blank SD card. The audio stack is
**PipeWire + WirePlumber** with four players (MPD / Shairport Sync / Soloist /
Bluetooth) feeding one sink, controlled by a Node.js app. For the detailed
rationale, file-by-file changes and revert steps see [DEPLOY.md](DEPLOY.md).

Architecture overview:

```
 IKEA remote ─┐                         ┌─ MPD ............ internet radio
 Web UI :80 ──┤  PiRadio (Node, user pi)├─ Shairport Sync . AirPlay 2
              │  source switch · volume  ├─ Soloist ....... Spotify Connect
              │  · amp policy · metadata │├─ Bluetooth ..... A2DP phone (AVRCP)
              └──────────┬───────────────┘
            wpctl volume │ MQTT amp              all players →
                         ▼                       PipeWire sink → Headphones (card 0)
              PipeWire + WirePlumber             amp = Zigbee smart plug (MQTT)
```

The Pi stays powered on permanently; the external amplifier is switched by an
IKEA smart plug over Zigbee.

---

## 1. Base OS

Flash **Raspberry Pi OS (Bookworm or trixie, 64-bit)** with the Raspberry Pi Imager
(https://www.raspberrypi.org/software/). In the imager's advanced options set
the hostname to `pi`, enable SSH (public key), and configure Wi-Fi + locale
(country `DE`). Add your laptop's default public key (`~/.ssh/id_ed25519.pub`
or `~/.ssh/id_rsa.pub`) in the imager so you can connect straight away with
`ssh pi@pi.local` — no dedicated key needed. On first boot:

```bash
passwd                                   # set the pi password
ssh-keygen                               # only if you need a key for GitHub
# add that public key to GitHub, then:
```

### Wi-Fi

Easiest is to set SSID + password (and country `DE`) in the Imager's advanced
options above. To add or change a network later — Bookworm uses NetworkManager,
so the old `/boot/wpa_supplicant.conf` method no longer works:

```bash
sudo nmcli radio wifi on
nmcli dev wifi list                                  # find the SSID
sudo nmcli dev wifi connect "SSID" password "PSK"    # add/connect
sudo nmcli connection modify "SSID" connection.autoconnect yes
nmcli connection show                                # verify saved profiles
```

For a fully headless first boot (no imager Wi-Fi), pre-seed a connection file
at `/etc/NetworkManager/system-connections/<ssid>.nmconnection` (mode `600`).

## 2. MQTT broker + Zigbee2MQTT (remote + amplifier plug)

```bash
sudo apt install -y mosquitto mosquitto-clients
sudo systemctl enable mosquitto.service

sudo mkdir /opt/zigbee2mqtt
sudo chown -R ${USER}: /opt/zigbee2mqtt
git clone --depth 1 https://github.com/Koenkk/zigbee2mqtt.git /opt/zigbee2mqtt
cd /opt/zigbee2mqtt && npm ci && npm run build
cp data/configuration.example.yaml data/configuration.yaml
nano data/configuration.yaml          # add 'permit_join: true' on top (turn off later)
```

`/etc/systemd/system/zigbee2mqtt.service`:

```ini
[Unit]
Description=zigbee2mqtt
After=network.target

[Service]
Environment=NODE_ENV=production
Type=notify
ExecStart=/usr/bin/node index.js
WorkingDirectory=/opt/zigbee2mqtt
StandardOutput=inherit
StandardError=inherit
WatchdogSec=10s
Restart=always
RestartSec=10s
User=pi

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now zigbee2mqtt
```

Pair the IKEA remote (publishes to `zigbee2mqtt/remote`) and the smart plug;
rename the plug to `amp` in Zigbee2MQTT so it listens on `zigbee2mqtt/amp/set`.

## 3. Node.js + the PiRadio app

```bash
sudo apt install -y nodejs npm
git clone git@github.com:balexan/piradio.git /home/pi/piradio
cd /home/pi/piradio && npm install
```

## 4. Players

### MPD (internet radio + local files)

```bash
sudo apt-get install -y mpd mpc
```
The audio output is reconfigured to PipeWire by `setup-pi.sh` (step 6) — do not
hand-edit `/etc/mpd.conf` for ALSA. Stations live in `config.js`.

### Shairport Sync (AirPlay 2) — build from source

```bash
sudo apt update && sudo apt upgrade
sudo apt-get install --no-install-recommends -y build-essential git autoconf \
    automake libtool libpopt-dev libconfig-dev libasound2-dev avahi-daemon \
    libavahi-client-dev libssl-dev libsoxr-dev
git clone https://github.com/mikebrady/shairport-sync.git
cd shairport-sync && autoreconf -fi
./configure --sysconfdir=/etc --with-alsa --with-soxr --with-avahi \
    --with-ssl=openssl --with-systemd --with-airplay-2
make && sudo make install
sudo systemctl enable shairport-sync
```
Output + user are set to PipeWire/`pi` by `setup-pi.sh` (step 7). Keep the
AirPlay device name in `/etc/shairport-sync.conf` (`general.name`).

### Spotify Connect — Soloist (installed per DEPLOY.md)

Soloist is Spotify's official embedded Connect player; it outputs natively to
PipeWire. Userland is 32-bit (`dpkg --print-architecture = armhf`), so use the
32-bit ARM binary.

```bash
sudo install -m 0755 ~/soloist /usr/local/bin/soloist   # place the binary
soloist setup-api-key                                   # store your Spotify API key
# the --user service is written by setup-pi.sh (step 9), then:
systemctl --user enable --now soloist
```
Then pick **PiRadio** in the Spotify app to log it in.

### Bluetooth (A2DP phone) — set up by setup-pi.sh

`setup-pi.sh` (step 10) installs `bluez` + `playerctl`, advertises the Pi as an
audio device named **PiRadio**, powers the controller on at boot, and runs
`mpris-proxy` as a `--user` service (bridges the phone's AVRCP player to MPRIS,
which `bluetooth.js` drives via `playerctl`). Audio arrives over A2DP into
PipeWire (via the already-installed `libspa-0.2-bluetooth`).

Pairing is **manual** (no auto-accept) — approve each phone yourself:

```bash
bluetoothctl
  power on
  agent on
  default-agent
  discoverable on
  pairable on
  # on the phone, pick "PiRadio" and confirm the passkey, then:
  trust <phone-MAC>     # optional: let it reconnect on its own
  discoverable off
```

Playing on the paired phone makes Bluetooth the active source (metadata +
play/pause/skip from the UI and IKEA remote, over AVRCP).

## 5. Audio stack + services — run the setup script

This installs PipeWire/WirePlumber, enables the `pi` user session at boot,
sets the default sink, migrates MPD/Shairport/PiRadio to run as `pi` on `pi`'s
PipeWire session, and installs the PiRadio systemd service (port 80 via
`CAP_NET_BIND_SERVICE`). Every file it touches is backed up first.

```bash
cd /home/pi/piradio
bash setup-pi.sh
```

See [DEPLOY.md](DEPLOY.md) for exactly what it changes and how to revert.

## 6. External music drive (exFAT, for the Tango player)

```bash
sudo apt install -y exfat-fuse exfatprogs
sudo mkdir -p /media/exfat
sudo blkid                              # find the drive UUID
sudo nano /etc/fstab                    # add the line below, then: sudo mount -a
# UUID=CA1C-06BC /media/exfat exfat defaults,auto,umask=000,users,rw 0 0
```
Path is configurable via `PIRADIO_MUSIC_DIR` (see `config.js`).

## 7. Verify

```bash
wpctl status                                   # PipeWire up, default sink = Headphones
systemctl status piradio mpd shairport-sync nqptp  # active; piradio/mpd/shairport as user pi
systemctl --user status pipewire wireplumber soloist mpris-proxy
sudo reboot                                    # everything must come back automatically
```

Then test, independently: the three radio presets, AirPlay, Spotify, and
Bluetooth; source switching (starting one pauses the others); master volume
from the web slider and the IKEA remote; and the amplifier turning on with
playback and off after the idle timeout.

---

### Notes / history
- Older setups used a USB sound card and direct ALSA output; the current
  default sink is the onboard Headphones jack (card 0). To use a USB card,
  plug it in and `wpctl set-default <id>` — no app changes needed.
- NFC (`nfc-pcsc`, `pcscd`) and the `checkmpd.sh` cron watchdog were part of
  earlier experiments and are not required by the current architecture.
