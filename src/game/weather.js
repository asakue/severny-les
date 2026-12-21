// Weather, time-of-day, and road surface physics presets for −34°

const STORAGE_KEY = "minus34.weather.v1";

export const WEATHER_PRESETS = Object.freeze({
  night: {
    id: "night",
    label: { ru: "Ночь −34°", en: "Night −34°", de: "Nacht −34°", fr: "Nuit −34°", es: "Noche −34°", pt: "Noite −34°", ar: "ليل −34°", ja: "夜 −34°", zh: "极夜 −34°" },
    muScale: 1.0,
    dragScale: 1.0,
    snowRate: 1.0,
    wetRate: 1.0,
    fogDensity: 1.0,
    fogLimitScale: 1.0,
    ambientRGB: [0.0, 0.0, 0.0],
    skyRGB: [0.032, 0.042, 0.062],
    skyGlowRGB: [0.098, 0.104, 0.114],
    airRGB: [0.00020, 0.00029, 0.00044],
    clearingAirRGB: [0.00155, 0.00185, 0.00215],
    beamTint: [1.0, 0.84, 0.706],
    skyBoost: 1.0,
    windX: 0.45,
    windZ: 0.08,
    windStrength: 0.18,
    iceGloss: 0.25,
    frost: 0.45,
    moonGlow: 0.06,
    aurora: 0.28,
    duskGlow: 0.0,
    cloudCover: 0.18,
    starVis: 0.55,
    autoWipe: 0.0,
    dashGlow: 0.35
  },
  moonlight: {
    id: "moonlight",
    label: { ru: "Лунная ясность", en: "Moonlit Clear", de: "Mondklar", fr: "Clair de lune", es: "Luna clara", pt: "Noite de lua", ar: "قمر صافٍ", ja: "月夜の快晴", zh: "月夜晴空" },
    muScale: 1.07,
    dragScale: 0.98,
    snowRate: 0.38,
    wetRate: 0.52,
    fogDensity: 0.55,
    fogLimitScale: 1.0,
    ambientRGB: [0.024, 0.038, 0.068],
    skyRGB: [0.045, 0.075, 0.138],
    skyGlowRGB: [0.11, 0.145, 0.215],
    airRGB: [0.0028, 0.0046, 0.0088],
    clearingAirRGB: [0.0056, 0.0082, 0.014],
    beamTint: [1.0, 0.89, 0.78],
    skyBoost: 1.32,
    windX: 0.22,
    windZ: 0.04,
    windStrength: 0.1,
    iceGloss: 0.58,
    frost: 0.55,
    moonGlow: 1.0,
    aurora: 0.92,
    duskGlow: 0.0,
    cloudCover: 0.06,
    starVis: 1.0,
    autoWipe: 0.0,
    dashGlow: 0.28
  },
  blizzard: {
    id: "blizzard",
    label: { ru: "Метель", en: "Blizzard", de: "Schneesturm", fr: "Blizzard", es: "Ventisca", pt: "Nevasca", ar: "عاصفة ثلجية", ja: "吹雪", zh: "暴风雪" },
    muScale: 0.83,
    dragScale: 1.16,
    snowRate: 2.2,
    wetRate: 1.85,
    fogDensity: 1.62,
    fogLimitScale: 0.74,
    ambientRGB: [0.018, 0.022, 0.031],
    skyRGB: [0.095, 0.108, 0.132],
    skyGlowRGB: [0.155, 0.168, 0.192],
    airRGB: [0.0036, 0.0044, 0.0058],
    clearingAirRGB: [0.0068, 0.0079, 0.0098],
    beamTint: [1.0, 0.81, 0.64],
    skyBoost: 1.18,
    windX: 5.8,
    windZ: -2.4,
    windStrength: 1.0,
    iceGloss: 0.16,
    frost: 0.95,
    moonGlow: 0.0,
    aurora: 0.0,
    duskGlow: 0.0,
    cloudCover: 1.0,
    starVis: 0.0,
    autoWipe: 1.0,
    dashGlow: 0.42
  },
  thaw: {
    id: "thaw",
    label: { ru: "Оттепель · Лёд", en: "Thaw & Ice", de: "Tauwetter · Eis", fr: "Dégel · Verglas", es: "Deshielo · Hielo", pt: "Degelo · Gelo", ar: "ذوبان وجليد", ja: "雪解け・氷結", zh: "融雪结冰" },
    muScale: 0.73,
    dragScale: 0.9,
    snowRate: 0.82,
    wetRate: 2.35,
    fogDensity: 1.24,
    fogLimitScale: 0.9,
    ambientRGB: [0.014, 0.017, 0.023],
    skyRGB: [0.064, 0.072, 0.086],
    skyGlowRGB: [0.128, 0.134, 0.146],
    airRGB: [0.0018, 0.0023, 0.0032],
    clearingAirRGB: [0.0038, 0.0045, 0.0056],
    beamTint: [1.0, 0.92, 0.84],
    skyBoost: 1.1,
    windX: 0.95,
    windZ: -0.35,
    windStrength: 0.34,
    iceGloss: 1.45,
    frost: 0.08,
    moonGlow: 0.08,
    aurora: 0.0,
    duskGlow: 0.06,
    cloudCover: 0.88,
    starVis: 0.0,
    autoWipe: 0.85,
    dashGlow: 0.38
  },
  dusk: {
    id: "dusk",
    label: { ru: "Сумерки", en: "Arctic Dusk", de: "Dämmerung", fr: "Crépuscule", es: "Crepúsculo", pt: "Crepúsculo", ar: "غسق قطبي", ja: "黄昏", zh: "北极黄昏" },
    muScale: 1.02,
    dragScale: 1.0,
    snowRate: 0.62,
    wetRate: 0.88,
    fogDensity: 0.72,
    fogLimitScale: 1.0,
    ambientRGB: [0.032, 0.021, 0.031],
    skyRGB: [0.125, 0.072, 0.105],
    skyGlowRGB: [0.22, 0.115, 0.102],
    airRGB: [0.0072, 0.0041, 0.0058],
    clearingAirRGB: [0.0155, 0.0086, 0.0094],
    beamTint: [1.0, 0.84, 0.66],
    skyBoost: 1.24,
    windX: 0.65,
    windZ: 0.12,
    windStrength: 0.24,
    iceGloss: 0.42,
    frost: 0.32,
    moonGlow: 0.14,
    aurora: 0.12,
    duskGlow: 1.0,
    cloudCover: 0.36,
    starVis: 0.35,
    autoWipe: 0.0,
    dashGlow: 0.26
  }
});

export const WEATHER_LIST = Object.values(WEATHER_PRESETS);

export function getSavedWeatherId() {
  try {
    const id = localStorage.getItem(STORAGE_KEY);
    return id && Object.hasOwn(WEATHER_PRESETS, id) ? id : "night";
  } catch {
    return "night";
  }
}

export function saveWeatherId(id) {
  if (!Object.hasOwn(WEATHER_PRESETS, id)) return "night";
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
  return id;
}

export function getWeather(id) {
  return WEATHER_PRESETS[id] || WEATHER_PRESETS.night;
}

export function weatherLabel(id, lang = "ru") {
  const w = getWeather(id);
  return w.label[lang] || w.label.en || w.label.ru;
}
