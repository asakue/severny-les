// Vehicle fleet & drivetrain physics definitions (RWD / AWD / FWD)
// Baseline E30 325i preserves the exact original −34° handling constants.
// VAZ-2101 "Kopeyka" specs (mass, wheelbase, 4-speed ratios, torque curve) adapted from
// PR #2 in imperatoranton/severny-les by @GitPolyakoff (https://github.com/imperatoranton/severny-les/pull/2).

const STORAGE_KEY = "minus34.vehicle.v1";

export const VEHICLES = Object.freeze({
  e30: {
    id: "e30",
    name: "325i E30",
    drivetrain: "RWD",
    tag: { ru: "Задний привод · Классика", en: "Rear-wheel drive · Classic", de: "Heckantrieb · Klassik" },
    mass: 1445,
    frontShare: 0.0,
    rearShare: 1.0,
    diffLock: 1.0,
    torquePeak: 195,
    torqueBell: 43,
    topSpeedKmh: 150,
    frontDist: 1.35,
    rearDist: 1.411,
    gearRatios: [0, 11.45, 7.36, 5.09, 3.98, 3.1],
    upshiftRpm: [0, 5300, 5300, 5300, 4750],
    muBonus: 1.0,
    accent: "#ffb574",
    needleTint: [2.25, 1.58, 1.53],
    cabinType: "euro",
    cabinStyle: {
      vinyl: 0x222020,
      vinylRough: 0.548,
      cushion: 0x252426,
      cushionRough: 0.54,
      doorSkin: 0x232222,
      doorRough: 0.52,
      soft: 0x1c1a1b,
      softRough: 0.626,
      trim: 0x1b1918,
      trimRough: 0.546,
      trimMetal: 0.02,
      silver: 0x8b8b88,
      silverRough: 0.342,
      silverMetal: 0.64,
      wheelRim: 0x171719,
      wheelRimRough: 0.546,
      wheelPad: 0x242325,
      rallyStripe: null,
      dashAccent: null,
      pattern: null,
      clusterGlow: [2.62, 1.11, 1.03],
      badge: "e30"
    },
    synth: { pitch: 1.0, exhaustGain: 1.0, inletGain: 1.0, turboWhine: 0.0 }
  },
  quattro: {
    id: "quattro",
    name: "Ur-Quattro",
    drivetrain: "AWD",
    tag: { ru: "Полный привод · Турбо", en: "All-wheel drive · Turbo", de: "Allrad · Turbo" },
    mass: 1520,
    frontShare: 0.42,
    rearShare: 0.58,
    diffLock: 1.35,
    torquePeak: 232,
    torqueBell: 58,
    topSpeedKmh: 162,
    frontDist: 1.31,
    rearDist: 1.451,
    gearRatios: [0, 11.9, 7.65, 5.32, 4.08, 3.18],
    upshiftRpm: [0, 5450, 5450, 5450, 5050],
    muBonus: 1.07,
    accent: "#ff6b57",
    needleTint: [2.75, 0.85, 0.62],
    cabinType: "euro",
    cabinStyle: {
      vinyl: 0x1b1a20,
      vinylRough: 0.82,
      cushion: 0x451f23,
      cushionRough: 0.78,
      doorSkin: 0x2a1b1e,
      doorRough: 0.74,
      soft: 0x17161c,
      softRough: 0.76,
      trim: 0x262226,
      trimRough: 0.42,
      trimMetal: 0.36,
      silver: 0xb4aaa6,
      silverRough: 0.26,
      silverMetal: 0.8,
      wheelRim: 0x19181b,
      wheelRimRough: 0.86,
      wheelPad: 0x281e20,
      rallyStripe: 0xe03224,
      dashAccent: 0xc4281c,
      pattern: "quattro",
      clusterGlow: [3.15, 0.72, 0.54],
      badge: "quattro"
    },
    synth: { pitch: 0.87, exhaustGain: 1.18, inletGain: 1.25, turboWhine: 0.65 }
  },
  gti: {
    id: "gti",
    name: "Rallye 16V",
    drivetrain: "FWD",
    tag: { ru: "Передний привод · Лёгкий", en: "Front-wheel drive · Nimble", de: "Frontantrieb · Leicht" },
    mass: 1210,
    frontShare: 1.0,
    rearShare: 0.0,
    diffLock: 0.85,
    torquePeak: 174,
    torqueBell: 48,
    topSpeedKmh: 146,
    frontDist: 1.25,
    rearDist: 1.511,
    gearRatios: [0, 12.15, 7.82, 5.45, 4.22, 3.3],
    upshiftRpm: [0, 5550, 5550, 5550, 5150],
    muBonus: 1.02,
    accent: "#72d6ff",
    needleTint: [1.1, 2.02, 2.6],
    cabinType: "euro",
    cabinStyle: {
      vinyl: 0x242a33,
      vinylRough: 0.62,
      cushion: 0x222a38,
      cushionRough: 0.74,
      doorSkin: 0x252c38,
      doorRough: 0.66,
      soft: 0x1a1f26,
      softRough: 0.66,
      trim: 0x28313c,
      trimRough: 0.38,
      trimMetal: 0.42,
      silver: 0xc4d0dc,
      silverRough: 0.24,
      silverMetal: 0.85,
      wheelRim: 0x181c22,
      wheelRimRough: 0.58,
      wheelPad: 0x222830,
      rallyStripe: 0x32b7ff,
      dashAccent: 0x3aaeff,
      pattern: "tartan",
      clusterGlow: [0.82, 2.1, 3.7],
      badge: "gti"
    },
    synth: { pitch: 1.21, exhaustGain: 0.88, inletGain: 1.12, turboWhine: 0.14 }
  },
  // VAZ-2101 "Kopeyka" (1972, 1.2L 4-speed RWD) — adapted from GitPolyakoff/severny-les
  // (branch mod/kopeyka, commit c5b247534d7db044a382c06a0e79c33f89ccfe95, PR #2)
  vaz2101: {
    id: "vaz2101",
    name: "ВАЗ-2101 «Копейка»",
    drivetrain: "RWD · 4КПП",
    tag: { ru: "1,2 л · 4 передачи · GitPolyakoff/severny-les", en: "1.2L · 4-speed RWD · GitPolyakoff/severny-les", de: "1,2L · 4-Gang Heck · GitPolyakoff/severny-les" },
    mass: 955,
    yawInertia: 1320,
    rpmFactor: 32.7,
    reverseRatio: 16.63,
    wheelRadius: 0.292,
    frontShare: 0.0,
    rearShare: 1.0,
    diffLock: 0.9,
    torquePeak: 67,
    torqueBell: 20,
    torquePeakRpm: 3500,
    torqueBellWidth: 1700,
    torqueDrop: 13,
    torqueDropStart: 5400,
    topSpeedKmh: 140,
    frontDist: 1.13,
    rearDist: 1.294,
    gearRatios: [0, 16.139, 9.903, 6.42, 4.3],
    upshiftRpm: [0, 5250, 5350, 5450],
    muBonus: 0.96,
    accent: "#f6cb95",
    needleTint: [2.4, 1.72, 0.88],
    cabinType: "vaz2101",
    synth: { pitch: 1.0, exhaustGain: 0.96, inletGain: 1.0, turboWhine: 0.0, engineType: "inline4" }
  }
});

export const VEHICLE_LIST = Object.values(VEHICLES);

export function getSavedVehicleId() {
  try {
    const id = localStorage.getItem(STORAGE_KEY);
    return id && Object.hasOwn(VEHICLES, id) ? id : "e30";
  } catch {
    return "e30";
  }
}

export function saveVehicleId(id) {
  if (!Object.hasOwn(VEHICLES, id)) return "e30";
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
  return id;
}

export function getVehicle(id) {
  return VEHICLES[id] || VEHICLES.e30;
}

export function vehicleTag(id, lang = "ru") {
  const v = getVehicle(id);
  return v.tag[lang] || v.tag.en || v.tag.ru;
}
