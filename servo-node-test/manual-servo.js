const { SerialPort } = require("serialport");
const readline = require("readline");

const port = new SerialPort({
  path: "COM5", // change if your Arduino port changes
  baudRate: 115200,
});

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

port.on("open", () => {
  console.log("Connected to Arduino.");
  console.log("Type an angle from 0 to 180.");
  console.log("Examples: 0, 45, 90, 135, 180");
  console.log("Type exit to stop.\n");

  ask();
});

function ask() {
  rl.question("Servo angle: ", (answer) => {
    const input = answer.trim();

    if (input.toLowerCase() === "exit") {
      console.log("Closing program.");
      port.close();
      rl.close();
      return;
    }

    const angle = Number(input);

    if (Number.isNaN(angle) || angle < 0 || angle > 180) {
      console.log("Please type a number from 0 to 180.\n");
      ask();
      return;
    }

    console.log("Sending angle:", angle);
    port.write(angle + "\n");

    ask();
  });
}

port.on("error", (err) => {
  console.error("Serial error:", err.message);
});