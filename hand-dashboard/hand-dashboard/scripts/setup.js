const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");

try {
  const root = path.resolve(__dirname, "..");
  const npmCli = process.env.npm_execpath;

  if (!npmCli || !fs.existsSync(npmCli)) {
    throw new Error("Run this script using npm run setup.");
  }

  const commands = [
    [npmCli, "ci"],
    [path.join(__dirname, "build-leap.js")]
  ];

  for (const args of commands) {
    const result = spawnSync(process.execPath, args, {
      cwd: root,
      stdio: "inherit"
    });

    if (result.error) throw result.error;

    if (result.status !== 0) {
      throw new Error("Setup stopped. Check the output above.");
    }
  }

  console.log("Setup complete. Run npm start.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}