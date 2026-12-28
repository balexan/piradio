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

    // Spotify Connect receiver (go-librespot compatible) local API.
    // The receiver exposes an HTTP API for control and a WebSocket for events.
    spotifyApiBase: process.env.PIRADIO_SPOTIFY_API || "http://localhost:3678",
    spotifyWsUrl: process.env.PIRADIO_SPOTIFY_WS || "ws://localhost:3678/events",
};
