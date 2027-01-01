// Central PiRadio configuration.
// Values can be overridden with environment variables where noted.

export const config = {
    // HTTP port the PiRadio web interface binds to (needs CAP_NET_BIND_SERVICE for 80).
    httpPort: parseInt(process.env.PIRADIO_PORT || "80"),

    // Internet radio stations shown as the three preset buttons.
    stations: [
        "http://stream2.srr.ro:8022",
        "https://ais-edge94-nyc04.cdnstream.com/2202_128.mp3",
        "https://tsfjazz.ice.infomaniak.ch/tsfjazz-high.mp3",
    ],

    // Directory browsed by the Tango file player.
    musicDir: process.env.PIRADIO_MUSIC_DIR || "/media/exfat",

    // PipeWire master volume: the wpctl target node.
    wpctlSink: process.env.PIRADIO_SINK || "@DEFAULT_AUDIO_SINK@",
    volumeStep: 5, // percent per up/down press

    // Amplifier control over MQTT (Zigbee smart plug).
    mqttUrl: process.env.PIRADIO_MQTT || "mqtt://localhost",
    ampSetTopic: process.env.PIRADIO_AMP_TOPIC || "zigbee2mqtt/amp/set",
    remoteTopic: process.env.PIRADIO_REMOTE_TOPIC || "zigbee2mqtt/remote",
    // AirPlay activity published by Shairport's session-control hooks.
    airplayTopic: process.env.PIRADIO_AIRPLAY_TOPIC || "piradio/airplay",
    // Turn the amplifier off after this many minutes without playback.
    ampOffMinutes: parseInt(process.env.PIRADIO_AMP_OFF_MINUTES || "15"),

    // Spotify Connect via Soloist (Spotify's embedded player). Controlled with
    // the `soloist ctl` CLI; state/metadata from `soloist ctl now --json`;
    // events streamed by `soloist ctl trace`.
    soloistBin: process.env.PIRADIO_SOLOIST || "/usr/local/bin/soloist",

    // Bluetooth A2DP source. The paired phone's AVRCP player is bridged to
    // MPRIS by mpris-proxy (bluez) and driven via playerctl (see bluetooth.js).
    playerctlBin: process.env.PIRADIO_PLAYERCTL || "playerctl",
    // Restrict to one MPRIS player name (playerctl -p). Empty = active player.
    btPlayer: process.env.PIRADIO_BT_PLAYER || "",
};
