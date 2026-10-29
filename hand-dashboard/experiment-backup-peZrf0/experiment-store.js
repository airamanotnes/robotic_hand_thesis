'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// getDirectory is evaluated per request: Electron supplies its recordings
// directory later, when startServer() runs.
module.exports = function experimentStore(getDirectory) {
  const router = express.Router();
  function file(id) {
    if (!uuid.test(id)) throw new Error('Invalid session ID.');
    return path.join(getDirectory(), id + '.json');
  }
  function read(id) { return JSON.parse(fs.readFileSync(file(id), 'utf8')); }
  function validate(s, id) {
    if (!s || s.version !== 1 || s.id !== id ||
        !['original', 'calibrated'].includes(s.condition) ||
        typeof s.name !== 'string' || !s.name.trim() || s.name.length > 100 ||
        !Number.isInteger(s.repetitions) || s.repetitions < 1 || s.repetitions > 20 ||
        !Array.isArray(s.order) || s.order.length !== s.repetitions * 3 ||
        s.order.some((x, i) => x !== ['open', 'closed', 'point'][i % 3]) ||
        !Array.isArray(s.attempts) || s.attempts.length > 180 ||
        !['running', 'paused', 'completed'].includes(s.state)) {
      throw new Error('Invalid experiment session.');
    }
    let completed = 0;
    const attemptIds = new Set();
    s.attempts.forEach((a, i) => {
      if (!a || !uuid.test(a.id) || attemptIds.has(a.id) ||
          a.slot !== completed || a.pose !== s.order[completed] ||
          ![null, 'pass', 'fail', 'excluded'].includes(a.result) ||
          (a.result === null && i !== s.attempts.length - 1) ||
          (['fail', 'excluded'].includes(a.result) &&
            (typeof a.reason !== 'string' || !a.reason.trim())) ||
          !Array.isArray(a.samples) || a.samples.length > 120 ||
          !Array.isArray(a.commands) || a.commands.length > 240 ||
          !Array.isArray(a.events) || a.events.length > 240) {
        throw new Error('Invalid or out-of-order attempt.');
      }
      attemptIds.add(a.id);
      if (a.result === 'pass' || a.result === 'fail') completed++;
    });
    if (completed > s.order.length ||
        (s.state === 'completed' && completed !== s.order.length)) {
      throw new Error('Invalid completion state.');
    }
  }
  router.get('/', (req, res) => {
    try {
      const dir = getDirectory();
      fs.mkdirSync(dir, { recursive: true });
      const sessions = [], unreadable = [];
      for (const name of fs.readdirSync(dir).filter(n => uuid.test(n.slice(0, -5)) && n.endsWith('.json'))) {
        try {
          const saved = read(name.slice(0, -5));
          validate(saved.session, name.slice(0, -5));
          const s = saved.session;
          sessions.push({ id: s.id, name: s.name, condition: s.condition,
            state: s.state, updatedAt: saved.updatedAt,
            rated: s.attempts.filter(a => ['pass', 'fail'].includes(a.result)).length });
        } catch { unreadable.push(name); }
      }
      sessions.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      res.json({ ok: true, sessions, unreadable });
    } catch (error) { res.status(500).json({ ok: false, error: error.message }); }
  });
  router.get('/:id', (req, res) => {
    if (!uuid.test(req.params.id)) return res.status(400).json({ ok: false, error: 'Invalid ID.' });
    try {
      const saved = read(req.params.id);
      validate(saved.session, req.params.id);
      res.json({ ok: true, ...saved });
    } catch (error) {
      res.status(error.code === 'ENOENT' ? 404 : 500).json({ ok: false, error: error.message });
    }
  });
  router.put('/:id', (req, res) => {
    const { session, expectedRevision } = req.body || {};
    try {
      const target = file(req.params.id);
      validate(session, req.params.id);
      if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new Error('Invalid revision.');
      if (Buffer.byteLength(JSON.stringify(session)) > 4 * 1024 * 1024) throw new Error('Session too large.');
      let previous = null;
      try { previous = read(req.params.id); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (previous) validate(previous.session, req.params.id);
      if ((previous?.revision || 0) !== expectedRevision) {
        return res.status(409).json({ ok: false, error: 'Session changed elsewhere. Export JSON before reopening it.' });
      }
      const saved = { revision: expectedRevision + 1,
        updatedAt: new Date().toISOString(), session };
      fs.mkdirSync(getDirectory(), { recursive: true });
      const temporary = target + '.' + randomUUID() + '.tmp';
      try {
        fs.writeFileSync(temporary, JSON.stringify(saved, null, 2), { flag: 'wx' });
        fs.renameSync(temporary, target);
      } finally {
        try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      res.json({ ok: true, revision: saved.revision, updatedAt: saved.updatedAt });
    } catch (error) { res.status(400).json({ ok: false, error: error.message }); }
  });
  return router;
};
