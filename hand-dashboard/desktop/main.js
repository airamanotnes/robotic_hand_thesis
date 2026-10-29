const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const fs = require("fs");
const path = require("path");

let window = null;
let backend = null;
let settings = {};

let settingsFile = "";
let recordingsDir = "";
let logFile = "";

let quitting = false;
let cleanupDone = false;
let menuRevision = 0;

if (require("electron-squirrel-startup")) {
  app.quit();
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId(
  "com.squirrel.robotic_hand_dashboard.RoboticHandDashboard"
);

  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore();

      window.show();
      window.focus();
    }
  });

  app.on("window-all-closed", () => app.quit());

  app.on("before-quit", event => {
    if (cleanupDone) return;

    event.preventDefault();

    if (quitting) return;
    quitting = true;

    const timeout = setTimeout(() => app.exit(0), 5000);

    Promise.resolve(backend?.stopServer())
      .catch(console.error)
      .finally(() => {
        clearTimeout(timeout);
        cleanupDone = true;
        app.quit();
      });
  });

  app.whenReady().then(start).catch(error => {
    console.error(error);

    dialog.showErrorBox(
      "Dashboard could not start",
      error.stack || error.message
    );

    app.quit();
  });
}

async function changeConnection(options) {
  try {
    await backend.setConnection(options);

    settings = backend.getConnection();

    fs.writeFileSync(
      settingsFile,
      JSON.stringify(settings, null, 2)
    );

    await refreshMenu();
  } catch (error) {
    console.error(error);
    dialog.showErrorBox("Connection error", error.message);
  }
}

async function refreshMenu() {
  const revision = ++menuRevision;

  const { SerialPort } = require("serialport");
  const ports = await SerialPort.list();

  if (revision !== menuRevision || quitting) return;

  const mode = backend.getConnection();

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: "Connection",
      submenu: [
        {
          label: "Preview only — no servo commands",
          type: "radio",
          checked: mode.preview,
          click: () => changeConnection({ preview: true })
        },

        { type: "separator" },

        ...ports.map(port => ({
          label: `${port.path}${port.manufacturer ? " — " + port.manufacturer : ""}`,
          type: "radio",
          checked: !mode.preview && mode.port === port.path,
          click: () => changeConnection({
            port: port.path,
            preview: false
          })
        })),

        ...(!ports.length
          ? [{ label: "No serial ports found", enabled: false }]
          : []),

        { type: "separator" },

        {
          label: "Refresh port list",
          click: () => refreshMenu().catch(error =>
            dialog.showErrorBox("Port list error", error.message)
          )
        },

        {
          label: "Reconnect selected port",
          enabled: !mode.preview,
          click: () => changeConnection(backend.getConnection())
        }
      ]
    },    ...(!app.isPackaged && process.env.HAND_EXPERIMENTS === "1"
      ? [require("./experiment-menu")(() => window)] : []),


    {
      label: "Files",
      submenu: [
        {
          label: "Open recordings folder",
          click: () => shell.openPath(recordingsDir)
        },
        {
          label: "Open diagnostic log",
          click: () => shell.openPath(logFile)
        },
        { type: "separator" },
        { role: "quit" }
      ]
    },

    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" }
      ]
    }
  ]));
}

async function start() {
  const dataDir = app.getPath("userData");
  fs.mkdirSync(dataDir, { recursive: true });

  settingsFile = path.join(dataDir, "connection.json");
  recordingsDir = path.join(dataDir, "recordings");
  logFile = path.join(dataDir, "dashboard.log");

 
  fs.writeFileSync(
    logFile,
    `Started ${new Date().toISOString()}\n`
  );

  for (const level of ["log", "warn", "error"]) {
    const original = console[level].bind(console);

    console[level] = (...args) => {
      original(...args);

      try {
        fs.appendFileSync(
          logFile,
          `${new Date().toISOString()} ${level}: ${args.map(String).join(" ")}\n`
        );
      } catch {
        
      }
    };
  }

  try {
    settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  } catch {
    settings = {};
  }

  const firstLaunch = !fs.existsSync(recordingsDir);
  fs.mkdirSync(recordingsDir, { recursive: true });

  
  if (firstLaunch && !app.isPackaged) {
    const source = path.join(__dirname, "..", "recordings");

    if (fs.existsSync(source)) {
      const names = fs.readdirSync(source)
        .filter(name => name.endsWith(".json"));

      for (const name of names) {
        if (fs.statSync(path.join(source, name)).isFile()) {
          fs.copyFileSync(
            path.join(source, name),
            path.join(recordingsDir, name)
          );
        }
      }
    }
  }

  backend = require("../server");

  const bridge = app.isPackaged
    ? path.join(
        process.resourcesPath,
        "leap-runtime",
        "DashboardTracking.exe"
      )
    : path.join(
        __dirname,
        "..",
        "leap-runtime",
        "DashboardTracking.exe"
      );

  const { url } = await backend.startServer({
    // HAND_EXPERIMENTS_INTEGRATION
    experiments: !app.isPackaged && process.env.HAND_EXPERIMENTS === "1",
    port: 0,
    arduinoPort: typeof settings.port === "string"
      ? settings.port
      : "COM5",
    preview: settings.preview === true,
    recordingsDir,
    trackerExecutable: bridge
  });

  await refreshMenu();

window = new BrowserWindow({
  title: "Robotic Hand Dashboard",

  icon: path.join(
    __dirname,
    "..",
    "assets",
    "robotic-hand.ico"
  ),

  width: 1440,
  height: 900,
  backgroundColor: "#07111e",
  show: false,

  webPreferences: {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true
  }
});

  window.webContents.setWindowOpenHandler(() => ({
    action: "deny"
  }));

  window.webContents.on("will-navigate", (event, destination) => {
    if (new URL(destination).origin !== url) {
      event.preventDefault();
    }
  });

  window.on("closed", () => {
    window = null;
  });

  window.once("ready-to-show", () => {
    window.maximize();
    window.show();
  });

  await window.loadURL(url);
}