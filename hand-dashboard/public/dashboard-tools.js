// Load after the main script in index.html.
(() => {
  'use strict';

  if (document.getElementById('dashboardToolsNav')) return;

  const names = ['thumb', 'index', 'middle', 'ring', 'pinky'];

  const style = document.createElement('style');

  style.textContent = `
    .connection-strip {
      display:flex;
      gap:6px;
      flex-wrap:wrap;
      justify-content:flex-end;
    }

    .connection-pill {
      border:1px solid #385067;
      border-radius:18px;
      padding:5px 9px;
      color:#b0c5d5;
      font-size:10px;
      white-space:nowrap;
    }

    .connection-pill[data-state="good"] {
      color:#a4ead9;
      border-color:#2b6c62;
      background:#123730;
    }

    .connection-pill[data-state="bad"] {
      color:#ffc4c8;
      border-color:#693842;
      background:#32232b;
    }

    .connection-pill[data-state="waiting"] {
      color:#e8d5a2;
      border-color:#5b5035;
    }

    .sidebar-tabs {
      display:flex;
      gap:4px;
      flex:none;
    }

    .sidebar-tabs button {
      flex:1;
      font-size:11px;
      padding:8px 5px;
    }

    .motion-controls {
      flex:1;
      min-height:0;
    }

    .wrist-control {
      margin-top:15px;
      padding-top:12px;
      border-top:1px solid var(--line);
    }

    .wrist-control input {
      height:22px;
      margin:8px 0;
    }

    .wrist-actions {
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:10px;
    }

    .wrist-actions span {
      font-size:10px;
      color:var(--muted);
    }

    .wrist-actions button {
      padding:5px 8px;
      font-size:10px;
    }

    .connection-detail {
      margin-top:14px;
      padding-top:12px;
      border-top:1px solid var(--line);
      display:flex;
      flex-direction:column;
      gap:10px;
    }

    .connection-detail span,
    .connection-detail button {
      font-size:11px;
    }

    .connection-detail span {
      color:var(--muted);
    }

    button:disabled,
    input:disabled {
      opacity:.45;
      cursor:not-allowed;
    }

    @media(max-width:900px) {
      .motion-sidebar {
        display:flex;
      }

      .connection-strip {
        max-width:50%;
      }

      header {
        height:auto;
        min-height:74px;
        gap:8px;
      }
    }

    @media(max-width:540px) {
      header {
        flex-wrap:wrap;
        padding-block:12px;
      }

      .connection-strip {
        max-width:100%;
        justify-content:flex-start;
      }
    }
  `;

  document.head.append(style);

  document.querySelector('.motion-tag').outerHTML = `
    <div class="connection-strip" aria-label="Connections">
      <span id="serverConnection" class="connection-pill">
        Dashboard · checking
      </span>

      <span id="arduinoConnection" class="connection-pill">
        Arduino · checking
      </span>

      <span id="leapConnection" class="connection-pill">
        Leap feed · checking
      </span>
    </div>
  `;

  document.querySelector('.motion-sidebar')
    .insertAdjacentHTML('afterbegin', `
      <nav id="dashboardToolsNav" class="sidebar-tabs">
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

  document.querySelector('.motion-controls').id = 'controlsPanel';
  document.querySelector('.motion-recordings').id = 'recordingsPanel';

  $('recordingsPanel').hidden = true;

  $('valuesBox').insertAdjacentHTML('beforebegin', `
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
  let pollingStatus = false;

  // Keep -1 if you previously reversed the wrist.
  const WRIST_DIRECTION = 1;

  let previousRoll = null;
  let unwrappedRoll = 0;
  let filteredWrist = null;
  let wristTime = 0;

  let lastPacketAt = 0;
  let streamStartedAt = 0;

  let notice = null;
  let shownNotice = null;
  let noticeKey = '';
  let noticeTimer = null;

  function resetWrist() {
    previousRoll = null;
    unwrappedRoll = 0;
    filteredWrist = null;
    wristTime = 0;
  }

  function updateLiveWrist(raw) {
    const a = connectionState?.arduino;

    if (
      !Number.isFinite(raw) ||
      Math.abs(raw) > 180 ||
      !(a?.preview || (a?.ready && a.enabled?.[5]))
    ) {
      return false;
    }

    const min = a.wristMin;
    const max = a.wristMax;

    if (
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      min > 90 ||
      max < 90 ||
      min >= max
    ) {
      return false;
    }

    if (previousRoll === null) {
      unwrappedRoll = raw;
    } else {
      let delta = raw - previousRoll;

      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;

      unwrappedRoll += delta;
    }

    previousRoll = raw;

    const amount = Math.max(
      -1,
      Math.min(1, WRIST_DIRECTION * unwrappedRoll / 90)
    );

    const target = 90 + amount * (
      amount >= 0 ? max - 90 : 90 - min
    );

    const now = performance.now();

    if (
      filteredWrist === null ||
      now - wristTime > 750
    ) {
      filteredWrist = target;
    } else {
      const alpha =
        1 - Math.exp(-Math.max(0, now - wristTime) / 35);

      filteredWrist += alpha * (target - filteredWrist);
    }

    wristTime = now;

    setWristValue(
      Math.max(min, Math.min(max, filteredWrist))
    );

    return true;
  }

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

  // One function updates both tracking labels together.
  function publishNotice() {
    if (!liveTracking || !notice) return;

    shownNotice = notice;

    trackingLabel(
      notice.title,
      notice.detail,
      notice.active
    );

    setStatus(
      notice.active
        ? 'Live control active.'
        : notice.title + ' · ' + notice.detail
    );
  }

  function liveNotice(
    title,
    detail,
    active = false,
    immediate = false
  ) {
    const key = JSON.stringify([title, detail, active]);

    if (key === noticeKey) return;

    noticeKey = key;
    notice = { title, detail, active };

    clearTimeout(noticeTimer);

    // Recognize a returning hand immediately.
    // Delay other text changes to prevent rapid flickering.
    if (
      immediate ||
      (active && !shownNotice?.active)
    ) {
      publishNotice();
    } else {
      noticeTimer = setTimeout(publishNotice, 500);
    }
  }

  function pauseCommands() {
    if (liveServoFrame || queuedCommand) {
      controlSuspension++;
    }

    queuedCommand = null;
    liveServoFrame = null;
    lastLeapFrameAt = 0;
    liveServoLastCommand = '';
  }

  trackingMissing = function (text, detail) {
    // Commands stop immediately; only the displayed text is delayed.
    pauseCommands();
    liveNotice(text, detail);
  };

  const baseStop = stopLiveMode;

  stopLiveMode = function () {
    clearTimeout(noticeTimer);

    notice = null;
    shownNotice = null;
    noticeKey = '';

    queuedCommand = null;
    controlSuspension++;

    lastPacketAt = 0;

    resetWrist();
    window.LeapFingerCalibration?.reset();

    baseStop();
  };

  captureFrame = function (hand) {
    if (!isRecording) return;

    currentRecording.push({
      time: Date.now() - recordingStartTime,
      hand: {
        ...hand,
        wrist: currentWrist
      }
    });
  };

  const baseApi = api;

  api = async function (url, ...args) {
    const result = await baseApi(url, ...args);

    if (
      url.startsWith('/recordings/') &&
      result.recording?.frames
    ) {
      result.recording.frames =
        result.recording.frames.map(f => ({
          ...f,
          hand: {
            ...f.hand,
            wrist: f.wrist ?? f.hand?.wrist ?? 90
          }
        }));
    }

    return result;
  };

  sendHand = async function (hand) {
    if (Number.isFinite(hand?.wrist)) {
      setWristValue(hand.wrist);
    }

    updateVisual(hand);
    captureFrame(currentHand);
    queueCommand(currentHand);
  };

  function queueCommand(hand) {
    queuedCommand = {
      hand: { ...hand },
      wrist: currentWrist,
      suspension: controlSuspension,
      live: liveTracking,
      receivedAt: lastLeapFrameAt
    };

    flushCommand();
  }

  async function flushCommand() {
    if (commandBusy || !queuedCommand) return;

    const entry = queuedCommand;
    queuedCommand = null;

    if (
      entry.suspension !== controlSuspension ||
      (
        entry.live &&
        (
          !liveTracking ||
          Date.now() - entry.receivedAt > 750
        )
      )
    ) {
      return;
    }

    commandBusy = true;

    try {
      const result = await api('/hand', {
        ...entry.hand,
        wrist: entry.wrist
      });

      if (entry.suspension !== controlSuspension) return;

      $('commandFeedback').textContent =
        result.acknowledged
          ? 'Arduino accepted target · ' +
            new Date().toLocaleTimeString()
          : 'Preview only · no physical movement.';

      if (result.acknowledged && !liveTracking) {
        setStatus(
          'Arduino accepted targets · wrist ' +
          entry.wrist + '°.'
        );
      }
    } catch (error) {
      if (entry.suspension === controlSuspension) {
        liveServoLastCommand = '';

        $('commandFeedback').textContent = error.message;
        setStatus('Control error: ' + error.message);
      }
    } finally {
      commandBusy = false;

      if (queuedCommand) {
        flushCommand();
      }
    }
  }

  startLiveMode = function () {
    stopPlayback();
    stopLiveMode();

    liveTracking = true;

    const epoch = motionEpoch;
    streamStartedAt = Date.now();

    $('liveButton').classList.add('active');
    $('manualButton').classList.remove('active');

    liveNotice(
      'Waiting for right hand',
      'Show your RIGHT hand above Leap Motion.',
      false,
      true
    );

    liveServoTimer =
      setInterval(sendLiveServoCommand, 33);

    leapSource = new EventSource('/leap/events');

    leapSource.addEventListener('frame', event => {
      if (!liveTracking || epoch !== motionEpoch) return;

      let frame;

      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }

      if (!frame || typeof frame !== 'object') return;

      // Stream activity and valid control measurements have
      // separate timestamps.
      lastPacketAt = Date.now();

      if (
        frame.tracked !== true ||
        frame.hand !== 'right'
      ) {
        trackingMissing(
          'Waiting for right hand',
          'No right hand detected. Servo targets are held.'
        );

        return;
      }

      const age = Date.now() - frame.receivedAt;

      if (
        !Number.isFinite(age) ||
        age < -1000 ||
        age > 750
      ) {
        trackingMissing(
          'Tracking delayed',
          'Waiting for a fresh measurement. Servo targets are held.'
        );

        return;
      }

      // Display the detected hand even when control is
      // temporarily blocked by missing measurements.
      handView.setTracked(frame);

      const calibration = window.LeapFingerCalibration;
      const hand = calibration?.apply(frame.curl, frame);

      const usable = hand
        ? names.filter(n => Number.isFinite(hand[n]))
        : [];

      if (!usable.length) {
        trackingMissing(
          'Hand detected · control paused',
          calibration?.status() ||
            'Calibration script has not loaded.'
        );

        return;
      }

      // Preserve the last FINAL target of any unavailable finger.
      const next = { ...currentHand };

      for (const n of usable) {
        next[n] = hand[n];
      }

      liveServoFrame = normalizeHand(next);

      lastLeapFrameAt = Math.min(
        Date.now(),
        frame.receivedAt
      );

      const wristTracked =
        updateLiveWrist(frame.wristRoll);

      updateVisual(liveServoFrame);

      const held =
        names.filter(n => !usable.includes(n));

      liveNotice(
        'Live · right hand detected',
        held.length
          ? 'Holding ' + held.join(', ') +
            '; other fingers remain active.'
          : wristTracked
            ? 'Live fingers and wrist rotation.'
            : 'Live fingers · wrist held.',
        true
      );

      captureFrame(liveServoFrame);
    });

    leapSource.onerror = () => {
      if (
        liveTracking &&
        epoch === motionEpoch
      ) {
        trackingMissing(
          'Tracking connection interrupted',
          'Reconnecting. Servo targets are held.'
        );
      }
    };

    liveWatchdog = setInterval(() => {
      if (!liveTracking || epoch !== motionEpoch) return;

      if (
        lastLeapFrameAt &&
        Date.now() - lastLeapFrameAt > 750
      ) {
        pauseCommands();
      }

      // Fresh "no hand" or calibration-error frames retain
      // their specific message.
      if (
        Date.now() -
        (lastPacketAt || streamStartedAt) > 1000
      ) {
        trackingMissing(
          'No tracking data',
          'Check the Ultraleap service and sensor connection.'
        );
      }
    }, 100);
  };

  sendLiveServoCommand = function () {
    if (
      !liveTracking ||
      !liveServoFrame ||
      Date.now() - lastLeapFrameAt > 750
    ) {
      return;
    }

    const key = JSON.stringify([
      liveServoFrame,
      currentWrist
    ]);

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
    queueCommand(liveServoFrame);
  };

  function showTools(name) {
    for (const tab of ['controls', 'recordings']) {
      $(tab + 'Panel').hidden = tab !== name;

      $(tab + 'Tab').classList.toggle(
        'active',
        tab === name
      );
    }
  }

  function badge(id, text, state) {
    $(id).textContent = text;
    $(id).dataset.state = state;
  }

  async function pollConnections() {
    if (pollingStatus) return;

    pollingStatus = true;

    try {
      const response = await fetch('/status', {
        signal: AbortSignal.timeout(2200),
        cache: 'no-store'
      });

      if (!response.ok) {
        throw new Error('Status unavailable');
      }

      const data = await response.json();

      if (
        !data.ok ||
        !data.arduino ||
        !data.leap
      ) {
        throw new Error('Status unavailable');
      }

      const wasReady =
        connectionState?.arduino?.ready;

      connectionState = data;

      const a = data.arduino;
      const l = data.leap;

      badge(
        'serverConnection',
        'Dashboard · online',
        'good'
      );

      badge(
        'arduinoConnection',
        a.preview
          ? 'Arduino · preview only'
          : a.ready
            ? 'Arduino · responding'
            : a.connected
              ? 'Arduino · not responding'
              : 'Arduino · disconnected',
        a.preview
          ? 'waiting'
          : a.ready
            ? 'good'
            : 'bad'
      );

      // This badge reports the data feed.
      // Hand presence is shown beside the digital hand.
      badge(
        'leapConnection',
        l.framesFresh
          ? 'Leap feed · online'
          : l.bridgeRunning
            ? 'Leap feed · waiting for data'
            : 'Leap feed · stopped',
        l.framesFresh ? 'good' : 'waiting'
      );

      const available =
        a.preview ||
        (a.ready && a.enabled?.[5] === true);

      $('wristSlider').disabled =
        $('centerWrist').disabled = !available;

      $('wristSlider').min = a.wristMin;
      $('wristSlider').max = a.wristMax;

      if (!available) {
        setWristValue(90);
      }

      $('wristNote').textContent = available
        ? `${a.wristMin}–${a.wristMax}° · slider switches to manual`
        : a.ready
          ? 'Wrist disabled in Arduino sketch'
          : 'Waiting for Arduino';

      if (!a.ready && !a.preview) {
        queuedCommand = null;
      }

      if (!wasReady && a.ready) {
        liveServoLastCommand = '';
      }

      if (a.error) {
        $('commandFeedback').textContent = a.error;
      }
    } catch {
      connectionState = null;
      queuedCommand = null;

      badge(
        'serverConnection',
        'Dashboard · offline',
        'bad'
      );

      badge(
        'arduinoConnection',
        'Arduino · unknown',
        'waiting'
      );

      badge(
        'leapConnection',
        'Leap feed · unknown',
        'waiting'
      );

      $('wristSlider').disabled =
        $('centerWrist').disabled = true;

      $('wristNote').textContent = 'Waiting for server';
    } finally {
      pollingStatus = false;
    }
  }

  async function reconnectArduino() {
    queuedCommand = null;
    controlSuspension++;
    liveServoLastCommand = '';

    try {
      await api('/arduino/reconnect', {});
      setStatus('Checking Arduino connection.');
    } catch (error) {
      setStatus(error.message);
    }

    pollConnections();
  }

  function setWristValue(value) {
    const a = connectionState?.arduino;

    const enabled =
      a?.preview ||
      (a?.ready && a.enabled?.[5]);

    currentWrist =
      enabled && Number.isFinite(value)
        ? Math.max(
            a.wristMin,
            Math.min(a.wristMax, Math.round(value))
          )
        : 90;

    $('wristSlider').value = currentWrist;
    $('wristValue').textContent = currentWrist + '°';

    handView.setManualWrist?.(currentWrist);
  }

  function wristSliderChange() {
    if ($('wristSlider').disabled) return;

    const value = Number($('wristSlider').value);

    manualMode();
    setWristValue(value);

    captureFrame(currentHand);
    queueCommand(currentHand);
  }

  function centerWrist() {
    $('wristSlider').value = 90;
    wristSliderChange();
  }

  Object.assign(window, {
    showTools,
    reconnectArduino,
    wristSliderChange,
    centerWrist
  });

  pollConnections();

  const statusPoll =
    setInterval(pollConnections, 1000);

  window.addEventListener('beforeunload', () => {
    clearInterval(statusPoll);
    clearTimeout(noticeTimer);
  });
})();