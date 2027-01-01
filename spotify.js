// Spotify Connect via Soloist (Spotify's official embedded Connect player).
// Soloist outputs natively to PipeWire and runs as a user service with
// --volume-passthrough, so PipeWire keeps master volume.
//
// - Control: `soloist ctl play|pause|next|prev`.
// - State/metadata: `soloist ctl now --json` (authoritative).
// - Events: `soloist ctl trace` streams WS events as "<millis> <json>" lines;
//   we use them only as a trigger to re-read `now --json`, so we don't depend
//   on guessing every event type.
//
// Soloist must be logged in (connect to "PiRadio" from the Spotify app) before
// `now --json` returns anything; until then this module sits idle.
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";
import * as util from "util";
import { exec as exec_cb } from "child_process";
import { spawn } from "child_process";
const exec = util.promisify(exec_cb);

const SOLOIST = config.soloistBin;

async function ctl(cmd) {
    try {
        await exec(`${SOLOIST} ctl ${cmd}`);
    } catch (e) {
        // Not logged in / not the active device: ignore. Trace/now reflect truth.
    }
}

// --- Transport control (only when Spotify is the active source) ----------
piradio.on("resume", (e) => { if (e && e.source === "spotify") ctl("play"); });
// `observed` pauses come from refresh() reflecting Soloist's own state back into
// the UI — never echo them to `ctl pause`, or a transient non-playing status at
// a track boundary would latch the auto-advance into a real pause.
piradio.on("pause", (e) => { if (e && e.observed) return; if (!e || e.source === "spotify") ctl("pause"); });
piradio.on("next", () => { if (state.type === "spotify") ctl("next"); });
piradio.on("prev", () => { if (state.type === "spotify") ctl("prev"); });
piradio.on("stopothers", (target) => { if (target !== "spotify") ctl("pause"); });

// --- Authoritative state via `now --json` --------------------------------
// Soloist schema (observed): { type:"playback_state", status:"playing"|"paused",
//   is_active:bool, item:{ decorations:{ identity:{name:<title>},
//     visual_identity:{cover:[{url,size}]}, parent:{entity:{decorations:{identity:{name:<album>}}}},
//     creators:[{entity:{decorations:{identity:{name:<artist>}}}}] } } }
function nameOf(entity) {
    return (entity && entity.decorations && entity.decorations.identity && entity.decorations.identity.name) || "";
}

function metaFrom(d) {
    const dec = (d.item && d.item.decorations) || {};
    const title = (dec.identity && dec.identity.name) || "";
    const creators = dec.creators || [];
    const artist = creators.map((c) => nameOf(c.entity)).filter(Boolean).join(", ");
    const album = nameOf(dec.parent && dec.parent.entity);
    const covers = (dec.visual_identity && dec.visual_identity.cover) || [];
    const cover = covers.find((c) => c.size === "large") || covers.find((c) => c.size === "default") || covers[0];
    return { title, artist, album, art: (cover && cover.url) || "" };
}

async function refresh() {
    let d;
    try {
        const { stdout } = await exec(`${SOLOIST} ctl now --json`);
        d = JSON.parse(stdout);
    } catch (e) {
        return; // not logged in / not the active device / nothing playing
    }
    if (!d || d.type !== "playback_state") return;
    // Another device took over Spotify playback: release our source.
    if (d.is_active === false) {
        if (state.type === "spotify" && !state.paused) piradio.emit("pause", { source: "spotify", observed: true });
        return;
    }
    if (d.status === "playing") {
        if (state.type !== "spotify" || state.paused) piradio.emit("play", { type: "spotify" });
        piradio.emit("metadata", metaFrom(d));
    } else if (state.type === "spotify" && !state.paused) {
        piradio.emit("pause", { source: "spotify", observed: true });
    }
}

// Handle an individual parsed trace event.
// Soloist runs with --volume-passthrough, so volume changes from the Spotify
// app arrive here as {"type":"volume_changed","volume":0-100} without touching
// the audio stream. We map that straight onto the PipeWire master volume (also
// 0-100), but only while Spotify is the active source so a stray app adjustment
// can't move the volume out from under radio/AirPlay.
function handleEvent(d) {
    if (!d || !d.type) return;
    if (d.type === "volume_changed" && typeof d.volume === "number") {
        if (state.type === "spotify") piradio.emit("volume", d.volume);
    }
}

// --- Event stream: parse volume events, and debounce a state refresh ---
// Trace lines are "<millis> <json>". Chunks may carry several lines or a
// partial line, so buffer and split on newlines.
function startTrace() {
    let proc;
    try {
        proc = spawn(SOLOIST, ["ctl", "trace"]);
    } catch (e) {
        setTimeout(startTrace, 5000);
        return;
    }
    let buf = "";
    let timer;
    proc.stdout.on("data", (chunk) => {
        buf += chunk.toString();
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            const sp = line.indexOf(" ");
            const jsonStr = sp >= 0 ? line.slice(sp + 1) : line;
            try { handleEvent(JSON.parse(jsonStr)); } catch (e) {}
        }
        clearTimeout(timer);
        timer = setTimeout(refresh, 300);
    });
    proc.on("close", () => setTimeout(startTrace, 5000));
    proc.on("error", () => {});
}

startTrace();
