import EventEmitter from 'node:events';

// Shared application state, broadcast to clients on every change.
export let state = {
    paused: true,
    type: "radio",          // active source: 'radio' | 'file' | 'airplay' | 'spotify' | 'bluetooth'
    station: -1,
    volume: 20,             // PipeWire master volume, 0-100
    muted: false,
    ampon: false,
    song: "",               // file: song number; radio/file: now-playing text
    list: [],
    metadata: { title: "", artist: "", album: "", art: "" },
    errors: ["Errors:"],
};

const SOURCES = ["radio", "file", "airplay", "spotify", "bluetooth"];

class piRadioClass extends EventEmitter {
    constructor() {
        super();
        async function importThem() {
            // Order matters: webinterface creates the express app the
            // route-adding modules (tango, spotify browse) depend on.
            await import("./webinterface.js");
            await import("./volume.js");
            await import("./amp.js");
            await import("./mpc.js");
            await import("./tango.js");
            await import("./spotify.js");
            await import("./airplay.js");
            await import("./bluetooth.js");
            await import("./zigbee.js");
        }
        importThem();
    }
}

export const piradio = new piRadioClass();

// --- Source switching ---------------------------------------------------
// Make one source active, stop the others, and report activity so the
// amplifier turns on. Players listen for 'stopothers' and stop themselves
// when they are not the named target.
function activate(type) {
    state.type = type;
    state.paused = false;
    piradio.emit("stopothers", type);
    piradio.emit("activity");
    piradio.emit("statechange", state);
}

// --- Playback events ----------------------------------------------------
piradio.on("play", (what) => {
    if (!what || !SOURCES.includes(what.type)) return;
    if (what.type === "radio") {
        state.station = what.station;
    } else if (what.type === "file") {
        state.song = what.song;
        state.list = what.list;
    }
    activate(what.type);
});

piradio.on("resume", () => {
    state.paused = false;
    piradio.emit("activity");
    piradio.emit("statechange", state);
});

// A player reports it paused/stopped. Only react when it is the active
// source — this prevents cross-source feedback loops when we stop a player
// in order to switch sources.
piradio.on("pause", (e) => {
    if (e && e.source && e.source !== state.type) return;
    state.paused = true;
    piradio.emit("statechange", state);
});

piradio.on("playpause", () => {
    if (state.paused) {
        // From paused, the toggle always starts internet radio (not whatever
        // source was paused) — e.g. pausing Spotify then pressing again plays
        // the radio, not Spotify.
        piradio.emit("play", { type: "radio", station: state.station === -1 ? 0 : state.station });
    } else {
        piradio.emit("pause", { source: state.type });
    }
});

// --- Metadata -----------------------------------------------------------
piradio.on("metadata", (meta) => {
    state.metadata = {
        title: meta.title || "",
        artist: meta.artist || "",
        album: meta.album || "",
        art: meta.art || "",
    };
    piradio.emit("statechange", state);
});

// --- Amp status (published by amp.js) -----------------------------------
piradio.on("ampstate", (on) => {
    state.ampon = on;
    piradio.emit("statechange", state);
});
