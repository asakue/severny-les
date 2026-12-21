// Steering wheel detection & Gamepad Haptics API (dual-rumble feedback).
// Drives subtle vibration from surface roughness, drift slip, snowbank scrape,
// gearshift kicks, and sharp jolts on tree/pole impacts.

export function createHaptics() {
  let enabled = true;
  let lastTrigger = 0;
  let lastGear = 1;
  let wheelDetected = false;

  try {
    enabled = localStorage.getItem("minus34.haptics.v1") !== "0";
  } catch {}

  function getActuator(pad) {
    if (!pad) return null;
    if (pad.vibrationActuator?.playEffect) return pad.vibrationActuator;
    if (Array.isArray(pad.hapticActuators) && pad.hapticActuators[0]?.pulse) {
      return {
        playEffect: (_type, { strongMagnitude = 0, duration = 60 }) =>
          pad.hapticActuators[0].pulse(Math.min(1, strongMagnitude), duration)
      };
    }
    return null;
  }

  function detectWheel(pad) {
    if (!pad?.id) return false;
    return /wheel|logitech|g29|g920|g923|g27|g25|thrustmaster|t300|t150|fanatec|moza|simagic|hori/i.test(pad.id);
  }

  function pulse(pad, strong, weak, duration) {
    const act = getActuator(pad);
    if (!act || !enabled) return;
    try {
      act.playEffect("dual-rumble", {
        startDelay: 0,
        duration: Math.max(20, Math.min(450, Math.round(duration))),
        strongMagnitude: Math.max(0, Math.min(1, strong)),
        weakMagnitude: Math.max(0, Math.min(1, weak))
      }).catch?.(() => {});
    } catch {}
  }

  return {
    get enabled() { return enabled; },
    get wheelDetected() { return wheelDetected; },
    setEnabled(flag) {
      enabled = !!flag;
      try { localStorage.setItem("minus34.haptics.v1", enabled ? "1" : "0"); } catch {}
    },
    impact(pad, strength = 0.8) {
      pulse(pad, Math.min(1, strength), Math.min(1, strength * 0.7), 160 + 200 * Math.min(1, strength));
      lastTrigger = performance.now() + 180;
    },
    update(car, pad, now = performance.now()) {
      if (!pad) {
        wheelDetected = false;
        return;
      }
      wheelDetected = detectWheel(pad);
      if (!enabled || !car || now - lastTrigger < 55) return;

      if (car.gear !== lastGear && car.speed > 2) {
        lastGear = car.gear;
        lastTrigger = now;
        pulse(pad, 0.22, 0.35, 65);
        return;
      }

      if (car.crashing && car.crashAge < 0.28) {
        lastTrigger = now;
        pulse(pad, 0.95, 0.8, 220);
        return;
      }

      const slip = Math.min(1, Math.max(0, (Math.abs(car.beta) - 0.1) * 2.2) * Math.min(1, car.speed / 10));
      const bank = Math.min(1, car.bank || 0);
      const rough = Math.min(1, Math.abs(car.rough || 0) * 32) * Math.min(1, car.speed / 14);
      const strong = Math.min(0.85, bank * 0.55 + (car.impact || 0) * 0.8);
      const weak = Math.min(0.75, slip * 0.42 + rough * 0.32 + bank * 0.35);

      if (strong > 0.05 || weak > 0.06) {
        lastTrigger = now;
        pulse(pad, strong, weak, 70);
      }
    }
  };
}
