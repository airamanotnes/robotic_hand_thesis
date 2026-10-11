const { SerialPort } = require("serialport");
const readline = require("readline");

const port = new SerialPort({
  path: "COM5",
  baudRate: 115200,
});

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

port.on("open", () => {
  console.log("Connected to Arduino.");
  console.log("This simulates a 5-finger robotic hand.");
  console.log("Type commands:");
  console.log("open");
  console.log("fist");
  console.log("point");
  console.log("pinch");
  console.log("custom");
  console.log("exit\n");

  ask();
});

function sendHand(thumb, index, middle, ring, pinky) {
  const command = `HAND ${thumb} ${index} ${middle} ${ring} ${pinky}\n`;

  console.log("Sending:", command.trim());
  port.write(command);
}

function ask() {
  rl.question("Hand command: ", (answer) => {
    const input = answer.trim().toLowerCase();

    if (input === "exit") {
      console.log("Closing program.");
      port.close();
      rl.close();
      return;
    }

    if (input === "open") {
      sendHand(0, 0, 0, 0, 0);
    } else if (input === "fist") {
      sendHand(100, 100, 100, 100, 100);
    } else if (input === "point") {
      sendHand(100, 0, 100, 100, 100);
    } else if (input === "pinch") {
      sendHand(100, 100, 0, 0, 0);
    } else if (input === "custom") {
      rl.question("Give 5 values: thumb index middle ring pinky: ", (values) => {
        const parts = values.trim().split(/\s+/).map(Number);

        if (parts.length !== 5 || parts.some(Number.isNaN)) {
          console.log("Please give exactly 5 numbers.\n");
          ask();
          return;
        }

        sendHand(parts[0], parts[1], parts[2], parts[3], parts[4]);
        ask();
      });

      return;
    } else {
      console.log("Unknown command.");
    }

    ask();
  });
}

port.on("error", (err) => {
  console.error("Serial error:", err.message);
});