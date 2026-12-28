// Internet radio + local file playback via MPD (mpc CLI).
// Volume is handled centrally by PipeWire (volume.js), so this module does
// not touch MPD's mixer. MPD outputs through PipeWire (configured in mpd.conf).
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";
import * as util from "util";
import { exec as exec_cb } from "child_process";
const exec = util.promisify(exec_cb);

const stations = config.stations;

async function mpc(cmd) {
    try {
        return await exec("mpc " + cmd);
    } catch (e) {
        state.errors.push("mpc: " + e.message);
        return { stdout: "", stderr: e.message };
    }
}

// Preload stations as a repeating queue (20 copies each keeps a stream
// "track" playing long enough before wrapping to the next).
const stations20 = stations.flatMap((item) => Array(20).fill(item));
await mpc("clear");
for (const s of stations20) await mpc('add "' + s + '"');
await mpc("repeat on");

async function playStation(stationNr) {
    await mpc("play " + (stationNr * 20 + 1));
}

// Report the stream/track title to the UI while a radio/file source plays.
async function reportNowPlaying() {
    if (state.type !== "radio" && state.type !== "file") return;
    const { stdout } = await mpc("current");
    const title = stdout.trim();
    if (title && title !== state.metadata.title) {
        piradio.emit("metadata", { title });
    }
}
setInterval(reportNowPlaying, 5000);

piradio.on("play", async (what) => {
    if (what.type === "radio") {
        await playStation(what.station);
        reportNowPlaying();
    } else if (what.type === "file") {
        await mpc("clear");
        for (const f of what.list) await mpc('add "' + f + '"');
        await mpc("play " + what.song);
        reportNowPlaying();
    }
});

piradio.on("resume", async (e) => {
    if (e && (e.source === "radio" || e.source === "file")) await mpc("play");
});

// Pause/stop only when radio/file is the source being paused.
piradio.on("pause", async (e) => {
    if (!e || e.source === "radio" || e.source === "file") await mpc("stop");
});

// Another source became active: stop MPD if it is not the chosen one.
piradio.on("stopothers", async (target) => {
    if (target !== "radio" && target !== "file") await mpc("stop");
});

piradio.on("prev", async () => {
    if (state.type === "file") { await mpc("prev"); reportNowPlaying(); }
    else if (state.type === "radio" && state.station !== -1) {
        piradio.emit("play", { type: "radio", station: (state.station - 1 + stations.length) % stations.length });
    }
});

piradio.on("next", async () => {
    if (state.type === "file") { await mpc("next"); reportNowPlaying(); }
    else if (state.type === "radio" && state.station !== -1) {
        piradio.emit("play", { type: "radio", station: (state.station + 1) % stations.length });
    }
});
