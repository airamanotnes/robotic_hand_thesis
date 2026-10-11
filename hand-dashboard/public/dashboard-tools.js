// Load after the existing main script in public/index.html.
(() => {
  "use strict";

  if (document.getElementById("dashboardToolsNav")) {
    console.warn("Dashboard tools are already loaded.");
    return;
  }

  const style = document.createElement("style");

  style.textContent = `
    .connection-strip {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      justify-content: flex-end;
    }

    .connection-pill {
      border: 1px solid #385067;
      border-radius: 18px;
      padding: 5px 9px;
      color: #b0c5d5;
      font-size: 10px;
      white-space: nowrap;
    }

    .connection-pill[data-state="good"] {
      color: #a4ead9;
      border-color: #2b6c62;
      background: #123730;
    }

    .connection-pill[data-state="bad"] {
      color: #ffc4c8;
      border-color: #693842;
      background: #32232b;
    }

    .connection-pill[data-state="waiting"] {
      color: #e8d5a2;
      border-color: #5b5035;
    }

    .sidebar-tabs {
      display: flex;
      gap: 4px;
      flex: none;
    }

    .sidebar-tabs button {
      flex: 1;
      font-size: 11px;
      padding: 8px 5px;
    }

    .motion-controls {
      flex: 1;
      min-height: 0;
    }

    .wrist-control {
      margin-top: 15px;
      padding-top: 12px;
      border-top: 1px solid var(--line);
    }

    .wrist-control input {
      height: 22px;
      margin: 8px 0;
    }

    .wrist-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .wrist-actions span {
      font-size: 10px;
      color: var(--muted);
      line-height: 1.5;
    }

    .wrist-actions button {
      padding: 5px 8px;
      font-size: 10px;
    }

    .connection-detail {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid var(--line);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .connection-detail span {
      font-size: 11px;
      line-height: 1.5;
      color: var(--muted);
    }

    .connection-detail button {
      font-size: 11px;
      align-self: flex-start;
    }

    button:disabled,
    input:disabled {
      opacity: .45;
      cursor: not-allowed;
    }

    @media (max-width: 900px) {
      .motion-sidebar {
        display: flex;
      }

      .connection-strip {
        max-width: 50%;
      }

      header {
        height: auto;
        min-height: 74px;
        gap: 8px;
      }
    }

    @media (max-width: 540px) {
      header {
        flex-wrap: wrap;
        padding-block: 12px;
      }

      .connection-strip {
        max-width: 100%;
        justify-content: flex-start;
      }
    }

    @media (max-height: 650px) and (min-width: 901px) {
      .wrist-control {
        margin-top: 8px;
        padding-top: 8px;
      }

      .connection-detail {
        margin-top: 8px;
        padding-top: 8px;
        gap: 6px;
      }
    }
  `;

  document.head.append(style);

  document.querySelector(".motion-tag").outerHTML = `
    <div class="connection-strip" aria-label="Connections">
      <span id="serverConnection" class="connection-pill">
        Dashboard · checking
      </span>

      <span id="arduinoConnection" class="connection-pill">
        Arduino · checking
      </span>

      <span id="leapConnection" class="connection-pill">
        Leap · checking
      </span>
    </div>
  `;

  const sidebar = document.querySelector(".motion-sidebar");

  sidebar.insertAdjacentHTML("afterbegin", `
    <nav
      id="dashboardToolsNav"
      class="sidebar-tabs"
      aria-label="Dashboard tools"
    >
      <button
        id="controlsTab"
        class="active"
        onclick="showTools('controls')"
      >Control</button>

      <button
        id="recordingsTab"
        onclick="showTools('recordings')"
      >Recordings</button>
    </nav>
  `);

  document.querySelector(".motion-controls").id = "controlsPanel";
  document.querySelector(".motion-recordings").id = "recordingsPanel";
  $("recordingsPanel").hidden = true;

  $("valuesBox").insertAdjacentHTML("beforebegin", `
    <div class="wrist-control">
      <div class="slider-row">
        <label for="wristSlider">Wrist rotation</label>
        <strong id="wristValue">90°</strong>
      </div>

      <input
        id="wristSlider"
        class="finger-slider"
        type="range"
        min="60"
        max="120"
        value="90"
        disabled
        oninput="wristSliderChange()"
      >

      <div class="wrist-actions">
        <span id="wristNote">Checking Arduino…</span>

        <button
          id="centerWrist"
          disabled
          onclick="centerWrist()"
        >Center</button>
      </div>
    </div>

    <div class="connection-detail">
      <span id="commandFeedback">
        No command acknowledged yet.
      </span>

      <button onclick="reconnectArduino()">
        Reconnect Arduino
      </button>
    </div>
  `);

  let currentWrist = 90;
  let controlSuspension = 0;
  let queuedCommand = null;
  let commandBusy = false;
  let connectionState = null;
  let statusPoll = null;
  let pollingStatus = false;

  // Clear the previously saved personal tracking calibration.
  try {
    localStorage.removeItem("hand-motion-calibration-v1");
  } catch {}

  // Preserve the existing hand geometry and materials.
  const renderCurl = handView.setCurl.bind(handView);
  const renderTracked = handView.setTracked.bind(handView);
  const baseRotation = handView.hand?.rotation.y || 0;

  handView.setCurl = values => {
    renderCurl(values);

    if (handView.hand) {
      handView.hand.rotation.y =
        baseRotation + (currentWrist - 90) * Math.PI / 180;
    }
  };

  handView.setTracked = frame => {
    if (handView.hand) {
      handView.hand.rotation.y = baseRotation;
    }

    renderTracked(frame);
  };

  handView.setManualWrist = () => {
    if (!liveTracking) {
      handView.setCurl(currentHand);
    }
  };

  const baseStopLive = stopLiveMode;

  stopLiveMode = function () {
    queuedCommand = null;
    controlSuspension++;
    baseStopLive();
  };

  const baseMissing = trackingMissing;

  trackingMissing = function (text, detail) {
    queuedCommand = null;
    controlSuspension++;
    baseMissing(text, detail);
  };

  captureFrame = function (hand) {
    if (isRecording) {
      currentRecording.push({
        time: Date.now() - recordingStartTime,
        hand: {
          ...hand,
          wrist: currentWrist
        }
      });
    }
  };

  const baseApi = api;

  api = async function (url, ...args) {
    const result = await baseApi(url, ...args);

    if (
      url.startsWith("/recordings/") &&
      result.recording?.frames
    ) {
      result.recording.frames = result.recording.frames.map(
        frame => ({
          ...frame,
          hand: {
            ...frame.hand,
            wrist: frame.wrist ?? frame.hand?.wrist ?? 90
          }
        })
      );
    }

    return result;
  };

  sendHand = async function (hand) {
    if (Number.isFinite(hand?.wrist)) {
      setWristValue(hand.wrist);
    }

    updateVisual(hand);
    captureFrame(currentHand);
    queueServoCommand(currentHand);
  };

  function queueServoCommand(hand) {
    queuedCommand = {
      hand: { ...hand },
      wrist: currentWrist,
      suspension: controlSuspension
    };

    flushServoCommand();
  }

  async function flushServoCommand() {
    if (commandBusy || !queuedCommand) return;

    const entry = queuedCommand;
    queuedCommand = null;

    if (entry.suspension !== controlSuspension) return;

    commandBusy = true;

    try {
      const result = await api("/hand", {
        ...entry.hand,
        wrist: entry.wrist
      });

      if (entry.suspension !== controlSuspension) return;

      if (result.acknowledged) {
        $("commandFeedback").textContent =
          "Arduino accepted target · " +
          new Date().toLocaleTimeString();

        setStatus(
          "Arduino accepted finger targets · wrist " +
          entry.wrist + "°."
        );
      } else {
        $("commandFeedback").textContent =
          "Preview only · Arduino receives no commands.";

        setStatus("Preview only · no physical movement.");
      }
    } catch (error) {
      if (entry.suspension === controlSuspension) {
        liveServoLastCommand = "";

        $("commandFeedback").textContent = error.message;
        setStatus("Control error: " + error.message);
      }
    } finally {
      commandBusy = false;

      if (queuedCommand) {
        flushServoCommand();
      }
    }
  }

  startLiveMode = function () {
    stopPlayback();
    stopLiveMode();

    liveTracking = true;
    const epoch = motionEpoch;

    $("liveButton").classList.add("active");
    $("manualButton").classList.remove("active");

    trackingMissing(
      "Waiting for Leap Motion",
      "Show your right hand above the sensor"
    );

    setStatus("Live control: waiting for your right hand.");

    liveServoLastCommand = "";
    liveServoTimer = setInterval(sendLiveServoCommand, 100);
    leapSource = new EventSource("/leap/events");

    leapSource.addEventListener("frame", event => {
      if (!liveTracking || epoch !== motionEpoch) return;

      let frame;

      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }

      if (
        !frame.tracked ||
        frame.hand !== "right" ||
        !frame.curl ||
        !Number.isFinite(frame.receivedAt) ||
        Date.now() - frame.receivedAt > 750
      ) {
        trackingMissing(
          "No right hand detected",
          "Show your right hand above the sensor"
        );

        return;
      }

      lastLeapFrameAt = Date.now();

      // Use the bridge's default finger percentages directly.
      liveServoFrame = normalizeHand(frame.curl);

      updateVisual(liveServoFrame);
      handView.setTracked(frame);

      trackingLabel(
        "Live · Leap Motion",
        "Fixed model · tracked finger angles and hand rotation",
        true
      );

      captureFrame(liveServoFrame);
    });

    leapSource.onerror = () => {
      if (liveTracking && epoch === motionEpoch) {
        trackingMissing(
          "Tracking connection lost",
          "Reconnecting to the dashboard"
        );
      }
    };

    liveWatchdog = setInterval(() => {
      if (
        !lastLeapFrameAt ||
        Date.now() - lastLeapFrameAt > 750
      ) {
        trackingMissing(
          "Waiting for Leap Motion",
          "No current right-hand tracking data"
        );
      }
    }, 250);
  };

  sendLiveServoCommand = function () {
    if (
      !liveTracking ||
      !liveServoFrame ||
      Date.now() - lastLeapFrameAt > 750
    ) {
      return;
    }

    const hand = { ...liveServoFrame };
    const key = JSON.stringify([hand, currentWrist]);

    if (
      key === liveServoLastCommand &&
      (
        connectionState?.arduino?.ready ||
        connectionState?.arduino?.preview
      )
    ) {
      return;
    }

    liveServoLastCommand = key;
    queueServoCommand(hand);
  };

  function showTools(name) {
    for (const tab of ["controls", "recordings"]) {
      $(tab + "Panel").hidden = tab !== name;
      $(tab + "Tab").classList.toggle("active", tab === name);
    }
  }

  function connectionBadge(id, text, state) {
    $(id).textContent = text;
    $(id).dataset.state = state;
  }

  async function pollConnections() {
    if (pollingStatus) return;
    pollingStatus = true;

    try {
      const response = await fetch("/status", {
        signal: AbortSignal.timeout(2200),
        cache: "no-store"
      });

      if (!response.ok) {
        throw new Error("Status unavailable");
      }

      const data = await response.json();

      if (!data.ok || !data.arduino || !data.leap) {
        throw new Error(
          "Update server.js to enable connection status."
        );
      }

      const wasReady = connectionState?.arduino?.ready;
      connectionState = data;

      connectionBadge(
        "serverConnection",
        "Dashboard · online",
        "good"
      );

      const a = data.arduino;
      const l = data.leap;

      connectionBadge(
        "arduinoConnection",
        a.preview
          ? "Arduino · preview only"
          : a.ready
            ? "Arduino · responding"
            : a.connected
              ? "Arduino · not responding"
              : "Arduino · disconnected",
        a.preview ? "waiting" : a.ready ? "good" : "bad"
      );

      connectionBadge(
        "leapConnection",
        l.tracked
          ? "Leap · right hand tracked"
          : l.framesFresh
            ? "Leap · no right hand"
            : l.bridgeRunning
              ? "Leap · waiting for frames"
              : "Leap · no tracking feed",
        l.tracked ? "good" : "waiting"
      );

      const wristAvailable =
        a.preview || (a.ready && a.enabled[5] === true);

      $("wristSlider").disabled =
        $("centerWrist").disabled = !wristAvailable;

      $("wristSlider").min = a.wristMin;
      $("wristSlider").max = a.wristMax;

      if (!wristAvailable) {
        setWristValue(90);
      }

      $("wristNote").textContent = a.preview
        ? "Preview only · 60–120°"
        : wristAvailable
          ? "Manual wrist · stays at this angle during Leap tracking"
          : a.ready
            ? "Wrist disabled in Arduino sketch"
            : "Waiting for Arduino firmware";

      if (!a.ready && !a.preview) {
        queuedCommand = null;
      }

      if (!wasReady && a.ready) {
        liveServoLastCommand = "";
      }

      if (a.error) {
        $("commandFeedback").textContent = a.error;
      }
    } catch {
      connectionState = null;
      queuedCommand = null;

      connectionBadge(
        "serverConnection",
        "Dashboard · offline / update needed",
        "bad"
      );

      connectionBadge(
        "arduinoConnection",
        "Arduino · unknown",
        "waiting"
      );

      connectionBadge(
        "leapConnection",
        "Leap · unknown",
        "waiting"
      );

      $("wristSlider").disabled =
        $("centerWrist").disabled = true;

      $("wristNote").textContent =
        "Start the updated server.js";
    } finally {
      pollingStatus = false;
    }
  }

  async function reconnectArduino() {
    queuedCommand = null;
    controlSuspension++;

    try {
      await api("/arduino/reconnect", {});

      setStatus(
        "Checking Arduino. Close Serial Monitor and other serial programs."
      );
    } catch (error) {
      setStatus(error.message);
    }

    pollConnections();
  }

  function setWristValue(value) {
    const a = connectionState?.arduino;

    const enabled =
      a?.preview || (a?.ready && a.enabled[5]);

    currentWrist = enabled
      ? Math.max(
          a.wristMin,
          Math.min(a.wristMax, Math.round(value))
        )
      : 90;

    $("wristSlider").value = currentWrist;
    $("wristValue").textContent = currentWrist + "°";

    handView.setManualWrist?.(currentWrist);
  }

  function wristSliderChange() {
    if ($("wristSlider").disabled) return;

    // Adjusting the wrist preserves live finger tracking.
    if (!liveTracking) {
      stopPlayback();
    }

    setWristValue(Number($("wristSlider").value));
    captureFrame(currentHand);
    queueServoCommand(currentHand);
  }

  function centerWrist() {
    if ($("centerWrist").disabled) return;

    $("wristSlider").value = 90;
    wristSliderChange();
  }

  Object.assign(window, {
    showTools,
    wristSliderChange,
    centerWrist,
    reconnectArduino
  });

  window.addEventListener("beforeunload", () => {
    clearInterval(statusPoll);
  });

  pollConnections();
  statusPoll = setInterval(pollConnections, 1000);
})();