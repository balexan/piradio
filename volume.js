// PipeWire master volume control via wpctl.
// Replaces the former MPD-specific volume handling so volume is independent
// of the active player. Volume is capped at 100%.
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";
import * as util from "util";
import { exec as exec_cb } from "child_process";
const exec = util.promisify(exec_cb);

const SINK = config.wpctlSink;

async function wpctl(args) {
    try {
        return await exec(`wpctl ${args}`);
    } catch (e) {
        state.errors.push("volume: " + e.message);
        return { stdout: "", stderr: e.message };
    }
}

// Read the current sink volume/mute back into state and notify clients.
async function sync() {
    const { stdout } = await wpctl(`get-volume ${SINK}`);
    // Example: "Volume: 0.45" or "Volume: 0.45 [MUTED]"
    const m = stdout.match(/Volume:\s*([0-9.]+)/);
    if (m) state.volume = Math.round(parseFloat(m[1]) * 100);
    state.muted = /MUTED/.test(stdout);
    piradio.emit("statechange", state);
}

async function setVolume(vol) {
    const clamped = Math.max(0, Math.min(100, Math.round(vol)));
    await wpctl(`set-volume ${SINK} ${clamped}%`);
    await sync();
}

piradio.on("volume", (vol) => setVolume(vol));

piradio.on("volumeup", async () => {
    // Relative step, but never above 100%.
    await wpctl(`set-volume --limit 1.0 ${SINK} ${config.volumeStep}%+`);
    await sync();
});

piradio.on("volumedown", async () => {
    await wpctl(`set-volume ${SINK} ${config.volumeStep}%-`);
    await sync();
});

piradio.on("mute", async () => {
    await wpctl(`set-mute ${SINK} toggle`);
    await sync();
});

// Pick up the real sink volume at startup so the UI slider matches reality.
sync();
