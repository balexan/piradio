// Centralized amplifier power management.
// The amp is a Zigbee smart plug switched over MQTT. It turns on whenever any
// source starts playing and off after a configurable period of inactivity.
// Duplicate commands are suppressed so the plug is not needlessly cycled.
import mqtt from "mqtt";
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";

const client = mqtt.connect(config.mqttUrl);
const OFF_MS = config.ampOffMinutes * 60 * 1000;

let desired = null;      // last state we published: true/false/null(unknown)
let offTimer = null;

client.on("connect", () => {
    // Learn the current plug state so we don't fight it.
    client.subscribe(config.ampSetTopic.replace(/\/set$/, ""), (err) => {
        if (err) state.errors.push("amp: " + err);
    });
});

client.on("message", (topic, message) => {
    try {
        const st = JSON.parse(message.toString()).state;
        if (st === "ON" || st === "OFF") {
            const on = st === "ON";
            desired = on;
            if (state.ampon !== on) piradio.emit("ampstate", on);
        }
    } catch (e) { /* ignore non-JSON */ }
});

function setAmp(on) {
    if (desired === on) return; // prevent duplicate commands / power cycling
    desired = on;
    client.publish(config.ampSetTopic, JSON.stringify({ state: on ? "ON" : "OFF" }));
    piradio.emit("ampstate", on);
}

function cancelOffTimer() {
    if (offTimer) { clearTimeout(offTimer); offTimer = null; }
}

function scheduleOff() {
    cancelOffTimer();
    offTimer = setTimeout(() => { offTimer = null; setAmp(false); }, OFF_MS);
}

// Any playback activity: amp on, cancel pending shutdown.
piradio.on("activity", () => { cancelOffTimer(); setAmp(true); });

// Playback paused/stopped: start the inactivity countdown — but only if the
// active source actually paused (piradio.js sets state.paused only when the
// pausing source matches the active one), so a stale 'stop' from an inactive
// source can't start shutting down the amp mid-playback.
piradio.on("pause", () => { if (state.paused) scheduleOff(); });

// Manual amp control from the UI.
piradio.on("on", () => { cancelOffTimer(); setAmp(true); });
piradio.on("off", () => { cancelOffTimer(); setAmp(false); });
