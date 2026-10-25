'use strict';

const names = ['thumb', 'index', 'middle', 'ring', 'pinky'];

const vector = p =>
  Array.isArray(p) &&
  p.length === 3 &&
  p.every(x =>
    typeof x === 'number' &&
    Number.isFinite(x) &&
    Math.abs(x) <= 10000
  );

function sanitizeFrame(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.tracked === false) return { tracked: false };

  if (
    raw.tracked !== true ||
    raw.hand !== 'right' ||
    !vector(raw.palm) ||
    !vector(raw.wrist) ||
    !Array.isArray(raw.fingers) ||
    raw.fingers.length !== 5
  ) {
    return null;
  }

  const fingers = [];

  for (const name of names) {
    const f = raw.fingers.find(x => x && x.name === name);

    if (
      !f ||
      !Array.isArray(f.points) ||
      f.points.length !== 5 ||
      !f.points.every(vector) ||
      !Array.isArray(f.widths) ||
      f.widths.length !== 4 ||
      !f.widths.every(x =>
        typeof x === 'number' &&
        Number.isFinite(x) &&
        x >= 0 &&
        x < 100
      )
    ) {
      return null;
    }

    fingers.push({
      name,
      points: f.points.map(p => p.slice()),
      widths: f.widths.slice()
    });
  }

  const curl = {};

  for (const name of names) {
    const n = raw.curl?.[name];

    if (typeof n !== 'number' || !Number.isFinite(n)) {
      return null;
    }

    curl[name] = Math.max(0, Math.min(100, Math.round(n)));
  }

  const wristRoll =
    typeof raw.wristRoll === 'number' &&
    Number.isFinite(raw.wristRoll) &&
    Math.abs(raw.wristRoll) <= 180
      ? raw.wristRoll
      : null;

  // These fields are optional. Joint positions remain available
  // even when the bridge does not supply raw bending values.
  const hasBend =
    raw.calibrationModel === 'bend-degrees-v1' &&
    names.every(n =>
      typeof raw.bend?.[n] === 'number' &&
      Number.isFinite(raw.bend[n]) &&
      raw.bend[n] >= 0 &&
      raw.bend[n] <= 540
    );

  return {
    tracked: true,
    hand: 'right',
    palm: raw.palm.slice(),
    wrist: raw.wrist.slice(),
    wristRoll,
    curl,
    fingers,

    calibrationModel: hasBend
      ? 'bend-degrees-v1'
      : null,

    bend: hasBend
      ? Object.fromEntries(names.map(n => [n, raw.bend[n]]))
      : null
  };
}

module.exports = { sanitizeFrame };