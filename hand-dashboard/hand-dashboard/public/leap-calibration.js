(() => {
  'use strict';

  if (window.LeapFingerCalibration) return;

  const m = window.CalibrationMath;

  if (!m) {
    throw new Error('Load calibration-math.js first.');
  }

  const names = m.names;

  const filters = Object.fromEntries(
    names.map(n => [n, m.createFilter()])
  );

  const resetFilters = () => {
    Object.values(filters).forEach(f => f.reset());
  };

  let active = null;
  let loaded = false;

  let storageError = '';
  let inputError = '';

  let draft = {};
  let failures = {};

  let run = null;
  let busy = false;
  let attempted = false;

  let source = null;
  let ticker = null;

  let lastPacketAt = 0;
  let lastVisibleAt = 0;
  let lastStamp = null;

  let feedError = false;

  let sensorKey = '';
  let sensorSince = 0;

  let sensor =
    'Show your right hand above Leap Motion.';

  // Measure each finger independently.
  function getBends(frame) {
    const result = {};

    if (
      frame?.tracked !== true ||
      frame.hand !== 'right'
    ) {
      return result;
    }

    for (const name of names) {
      const raw =
        frame.calibrationModel === m.model
          ? frame.bend?.[name]
          : null;

      if (
        Number.isFinite(raw) &&
        raw >= 0 &&
        raw <= 540
      ) {
        result[name] = raw;
        continue;
      }

      const points = frame.fingers?.find(
        f => f?.name === name
      )?.points;

      if (
        !Array.isArray(points) ||
        points.length !== 5 ||
        !points.every(p =>
          Array.isArray(p) &&
          p.length === 3 &&
          p.every(Number.isFinite)
        )
      ) {
        continue;
      }

      const vectors = points.slice(1).map(
        (p, i) => p.map(
          (v, j) => v - points[i][j]
        )
      );

      let bend = 0;
      let valid = true;

     
      for (
        let j = name === 'thumb' ? 1 : 0;
        j < 3;
        j++
      ) {
        const a = vectors[j];
        const b = vectors[j + 1];

        const length =
          Math.hypot(...a) * Math.hypot(...b);

        if (length < 0.0001) {
          valid = false;
          break;
        }

        const dot = a.reduce(
          (sum, v, i) => sum + v * b[i],
          0
        ) / length;

        bend += Math.acos(
          Math.max(-1, Math.min(1, dot))
        ) * 180 / Math.PI;
      }

      if (valid && Number.isFinite(bend)) {
        result[name] = bend;
      }
    }

    return result;
  }

  window.LeapFingerCalibration = {
    // HAND_EXPERIMENTS_INTEGRATION
    getState() {
      return { ready: loaded && !storageError, busy: busy || !!run,
        profile: active ? JSON.parse(JSON.stringify(active)) : null, error: storageError };
    },
    apply(curl, frame) {
      inputError = '';

      if (!loaded || storageError) return null;

      const bend = active ? getBends(frame) : {};

      const result = {};
      const held = [];

      const now = Date.now();

      for (const name of names) {
        const value = active
          ? bend[name]
          : curl?.[name];

        if (!Number.isFinite(value)) {
          result[name] = null;
          held.push(name);
          continue;
        }

        if (!active) {
          result[name] = Math.max(
            0,
            Math.min(100, Math.round(value))
          );

          continue;
        }

        const mapped = m.mapFinger(
          value,
          active.fingers[name]
        );

        // Each finger has independent filter timing.
        const input = Object.fromEntries(
          names.map(n => [n, mapped])
        );

        result[name] =
          filters[name].step(input, now)[name];
      }

      if (held.length) {
        inputError =
          'Missing measurements: ' +
          held.join(', ') +
          '. Those targets are held.';
      }

      return names.some(n =>
        Number.isFinite(result[n])
      )
        ? result
        : null;
    },

    status: () =>
      storageError ||
      inputError ||
      (
        !loaded
          ? 'Loading saved profiles…'
          : 'Calibration ready.'
      ),

    reset: resetFilters
  };

  const button = document.createElement('button');

  button.type = 'button';
  button.textContent = 'Calibration';

  (
    document.querySelector('.sidebar-tabs') ||
    document.body
  ).append(button);

  const panel = document.createElement('dialog');

  panel.style.cssText = `
    width:min(500px,94vw);
    max-height:85vh;
    overflow:auto;
    background:#132331;
    color:#edf7ff;
    border:1px solid #527184;
    border-radius:16px;
    padding:22px;
    font:14px system-ui;
  `;

  panel.innerHTML = `
    <h2 style="margin-top:0">Hand calibration</h2>

    <p id="lc-active"></p>

    <div style="display:flex;gap:8px">
      <select
        id="lc-profiles"
        style="flex:1;min-width:0"
      ></select>

      <button id="lc-load">Load</button>
    </div>

    <p id="lc-sensor" role="status"></p>

    <button
      id="lc-start"
      style="width:100%;padding:12px;font-size:16px"
    >Start calibration</button>

    <p
      id="lc-guide"
      aria-live="polite"
      style="font-size:20px;font-weight:bold"
    >One click. Follow the countdowns.</p>

    <p id="lc-progress"></p>

    <div id="lc-results" hidden>
      ${names.map(n => `
        <div style="
          display:flex;
          gap:8px;
          align-items:center;
          margin:6px 0;
        ">
          <strong style="width:60px">${n}</strong>

          <span
            id="lc-result-${n}"
            style="flex:1"
          ></span>

          <button
            id="lc-retry-${n}"
            hidden
          >Retry</button>
        </div>
      `).join('')}
    </div>

    <p>
      <input
        id="lc-name"
        placeholder="Profile name, e.g. Maria"
        maxlength="80"
        style="width:100%;box-sizing:border-box"
      >
    </p>

    <div style="display:flex;gap:8px">
      <button id="lc-save">Save and use</button>
      <button id="lc-cancel" hidden>Cancel capture</button>
      <button id="lc-close">Close</button>
    </div>

    <p id="lc-message" role="status"></p>

    <button id="lc-reconnect" hidden>
      Retry profile storage
    </button>

    <details>
      <summary>Manage profiles</summary>

      <p>Rename uses the name entered above.</p>

      <button id="lc-rename">Rename</button>
      <button id="lc-delete">Delete</button>
      <button id="lc-export">Export</button>
      <button id="lc-import">Import</button>

      <button id="lc-original">
        Use original tracking
      </button>

      <input
        id="lc-file"
        type="file"
        accept=".json,application/json"
        hidden
      >
    </details>
  `;

  document.body.append(panel);

  const el = id =>
    panel.querySelector('#lc-' + id);

  const message = text => {
    el('message').textContent = text;
  };

  const copy = x =>
    JSON.parse(JSON.stringify(x));

  async function request(
    url = '',
    body,
    method = 'GET'
  ) {
    const response = await fetch('/calibrations' + url, {
      method,
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),

      headers: body === undefined
        ? {}
        : { 'Content-Type': 'application/json' },

      body: body === undefined
        ? undefined
        : JSON.stringify(body)
    });

    const data = await response.json();

    if (!response.ok || !data.ok) {
      throw new Error(
        data.error || 'Profile request failed.'
      );
    }

    return data;
  }

  function render() {
    el('active').textContent =
      storageError ||
      (
        !loaded
          ? 'Loading saved profiles…'
          : active
            ? 'Active profile: ' + active.name
            : 'No saved profile active.'
      );

    el('sensor').textContent = sensor;
    el('reconnect').hidden = !storageError;

    for (const id of [
      'profiles',
      'load',
      'name',
      'save',
      'start',
      'rename',
      'delete',
      'export',
      'import',
      'original',
      'reconnect'
    ]) {
      el(id).disabled = busy || !!run;
    }

    for (const id of [
      'load',
      'rename',
      'delete',
      'export'
    ]) {
      el(id).disabled ||= !el('profiles').value;
    }

    el('start').disabled ||=
      !loaded || !!storageError;

    el('save').disabled ||=
      !loaded ||
      !!storageError ||
      !names.every(n => m.validFinger(draft[n], n));

    el('cancel').hidden = !run;
    el('results').hidden = !attempted;

    for (const n of names) {
      const capturing =
        run?.groups[run.group].includes(n);

      el('result-' + n).textContent = capturing
        ? 'Capturing…'
        : failures[n] ||
          (
            m.validFinger(draft[n], n)
              ? 'Ready'
              : 'Not captured'
          );

      el('retry-' + n).hidden =
        !attempted || m.validFinger(draft[n], n);

      el('retry-' + n).disabled =
        busy || !!run || !loaded || !!storageError;
    }
  }

  function useDraft() {
    draft = active ? copy(active.fingers) : {};
    failures = {};
    attempted = false;

    el('name').value = active
      ? active.name + ' copy'
      : '';
  }

  async function refresh(selected) {
    const data = await request();

    if (data.active && !m.validate(data.active)) {
      throw new Error(
        'Saved profile format is incompatible.'
      );
    }

    active = data.active;

    loaded = true;
    storageError = '';
    inputError = '';

    resetFilters();

    el('profiles').replaceChildren();

    const placeholder =
      document.createElement('option');

    placeholder.value = '';
    placeholder.textContent =
      'Choose a saved profile';

    el('profiles').append(placeholder);

    for (const p of data.profiles) {
      const option =
        document.createElement('option');

      option.value = p.id;
      option.textContent = p.name;

      el('profiles').append(option);
    }

    el('profiles').value =
      selected || active?.id || '';

    render();
  }

  async function operation(task) {
    if (busy || run) return;

    busy = true;
    render();

    try {
      await task();
    } catch (error) {
      message(error.message);
    } finally {
      busy = false;
      render();
    }
  }

  const poses = [
    'OPEN',
    'HALF BENT',
    'CLOSED',
    'OPEN again',
    'CLOSED again'
  ];

  function prepare() {
    run.phase = 'prepare';
    run.until = Date.now() + 5000;

    run.samples = Object.fromEntries(
      run.groups[run.group].map(n => [n, []])
    );

    run.stats = {};
    run.sampleTimes = {};

    render();
  }

  function cancel(text) {
    run = null;

    if (text) {
      el('guide').textContent = text;
    }

    render();
  }

  function start(single) {
    if (
      busy ||
      run ||
      !loaded ||
      storageError
    ) {
      return;
    }

    manualMode();
    attempted = true;

    const groups = single
      ? [[single]]
      : [names.slice(1), ['thumb']];

    for (const n of groups.flat()) {
      delete draft[n];
      delete failures[n];
    }

    run = {
      groups,
      group: 0,
      pose: 0,
      captures: []
    };

    message(
      'Saved settings stay unchanged until ' +
      'you click Save and use.'
    );

    prepare();
    tick();
  }

  function accept(stats) {
    run.captures.push(stats);
    run.pose++;

    if (run.pose < poses.length) {
      prepare();
      return;
    }

    for (const n of run.groups[run.group]) {
      try {
        draft[n] = m.fit(
          run.captures.map(s => s[n]),
          n
        );
      } catch {
        failures[n] =
          'Positions inconsistent. Retry this finger.';
      }
    }

    run.group++;

    if (run.group < run.groups.length) {
      run.pose = 0;
      run.captures = [];

      prepare();
    } else {
      cancel('Capture complete.');

      message(
        names.every(n => m.validFinger(draft[n], n))
          ? 'Enter a profile name, then click Save and use.'
          : 'Click Retry beside any finger that needs another capture.'
      );
    }
  }

  function updateSensor(now) {
    let next;

    if (feedError) {
      next =
        'Tracking connection interrupted. Reconnecting…';
    } else if (
      !lastPacketAt ||
      now - lastPacketAt > 1500
    ) {
      next =
        'Waiting for tracking data. Check the Ultraleap service.';
    } else if (
      !lastVisibleAt ||
      now - lastVisibleAt > 600
    ) {
      next =
        'No right hand detected. Show your RIGHT hand above Leap.';
    } else {
      next =
        'Right hand detected. Follow the pose shown below.';
    }

    if (next !== sensorKey) {
      sensorKey = next;
      sensorSince = now;
    }

    if (now - sensorSince >= 400) {
      sensor = next;
    }

    el('sensor').textContent = sensor;
  }

  function tick() {
    const now = Date.now();

    updateSensor(now);

    if (!run) return;

    const group = run.groups[run.group];

    const label = group.length === 1
      ? group[0].toUpperCase()
      : 'FOUR FINGERS';

    const hint =
      group[0] === 'thumb' && group.length === 1
        ? 'Keep the other fingers open. Fold the thumb towards the palm for CLOSED.'
        : 'Keep the thumb relaxed. Move the four fingers together.';

    if (run.phase === 'prepare') {
      const seconds = Math.max(
        0,
        Math.ceil((run.until - now) / 1000)
      );

      el('guide').textContent =
        `${label}: ${poses[run.pose]} — ${seconds}s`;

      el('progress').textContent = hint;

      if (now >= run.until) {
        run.phase = 'capture';
        run.until = now + 20000;
      }

      return;
    }

    for (const n of group) {
      // A finger already captured for this pose stays captured
      if (run.stats[n]) continue;

      const samples = run.samples[n];

      while (
        samples.length &&
        now - samples[0].time > 2000
      ) {
        samples.shift();
      }

      // Short interruptions retain actual collected samples
      // Long gaps discard the unfinished sample window
      if (
        now - (run.sampleTimes[n] || 0) > 750
      ) {
        samples.length = 0;
      }

      if (
        now - (run.sampleTimes[n] || 0) <= 250
      ) {
        const stats = m.stable(samples, n);

        if (stats) {
          run.stats[n] = stats;
        }
      }
    }

    const remaining = group.filter(
      n => !run.stats[n]
    );

    el('guide').textContent =
      `${label}: hold ${poses[run.pose]}`;

    el('progress').textContent = remaining.length
      ? 'Hold steady. Waiting for: ' +
        remaining.join(', ') + '.'
      : 'Position captured.';

    if (!remaining.length) {
      accept({ ...run.stats });
    } else if (now >= run.until) {
      // Keep successful fingers. Missing captures will make
      // only the affected fingers require a retry
      accept(
        Object.fromEntries(
          group.map(n => [
            n,
            run.stats[n] || null
          ])
        )
      );
    }
  }

  function feed() {
    source = new EventSource('/leap/events');

    source.addEventListener('frame', event => {
      let frame;

      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }

      if (!frame || typeof frame !== 'object') return;

      const now = Date.now();

      lastPacketAt = now;
      feedError = false;

      const age = now - frame.receivedAt;

      if (
        frame.tracked !== true ||
        frame.hand !== 'right' ||
        !Number.isFinite(age) ||
        age < -1000 ||
        age > 750
      ) {
        return;
      }

      lastVisibleAt = now;

      if (frame.receivedAt === lastStamp) return;

      lastStamp = frame.receivedAt;

      const bend = getBends(frame);

      if (run?.phase !== 'capture') return;

      for (const n of run.groups[run.group]) {
        if (
          run.stats[n] ||
          !Number.isFinite(bend[n])
        ) {
          continue;
        }

        const samples = run.samples[n];

        if (
          now - (run.sampleTimes[n] || 0) > 750
        ) {
          samples.length = 0;
        }

        run.sampleTimes[n] = now;

        samples.push({
          value: bend[n],
          time: now
        });

        while (
          samples.length &&
          now - samples[0].time > 2000
        ) {
          samples.shift();
        }
      }
    });

    source.onerror = () => {
      feedError = true;
    };

    ticker = setInterval(tick, 100);
  }

  function stopFeed() {
    cancel();

    source?.close();
    source = null;

    clearInterval(ticker);
    ticker = null;

    lastPacketAt = 0;
    lastVisibleAt = 0;
    lastStamp = null;

    feedError = false;

    sensorKey = '';
    sensorSince = 0;
  }

  button.onclick = () => {
    manualMode();
    stopFeed();

    sensor = 'Show your right hand above Leap.';

    el('guide').textContent =
      'One click. Follow the countdowns.';

    el('progress').textContent = '';

    panel.showModal();

    feed();
    render();
  };

  el('start').onclick = () => start();

  for (const n of names) {
    el('retry-' + n).onclick = () => start(n);
  }

  el('cancel').onclick = () => {
    cancel(
      'Capture cancelled. Saved settings were kept.'
    );
  };

  el('close').onclick = () => panel.close();

  panel.addEventListener('close', stopFeed);
  window.addEventListener('beforeunload', stopFeed);

  el('save').onclick = () => operation(async () => {
    const result = await request(
      '',
      {
        profile: {
          name: el('name').value,
          version: 3,
          model: m.model,
          fingers: draft
        },
        activate: true
      },
      'POST'
    );

    await refresh(result.profile.id);
    useDraft();

    message(
      'Saved. Close this window and select Live tracking.'
    );
  });

  el('load').onclick = () => operation(async () => {
    await request(
      '/active',
      { id: el('profiles').value },
      'POST'
    );

    await refresh();
    useDraft();

    message(
      'Loaded. This profile will be restored next session.'
    );
  });

  el('rename').onclick = () => operation(async () => {
    const id = el('profiles').value;

    await request(
      '/' + encodeURIComponent(id),
      { name: el('name').value },
      'PUT'
    );

    await refresh(id);
    message('Renamed.');
  });

  el('delete').onclick = () => operation(async () => {
    if (!confirm('Delete the selected profile?')) return;

    await request(
      '/' + encodeURIComponent(el('profiles').value),
      undefined,
      'DELETE'
    );

    await refresh();
    message('Deleted.');
  });

  el('original').onclick = () => operation(async () => {
    await request(
      '/active',
      { id: null },
      'POST'
    );

    await refresh();

    message(
      'Original tracking selected. Saved profiles are kept.'
    );
  });

  el('export').onclick = () => operation(async () => {
    const { profile } = await request(
      '/' + encodeURIComponent(el('profiles').value)
    );

    const url = URL.createObjectURL(
      new Blob(
        [JSON.stringify(profile, null, 2)],
        { type: 'application/json' }
      )
    );

    const a = document.createElement('a');

    a.href = url;
    a.download =
      'hand-calibration-' + profile.id + '.json';

    document.body.append(a);
    a.click();
    a.remove();

    setTimeout(
      () => URL.revokeObjectURL(url),
      1000
    );
  });

  el('import').onclick = () => el('file').click();

  el('file').onchange = () => operation(async () => {
    const file = el('file').files[0];

    el('file').value = '';

    if (!file) return;

    if (file.size > 200000) {
      throw new Error('Profile file is too large.');
    }

    const result = await request(
      '',
      {
        profile: JSON.parse(await file.text()),
        activate: false
      },
      'POST'
    );

    await refresh(result.profile.id);

    message('Imported. Select Load to use it.');
  });

  el('reconnect').onclick = () => operation(async () => {
    await refresh();

    if (!names.some(n => draft[n])) {
      useDraft();
    }

    message('Profile storage connected.');
  });

  busy = true;
  render();

  refresh()
    .then(useDraft)
    .catch(error => {
      storageError =
        'Saved profiles unavailable. Check the server.';

      message(error.message);
    })
    .finally(() => {
      busy = false;
      render();
    });
})();
