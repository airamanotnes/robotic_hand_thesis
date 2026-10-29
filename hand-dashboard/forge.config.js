const fs = require("fs");
const path = require("path");

const runtime = path.join(__dirname, "leap-runtime");

const icon = path.join(
  __dirname,
  "assets",
  "robotic-hand.ico"
);

module.exports = {
  packagerConfig: {
    asar: true,

    executableName: "RoboticHandDashboard",

    icon,

    extraResource: [runtime],

    ignore: [
      /^\/movement-tests-simple\.cjs$/,
      // HAND_EXPERIMENTS_INTEGRATION
      /^\/experiment-store\.js$/,
      /^\/public\/experiment-tools\.js$/,
      /^\/desktop\/experiment-menu\.js$/,
      /^\/enable-experiments\.cjs$/,
      /^\/experiment-backup-/,
      /^\/leap-bridge(?:\/|$)/,
      /^\/leap-runtime(?:\/|$)/,
      /^\/recordings(?:\/|$)/,
      /^\/out(?:\/|$)/,
      /^\/scripts(?:\/|$)/,
      /^\/\.env(?:\.|$)/,
      /^\/\.vscode(?:\/|$)/
    ]
  },

  rebuildConfig: {},

  makers: [
    {
      name: "@electron-forge/maker-squirrel",

      platforms: ["win32"],

      config: {
        name: "robotic_hand_dashboard",

        exe: "RoboticHandDashboard.exe",

        setupExe: "RoboticHandDashboard-Setup.exe",

        setupIcon: icon
      }
    },

    {
      name: "@electron-forge/maker-zip",

      platforms: ["win32"]
    }
  ],

  plugins: [
    {
      name: "@electron-forge/plugin-auto-unpack-natives",

      config: {}
    }
  ],

  hooks: {
    prePackage: async () => {
      if (!fs.existsSync(icon)) {
        throw new Error(
          "Missing assets/robotic-hand.ico."
        );
      }

      for (const name of [
        "DashboardTracking.exe",
        "LeapC.dll"
      ]) {
        if (!fs.existsSync(path.join(runtime, name))) {
          throw new Error(
            `Missing ${name}. Run npm.cmd run build:leap first.`
          );
        }
      }
    }
  }
};