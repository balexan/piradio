// Bluetooth A2DP source via BlueZ AVRCP, bridged to MPRIS by mpris-proxy and
// driven through the `playerctl` CLI.
//
// - Audio: a phone paired as an A2DP source streams into PipeWire (via
//   libspa-0.2-bluetooth) and is routed to the default sink like every other
//   player — no per-source audio handling needed here.
// - Control + metadata: BlueZ exposes the phone's AVRCP player on D-Bus;
//   `mpris-proxy` (ships with bluez) republishes it as an MPRIS player, which
//   `playerctl` reads and controls. So, unlike AirPlay in this build, Bluetooth
//   HAS track metadata and transport control (the web UI and the IKEA remote
//   play/pause/skip the phone).
//
// Pattern mirrors spotify.js: the `--follow` stream is only a trigger; the
// authoritative state is always re-read with one-shot `playerctl` calls, so we
// don't depend on parsing every event.
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";
import * as util from "util";
import { exec as exec_cb, spawn } from "child_process";
const exec = util.promisify(exec_cb);

const PLAYERCTL = config.playerctlBin;
// Restrict to one MPRIS player name if configured (playerctl -p), e.g. to
// ignore other MPRIS players. Empty → let playerctl pick the active player.
const PLAYER_ARGS = config.btPlayer ? ["-p", config.btPlayer] : [];
const PLAYER_FLAG = config.btPlayer ? `-p ${config.btPlayer} ` : "";

// Unit-separator: a byte that never appears in track text, used to join the
// metadata fields in one playerctl call and split them back out.
const SEP = "\x1f";

async function ctl(cmd) {
    try {
        await exec(`${PLAYERCTL} ${PLAYER_FLAG}${cmd}`);
    } catch (e) {
        // No player connected / command unsupported: ignore. follow/refresh
        // reflect the truth.
    }
}

// --- Transport control (only when Bluetooth is the active source) --------
piradio.on("resume", (e) => { if (e && e.source === "bluetooth") ctl("play"); });
// `observed` pauses come from refresh() reflecting the phone's own state back
// into the UI — never echo them to `ctl pause` (see spotify.js for why).
piradio.on("pause", (e) => { if (e && e.observed) return; if (!e || e.source === "bluetooth") ctl("pause"); });
piradio.on("next", () => { if (state.type === "bluetooth") ctl("next"); });
piradio.on("prev", () => { if (state.type === "bluetooth") ctl("previous"); });
piradio.on("stopothers", (target) => { if (target !== "bluetooth") ctl("pause"); });

// --- Authoritative state via one-shot playerctl --------------------------
async function playerctl(args) {
    const { stdout } = await exec(`${PLAYERCTL} ${PLAYER_FLAG}${args}`);
    return stdout.trim();
}

function releaseIfActive() {
    if (state.type === "bluetooth" && !state.paused) piradio.emit("pause", { source: "bluetooth", observed: true });
}

async function refresh() {
    let status;
    try {
        status = await playerctl("status");   // Playing | Paused | Stopped
    } catch (e) {
        releaseIfActive();                     // "No players found": device gone
        return;
    }
    if (status !== "Playing") {
        releaseIfActive();                     // Paused or Stopped on the phone
        return;
    }
    if (state.type !== "bluetooth" || state.paused) piradio.emit("play", { type: "bluetooth" });
    let meta = { title: "", artist: "", album: "", art: "" };
    try {
        const fmt = `{{title}}${SEP}{{artist}}${SEP}{{album}}${SEP}{{mpris:artUrl}}`;
        const [title, artist, album, art] = (await playerctl(`metadata --format '${fmt}'`)).split(SEP);
        meta = { title: title || "", artist: artist || "", album: album || "", art: art || "" };
    } catch (e) { /* playing but no metadata yet */ }
    piradio.emit("metadata", meta);
}

// --- Event stream: any player property/status change triggers a refresh --
// `metadata --follow` subscribes to the active player and re-prints on every
// PropertiesChanged (PlaybackStatus and track metadata both), and keeps waiting
// across devices connecting/disconnecting, so one long-lived process covers the
// whole lifecycle.
function startFollow() {
    let proc;
    try {
        proc = spawn(PLAYERCTL, [...PLAYER_ARGS, "--follow", "--format", "{{status}}", "metadata"]);
    } catch (e) {
        setTimeout(startFollow, 5000);
        return;
    }
    let timer;
    proc.stdout.on("data", () => { clearTimeout(timer); timer = setTimeout(refresh, 300); });
    proc.on("close", () => setTimeout(startFollow, 5000));
    proc.on("error", () => {});
}

refresh();        // catch a phone already streaming when PiRadio starts
startFollow();
