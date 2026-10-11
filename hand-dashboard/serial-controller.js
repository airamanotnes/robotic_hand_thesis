"use strict";

class SerialController {
  constructor() {
    this.port = null;
    this.capabilities = null;
    this.lastReplyAt = 0;
    this.lastAckAt = 0;
    this.error = "";
    this.pending = null;
    this.sequence = 0;
  }

  reset(message = "") {
    this.capabilities = null;
    this.lastReplyAt = 0;
    this.lastAckAt = 0;
    this.error = message;

    if (this.pending) {
      clearTimeout(this.pending.timer);

      this.pending.reject(
        new Error(message || "Arduino disconnected.")
      );

      this.pending = null;
    }
  }

  receive(line) {
    line = line.trim();

    if (line.startsWith("READY ")) {
      try {
        const capabilities = JSON.parse(line.slice(6));

        if (
          capabilities.protocol !== 2 ||
          !Array.isArray(capabilities.enabled) ||
          capabilities.enabled.length !== 6 ||
          !capabilities.enabled.every(
            value => typeof value === "boolean"
          ) ||
          !Number.isInteger(capabilities.wristMin) ||
          !Number.isInteger(capabilities.wristMax) ||
          capabilities.wristMin < 0 ||
          capabilities.wristMax > 180 ||
          capabilities.wristMin > 90 ||
          capabilities.wristMax < 90
        ) {
          return;
        }

        this.capabilities = capabilities;
        this.lastReplyAt = Date.now();
        this.error = "";
      } catch {
        // Ignore incomplete readiness reports.
      }

      return;
    }

    if (/^ACK \d+$/.test(line)) {
      this.lastReplyAt = Date.now();

      const sequence = Number(line.slice(4));

      if (this.pending?.sequence === sequence) {
        clearTimeout(this.pending.timer);

        this.lastAckAt = Date.now();
        this.error = "";

        const { resolve } = this.pending;
        this.pending = null;
        resolve();
      }

      return;
    }

    if (line.startsWith("ERROR ")) {
      this.error = line.slice(6);

      if (this.pending) {
        clearTimeout(this.pending.timer);

        const { reject } = this.pending;
        this.pending = null;
        reject(new Error(this.error));
      }
    }
  }

  get ready() {
    return Boolean(
      this.port?.isOpen &&
      this.capabilities &&
      Date.now() - this.lastReplyAt < 4500
    );
  }

  async move(values, wrist) {
    if (!this.ready) {
      throw new Error(
        "Arduino is not responding. Upload HandController.ino and check the connection."
      );
    }

    if (this.pending) {
      throw new Error(
        "Another controller is sending commands. Close other dashboard tabs."
      );
    }

    const sequence = ++this.sequence;

    const command =
      `MOVE ${sequence} ${values.join(" ")} ${wrist}\n`;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending?.sequence !== sequence) return;

        this.pending = null;
        this.error = "Arduino did not acknowledge the command.";
        reject(new Error(this.error));
      }, 1200);

      this.pending = {
        sequence,
        resolve: () => resolve(command.trim()),
        reject,
        timer
      };

      this.port.write(command, error => {
        if (error) this.reset(error.message);
      });
    });
  }
}

module.exports = { SerialController };