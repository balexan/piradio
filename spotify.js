// Spotify Connect integration.
// Talks to a locally-running Spotify Connect receiver (go-librespot
// compatible) that exposes an HTTP control API and a WebSocket event stream.
// The receiver outputs audio through PipeWire; master volume stays with
// PipeWire, so this module handles only transport + metadata, not volume.
//
// The connection retries quietly so PiRadio runs fine before the receiver is
// installed. Endpoints are configured in config.js.
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const WebSocket = require("ws");
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";

async function cmd(path, body) {
    try {
        await fetch(config.spotifyApiBase + path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: body ? JSON.stringify(body) : undefined,
        });
    } catch (e) {
        // Receiver not running yet is expected and would otherwise spam the
        // error list on every source switch; the WS connection is the real
        // health signal. Swallow transport-control connection failures.
    }
}

// --- Transport control (only when Spotify is the active source) ---------
piradio.on("resume", (e) => { if (e && e.source === "spotify") cmd("/player/resume"); });
piradio.on("pause", (e) => { if (!e || e.source === "spotify") cmd("/player/pause"); });
piradio.on("next", () => { if (state.type === "spotify") cmd("/player/next"); });
piradio.on("prev", () => { if (state.type === "spotify") cmd("/player/prev"); });
piradio.on("stopothers", (target) => { if (target !== "spotify") cmd("/player/pause"); });

// --- Event stream -------------------------------------------------------
function emitMetadata(d) {
    if (!d) return;
    piradio.emit("metadata", {
        title: d.name || d.track_name || "",
        artist: Array.isArray(d.artist_names) ? d.artist_names.join(", ") : (d.artist_names || ""),
        album: d.album_name || "",
        art: d.album_cover_url || "",
    });
}

function connect() {
    let ws;
    try {
        ws = new WebSocket(config.spotifyWsUrl);
    } catch (e) {
        setTimeout(connect, 10000);
        return;
    }

    ws.on("message", (raw) => {
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch { return; }
        switch (msg.type) {
            case "playing":
            case "active":
            case "will_play":
                piradio.emit("play", { type: "spotify" });
                if (msg.data) emitMetadata(msg.data);
                break;
            case "paused":
                piradio.emit("pause", { source: "spotify" });
                break;
            case "stopped":
            case "inactive":
            case "not_playing":
                piradio.emit("pause", { source: "spotify" });
                break;
            case "metadata":
                if (state.type === "spotify") emitMetadata(msg.data);
                break;
        }
    });

    ws.on("close", () => setTimeout(connect, 10000));
    ws.on("error", () => { /* receiver not up yet; close handler retries */ });
}

connect();
