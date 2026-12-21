// Dynamic Resolution Scaling (DRS) & Auto-Quality controller.
// Monitors smoothed frame time during active driving and adapts render scale
// (50%..100%), cabin MSAA, and secondary shadows to hold target FPS smoothly.

const STORAGE_KEY = "minus34.drs.v1";

export function createDRS({ initialEnabled = true, onApply } = {}) {
  let enabled = initialEnabled;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "0") enabled = false;
    else if (saved === "1") enabled = true;
  } catch {}

  let emaMs = 16.6;
  let slowTime = 0;
  let fastTime = 0;
  let cooldown = 0;
  let currentScale = null;
  let userCeiling = 100;

  return {
    get enabled() { return enabled; },
    setEnabled(flag) {
      enabled = !!flag;
      try { localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0"); } catch {}
      slowTime = fastTime = cooldown = 0;
    },
    setCeiling(percent) {
      userCeiling = Math.min(100, Math.max(50, Math.round(percent)));
      if (currentScale === null || currentScale > userCeiling) currentScale = userCeiling;
    },
    reset(scalePercent) {
      currentScale = scalePercent;
      emaMs = 16.6;
      slowTime = fastTime = 0;
      cooldown = 1.5; // allow shader warmup before adapting
    },
    tick(dtMs, active, targetFps = 60, state = {}) {
      if (!enabled || !active || !Number.isFinite(dtMs) || dtMs <= 0 || dtMs > 250) return;
      emaMs = emaMs * 0.9 + dtMs * 0.1;
      const dt = dtMs * 0.001;
      if (cooldown > 0) {
        cooldown -= dt;
        return;
      }
      const targetMs = 1000 / (targetFps === 30 ? 30 : 60);
      const scale = currentScale ?? userCeiling;

      if (emaMs > targetMs * 1.18) { // e.g. < ~50 FPS on 60 Hz target
        slowTime += dt;
        fastTime = 0;
        if (slowTime >= 1.2) {
          slowTime = 0;
          cooldown = 1.4;
          if (state.cabinAA > 0) {
            onApply?.({ cabinAA: state.cabinAA === 4 ? 2 : 0 });
            return;
          }
          if (scale > 50) {
            currentScale = Math.max(50, scale - 5);
            onApply?.({ scale: currentScale, weakShadow: true, trees: true, volFogScale: currentScale < 70 ? 0.5 : 0.5 });
          } else if (!state.compactShadows) {
            onApply?.({ compactShadows: true, weakShadow: true, trees: true });
          }
        }
      } else if (emaMs < targetMs * 0.92) { // comfortable headroom
        fastTime += dt;
        slowTime = 0;
        if (fastTime >= 3.8 && scale < userCeiling) {
          fastTime = 0;
          cooldown = 2.0;
          currentScale = Math.min(userCeiling, scale + 5);
          onApply?.({ scale: currentScale });
        }
      } else {
        slowTime = Math.max(0, slowTime - dt * 0.5);
        fastTime = Math.max(0, fastTime - dt * 0.5);
      }
    }
  };
}
