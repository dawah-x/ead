/* Lightweight, deterministic 2D card-flight model with a ballistic arc and damped landing. */
(() => {
  'use strict';

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;

  function createFlight({
    from,
    to,
    duration = 0.52,
    settle = 0.34,
    arc = 66,
    drift = 0,
    angle = 0,
    landingAngle = 0,
    spin = 0
  } = {}) {
    const start = { x: finite(from?.x), y: finite(from?.y) };
    const end = { x: finite(to?.x), y: finite(to?.y) };
    const airTime = clamp(finite(duration, 0.52), 0.28, 1.2);
    const settleTime = clamp(finite(settle, 0.34), 0.12, 0.8);
    const lift = clamp(finite(arc, 66), 18, 150);
    const lateralDrift = clamp(finite(drift), -32, 32);
    const startAngle = finite(angle);
    const endAngle = finite(landingAngle);
    const tossSpin = clamp(finite(spin), -24, 24);
    const total = airTime + settleTime;
    const deltaX = end.x - start.x;
    const deltaY = end.y - start.y;

    function sample(seconds) {
      const time = clamp(finite(seconds), 0, total);
      if (time >= total) return { x: end.x, y: end.y, angle: endAngle, scale: 1, tilt: 0, lift: 0, progress: 1, done: true };
      const progress = clamp(time / airTime, 0, 1);
      const ease = progress * progress * (3 - 2 * progress);
      const ballisticLift = 4 * lift * progress * (1 - progress);
      const rest = Math.max(0, time - airTime);
      const decay = Math.exp(-15 * rest);
      const bounce = -Math.sin(rest * 24) * 5.5 * decay;
      const settlingWobble = Math.sin(rest * 19) * 2.2 * decay;
      const airWobble = Math.sin(progress * Math.PI) * tossSpin * (1 - progress * 0.35);

      return {
        x: start.x + deltaX * progress + Math.sin(progress * Math.PI) * lateralDrift,
        y: start.y + deltaY * progress - ballisticLift + bounce,
        angle: startAngle + (endAngle - startAngle) * ease + airWobble + settlingWobble,
        scale: 1 - 0.045 * Math.sin(progress * Math.PI) + 0.022 * Math.sin(rest * 25) * decay,
        tilt: 17 * Math.sin(progress * Math.PI) * (1 - progress * 0.3),
        lift: ballisticLift - bounce,
        progress,
        done: time >= total
      };
    }

    return Object.freeze({ duration: airTime, settle: settleTime, total, sample });
  }

  const api = Object.freeze({ createFlight });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.CardPhysics = api;
})();
