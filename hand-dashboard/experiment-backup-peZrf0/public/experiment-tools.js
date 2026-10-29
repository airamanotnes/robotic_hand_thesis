/* Load LAST, after finger-estimates.js. No automatic physical pass/fail. */
(() => {
  'use strict';
  const POSES = ['open', 'closed', 'point'];
  const LABELS = { open: 'Ανοικτό χέρι', closed: 'Κλειστό χέρι', point: 'Δείξη' };
  const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
  const clone = x => JSON.parse(JSON.stringify(x));
  const rated = s => s.attempts.filter(a => ['pass', 'fail'].includes(a.result));
  function summary(s) {
    return ['all', ...POSES].map(pose => {
      const all = s.attempts.filter(a => pose === 'all' || a.pose === pose);
      const valid = all.filter(a => ['pass', 'fail'].includes(a.result));
      const successes = valid.filter(a => a.result === 'pass').length;
      const observedMs = valid.reduce((n, a) => n + (a.observedMs || 0), 0);
      const trackingLostMs = valid.reduce((n, a) => n + (a.trackingLostMs || 0), 0);
      return { pose, planned: pose === 'all' ? s.order.length : s.repetitions,
        successes, failures: valid.length - successes, rated: valid.length,
        excluded: all.filter(a => a.result === 'excluded').length,
        pending: all.filter(a => a.result === null).length,
        successPercent: valid.length ? 100 * successes / valid.length : null,
        trackingAffected: valid.filter(a => (a.trackingLostMs || 0) > 0).length,
        observedMs, trackingLostMs,
        trackingLostPercent: observedMs ? 100 * trackingLostMs / observedMs : null };
    });
  }
  function csv(rows) {
    if (!rows.length) return '\uFEFF';
    const keys = Object.keys(rows[0]);
    const cell = v => {
      let text = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    };
    return '\uFEFF' + [keys, ...rows.map(r => keys.map(k => r[k]))]
      .map(row => row.map(cell).join(',')).join('\r\n');
  }
  // Export pure calculations for automated checks; no browser work in Node.
  if (typeof module !== 'undefined' && module.exports) module.exports = { summary, csv };
  if (typeof window === 'undefined' || window.HandExperiments) return;

  const cal = window.LeapFingerCalibration;
  const compatible = typeof cal?.getState === 'function' &&
    typeof startLiveMode === 'function' && typeof manualMode === 'function';
  const style = document.createElement('style');
  style.textContent = `
    #exp-dialog{width:min(540px,92vw);max-height:88vh;margin:auto 12px auto auto;
      overflow:auto;background:#132331;color:#edf7ff;border:1px solid #527184;
      border-radius:14px;padding:20px;font:14px system-ui}
    #exp-dialog::backdrop{background:#0004}
    #exp-dialog h2{margin-top:0} #exp-dialog label{display:block;margin:10px 0}
    #exp-dialog input,#exp-dialog select,#exp-dialog textarea{box-sizing:border-box;
      width:100%;padding:8px;background:#0a1925;color:inherit;border:1px solid #527184;border-radius:5px}
    #exp-dialog button{padding:9px;margin:4px 4px 4px 0;font-size:13px}
    #exp-dialog table{width:100%;border-collapse:collapse;font-size:12px}
    #exp-dialog td,#exp-dialog th{border:1px solid #527184;padding:6px;text-align:left}
    #exp-dialog [hidden]{display:none!important}
    #exp-guide{font-size:24px;font-weight:bold;white-space:pre-line;margin:16px 0}
    #exp-message{color:#ffd69a;white-space:pre-line} #exp-save{font-size:12px;color:#b3d9d0}
    #exp-dialog small{color:#b5c9d7} #exp-dialog summary{cursor:pointer}
  `;
  document.head.append(style);
  const dialog = document.createElement('dialog');
  dialog.id = 'exp-dialog';
  dialog.innerHTML = `
    <h2>Λειτουργικές δοκιμές</h2>
    <small>Η βαθμολογία αφορά την παρατηρούμενη φυσική στάση, όχι ακρίβεια γωνίας ή καθυστέρηση.</small>
    <p id="exp-message" role="status"></p><p id="exp-save"></p>
    <section id="exp-setup">
      <label>Όνομα συνεδρίας<input id="exp-name" maxlength="100" placeholder="Maria - πριν τη βαθμονόμηση"></label>
      <label>Χρήστης / κωδικός<input id="exp-user" maxlength="80" value="P01"></label>
      <label>Επαναλήψεις ανά στάση<input id="exp-repeats" type="number" min="1" max="20" value="10"></label>
      <p id="exp-condition"></p>
      <label>Συνθήκες / θέσεις αισθητήρα και κάμερας / αρχείο βίντεο<textarea id="exp-notes" maxlength="2000" rows="2"></textarea></label>
      <details><summary>Κριτήρια φυσικής επιτυχίας — όρισέ τα πριν ξεκινήσεις</summary>
        <p>Δημιούργησε με χειροκίνητο έλεγχο τρεις ασφαλείς στάσεις αναφοράς και φωτογράφισέ τες.
        Περιέγραψε και τη θέση του αντίχειρα στη δείξη. Ίδια κριτήρια σε όλες τις συνεδρίες.</p>
        ${POSES.map(p => `<label>${LABELS[p]}<textarea id="exp-criterion-${p}" maxlength="1000" rows="2"></textarea></label>`).join('')}
      </details>
      <p>Σταθερή σειρά: άνοιγμα → κλείσιμο → δείξη, επαναλαμβανόμενη.
      Προετοιμασία 5 s, εκτέλεση 5 s, διατήρηση στάσης στα τελευταία 2 s.</p>
      <label><input id="exp-reference" type="checkbox" style="width:auto"> Έχω ορίσει τις στάσεις αναφοράς και έχω ελέγξει ασφαλή κίνηση.</label>
      <button id="exp-start">Νέα συνεδρία</button>
      <button id="exp-refresh">Ανανέωση λίστας</button>
      <label>Αποθηκευμένες συνεδρίες<select id="exp-list"></select></label>
      <button id="exp-load">Άνοιγμα συνεδρίας</button>
    </section>
    <section id="exp-run" hidden>
      <p id="exp-meta"></p><div id="exp-guide" aria-live="polite"></div>
      <p id="exp-criterion"></p><p id="exp-diagnostics"></p>
      <div id="exp-review" hidden>
        <p>Πέτυχε τη φυσική στάση μέσα στα 5 s και τη διατήρησε στα τελευταία 2 s;
        Έλεγξε το βίντεο αν δεν είσαι βέβαιη.</p>
        <label>Αιτία / σημείωση<input id="exp-reason" maxlength="500" placeholder="Υποχρεωτικό για αποτυχία ή εξωτερική διακοπή"></label>
        <button id="exp-pass">Επιτυχία</button><button id="exp-fail">Αποτυχία</button>
        <button id="exp-exclude">Εξωτερικό συμβάν — επανάληψη</button>
        <small>Απώλεια παρακολούθησης ή σφάλμα του συστήματος δεν είναι λόγος εξαίρεσης.</small>
      </div>
      <button id="exp-next">Επόμενη δοκιμή</button>
      <button id="exp-pause" hidden>Παύση προσπάθειας</button>
      <div id="exp-results"></div>
      <button id="exp-save-now">Αποθήκευση</button>
      <button id="exp-json">Εξαγωγή JSON</button><button id="exp-csv">CSV προσπαθειών</button>
      <button id="exp-summary">CSV σύνοψης</button>
      <button id="exp-back">Επιστροφή στη λίστα</button>
    </section>
    <button id="exp-close">Κλείσιμο</button>`;
  document.body.append(dialog);
  const el = id => document.getElementById('exp-' + id);
  const defaults = {
    open: 'Και τα πέντε δάκτυλα στην ανοικτή στάση της φωτογραφίας αναφοράς.',
    closed: 'Και τα πέντε δάκτυλα στην κλειστή στάση της φωτογραφίας αναφοράς.',
    point: 'Δείκτης ανοικτός, μέσος/παράμεσος/μικρός κλειστοί και αντίχειρας όπως στη φωτογραφία αναφοράς.'
  };
  POSES.forEach(p => { el('criterion-' + p).value = defaults[p]; });
  let record = null, phase = 'idle', attempt = null, phaseAt = 0, lastTick = 0;
  let source = null, raw = null, status = null, statusAt = 0, statusBusy = false;
  let previousHealth = null, mappedAt = 0, mappedMissing = [];
  let starting = false, commandPending = 0;
  const msg = text => { el('message').textContent = text; };
  const calibrationState = () => cal.getState();
  function profileKey(state) { return JSON.stringify(state.profile || null); }
  async function request(url, body, method = 'GET') {
    const r = await fetch('/experiments' + url, { method, cache: 'no-store',
      signal: AbortSignal.timeout(6000), headers: body ? { 'Content-Type': 'application/json' } : {},
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await r.json();
    if (!r.ok || !data.ok) throw new Error(data.error || 'Experiment storage unavailable.');
    return data;
  }
  async function pollStatus() {
    if (!dialog.open || statusBusy) return;
    statusBusy = true;
    try {
      const r = await fetch('/status', { cache: 'no-store', signal: AbortSignal.timeout(1800) });
      const data = await r.json();
      if (!r.ok || !data.ok) throw new Error('Status unavailable');
      status = data; statusAt = performance.now();
    } catch { status = null; statusAt = 0; }
    finally { statusBusy = false; }
  }
  function health() {
    const now = Date.now(), age = now - raw?.receivedAt;
    const tracking = raw?.tracked === true && raw.hand === 'right' &&
      Number.isFinite(age) && age >= -1000 && age <= 750;
    const a = performance.now() - statusAt <= 2200 ? status?.arduino : null;
    return { tracking, controlFresh: lastLeapFrameAt > 0 && now - lastLeapFrameAt <= 750,
      missing: performance.now() - mappedAt < 750 ? mappedMissing.slice() : FINGERS.slice(),
      ready: a?.ready === true && a?.preview !== true,
      statusKnown: !!a, preview: a?.preview === true, serialError: a?.error || '',
      targets: { ...currentHand, wrist: Number(elWrist()) } };
  }
  function elWrist() { return document.getElementById('wristSlider')?.value || 90; }
  function note(kind, detail) {
    if (!attempt || attempt.events.length >= 240) return;
    attempt.events.push({ atMs: Math.round(performance.now() - attempt.monoStart), kind, detail });
    dirty();
  }
  function dirty() {
    if (!record) return;
    record.dirty++;
    el('save').textContent = 'Υπάρχουν αλλαγές προς αποθήκευση.';
  }
  async function save() {
    const r = record;
    if (!r) return;
    if (r.saving) return r.saving;
    r.saving = (async () => {
      try {
        while (r.saved < r.dirty) {
          const count = r.dirty;
          const snapshot = clone(r.session);
          snapshot.attempts.forEach(a => { delete a.monoStart; });
          const data = await request('/' + snapshot.id, { session: snapshot,
            expectedRevision: r.revision }, 'PUT');
          r.revision = data.revision; r.saved = count;
        }
        r.error = '';
        if (record === r) el('save').textContent = 'Αποθηκεύτηκε στον υπολογιστή.';
      } catch (error) {
        r.error = error.message;
        if (record === r) el('save').textContent = 'ΔΕΝ αποθηκεύτηκε: ' + error.message + ' — κράτησε εξαγωγή JSON.';
      } finally { r.saving = null; }
    })();
    return r.saving;
  }
  async function list() {
    const data = await request('');
    el('list').replaceChildren();
    for (const s of data.sessions) {
      const option = document.createElement('option'); option.value = s.id;
      option.textContent = `${s.name} · ${s.condition} · ${s.rated} βαθμολογημένες · ${s.state}`;
      el('list').append(option);
    }
    if (data.unreadable?.length) msg('Υπάρχουν μη αναγνώσιμα αρχεία συνεδριών. Δεν διαγράφηκαν.');
  }
  function drawResults() {
    const s = record.session;
    const root = el('results'); root.replaceChildren();
    const table = document.createElement('table');
    for (const cells of [['Στάση', 'Επιτυχίες', 'Αποτυχίες', '%', 'Εκκρεμείς / εξαιρέσεις'],
      ...summary(s).map(x => [LABELS[x.pose] || 'Σύνολο', `${x.successes}/${x.rated}`,
        x.failures, x.successPercent === null ? '—' : x.successPercent.toFixed(1), `${x.pending} / ${x.excluded}`])]) {
      const row = table.insertRow(); cells.forEach(value => { row.insertCell().textContent = String(value); });
    }
    root.append(table);
    const p = document.createElement('p');
    p.textContent = `Βαθμολογημένες ${rated(s).length}/${s.order.length}. Τα ποσοστά αφορούν μόνο βαθμολογημένες προσπάθειες.`;
    root.append(p);
  }
  function draw() {
    if (!record) return;
    const s = record.session, index = rated(s).length;
    el('setup').hidden = true; el('run').hidden = false;
    el('meta').textContent = `${s.name} · ${s.condition} · ${s.profile?.name || 'χωρίς προσωπικό προφίλ'} · ${index}/${s.order.length}`;
    el('review').hidden = phase !== 'review';
    el('next').hidden = phase !== 'idle' || index >= s.order.length;
    el('pause').hidden = !['prepare', 'execute'].includes(phase);
    el('back').disabled = ['prepare', 'execute', 'review'].includes(phase);
    el('close').disabled = ['prepare', 'execute', 'review'].includes(phase);
    el('pass').disabled = !!attempt?.interrupted || commandPending > 0;
    el('fail').disabled = el('exclude').disabled = commandPending > 0;
    const pose = attempt?.pose || s.order[index];
    el('criterion').textContent = pose ? s.criteria[pose] : '';
    if (phase === 'idle') el('guide').textContent = index >= s.order.length
      ? 'Η συνεδρία ολοκληρώθηκε.' : `Επόμενη: ${LABELS[pose]}\nΠάτησε «Επόμενη δοκιμή».`;
    if (phase === 'review') {
      el('guide').textContent = `${LABELS[attempt.pose]} — αξιολόγηση`;
      el('diagnostics').textContent = `Διάρκεια ${Number.isFinite(attempt.durationMs) ? (attempt.durationMs / 1000).toFixed(2) + ' s' : 'άγνωστη (διακοπή εφαρμογής)'} · ` +
        `απώλεια παρακολούθησης ${(attempt.trackingLostMs / 1000).toFixed(2)} s · ` +
        `${attempt.commands.filter(c => c.acknowledged).length} ACK (αποδοχή εντολών) · ` +
        (attempt.interrupted ? 'Η προσπάθεια διακόπηκε: επίλεξε αποτυχία ή εξωτερικό συμβάν με αιτία.' : 'Η φυσική επιτυχία κρίνεται από εσένα.');
    }
    drawResults();
  }
  function assertEnvironment() {
    if (!compatible) throw new Error('Λείπει η προσθήκη getState στο leap-calibration.js ή ο χειρισμός του dashboard.');
    const c = calibrationState();
    if (!c.ready || c.busy) throw new Error(c.error || 'Η βαθμονόμηση δεν είναι έτοιμη.');
    if (record && profileKey(c) !== record.session.profileKey) throw new Error('Το ενεργό προφίλ άλλαξε. Επίλεξε ξανά το προφίλ της συνεδρίας από το Calibration.');
    const a = status?.arduino;
    if (!a?.ready || a.preview || performance.now() - statusAt > 2200) throw new Error('Απαιτείται Arduino που αποκρίνεται, με απενεργοποιημένη προεπισκόπηση.');
    if (!FINGERS.every((_, i) => a.enabled?.[i])) throw new Error('Πρέπει να είναι ενεργά και τα πέντε κανάλια δακτύλων.');
    if (!status.leap?.bridgeRunning || !status.leap.framesFresh) throw new Error('Δεν υπάρχει ενεργή ροή Leap Motion.');
    if (typeof isRecording !== 'undefined' && isRecording) throw new Error('Σταμάτησε πρώτα την καταγραφή κινήσεων.');
    if (document.hidden) throw new Error('Κράτησε το παράθυρο ορατό.');
    return c;
  }
  async function start() {
    if (starting || record) return;
    starting = true;
    try {
      await pollStatus(); const c = assertEnvironment();
      const count = Number(el('repeats').value), name = el('name').value.trim();
      if (!name || !Number.isInteger(count) || count < 1 || count > 20) throw new Error('Συμπλήρωσε όνομα και 1–20 επαναλήψεις.');
      if (!el('reference').checked) throw new Error('Επιβεβαίωσε πρώτα τις ασφαλείς στάσεις αναφοράς.');
      const criteria = Object.fromEntries(POSES.map(p => [p, el('criterion-' + p).value.trim()]));
      if (Object.values(criteria).some(v => !v)) throw new Error('Συμπλήρωσε όλα τα κριτήρια.');
      record = { revision: 0, dirty: 1, saved: 0, saving: null, error: '', session: {
        id: crypto.randomUUID(), version: 1, name, participant: el('user').value.trim(),
        createdAt: new Date().toISOString(), condition: c.profile ? 'calibrated' : 'original',
        profile: clone(c.profile), profileKey: profileKey(c), endpointEstimates: cal.endpointEstimatesEnabled === true,
        notes: el('notes').value.trim(), repetitions: count, criteria,
        protocol: { preparationMs: 5000, executionMs: 5000, requiredHoldMs: 2000,
          ordering: 'open,closed,point repeated', rating: 'human physical observation',
          diagnostics: '100 ms samples; ACK is not physical movement; no latency measurement' },
        hardware: clone(status.arduino), order: Array.from({ length: count }, () => POSES).flat(),
        attempts: [], state: 'paused'
      } };
      phase = 'idle'; attempt = null; msg('Η συνεδρία δημιουργήθηκε. Ξεκίνα όταν είναι έτοιμη η κάμερα.');
      draw(); await save();
    } catch (error) { msg(error.message); }
    finally { starting = false; }
  }
  async function next() {
    if (starting || !record || phase !== 'idle') return;
    starting = true;
    try {
      await pollStatus(); assertEnvironment();
      const s = record.session, slot = rated(s).length;
      if (slot >= s.order.length) return;
      manualMode();
      s.state = 'running'; phase = 'prepare'; phaseAt = performance.now();
      attempt = null; el('reason').value = ''; el('diagnostics').textContent = '';
      msg('Στην προετοιμασία κράτησε το χέρι σε ουδέτερη, διαφορετική από τη ζητούμενη στάση. Κινήσου μόνο στο «ΕΚΤΕΛΕΣΕ».');
      dirty(); draw();
    } catch (error) { msg(error.message); }
    finally { starting = false; }
  }
  function finish(interrupted = '') {
    if (!['prepare', 'execute'].includes(phase)) return;
    manualMode();
    if (!attempt) {
      phase = 'idle'; record.session.state = 'paused'; msg('Η προετοιμασία ακυρώθηκε.'); dirty(); draw(); return;
    }
    const now = performance.now();
    attempt.durationMs = Math.round(now - attempt.monoStart);
    attempt.endedAt = new Date().toISOString();
    if (interrupted) { attempt.interrupted = interrupted; note('interrupted', interrupted); }
    phase = 'review'; record.session.state = 'paused';
    dirty(); draw(); save();
  }
  function judge(result) {
    if (phase !== 'review' || !attempt) return;
    if (commandPending) return msg('Περίμενε να ολοκληρωθούν οι εκκρεμείς απαντήσεις εντολών.');
    const reason = el('reason').value.trim();
    if (result !== 'pass' && !reason) return msg('Γράψε αιτία πριν συνεχίσεις.');
    if (result === 'pass' && (attempt.interrupted || commandPending)) return;
    attempt.result = result; attempt.reason = reason; attempt.ratedAt = new Date().toISOString();
    const s = record.session;
    s.state = rated(s).length === s.order.length ? 'completed' : 'paused';
    if (s.state === 'completed') s.completedAt = new Date().toISOString();
    phase = 'idle'; attempt = null; msg(result === 'excluded'
      ? 'Η προσπάθεια διατηρήθηκε ως εξαίρεση. Η ίδια δοκιμή θα επαναληφθεί.' : 'Η αξιολόγηση καταγράφηκε.');
    dirty(); draw(); save();
  }
  function tick() {
    if (!record || !['prepare', 'execute'].includes(phase)) return;
    const now = performance.now(), elapsed = now - phaseAt;
    if (document.hidden) return finish('Το παράθυρο αποκρύφτηκε.');
    if (phase === 'prepare') {
      const p = record.session.order[rated(record.session).length];
      el('guide').textContent = `${LABELS[p]}\nΠροετοιμασία: ${Math.max(0, Math.ceil((5000 - elapsed) / 1000))}`;
      if (elapsed < 5000) return;
      try { assertEnvironment(); }
      catch (error) { finish(); return msg(error.message); }
      phase = 'execute'; phaseAt = lastTick = now;
      attempt = { id: crypto.randomUUID(), slot: rated(record.session).length, pose: p,
        startedAt: new Date().toISOString(), monoStart: now, result: null, reason: '',
        observedMs: 0, trackingLostMs: 0, controlUnavailableMs: 0,
        statusUnknownMs: 0, arduinoUnavailableMs: 0, samples: [], commands: [], events: [] };
      record.session.attempts.push(attempt);
      try { startLiveMode(); } catch (error) { return finish(error.message); }
      previousHealth = health();
      attempt.samples.push({ atMs: 0, ...previousHealth });
      dirty(); save(); return;
    }
    const dt = now - lastTick;
    if (dt > 750) return finish('Καθυστέρηση χρονομέτρησης >750 ms.');
    if (profileKey(calibrationState()) !== record.session.profileKey) return finish('Το προφίλ άλλαξε κατά την εκτέλεση.');
    if (!liveTracking) return finish('Η ζωντανή λειτουργία διακόπηκε.');
    const h = health();
    const span = Math.max(0, Math.min(now, phaseAt + 5000) - lastTick);
    // Attribute elapsed time to the preceding observation, never to a future state.
    if (previousHealth) {
      attempt.observedMs += span;
      if (!previousHealth.tracking) attempt.trackingLostMs += span;
      if (!previousHealth.controlFresh) attempt.controlUnavailableMs += span;
      if (!previousHealth.statusKnown) attempt.statusUnknownMs += span;
      else if (!previousHealth.ready) attempt.arduinoUnavailableMs += span;
    }
    lastTick = now; previousHealth = h;
    attempt.samples.push({ atMs: Math.round(now - phaseAt), ...h });
    dirty();
    el('guide').textContent = `${LABELS[attempt.pose]}\nΕΚΤΕΛΕΣΕ: ${Math.max(0, Math.ceil((5000 - elapsed) / 1000))}`;
    el('diagnostics').textContent = h.tracking ? 'Δεξί χέρι ορατό.' : 'Δεν υπάρχει πρόσφατη παρακολούθηση.';
    if (h.preview) return finish('Ενεργοποιήθηκε η προεπισκόπηση.');
    if (elapsed >= 5000) finish();
  }
  if (compatible) {
    const originalApply = cal.apply;
    cal.apply = function (...args) {
      const result = originalApply.apply(this, args);
      if (phase === 'execute') {
        mappedAt = performance.now();
        mappedMissing = FINGERS.filter(n => !Number.isFinite(result?.[n]));
      }
      return result;
    };
    const originalApi = api;
    api = async function (url, body, ...args) {
      const a = phase === 'execute' && url === '/hand' ? attempt : null;
      const command = a && a.commands.length < 240 ? {
        atMs: Math.round(performance.now() - a.monoStart), targets: clone(body), acknowledged: false
      } : null;
      if (command) { a.commands.push(command); commandPending++; dirty(); }
      try {
        const result = await originalApi(url, body, ...args);
        if (command) { command.acknowledged = result.acknowledged === true;
          command.preview = result.preview === true; command.replyAtMs = Math.round(performance.now() - a.monoStart); }
        return result;
      } catch (error) {
        if (command) command.error = error.message;
        throw error;
      } finally {
        if (command) { commandPending--; dirty(); if (phase === 'review') draw(); }
      }
    };
  }
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  function exportFile(kind) {
    if (!record) return;
    const s = clone(record.session); s.attempts.forEach(a => { delete a.monoStart; });
    const prefix = 'experiment-' + s.id;
    if (kind === 'json') {
      record.exported = record.dirty;
      return download(prefix + '.json', JSON.stringify({ session: s,
        summary: summary(s), exportedAt: new Date().toISOString() }, null, 2), 'application/json');
    }
    const common = { session: s.id, name: s.name, participant: s.participant,
      condition: s.condition, profile: s.profile?.name || '' };
    const rows = kind === 'summary' ? summary(s).map(r => ({ ...common, ...r })) : s.attempts.map((a, i) => ({
      ...common, attempt: i + 1, slot: a.slot + 1, pose: a.pose, criterion: s.criteria[a.pose],
      result: a.result || 'pending', reason: a.reason, interrupted: a.interrupted || '',
      startedAt: a.startedAt, durationMs: a.durationMs, observedMs: a.observedMs,
      trackingLostMs: a.trackingLostMs, controlUnavailableMs: a.controlUnavailableMs,
      arduinoUnavailableMs: a.arduinoUnavailableMs, statusUnknownMs: a.statusUnknownMs,
      commands: a.commands.length, acknowledgements: a.commands.filter(c => c.acknowledged).length,
      commandErrors: a.commands.filter(c => c.error).length,
      // Deliberately no physical response-time or angular-accuracy column.
    }));
    download(prefix + '-' + kind + '.csv', csv(rows), 'text/csv;charset=utf-8');
  }
  async function load() {
    if (!el('list').value || record) return;
    const data = await request('/' + el('list').value);
    record = { session: data.session, revision: data.revision, dirty: 0, saved: 0, error: '', saving: null };
    attempt = record.session.attempts.find(a => a.result === null) || null;
    manualMode();
    if (attempt) {
      if (!attempt.endedAt) attempt.interrupted ||= 'Η εφαρμογή έκλεισε κατά την εκτέλεση.';
      attempt.monoStart = performance.now() - (attempt.durationMs || 0);
      phase = 'review'; record.session.state = 'paused'; dirty();
    } else phase = 'idle';
    msg('Φορτώθηκε η συνεδρία. Οι διακοπείσες προσπάθειες δεν συνεχίζονται αυτόματα.'); draw();
  }
  async function open() {
    if (!compatible) { alert('Πρόσθεσε πρώτα το getState στο leap-calibration.js.'); return; }
    if (document.querySelector('dialog[open]')) return;
    manualMode(); dialog.showModal();
    raw = null;
    source = new EventSource('/leap/events');
    source.addEventListener('frame', event => { try { raw = JSON.parse(event.data); } catch { raw = null; } });
    source.onerror = () => { raw = null; };
    const c = calibrationState();
    el('condition').textContent = c.profile ? 'Συνθήκη: με βαθμονόμηση · ' + c.profile.name
      : 'Συνθήκη: χωρίς προσωπική βαθμονόμηση (οι υπόλοιπες ρυθμίσεις παραμένουν ενεργές).';
    try { await list(); await pollStatus(); }
    catch (error) { msg(error.message); }
  }
  const safe = fn => async () => { try { await fn(); } catch (error) { msg(error.message); } };
  el('start').onclick = safe(start); el('next').onclick = safe(next);
  el('refresh').onclick = safe(list); el('load').onclick = safe(load);
  el('pass').onclick = () => judge('pass'); el('fail').onclick = () => judge('fail');
  el('exclude').onclick = () => judge('excluded');
  el('pause').onclick = () => finish('Παύση από τον χειριστή.');
  el('save-now').onclick = safe(save);
  ['json', 'csv', 'summary'].forEach(k => { el(k).onclick = () => exportFile(k); });
  el('back').onclick = safe(async () => {
    if (phase !== 'idle') return;
    await save();
    if (record.saved !== record.dirty && record.exported !== record.dirty) throw new Error('Κράτησε πρώτα εξαγωγή JSON ή επίλυσε το σφάλμα αποθήκευσης.');
    record = null; attempt = null; el('setup').hidden = false; el('run').hidden = true; msg(''); await list();
  });
  el('close').onclick = safe(async () => {
    if (['prepare', 'execute', 'review'].includes(phase)) return;
    await save();
    if (record && record.saved !== record.dirty && record.exported !== record.dirty) throw new Error('Η αποθήκευση δεν ολοκληρώθηκε. Εξήγαγε JSON πριν κλείσεις.');
    dialog.close();
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); el('close').click(); });
  dialog.addEventListener('close', () => { manualMode(); source?.close(); source = null; });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && ['prepare', 'execute'].includes(phase)) finish('Το παράθυρο αποκρύφτηκε.');
  });
  window.addEventListener('beforeunload', event => {
    if (record && (record.saved !== record.dirty || ['prepare', 'execute', 'review'].includes(phase))) {
      event.preventDefault(); event.returnValue = '';
    }
  });
  setInterval(tick, 100); setInterval(pollStatus, 500);
  setInterval(() => { if (record && record.saved < record.dirty && !record.saving) save(); }, 1500);
  window.HandExperiments = { open: safe(open), summary };
})();
