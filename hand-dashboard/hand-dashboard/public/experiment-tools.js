/* Temporary research tool. Servo values are commands, never measured positions. */
(() => {
  'use strict';
  const POSES = ['open', 'closed', 'point'];
  const JOINTS = ['thumb', 'index', 'middle', 'ring', 'pinky', 'wrist'];
  const LABELS = { open: 'Open hand', closed: 'Closed hand', point: 'Pointing' };
  const CRITERIA = {
    open: 'All five fingers reach the safe open reference pose and hold it for the final 2 seconds.',
    closed: 'All five fingers reach the safe closed reference pose and hold it for the final 2 seconds.',
    point: 'Index extended; middle, ring and pinky bent, held for the final 2 seconds. Thumb is not scored.'
  };
  const MAPPING = { fingerMinDeg: 10, fingerMaxDeg: 170, tolerancePct: 10 };
  const copy = x => JSON.parse(JSON.stringify(x));
  const rated = s => s.attempts.filter(a => ['pass', 'fail'].includes(a.result));
  const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function goal(pose, joint) {
    if (joint === 'wrist' || (pose === 'point' && joint === 'thumb')) return null;
    return pose === 'open' || (pose === 'point' && joint === 'index') ? 0 : 100;
  }
  function angle(value, joint, mapping = MAPPING) {
    if (!Number.isFinite(value)) return null;
    const degrees = joint === 'wrist' ? value : mapping.fingerMinDeg + (mapping.fingerMaxDeg - mapping.fingerMinDeg) * value / 100;
    return Math.round(degrees * 10) / 10;
  }
  function servoEvidence(a, mapping = MAPPING) {
    const end = Math.min(a.durationMs ?? a.observedMs ?? 0, 5000), from = Math.max(0, end - 2000);
    const confirmed = a.commands.filter(c => c.acknowledged && Number.isFinite(c.replyAtMs) && c.replyAtMs <= end)
      .slice().sort((x, y) => x.replyAtMs - y.replyAtMs);
    const joints = JOINTS.map(joint => {
      const commands = confirmed.filter(c => Number.isFinite(c.targets?.[joint]));
      const last = commands.at(-1)?.targets[joint] ?? null;
      const carried = commands.filter(c => c.replyAtMs <= from).at(-1);
      const tail = [...(carried ? [carried.targets[joint]] : []), ...commands.filter(c => c.replyAtMs > from).map(c => c.targets[joint])];
      const expected = goal(a.pose, joint), min = tail.length ? Math.min(...tail) : null, max = tail.length ? Math.max(...tail) : null;
      const covered = end >= 2000 && !!carried;
      return { joint, expectedPct: expected, lastPct: joint === 'wrist' ? null : last,
        lastAngleDeg: angle(last, joint, mapping), tailMin: min, tailMax: max, finalTwoSecondsCovered: covered,
        commandMatch: expected === null ? null : !covered ? 'insufficient' :
          (expected === 0 ? max <= mapping.tolerancePct : min >= 100 - mapping.tolerancePct) ? 'match' : 'outside' };
    });
    const checked = joints.filter(j => j.expectedPct !== null);
    const commandMatch = checked.some(j => j.commandMatch === 'outside') ? 'outside' :
      checked.every(j => j.commandMatch === 'match') ? 'match' : 'insufficient';
    const explanation = commandMatch === 'match'
      ? 'Acknowledged targets stayed within nominal command ranges during the final 2 s.'
      : commandMatch === 'outside' ? 'Targets outside nominal final-2-s ranges: ' + checked.filter(j => j.commandMatch === 'outside').map(j => j.joint).join(', ') + '.'
      : 'Insufficient acknowledged command coverage for the final 2 s.';
    return { joints, commandMatch, explanation, acknowledgements: confirmed.length, commandErrors: a.commands.filter(c => c.error).length };
  }
  function summary(s) {
    return ['all', ...POSES].map(pose => {
      const all = s.attempts.filter(a => pose === 'all' || a.pose === pose), valid = all.filter(a => ['pass', 'fail'].includes(a.result));
      const successes = valid.filter(a => a.result === 'pass').length;
      return { pose, planned: pose === 'all' ? s.order.length : s.repetitions, successes, failures: valid.length - successes,
        rated: valid.length, excluded: all.filter(a => a.result === 'excluded').length, pending: all.filter(a => a.result === null).length,
        successPercent: valid.length ? 100 * successes / valid.length : null, trackingAffected: valid.filter(a => a.trackingLostMs > 0).length };
    });
  }
  function csv(rows) {
    if (!rows.length) return '\uFEFF';
    const keys = Object.keys(rows[0]), cell = v => {
      let text = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    };
    return '\uFEFF' + [keys, ...rows.map(r => keys.map(k => r[k]))].map(r => r.map(cell).join(',')).join('\r\n');
  }
  function trialRows(s) {
    return s.attempts.map((a, i) => {
      const e = servoEvidence(a, s.mapping || MAPPING);
      const r = { session: s.id, condition: s.condition, profile: s.profile?.name || 'None', attempt: i + 1, trial: a.slot + 1,
        movement: LABELS[a.pose], physical_result: a.result === 'pass' ? 'Success' : a.result === 'fail' ? 'Failure' : a.result || 'Pending',
        observer_statement: a.reason, command_check: e.commandMatch, command_explanation: e.explanation,
        tracking_loss_ms: a.trackingLostMs, control_unavailable_ms: a.controlUnavailableMs,
        acknowledgements: e.acknowledgements, command_errors: e.commandErrors, interruption: a.interrupted || '', started_at: a.startedAt,
        command_mapping_deg: `${(s.mapping || MAPPING).fingerMinDeg}-${(s.mapping || MAPPING).fingerMaxDeg}`,
        digital_tolerance_pct: (s.mapping || MAPPING).tolerancePct };
      for (const j of e.joints) {
        if (j.joint !== 'wrist') {
          r[j.joint + '_goal_pct'] = j.expectedPct; r[j.joint + '_last_ack_pct'] = j.lastPct;
          r[j.joint + '_tail_min_pct'] = j.tailMin; r[j.joint + '_tail_max_pct'] = j.tailMax;
        }
        r[j.joint + '_last_ack_command_deg'] = j.lastAngleDeg;
      }
      return r;
    });
  }
  function reportHtml(s) {
    const table = (heads, rows) => '<table><thead><tr>' + heads.map(x => '<th>' + escape(x) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr>' + r.map(v => '<td>' + escape(v) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    const number = x => x === null ? 'N/A' : Number(x).toFixed(1);
    let text = `<h1>Robotic hand — functional test results</h1><p>${escape(s.name)}</p>
      <p>Condition: ${escape(s.condition)}. Profile: ${escape(s.profile?.name || 'None')}. Rated: ${rated(s).length}/${s.order.length}. State: ${escape(s.state)}.</p>
      <p>Protocol: 5 s preparation, 5 s execution. The observer rates achievement of the physical reference pose and a hold during the final 2 s.</p>`;
    text += table(['Movement', 'Success', 'Failure', 'Rated', 'Planned', 'Success (%)', 'Excluded', 'Pending', 'Tracking-loss trials'],
      summary(s).map(r => [LABELS[r.pose] || 'Total', r.successes, r.failures, r.rated, r.planned, number(r.successPercent), r.excluded, r.pending, r.trackingAffected]));
    text += '<h2>Physical success criteria</h2><ul>' + POSES.map(p => '<li>' + escape(LABELS[p] + ': ' + (s.criteria?.[p] || CRITERIA[p])) + '</li>').join('') + '</ul>';
    if (s.toolVersion !== 2) text += '<p>Legacy test: recorded physical ratings are retained; command diagnostics are recalculated using the nominal ranges described below.</p>';
    text += `<p><strong>Servo values are commands, not measured positions.</strong> Finger angles are derived from the configured
      ${(s.mapping || MAPPING).fingerMinDeg}–${(s.mapping || MAPPING).fingerMaxDeg}° mapping. ACK confirms command acceptance.
      The digital check compares acknowledged percentage targets with nominal 0/100 targets (tolerance ${(s.mapping || MAPPING).tolerancePct} percentage points),
      independently of the physical rating. Wrist and the thumb in pointing are not scored by this digital check.
      Tracking-loss durations are software estimates sampled every 100 ms. No physical latency is measured.</p>`;
    for (const [i, a] of s.attempts.entries()) {
      const e = servoEvidence(a, s.mapping || MAPPING);
      text += `<h2>Attempt ${i + 1} — ${escape(LABELS[a.pose])} — ${escape(a.result === 'pass' ? 'Success' : a.result === 'fail' ? 'Failure' : a.result || 'Pending')}</h2>
        <p>Trial ${a.slot + 1}. ${escape(a.reason || '')}</p><p>${escape(e.explanation)} Tracking loss: ${escape(a.trackingLostMs || 0)} ms. Command errors: ${e.commandErrors}.</p>`;
      text += table(['Servo', 'Nominal target (%)', 'Last ACK target (%)', 'Last ACK command (deg)', 'Final-2-s min', 'Final-2-s max', 'Command check'],
        e.joints.map(j => [j.joint, j.expectedPct ?? 'Not scored', j.lastPct ?? 'N/A', number(j.lastAngleDeg), j.tailMin ?? 'N/A', j.tailMax ?? 'N/A', j.commandMatch || 'Not scored']));
    }
    return '<!doctype html><html lang="en"><meta charset="utf-8"><title>Hand test results</title><style>body{font:15px Arial;margin:32px;line-height:1.45}table{border-collapse:collapse;margin:15px 0;width:100%}th,td{border:1px solid #777;padding:6px;text-align:left}th{background:#eee}h2{margin-top:28px}@media print{table{font-size:11px}tr{break-inside:avoid}}</style><body>' + text + '</body></html>';
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { summary, csv, servoEvidence, trialRows, reportHtml };
  if (typeof window === 'undefined' || window.HandExperiments) return;
  const cal = window.LeapFingerCalibration;
  const compatible = typeof cal?.getState === 'function' && typeof startLiveMode === 'function' && typeof manualMode === 'function';
  const style = document.createElement('style');
  style.textContent = `#exp-dialog{width:min(540px,92vw);max-height:88vh;margin:auto 12px auto auto;overflow:auto;background:#132331;color:#edf7ff;border:1px solid #527184;border-radius:14px;padding:20px;font:14px system-ui}#exp-dialog::backdrop{background:#0004}#exp-dialog h2{margin-top:0}#exp-dialog button{padding:9px;margin:4px 4px 4px 0;font-size:13px}#exp-dialog input,#exp-dialog select{padding:7px;background:#0a1925;color:inherit;border:1px solid #527184;border-radius:5px;max-width:100%}#exp-dialog table{width:100%;border-collapse:collapse;font-size:12px}#exp-dialog td,#exp-dialog th{border:1px solid #527184;padding:5px;text-align:left}#exp-dialog [hidden]{display:none!important}#exp-guide{font-size:25px;font-weight:bold;white-space:pre-line;margin:14px 0}#exp-message{color:#ffd69a;white-space:pre-line}#exp-save,#exp-dialog small{font-size:12px;color:#b5c9d7}#exp-dialog summary{cursor:pointer}#exp-pass{background:#164c3f}#exp-fail{background:#62343c}`;
  document.head.append(style);
  const dialog = document.createElement('dialog'); dialog.id = 'exp-dialog';
  dialog.innerHTML = `<h2>Movement tests</h2><p id="exp-condition"></p>
    <section id="exp-setup"><label>Repetitions per movement <input id="exp-repeats" type="number" min="1" max="20" value="10" style="width:65px"></label>
      <p><small>Open → closed → pointing. Rate the physical hand against safe manual reference poses. Pointing: index straight; middle, ring and pinky bent; thumb not scored. Keep your wrist neutral.</small></p></section>
    <p id="exp-message" role="status"></p><p id="exp-save"></p><div id="exp-guide" aria-live="polite">Ready</div><p id="exp-criterion"></p>
    <button id="exp-start">Start test</button><button id="exp-stop" hidden>Pause</button>
    <div id="exp-review" hidden><p>Did the physical hand reach the reference pose and hold it for the final 2 seconds?</p>
      <button id="exp-pass">Success</button><button id="exp-fail">Failure</button><button id="exp-retry" hidden>Retry — external interruption</button>
      <p id="exp-diagnostics"></p><div id="exp-servos"></div><small>Command values support interpretation. They do not measure physical position or assign the rating.</small></div>
    <div id="exp-results"></div><div id="exp-exports" hidden><button id="exp-report">Export report</button><button id="exp-csv">Export CSV</button>
      <details><summary>Full data</summary><button id="exp-trace">Servo trace CSV</button><button id="exp-json">Full JSON</button></details></div>
    <details id="exp-history"><summary>Previous tests</summary><select id="exp-list"></select><button id="exp-load">Open</button><button id="exp-refresh">Refresh</button></details>
    <button id="exp-new" hidden>New test</button><button id="exp-close">Close</button>`;
  document.body.append(dialog);
  const el = id => document.getElementById('exp-' + id);
  let record = null, phase = 'idle', attempt = null, phaseAt = 0, lastTick = 0, previousHealth = null;
  let source = null, raw = null, status = null, statusAt = 0, statusBusy = false, starting = false, pending = 0, mappedAt = 0, mappedMissing = [];
  const msg = text => { el('message').textContent = text; };
  const state = () => cal.getState(), profileKey = c => JSON.stringify(c.profile || null);
  async function request(url = '', body, method = 'GET') {
    const r = await fetch('/experiments' + url, { method, cache: 'no-store', signal: AbortSignal.timeout(6000),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const data = await r.json(); if (!r.ok || !data.ok) throw new Error(data.error || 'Storage unavailable.'); return data;
  }
  async function pollStatus() {
    if (!dialog.open || statusBusy) return; statusBusy = true;
    try { const r = await fetch('/status', { cache: 'no-store', signal: AbortSignal.timeout(1800) });
      const data = await r.json(); if (!r.ok || !data.ok) throw new Error('Status unavailable.'); status = data; statusAt = performance.now();
    } catch { status = null; statusAt = 0; } finally { statusBusy = false; }
  }
  function health() {
    const age = Date.now() - raw?.receivedAt, a = performance.now() - statusAt <= 2200 ? status?.arduino : null;
    return { tracking: raw?.tracked === true && raw.hand === 'right' && Number.isFinite(age) && age >= -1000 && age <= 750,
      controlFresh: lastLeapFrameAt > 0 && Date.now() - lastLeapFrameAt <= 750,
      missing: performance.now() - mappedAt < 750 ? mappedMissing.slice() : JOINTS.slice(0, 5),
      ready: a?.ready === true && a?.preview !== true, statusKnown: !!a, preview: a?.preview === true,
      targets: { ...currentHand, wrist: Number(document.getElementById('wristSlider')?.value || 90) } };
  }
  function dirty() { if (record) { record.dirty++; el('save').textContent = 'Saving changes…'; } }
  async function save() {
    const r = record; if (!r) return; if (r.saving) return r.saving;
    r.saving = (async () => {
      try { while (r.saved < r.dirty) {
        const counter = r.dirty, snapshot = copy(r.session); snapshot.attempts.forEach(a => { delete a.monoStart; });
        const data = await request('/' + snapshot.id, { session: snapshot, expectedRevision: r.revision }, 'PUT'); r.revision = data.revision; r.saved = counter;
      } r.error = ''; if (record === r) el('save').textContent = 'Saved automatically.';
      } catch (error) { r.error = error.message; if (record === r) el('save').textContent = 'NOT saved: ' + error.message + ' Export Full JSON as a backup.';
      } finally { r.saving = null; }
    })(); return r.saving;
  }
  async function list() {
    const data = await request(); el('list').replaceChildren();
    for (const s of data.sessions) { const option = document.createElement('option'); option.value = s.id;
      option.textContent = `${s.name} · ${s.rated} rated · ${s.state}`; el('list').append(option); }
    if (data.unreadable?.length) msg('Some session files could not be read. They have not been removed.');
  }
  function table(root, rows) {
    root.replaceChildren(); const t = document.createElement('table'); rows.forEach(cells => {
      const r = t.insertRow(); cells.forEach(v => { r.insertCell().textContent = String(v ?? '—'); }); }); root.append(t);
  }
  function draw() {
    const s = record?.session, running = ['prepare', 'execute'].includes(phase), count = s ? rated(s).length : 0;
    el('setup').hidden = !!s; el('review').hidden = phase !== 'review'; el('history').hidden = !!s;
    el('start').hidden = !!s && (phase !== 'idle' || count >= s.order.length); el('start').textContent = s ? 'Continue test' : 'Start test';
    el('start').disabled = !!s && s.toolVersion !== 2;
    el('stop').hidden = !running; el('close').disabled = running || phase === 'review'; el('new').hidden = !s || phase !== 'idle';
    el('exports').hidden = !s || running;
    el('results').hidden = running || phase === 'review';
    const c = state(); el('condition').textContent = s ? `${s.condition === 'calibrated' ? 'With calibration: ' + s.profile.name : 'Without personal calibration'} · ${count}/${s.order.length} rated`
      : c.profile ? 'With calibration: ' + c.profile.name : 'Without personal calibration';
    if (!s) { el('guide').textContent = 'Ready'; el('criterion').textContent = ''; el('results').replaceChildren(); return; }
    if (phase === 'idle') el('guide').textContent = count >= s.order.length ? 'Test complete' : 'Test paused';
    el('criterion').textContent = attempt ? CRITERIA[attempt.pose] : '';
    if (phase === 'review') {
      el('guide').textContent = LABELS[attempt.pose] + ' — rate the physical result'; el('pass').disabled = !!attempt.interrupted || pending > 0;
      el('fail').disabled = el('retry').disabled = pending > 0; el('retry').hidden = !attempt.externalRetryAllowed;
      const e = servoEvidence(attempt, s.mapping || MAPPING);
      el('diagnostics').textContent = e.explanation + ` Tracking loss: ${Math.round(attempt.trackingLostMs)} ms.` + (attempt.interrupted ? ' Interrupted: ' + attempt.interrupted : '');
      table(el('servos'), [['Servo', 'Last ACK %', 'Command °', 'Last 2 s range'], ...e.joints.map(j => [j.joint, j.lastPct,
        j.lastAngleDeg === null ? '—' : j.lastAngleDeg.toFixed(1), j.tailMin === null ? 'No data' : `${j.tailMin}–${j.tailMax}${j.joint === 'wrist' ? '°' : '%'}`])]);
    }
    table(el('results'), [['Movement', 'Success', 'Failure', 'Rate'], ...summary(s).map(r => [LABELS[r.pose] || 'Total', `${r.successes}/${r.rated}`, r.failures, r.successPercent === null ? '—' : r.successPercent.toFixed(1) + '%'])]);
    const note = document.createElement('small'), total = summary(s)[0];
    note.textContent = `${total.rated}/${total.planned} rated; ${total.pending} pending; ${total.excluded} excluded. Only rated attempts enter the success percentage.`; el('results').append(note);
  }
  function check() {
    if (!compatible) throw new Error('Calibration getState integration is missing.');
    if (record && record.session.toolVersion !== 2) throw new Error('This is an older test. Export its results and start a new test.');
    const c = state(); if (!c.ready || c.busy) throw new Error(c.error || 'Calibration is not ready.');
    if (record && profileKey(c) !== record.session.profileKey) throw new Error('The calibration profile changed. Select the original session profile or start a new test.');
    const a = status?.arduino;
    if (!a?.ready || a.preview || performance.now() - statusAt > 2200) throw new Error('Connect a responding Arduino and turn preview off.');
    if (!JOINTS.slice(0, 5).every((_, i) => a.enabled?.[i])) throw new Error('Enable all five finger servos.');
    if (!status.leap?.bridgeRunning || !status.leap.framesFresh) throw new Error('Leap Motion data is not available.');
    if (typeof isRecording !== 'undefined' && isRecording) throw new Error('Stop motion recording first.');
    if (document.hidden) throw new Error('Keep this window visible.'); return c;
  }
  async function start() {
    if (starting || phase !== 'idle') return; starting = true;
    try { await pollStatus(); const c = check();
      if (!record) {
        const n = Number(el('repeats').value); if (!Number.isInteger(n) || n < 1 || n > 20) throw new Error('Choose 1–20 repetitions per movement.');
        record = { revision: 0, dirty: 1, saved: 0, saving: null, error: '', session: {
          id: crypto.randomUUID(), version: 1, toolVersion: 2, name: `${c.profile ? 'With calibration' : 'Without calibration'} — ${new Date().toISOString()}`,
          createdAt: new Date().toISOString(), condition: c.profile ? 'calibrated' : 'original', profile: copy(c.profile), profileKey: profileKey(c), mapping: copy(MAPPING),
          endpointEstimates: cal.endpointEstimatesEnabled === true, repetitions: n, criteria: copy(CRITERIA),
          protocol: { preparationMs: 5000, executionMs: 5000, requiredHoldMs: 2000, rating: 'human physical observation', ordering: 'open,closed,point repeated', diagnosticsSampleMs: 100 },
          hardware: copy(status.arduino), order: Array.from({ length: n }, () => POSES).flat(), attempts: [], state: 'paused' } }; await save();
      } beginPreparation();
    } catch (error) { msg(error.message); } finally { starting = false; draw(); }
  }
  function beginPreparation() {
    if (!record || rated(record.session).length >= record.session.order.length) return;
    if (record.session.attempts.length >= 180) { msg('Attempt limit reached. Export this test.'); draw(); return; }
    manualMode(); attempt = null; phase = 'prepare'; phaseAt = performance.now(); record.session.state = 'running';
    msg('Prepare a neutral hand pose. Move to the requested pose only when GO appears.'); dirty(); draw();
  }
  function finish(interruption = '', external = false) {
    if (!['prepare', 'execute'].includes(phase)) return; manualMode();
    if (!attempt) { phase = 'idle'; record.session.state = 'paused'; dirty(); draw(); save(); return; }
    attempt.durationMs = Math.round(performance.now() - attempt.monoStart); attempt.endedAt = new Date().toISOString();
    if (interruption) { attempt.interrupted = interruption; attempt.externalRetryAllowed = external; }
    phase = 'review'; record.session.state = 'paused'; msg(''); dirty(); draw(); save();
  }
  function judge(result) {
    if (phase !== 'review' || !attempt || pending || (result === 'pass' && attempt.interrupted) || (result === 'excluded' && !attempt.externalRetryAllowed)) return;
    attempt.result = result; attempt.ratedAt = new Date().toISOString();
    attempt.reason = result === 'pass' ? 'Observer: physical reference pose achieved and held.' : result === 'fail' ? 'Observer: physical reference pose not achieved or not held.' : 'External interruption: ' + attempt.interrupted;
    attempt.commandEvidence = servoEvidence(attempt, record.session.mapping || MAPPING); phase = 'idle'; attempt = null;
    const s = record.session; s.state = rated(s).length === s.order.length ? 'completed' : 'paused'; if (s.state === 'completed') s.completedAt = new Date().toISOString();
    dirty(); draw(); save(); if (s.state !== 'completed') { try { check(); beginPreparation(); } catch (error) { msg(error.message); } }
  }
  function tick() {
    if (!record || !['prepare', 'execute'].includes(phase)) return;
    const now = performance.now(), elapsed = now - phaseAt;
    if (document.hidden) return finish('Window hidden', true);
    if (phase === 'prepare') {
      const p = record.session.order[rated(record.session).length];
      el('guide').textContent = `${LABELS[p]}\nGet ready: ${Math.max(0, Math.ceil((5000 - elapsed) / 1000))}`; el('criterion').textContent = CRITERIA[p]; if (elapsed < 5000) return;
      try { check(); } catch (error) { finish(); msg(error.message); return; }
      phase = 'execute'; phaseAt = lastTick = now;
      attempt = { id: crypto.randomUUID(), slot: rated(record.session).length, pose: p, startedAt: new Date().toISOString(), monoStart: now, result: null, reason: '',
        observedMs: 0, trackingLostMs: 0, controlUnavailableMs: 0, statusUnknownMs: 0, arduinoUnavailableMs: 0, samples: [], commands: [], events: [] };
      record.session.attempts.push(attempt); try { startLiveMode(); } catch (error) { return finish(error.message); }
      previousHealth = health(); attempt.samples.push({ atMs: 0, ...previousHealth }); dirty(); save(); return;
    }
    if (now - lastTick > 750) return finish('Timing gap exceeded 750 ms', true);
    if (profileKey(state()) !== record.session.profileKey) return finish('Calibration profile changed');
    if (!liveTracking) return finish('Live control stopped');
    const h = health(), dt = Math.max(0, Math.min(now, phaseAt + 5000) - lastTick); attempt.observedMs += dt;
    if (!previousHealth.tracking) attempt.trackingLostMs += dt; if (!previousHealth.controlFresh) attempt.controlUnavailableMs += dt;
    if (!previousHealth.statusKnown) attempt.statusUnknownMs += dt; else if (!previousHealth.ready) attempt.arduinoUnavailableMs += dt;
    previousHealth = h; lastTick = now; attempt.samples.push({ atMs: Math.round(elapsed), ...h }); dirty();
    el('guide').textContent = `${LABELS[attempt.pose]}\nGO — ${Math.max(0, Math.ceil((5000 - elapsed) / 1000))} s`;
    if (h.preview) return finish('Preview mode was enabled'); if (elapsed >= 5000) finish();
  }
  if (compatible) {
    const originalApply = cal.apply;
    cal.apply = function (...args) { const result = originalApply.apply(this, args);
      if (phase === 'execute') { mappedAt = performance.now(); mappedMissing = JOINTS.slice(0, 5).filter(n => !Number.isFinite(result?.[n])); } return result; };
    const originalApi = api;
    api = async function (url, body, ...args) {
      const a = phase === 'execute' && url === '/hand' ? attempt : null;
      const c = a && a.commands.length < 240 ? { atMs: Math.round(performance.now() - a.monoStart), targets: copy(body), acknowledged: false } : null;
      if (c) { a.commands.push(c); pending++; dirty(); }
      try { const result = await originalApi(url, body, ...args);
        if (c) { c.acknowledged = result.acknowledged === true; c.preview = result.preview === true; c.replyAtMs = Math.round(performance.now() - a.monoStart); } return result;
      } catch (error) { if (c) c.error = error.message; throw error;
      } finally { if (c) { pending--; dirty(); if (phase === 'review') draw(); } }
    };
  }
  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type })), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  function exportFile(kind) {
    if (!record) return; const s = copy(record.session), prefix = 'hand-test-' + s.id; s.attempts.forEach(a => { delete a.monoStart; });
    if (kind === 'report') return download(prefix + '-report.html', reportHtml(s), 'text/html;charset=utf-8');
    if (kind === 'json') { record.exported = record.dirty; return download(prefix + '.json', JSON.stringify({ session: s, summary: summary(s) }, null, 2), 'application/json'); }
    if (kind === 'trace') {
      const rows = s.attempts.flatMap((a, i) => a.commands.flatMap(c => JOINTS.map(j => ({ session: s.id, condition: s.condition, attempt: i + 1, trial: a.slot + 1,
        movement: LABELS[a.pose], physical_result: a.result || 'pending', request_ms: c.atMs, reply_ms: c.replyAtMs, servo: j,
        command_pct: j === 'wrist' ? null : c.targets[j], command_angle_deg: angle(c.targets[j], j, s.mapping || MAPPING),
        acknowledged: c.acknowledged, preview: c.preview || false, error: c.error || '' }))));
      return download(prefix + '-servo-trace.csv', csv(rows), 'text/csv;charset=utf-8');
    }
    download(prefix + '-trials.csv', csv(trialRows(s)), 'text/csv;charset=utf-8');
  }
  async function load() {
    if (record || !el('list').value) return; const data = await request('/' + el('list').value);
    record = { session: data.session, revision: data.revision, dirty: 0, saved: 0, error: '', saving: null };
    attempt = record.session.toolVersion === 2 ? record.session.attempts.find(a => a.result === null) || null : null; manualMode();
    if (attempt) { if (!attempt.endedAt) { attempt.interrupted ||= 'Application closed during execution'; attempt.externalRetryAllowed = true; }
      attempt.monoStart = performance.now() - (attempt.durationMs || 0); phase = 'review'; record.session.state = 'paused'; dirty();
    } else phase = 'idle'; msg(record.session.toolVersion === 2 ? 'Loaded saved test.' : 'Older test opened for viewing/export only. Start a new test to use the simplified protocol.'); draw();
  }
  async function open() {
    if (!compatible) { alert('Calibration getState integration is missing.'); return; }
    if (document.querySelector('dialog[open]')) return; manualMode(); dialog.showModal(); raw = null;
    source = new EventSource('/leap/events'); source.addEventListener('frame', e => { try { raw = JSON.parse(e.data); } catch { raw = null; } });
    source.onerror = () => { raw = null; }; draw(); try { await list(); await pollStatus(); } catch (error) { msg(error.message); }
  }
  const safe = fn => async () => { try { await fn(); } catch (error) { msg(error.message); } };
  el('start').onclick = safe(start); el('stop').onclick = () => finish('Paused by operator', true);
  el('pass').onclick = () => judge('pass'); el('fail').onclick = () => judge('fail'); el('retry').onclick = () => judge('excluded');
  el('load').onclick = safe(load); el('refresh').onclick = safe(list); ['report', 'csv', 'trace', 'json'].forEach(k => { el(k).onclick = () => exportFile(k); });
  el('new').onclick = safe(async () => {
    if (phase !== 'idle') return; await save(); if (record.saved !== record.dirty && record.exported !== record.dirty) throw new Error('Export Full JSON before leaving unsaved results.');
    record = null; attempt = null; msg(''); draw(); await list();
  });
  el('close').onclick = safe(async () => {
    if (phase !== 'idle') return; await save(); if (record && record.saved !== record.dirty && record.exported !== record.dirty) throw new Error('Export Full JSON before closing unsaved results.'); dialog.close();
  });
  dialog.addEventListener('cancel', e => { e.preventDefault(); el('close').click(); }); dialog.addEventListener('close', () => { manualMode(); source?.close(); source = null; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) finish('Window hidden', true); });
  window.addEventListener('beforeunload', e => { if (record && (record.saved !== record.dirty || phase !== 'idle')) { e.preventDefault(); e.returnValue = ''; } });
  setInterval(tick, 100); setInterval(pollStatus, 500); setInterval(() => { if (record && record.saved < record.dirty && !record.saving) save(); }, 1500);
  window.HandExperiments = { open: safe(open), summary };
})();
