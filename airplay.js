// AirPlay (Shairport Sync) integration via MQTT.
// Shairport is built without metadata support, so instead of the metadata pipe
// we use Shairport's session-control hooks (run_this_before_entering_active_state
// / run_this_after_exiting_active_state), which publish play/stop to an MQTT
// topic (see setup-pi.sh step 7). This matches improvements.md §9 (shell →
// Node over the existing MQTT broker). No track metadata is available.
import mqtt from "mqtt";
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";

const client = mqtt.connect(config.mqttUrl);

client.on("connect", () => {
    client.subscribe(config.airplayTopic, (err) => {
        if (err) state.errors.push("airplay: " + err);
    });
});

client.on("message", (topic, message) => {
    if (topic !== config.airplayTopic) return;
    const msg = message.toString().trim();
    if (msg === "play") {
        piradio.emit("play", { type: "airplay" });
    } else if (msg === "stop") {
        piradio.emit("pause", { source: "airplay" });
    }
});
