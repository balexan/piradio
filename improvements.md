## PiRadio – Upgrade audio architecture

Modify my existing Raspberry Pi PiRadio application and system configuration as follows.

### 1. Target architecture

- **MPD:** Internet radio playback and station management.
- **Shairport Sync:** Apple AirPlay.
- **Spotify Soloist:** Spotify Connect.
- **PipeWire + WirePlumber:** Central audio routing and volume control.
- **Node.js / PiRadio:** Central controller.
- **MQTT / Zigbee2MQTT:** IKEA remote control and amplifier power switching.
- **USB sound card:** Audio output for all three players.

The Raspberry Pi remains permanently powered on. The external amplifier is switched on and off using an IKEA smart plug.

### 2. System configuration

- Check the installed Raspberry Pi OS version and existing service configurations.
- Install PipeWire, WirePlumber and PulseAudio compatibility tools if necessary.
- Configure PipeWire to use the USB sound card as its default output.
- Enable the PipeWire user session for `pi` at boot using `loginctl enable-linger pi`.
- Ensure everything works without an interactive login.
- Back up existing configurations before modifying them.

### 3. PiRadio Node.js service

- Run the existing systemd service as user `pi` instead of root.
- Retain automatic startup at boot.
- Allow Node.js to continue listening on port 80 using `CAP_NET_BIND_SERVICE`.
- Configure `XDG_RUNTIME_DIR` using the actual UID of `pi`.
- Ensure PipeWire is available when needed.
- Check file ownership and permissions.

### 4. MPD

- Keep MPD as the internet radio player.
- Configure MPD to output through PipeWire.
- Disable MPD's individual volume control in favour of PipeWire's master volume.
- Ensure MPD has access to the PipeWire session of user `pi`.
- Preserve existing radio stations, playlists and playback functionality.

### 5. Shairport Sync

- Configure Shairport Sync to output through PipeWire.
- Check which audio backends are supported by the installed version.
- Ensure it has access to the same PipeWire session.
- Preserve the existing AirPlay device name and functionality.

### 6. Spotify

- Install the official Spotify Soloist player according to the current Spotify documentation.
- Configure it as a Spotify Connect receiver.
- Run it under user `pi` with automatic startup.
- Configure PipeWire as its audio output.
- Integrate its WebSocket API into PiRadio for playback control, status and metadata where supported.

### 7. Central volume control

Replace existing MPD-specific volume control in Node.js with PipeWire master volume control using `wpctl`.

Use:

- `wpctl set-volume @DEFAULT_AUDIO_SINK@ 5%+`
- `wpctl set-volume @DEFAULT_AUDIO_SINK@ 5%-`
- `wpctl get-volume @DEFAULT_AUDIO_SINK@`
- `wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle`

Limit volume to 100%.

The existing IKEA Zigbee remote and web interface must control the master volume independently of the active player.

### 8. Automatic source switching

- Only one audio source should play at a time.
- When AirPlay starts, stop or pause MPD and Spotify.
- When Spotify starts, stop or pause MPD.
- When internet radio is manually started, stop other active sources where supported.
- Prevent feedback loops between playback events.
- Track the currently active source in Node.js.

### 9. Automatic amplifier control

Centralize amplifier power management in Node.js.

- Turn on the amplifier whenever any audio source starts playing.
- Turn it off after a configurable period of inactivity.
- Cancel the shutdown timer immediately when playback resumes.
- Monitor PipeWire playback activity and individual player events where necessary.
- Do not assume that a running PipeWire stream necessarily contains audible music.
- Preserve the existing MQTT-based amplifier switching mechanism.
- Where shell scripts are needed to communicate with Node.js, use the existing MQTT broker and dedicated PiRadio topics.
- Prevent duplicate amplifier commands and unnecessary power cycling.

### 10. Existing user interface

- Preserve all existing functionality and the visual design.
- Display the currently active audio source.
- Display playback metadata where available.
- Adapt play/pause, next and previous controls to the active source.
- Make volume control and amplifier management independent of the selected player.

### 11. Implementation and testing

- Inspect the existing source code and system configuration before making changes.
- Reuse existing code and infrastructure wherever possible.
- Avoid unnecessary dependencies and architectural changes.
- Verify that all services start automatically after reboot.
- Test internet radio, AirPlay and Spotify individually.
- Test source switching, master volume, Zigbee remote control and automatic amplifier switching.
- Document all modified files and system configuration changes, including how to revert them.