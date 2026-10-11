const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function main() {
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error("This build script targets Windows x64.");
  }

  const root = path.resolve(__dirname, "..");

  const sdk = process.env.LEAP_SDK_ROOT ||
    "C:/Program Files/Ultraleap/LeapSDK";

  if (!fs.existsSync(path.join(sdk, "include", "LeapC.h"))) {
    throw new Error(
      `LeapC.h not found in ${sdk}. Install the SDK or set LEAP_SDK_ROOT.`
    );
  }

  const installed = path.join(
    process.env.ProgramFiles || "C:/Program Files",
    "CMake",
    "bin",
    "cmake.exe"
  );

  const cmake = fs.existsSync(installed)
    ? installed
    : "cmake";

  const source = path.join(root, "leap-bridge");
  const build = path.join(source, "build");

  function run(args) {
    const result = spawnSync(cmake, args, {
      cwd: root,
      stdio: "inherit",
      shell: false
    });

    if (result.error) {
      throw new Error(
        "Cannot run CMake. Install CMake and Visual Studio C++ Build Tools."
      );
    }

    if (result.status !== 0) {
      throw new Error("CMake failed. Check the output above.");
    }
  }

  run([
    "-S", source,
    "-B", build,
    "-A", "x64",
    `-DLEAP_SDK_ROOT=${sdk}`
  ]);

  run([
    "--build", build,
    "--config", "Release"
  ]);

  const candidates = [
    path.join(build, "Release"),
    build
  ];

  const output = candidates.find(folder =>
    fs.existsSync(path.join(folder, "DashboardTracking.exe")) &&
    fs.existsSync(path.join(folder, "LeapC.dll"))
  );

  if (!output) {
    throw new Error(
      "Build completed, but DashboardTracking.exe or LeapC.dll is missing."
    );
  }

  const runtime = path.join(root, "leap-runtime");
  fs.mkdirSync(runtime, { recursive: true });

  for (const name of ["DashboardTracking.exe", "LeapC.dll"]) {
    fs.copyFileSync(
      path.join(output, name),
      path.join(runtime, name)
    );
  }

  console.log("Leap bridge prepared in", runtime);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}