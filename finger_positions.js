const readline = require("readline");
const fs = require("fs");

const OPEN = 0.0;
const CLOSED = 1.0;

let recording = [];
let startTime = Date.now();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

console.log("Finger recording simulation");
console.log("Give values from 0.0 to 1.0");
console.log("Format: thumb index middle ring pinky");
console.log("Example: 0.1 0.8 0.65 0.3 0.15");
console.log("Type 'save' to save recording, or 'exit' to stop.\n");

function askInput() {
  rl.question("Finger positions: ", (answer) => {
    if (answer === "exit") {
      rl.close();
      return;
    }

    if (answer === "save") {
      fs.writeFileSync(
        "recording.json",
        JSON.stringify(recording, null, 2)
      );

      console.log("Recording saved to recording.json\n");
      askInput();
      return;
    }

    const values = answer.split(" ").map(Number);

    if (values.length !== 5 || values.some(isNaN)) {
      console.log("Please give exactly 5 numbers.\n");
      askInput();
      return;
    }

    const [thumb, index, middle, ring, pinky] = values;

    const time = Date.now() - startTime;

    const frame = {
      time: time,
      fingers: {
        thumb: thumb,
        index: index,
        middle: middle,
        ring: ring,
        pinky: pinky
      }
    };

    recording.push(frame);

    console.log("Captured frame:");
    console.log(frame);
    console.log();

    askInput();
  });
}

askInput();