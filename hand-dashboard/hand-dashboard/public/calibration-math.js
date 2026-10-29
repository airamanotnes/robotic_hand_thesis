(function (root) {
  'use strict';

  const names = ['thumb', 'index', 'middle', 'ring', 'pinky'];
  const model = 'bend-degrees-v1';
  const clamp = x => Math.max(0, Math.min(100, x));

  // Only the thumb gets more forgiving capture/validation limits.
  // Minimum sample count, holding time and total bending range stay unchanged.
  function limits(name) {
    return name === 'thumb'
      ? { spread: 14, noise: 7, gap: 2, noiseGap: 1.5, repeat: 8, repeatFraction: 0.20 }
      : { spread: 10, noise: 5, gap: 3, noiseGap: 3, repeat: 5, repeatFraction: 0.10 };
  }

  function quantile(values, fraction) {
    const a = [...values].sort((x, y) => x - y);
    const index = (a.length - 1) * fraction;
    const lo = Math.floor(index);
    return a[lo] + (a[Math.ceil(index)] - a[lo]) * (index - lo);
  }

  function stable(samples, name) {
    if (samples.length < 8) return null;
    if (samples.at(-1).time - samples[0].time < 1000) return null;
    const values = samples.map(s => s.value);
    if (!values.every(x => Number.isFinite(x) && x >= 0 && x <= 540)) return null;
    const median = quantile(values, 0.5);
    if (quantile(values, 0.9) - quantile(values, 0.1) > limits(name).spread) return null;
    return {
      value: median,
      noise: 1.4826 * quantile(values.map(x => Math.abs(x - median)), 0.5)
    };
  }

  function validFinger(f, name) {
    if (!f || !Array.isArray(f.points) || f.points.length !== 3) return false;
    const [a, b, c] = f.points;
    const rule = limits(name);
    if (!f.points.every(x => Number.isFinite(x) && x >= 0 && x <= 540)) return false;
    if (!Number.isFinite(f.noise) || f.noise < 0 || f.noise > rule.noise) return false;
    const gap = Math.max(rule.gap, rule.noiseGap * f.noise);
    if (c - a < 12 || b - a < gap || c - b < gap) return false;
    return Number.isFinite(f.repeatError) && f.repeatError >= 0 &&
      f.repeatError <= Math.max(rule.repeat, rule.repeatFraction * (c - a));
  }

  function fit(captures, name) {
    const [open, middle, closed, checkOpen, checkClosed] = captures;
    if (captures.length !== 5 || captures.some(x => !x)) {
      throw new Error('Incomplete capture.');
    }
    const finger = {
      points: [open.value, middle.value, closed.value],
      noise: Math.max(...captures.map(x => x.noise)),
      repeatError: Math.max(
        Math.abs(open.value - checkOpen.value),
        Math.abs(closed.value - checkClosed.value)
      )
    };
    if (!validFinger(finger, name)) {
      throw new Error('Poses were too similar, noisy or inconsistent. Keep this finger visible and retry.');
    }
    return finger;
  }

  function validate(profile) {
    return !!profile && profile.version === 3 && profile.model === model &&
      names.every(name => validFinger(profile.fingers?.[name], name));
  }

  function mapFinger(value, finger) {
    const [a, b, c] = finger.points;
    return clamp(value <= b
      ? 50 * (value - a) / (b - a)
      : 50 + 50 * (value - b) / (c - b));
  }

  function createFilter() {
    let state = null;
    return {
      reset() { state = null; },
      step(input, now) {
        if (!state || now - state.time > 750 || now <= state.time) {
          state = { time: now, raw: { ...input }, out: { ...input }, speed: {} };
          return Object.fromEntries(names.map(n => [n, Math.round(clamp(input[n]))]));
        }
        const dt = Math.min(0.25, (now - state.time) / 1000);
        const derivativeAlpha = 1 - Math.exp(-2 * Math.PI * dt);
        for (const name of names) {
          const speed = (input[name] - state.raw[name]) / dt;
          state.speed[name] = (state.speed[name] || 0) + derivativeAlpha *
            (speed - (state.speed[name] || 0));
          const cutoff = 1.2 + 0.03 * Math.abs(state.speed[name]);
          const alpha = 1 - Math.exp(-2 * Math.PI * cutoff * dt);
          state.out[name] += alpha * (input[name] - state.out[name]);
        }
        state.raw = { ...input };
        state.time = now;
        return Object.fromEntries(names.map(n => [n, Math.round(clamp(state.out[n]))]));
      }
    };
  }

  const api = { names, model, stable, validFinger, fit, validate, mapFinger, createFilter };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CalibrationMath = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
