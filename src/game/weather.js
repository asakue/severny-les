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
    skyRGB: [0.035, 0.044, 0.061],
    skyGlowRGB: [0.104, 0.106, 0.109],
    airRGB: [0.00020, 0.00029, 0.00044],
    clearingAirRGB: [0.00155, 0.00185, 0.00215],
    beamTint: [1.0, 0.84, 0.706],
    skyBoost: 1.0
  },
  moonlight: {
    id: "moonlight",
    label: { ru: "Лунная ясность", en: "Moonlit Clear", de: "Mondklar", fr: "Clair de lune", es: "Luna clara", pt: "Noite de lua", ar: "قمر صافٍ", ja: "月夜の快晴", zh: "月夜晴空" },
    muScale: 1.07,
    dragScale: 0.98,
    snowRate: 0.35,
    wetRate: 0.55,
    fogDensity: 0.56,
    fogLimitScale: 1.0,
    ambientRGB: [0.018, 0.028, 0.048],
    skyRGB: [0.065, 0.095, 0.155],
    skyGlowRGB: [0.14, 0.165, 0.22],
    airRGB: [0.0024, 0.0038, 0.0072],
    clearingAirRGB: [0.0046, 0.0064, 0.0108],
    beamTint: [1.0, 0.87, 0.75],
    skyBoost: 1.25
  },
  blizzard: {
    id: "blizzard",
    label: { ru: "Метель", en: "Blizzard", de: "Schneesturm", fr: "Blizzard", es: "Ventisca", pt: "Nevasca", ar: "عاصفة ثلجية", ja: "吹雪", zh: "暴风雪" },
    muScale: 0.84,
    dragScale: 1.16,
    snowRate: 2.1,
    wetRate: 1.75,
    fogDensity: 1.55,
    fogLimitScale: 0.78,
    ambientRGB: [0.012, 0.015, 0.021],
    skyRGB: [0.08, 0.092, 0.112],
    skyGlowRGB: [0.14, 0.15, 0.17],
    airRGB: [0.0022, 0.0027, 0.0035],
    clearingAirRGB: [0.0042, 0.0048, 0.0060],
    beamTint: [1.0, 0.82, 0.66],
    skyBoost: 1.15
  },
  thaw: {
    id: "thaw",
    label: { ru: "Оттепель · Лёд", en: "Thaw & Ice", de: "Tauwetter · Eis", fr: "Dégel · Verglas", es: "Deshielo · Hielo", pt: "Degelo · Gelo", ar: "ذوبان وجليد", ja: "雪解け・氷結", zh: "融雪结冰" },
    muScale: 0.74,
    dragScale: 0.9,
    snowRate: 0.75,
    wetRate: 2.15,
    fogDensity: 1.22,
    fogLimitScale: 0.92,
    ambientRGB: [0.008, 0.010, 0.014],
    skyRGB: [0.052, 0.060, 0.072],
    skyGlowRGB: [0.11, 0.118, 0.128],
    airRGB: [0.0012, 0.0016, 0.0022],
    clearingAirRGB: [0.0029, 0.0034, 0.0042],
    beamTint: [1.0, 0.89, 0.78],
    skyBoost: 1.08
  },
  dusk: {
    id: "dusk",
    label: { ru: "Сумерки", en: "Arctic Dusk", de: "Dämmerung", fr: "Crépuscule", es: "Crepúsculo", pt: "Crepúsculo", ar: "غسق قطبي", ja: "黄昏", zh: "北极黄昏" },
    muScale: 1.02,
    dragScale: 1.0,
    snowRate: 0.65,
    wetRate: 0.9,
    fogDensity: 0.76,
    fogLimitScale: 1.0,
    ambientRGB: [0.022, 0.016, 0.024],
    skyRGB: [0.145, 0.088, 0.112],
    skyGlowRGB: [0.18, 0.11, 0.135],
    airRGB: [0.0056, 0.0035, 0.0048],
    clearingAirRGB: [0.0098, 0.0061, 0.0084],
    beamTint: [1.0, 0.82, 0.64],
    skyBoost: 1.2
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
