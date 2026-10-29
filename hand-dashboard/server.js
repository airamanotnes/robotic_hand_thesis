const express = require("express");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const readline = require("readline");

const { sanitizeFrame } = require("./tracking-frame");
const { SerialController } = require("./serial-controller");
const calibrations = require("./calibration-store");

const app = express();

app.use(express.json({ limit: "10mb" }));
app.use("/calibrations", calibrations.router);
app.use(express.static(path.join(__dirname, "public")));

let PORT_NAME = process.env.ARDUINO_PORT || "COM5";
const BAUD_RATE = 115200;

let RECORDINGS_DIR = path.join(__dirname, "recordings");

// HAND_EXPERIMENTS_INTEGRATION
let experimentRouter = null;
app.use("/experiments", (req, res, next) => {
  if (!experimentRouter) return res.status(404).json({ ok: false, error: "Experiment mode is disabled." });
  return experimentRouter(req, res, next);
});

const controller = new SerialController();

let preview = process.env.NO_ARDUINO === "1";
let arduino = null;
let readyTimer = null;
let probeTimer = null;
let serialError = "";

let server = null;
let stopping = false;
let switchQueue = Promise.resolve();
let trackerExecutable = "";

function connectArduino() {
  if (stopping || preview || arduino?.isOpen || arduino?.opening) return;

  const { SerialPort } = require("serialport");
  const { ReadlineParser } = require("@serialport/parser-readline");

  clearTimeout(readyTimer);
  clearInterval(probeTimer);

  controller.reset();
  serialError = "";

  arduino = new SerialPort({
    path: PORT_NAME,
    baudRate: BAUD_RATE,
    autoOpen: false
  });

  controller.port = arduino;

  const current = arduino;
  const parser = current.pipe(
    new ReadlineParser({ delimiter: "\n" })
  );

  parser.on("data", line => {
    if (arduino === current) controller.receive(line);
  });

  current.on("open", () => {
    if (arduino !== current || stopping) return;

    console.log("Connected to Arduino on", PORT_NAME);

    readyTimer = setTimeout(() => {
      const probe = () => {
        if (
          arduino !== current ||
          !current.isOpen ||
          controller.pending
        ) {
          return;
        }

        current.write("PING\n", error => {
          if (error && arduino === current) {
            serialError = error.message;
            controller.reset(error.message);
          }
        });
      };

      probe();
      probeTimer = setInterval(probe, 1500);
    }, 2500);
  });

  current.on("error", error => {
    if (arduino !== current) return;

    serialError = error.message;
    controller.reset(error.message);
    console.error("Serial error:", error.message);
  });

  current.on("close", () => {
    if (arduino !== current) return;

    clearTimeout(readyTimer);
    clearInterval(probeTimer);
    controller.reset("Arduino disconnected.");
  });

  current.open(error => {
    if (error && arduino === current) {
      serialError = error.message;
      controller.reset(error.message);
    }
  });
}

function disconnectArduino() {
  clearTimeout(readyTimer);
  clearInterval(probeTimer);

  const current = arduino;

  arduino = null;
  controller.port = null;
  controller.reset("Arduino disconnected.");

  if (!current) return Promise.resolve();

  return new Promise(resolve => {
    const close = () => {
      if (current.isOpen) current.close(() => resolve());
      else resolve();
    };

    if (current.opening) {
      current.once("open", close);
      current.once("error", () => resolve());
    } else {
      close();
    }
  });
}

function setConnection(options = {}) {
  const task = switchQueue.then(async () => {
    if (stopping) throw new Error("Dashboard is closing.");

    await disconnectArduino();

    if (stopping) return;

    PORT_NAME = options.port || PORT_NAME;
    preview = options.preview === true;
    serialError = "";

    connectArduino();
  });

  switchQueue = task.catch(() => {});
  return task;
}

function getConnection() {
  return { port: PORT_NAME, preview };
}

function clamp(value) {
  const number = Number(value);

  return Number.isFinite(number)
    ? Math.max(0, Math.min(100, Math.round(number)))
    : 0;
}

function savefilename(name) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function getRecordingPath(name) {
  return path.join(RECORDINGS_DIR, path.basename(name));
}

app.post("/hand", async (req, res) => {
  const names = ["thumb", "index", "middle", "ring", "pinky"];

  const valid = req.body && names.every(name =>
    Number.isFinite(req.body[name]) &&
    req.body[name] >= 0 &&
    req.body[name] <= 100
  );

  if (!valid) {
    return res.status(400).json({
      ok: false,
      error: "Supply five finger percentages between 0 and 100."
    });
  }

  const values = names.map(name => clamp(req.body[name]));
  const wrist = req.body.wrist ?? 90;

  const limits = controller.capabilities || {
    wristMin: 60,
    wristMax: 120
  };

  if (
    !Number.isFinite(wrist) ||
    wrist < limits.wristMin ||
    wrist > limits.wristMax
  ) {
    return res.status(400).json({
      ok: false,
      error: "Wrist angle is outside the configured limits."
    });
  }

  if (preview) {
    return res.json({
      ok: true,
      preview: true,
      acknowledged: false,
      command: `PREVIEW ${values.join(" ")} ${Math.round(wrist)}`
    });
  }

  if (!controller.ready) {
    return res.status(503).json({
      ok: false,
      error: serialError ||
        "Arduino is not responding. Upload the included HandController.ino sketch."
    });
  }

  if (
    !controller.capabilities.enabled[5] &&
    Math.round(wrist) !== 90
  ) {
    return res.status(409).json({
      ok: false,
      error: "Wrist servo is disabled in the Arduino sketch."
    });
  }

  try {
    const command = await controller.move(values, Math.round(wrist));

    res.json({
      ok: true,
      command,
      acknowledged: true,
      enabled: controller.capabilities?.enabled
    });
  } catch (error) {
    res.status(503).json({
      ok: false,
      error: error.message
    });
  }
});

app.post("/arduino/reconnect", async (req, res) => {
  try {
    await setConnection(getConnection());
    res.json({ ok: true, preview });
  } catch (error) {
    res.status(503).json({ ok: false, error: error.message });
  }
});


const clients = new Set();
let latest = { tracked: false, receivedAt: 0 };
let tracker = null;

function receiveFrame(raw) {
  const frame = sanitizeFrame(raw);
  if (!frame) return false;

  latest = {
    ...frame,
    receivedAt: Date.now()
  };

  const data = `event: frame\ndata: ${JSON.stringify(latest)}\n\n`;

  for (const response of clients) {
    if (response.writableLength > 65536) {
      response.end();
      clients.delete(response);
    } else {
      response.write(data);
    }
  }

  return true;
}

app.get("/leap/events", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive"
  });

  res.flushHeaders();
  clients.add(res);

  const frame = Date.now() - latest.receivedAt < 750
    ? latest
    : { tracked: false, receivedAt: 0 };

  res.write(`event: frame\ndata: ${JSON.stringify(frame)}\n\n`);

  const heartbeat = setInterval(() => {
    res.write(": keepalive\n\n");
  }, 10000);

  req.on("close", () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
});

app.post("/leap/frame", (req, res) => {
  if (!receiveFrame(req.body)) {
    return res.status(400).json({
      ok: false,
      error: "Invalid tracking frame."
    });
  }

  res.json({ ok: true });
});

app.get("/leap/status", (req, res) => {
  res.json({
    tracked: latest.tracked && Date.now() - latest.receivedAt < 750,
    bridgeRunning: Boolean(tracker),
    receivedAt: latest.receivedAt
  });
});

app.get("/status", (req, res) => {
  const fresh = Date.now() - latest.receivedAt < 750;

  res.json({
    ok: true,
    server: { online: true },

    arduino: {
      preview,
      port: PORT_NAME,
      connected: Boolean(arduino?.isOpen),
      ready: controller.ready,
      protocol: controller.capabilities?.protocol || null,
      enabled: controller.capabilities?.enabled || [],
      wristMin: controller.capabilities?.wristMin ?? 60,
      wristMax: controller.capabilities?.wristMax ?? 120,
      lastReplyAt: controller.lastReplyAt,
      lastAckAt: controller.lastAckAt,
      error: serialError || controller.error
    },

    leap: {
      bridgeRunning: Boolean(tracker),
      framesFresh: fresh,
      tracked: Boolean(fresh && latest.tracked),
      receivedAt: latest.receivedAt
    }
  });
});

function startTracker() {
  const candidates = [
    trackerExecutable,
    process.env.LEAP_TRACKER_EXE,
    path.join(__dirname, "leap-bridge", "build", "Debug", "DashboardTracking.exe"),
    path.join(__dirname, "leap-bridge", "build", "Release", "DashboardTracking.exe"),
    path.join(__dirname, "leap-bridge", "build", "DashboardTracking.exe")
  ].filter(Boolean);

  const executable = candidates.find(candidate => fs.existsSync(candidate));

  if (!executable) {
    console.log(
      "Leap bridge executable not found. Manual hand preview is available."
    );
    return;
  }

  tracker = spawn(executable, [], {
    cwd: path.dirname(executable),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });

  const lines = readline.createInterface({
    input: tracker.stdout
  });

  lines.on("line", line => {
    if (line.length > 65536) return;

    try {
      receiveFrame(JSON.parse(line));
    } catch {
      console.warn("Ignored an invalid Leap bridge frame.");
    }
  });

  tracker.stderr.on("data", data => {
    console.log("Leap:", data.toString().trim());
  });

  tracker.on("error", error => {
    console.error("Leap bridge error:", error.message);
    tracker = null;
  });

  tracker.on("close", code => {
    lines.close();
    tracker = null;
    receiveFrame({ tracked: false });
    console.log("Leap bridge stopped:", code);
  });
}

app.post("/recordings", (req, res) => {
  const name = String(req.body.name || "").trim();
  const frames = req.body.frames;

  if (!name) {
    return res.status(400).json({
      ok: false,
      error: "Recording name is required."
    });
  }

  if (!Array.isArray(frames) || !frames.length) {
    return res.status(400).json({
      ok: false,
      error: "Recording has no frames."
    });
  }

  const recording = {
    name,
    createdAt: new Date().toISOString(),
    frames
  };

  const fileName = `${Date.now()}-${savefilename(name)}.json`;

  fs.writeFileSync(
    getRecordingPath(fileName),
    JSON.stringify(recording, null, 2)
  );

  res.json({
    ok: true,
    fileName,
    recording: {
      fileName,
      name,
      createdAt: recording.createdAt,
      frameCount: frames.length
    }
  });
});

app.get("/recordings", (req, res) => {
  const recordings = fs
    .readdirSync(RECORDINGS_DIR)
    .filter(file => file.endsWith(".json"))
    .map(fileName => {
      try {
        const data = JSON.parse(
          fs.readFileSync(getRecordingPath(fileName), "utf8")
        );

        return {
          fileName,
          name: data.name || fileName,
          createdAt: data.createdAt || "",
          frameCount: Array.isArray(data.frames) ? data.frames.length : 0
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  res.json({ ok: true, recordings });
});

app.get("/recordings/:fileName", (req, res) => {
  const filePath = getRecordingPath(req.params.fileName);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({
      ok: false,
      error: "Recording not found."
    });
  }

  try {
    res.json({
      ok: true,
      recording: JSON.parse(fs.readFileSync(filePath, "utf8"))
    });
  } catch {
    res.status(500).json({
      ok: false,
      error: "Recording file cannot be read."
    });
  }
});

app.delete("/recordings/:fileName", (req, res) => {
  const filePath = getRecordingPath(req.params.fileName);

  if (!fs.existsSync(filePath)) {
    return res.status(404).json({
      ok: false,
      error: "Recording not found."
    });
  }

  fs.unlinkSync(filePath);
  res.json({ ok: true });
});

async function startServer(options = {}) {
  if (server) throw new Error("Dashboard is already running.");

  stopping = false;
  PORT_NAME = options.arduinoPort || PORT_NAME;
  preview = options.preview ?? preview;
  RECORDINGS_DIR = options.recordingsDir || RECORDINGS_DIR;
  experimentRouter = options.experiments === true
    ? require("./experiment-store")(() => path.join(path.dirname(RECORDINGS_DIR), "experiments"))
    : null;
  trackerExecutable = options.trackerExecutable || "";

  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
calibrations.init(
  options.calibrationsDir ||
  path.join(
    path.dirname(RECORDINGS_DIR),
    "calibrations"
  )
);
  const port = options.port ?? Number(process.env.PORT || 3000);

  const listening = await new Promise((resolve, reject) => {
    const instance = app.listen(port, "127.0.0.1");

    const onError = error => {
      instance.removeListener("listening", onListening);
      reject(error);
    };

    const onListening = () => {
      instance.removeListener("error", onError);
      resolve(instance);
    };

    instance.once("error", onError);
    instance.once("listening", onListening);
  });

  server = listening;

  const url = `http://127.0.0.1:${server.address().port}`;
  console.log("Dashboard running at", url);

  connectArduino();
  startTracker();

  return { url };
}

async function stopServer() {
  stopping = true;

  const disconnect = disconnectArduino();

  if (tracker) tracker.kill();

  for (const client of clients) client.end();
  clients.clear();

  const current = server;
  server = null;

  const close = current ? new Promise(resolve => {
    current.close(resolve);
    current.closeIdleConnections?.();
  }) : Promise.resolve();

  await Promise.all([disconnect, close, switchQueue]);
}

if (require.main === module) {
  startServer().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });

  let closing = false;

  const shutdown = () => {
    if (closing) return;
    closing = true;

    stopServer().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

module.exports = {
  app,
  receiveFrame,
  startServer,
  stopServer,
  setConnection,
  getConnection
};