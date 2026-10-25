// Apply endpoint tolerance only to live measurements,
// after calibration.
(() => {
  'use strict';

  const calibration = window.LeapFingerCalibration;

  if (!calibration) {
    throw new Error(
      'Load leap-calibration.js before finger-estimates.js.'
    );
  }

  if (calibration.endpointEstimatesEnabled) return;

  const limits = {
    thumb:  { open: 10, closed: 90 },
    index:  { open: 10, closed: 90 },
    middle: { open: 10, closed: 90 },
    ring:   { open: 10, closed: 90 },
    pinky:  { open: 10, closed: 90 }
  };

  const originalApply =
    calibration.apply.bind(calibration);

  calibration.apply = function (curl, frame) {
    const values = originalApply(curl, frame);

    if (!values) return null;

    const result = {};

    for (const name of Object.keys(limits)) {
      const value = values[name];

      // dashboard-tools.js holds this finger's last final target.
      if (!Number.isFinite(value)) {
        result[name] = null;
        continue;
      }

      const { open, closed } = limits[name];

      result[name] =
        value <= open
          ? 0
          : value >= closed
            ? 100
            : Math.round(
                (value - open) * 100 /
                (closed - open)
              );
    }

    return result;
  };

  calibration.endpointEstimatesEnabled = true;
})();