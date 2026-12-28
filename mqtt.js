// Single shared MQTT connection for the whole app.
// zigbee2mqtt (the IKEA remote and the amp smart plug) and Shairport's AirPlay
// session hooks all speak MQTT; every consumer shares this one broker
// connection instead of opening its own.
import mqtt from "mqtt";
import { state } from "./piradio.js";
import { config } from "./config.js";

export const client = mqtt.connect(config.mqttUrl);

client.on("error", (err) => state.errors.push("mqtt: " + err.message));

// Subscribe to `topic` and invoke handler(message, topic) for its messages
// only. (Re)subscribes on every (re)connect so handlers survive broker blips.
export function onTopic(topic, handler) {
    const subscribe = () => client.subscribe(topic, (err) => {
        if (err) state.errors.push("mqtt subscribe " + topic + ": " + err);
    });
    client.on("connect", subscribe);
    if (client.connected) subscribe();
    client.on("message", (t, message) => {
        if (t === topic) handler(message, t);
    });
}
