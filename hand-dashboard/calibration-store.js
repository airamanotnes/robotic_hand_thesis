'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const math = require('./public/calibration-math');

const router = express.Router();

let file = '';

function init(directory) {
  fs.mkdirSync(directory, { recursive: true });
  file = path.join(directory, 'profiles.json');
}

function read() {
  if (!file) {
    throw new Error('Calibration storage is not ready.');
  }

  let data;

  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return {
        version: 1,
        activeId: null,
        profiles: []
      };
    }

    throw new Error(
      'Calibration storage could not be read. ' +
      'Existing data was kept.'
    );
  }

  if (
    data.version !== 1 ||
    !Array.isArray(data.profiles) ||
    !data.profiles.every(p =>
      math.validate(p) &&
      typeof p.id === 'string'
    ) ||
    new Set(data.profiles.map(p => p.id)).size !==
      data.profiles.length ||
    (
      data.activeId !== null &&
      !data.profiles.some(p => p.id === data.activeId)
    )
  ) {
    throw new Error(
      'Calibration storage is invalid. Existing data was kept.'
    );
  }

  return data;
}

function write(data) {
  const temporary =
    file + '.' + randomUUID() + '.tmp';

  try {
    fs.writeFileSync(
      temporary,
      JSON.stringify(data, null, 2),
      { flag: 'wx' }
    );

    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) {
      fs.unlinkSync(temporary);
    }
  }
}

function bad(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function name(value) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > 80
  ) {
    bad('Enter a profile name of 1–80 characters.');
  }

  return value.trim();
}

function route(handler) {
  return (req, res) => {
    try {
      handler(req, res);
    } catch (error) {
      res.status(error.status || 500).json({
        ok: false,
        error: error.message
      });
    }
  };
}

router.get('/', route((req, res) => {
  const data = read();

  res.set('Cache-Control', 'no-store').json({
    ok: true,

    profiles: data.profiles.map(p => ({
      id: p.id,
      name: p.name,
      updatedAt: p.updatedAt
    })),

    active:
      data.profiles.find(p => p.id === data.activeId) ||
      null
  });
}));

router.post('/', route((req, res) => {
  const input = req.body?.profile;

  if (!math.validate(input)) {
    bad(
      'All five fingers need valid three-point ' +
      'calibration and repeat checks.'
    );
  }

  const data = read();

  const profile = {
    id: randomUUID(),
    name: name(input.name),
    version: 3,
    model: math.model,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),

    fingers: Object.fromEntries(
      math.names.map(n => [
        n,
        {
          points: input.fingers[n].points.slice(),
          noise: input.fingers[n].noise,
          repeatError: input.fingers[n].repeatError
        }
      ])
    )
  };

  data.profiles.push(profile);

  if (req.body.activate === true) {
    data.activeId = profile.id;
  }

  write(data);

  res.status(201).json({
    ok: true,
    profile
  });
}));

router.post('/active', route((req, res) => {
  const data = read();
  const id = req.body?.id;

  const profile =
    data.profiles.find(p => p.id === id);

  if (id !== null && !profile) {
    bad('Profile not found.', 404);
  }

  data.activeId = id;
  write(data);

  res.json({
    ok: true,
    profile: profile || null
  });
}));

router.get('/:id', route((req, res) => {
  const profile = read().profiles.find(
    p => p.id === req.params.id
  );

  if (!profile) {
    bad('Profile not found.', 404);
  }

  res.set('Cache-Control', 'no-store').json({
    ok: true,
    profile
  });
}));

router.put('/:id', route((req, res) => {
  const data = read();

  const profile = data.profiles.find(
    p => p.id === req.params.id
  );

  if (!profile) {
    bad('Profile not found.', 404);
  }

  profile.name = name(req.body?.name);
  profile.updatedAt = new Date().toISOString();

  write(data);

  res.json({
    ok: true,
    profile
  });
}));

router.delete('/:id', route((req, res) => {
  const data = read();

  if (!data.profiles.some(
    p => p.id === req.params.id
  )) {
    bad('Profile not found.', 404);
  }

  data.profiles = data.profiles.filter(
    p => p.id !== req.params.id
  );

  if (data.activeId === req.params.id) {
    data.activeId = null;
  }

  write(data);

  res.json({ ok: true });
}));

module.exports = { router, init };