const fs = require("fs");
const path = require("path");

const runtime = path.join(__dirname, "leap-runtime");

module.exports = {
  packagerConfig: {
    asar: true,
    executableName: "RoboticHandDashboard",
    extraResource: [runtime],

    ignore: [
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
      config: {
        name: "robotic_hand_dashboard"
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
      for (const name of ["DashboardTracking.exe", "LeapC.dll"]) {
        if (!fs.existsSync(path.join(runtime, name))) {
          throw new Error(
            `Missing ${name}. Run npm run build:leap first.`
          );
        }
      }
    }
  }
};