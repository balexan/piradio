// IKEA Zigbee remote input.
// Maps remote button actions to PiRadio events. Amplifier power is handled
// centrally in amp.js; this module only forwards the remote's intents.
import mqtt from "mqtt";
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";

const client = mqtt.connect(config.mqttUrl);

client.on("connect", () => {
    client.subscribe(config.remoteTopic, (err) => {
        if (err) state.errors.push("zigbee: " + err);
    });
});

client.on("message", (topic, message) => {
    let action;
    try { action = JSON.parse(message.toString()).action; } catch { return; }
    switch (action) {
        case "toggle": piradio.emit("playpause"); break;
        case "arrow_right_click": piradio.emit("next"); break;
        case "arrow_left_click": piradio.emit("prev"); break;
        case "brightness_up_click": piradio.emit("volumeup"); break;
        case "brightness_down_click": piradio.emit("volumedown"); break;
    }
});
