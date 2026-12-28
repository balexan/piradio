import express from "express";
import { piradio, state } from "./piradio.js";
import { config } from "./config.js";
import { createServer } from "http";
import { Server } from "socket.io";
export const app = express();
import { URL } from "url";
const __dirname = new URL(".", import.meta.url).pathname;

const server = createServer(app);
const io = new Server(server);

app.use(express.static(__dirname + "/public"));

app.get("/", (req, res) => res.sendFile(__dirname + "/views/index.html"));

// Radio presets
app.get("/0", (req, res) => { piradio.emit("play", { type: "radio", station: 0 }); res.send("ok"); });
app.get("/1", (req, res) => { piradio.emit("play", { type: "radio", station: 1 }); res.send("ok"); });
app.get("/2", (req, res) => { piradio.emit("play", { type: "radio", station: 2 }); res.send("ok"); });

// Transport — adapts to the active source inside each player module
app.get("/pause", (req, res) => { piradio.emit("playpause"); res.send("ok"); });
app.get("/next", (req, res) => { piradio.emit("next"); res.send("ok"); });
app.get("/prev", (req, res) => { piradio.emit("prev"); res.send("ok"); });

// Master volume (PipeWire) — independent of the active source
app.get("/vol/:vol", (req, res) => { piradio.emit("volume", parseInt(req.params.vol)); res.send("ok"); });
app.get("/mute", (req, res) => { piradio.emit("mute"); res.send("ok"); });

// Amplifier
app.get("/on", (req, res) => { piradio.emit("on"); res.send("ok"); });
app.get("/off", (req, res) => { piradio.emit("off"); res.send("ok"); });

app.get("/status", (req, res) => res.send(JSON.stringify(state)));

io.on("connection", (socket) => {
    socket.emit("status", state);
});

piradio.on("statechange", (newState) => io.emit("status", newState));

server.listen(config.httpPort, () => console.log("PiRadio web server on port " + config.httpPort));
