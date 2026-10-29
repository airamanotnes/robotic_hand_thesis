const { SerialPort } = require("serialport");

// Change COM4 to your actual Arduino port
const port = new SerialPort({
  path: "COM5",
  baudRate: 115200,
});

port.on("open", () => {
  console.log("Connected to Arduino.");

  let angles = [0, 45, 90, 135, 180, 90];
  let index = 0;

  setInterval(() => {
    const angle = angles[index];

    console.log("Sending angle:", angle);
    port.write(angle + "\n");

    index = (index + 1) % angles.length;
  }, 1000);
});

port.on("error", (err) => {
  console.error("Serial error:", err.message);
});