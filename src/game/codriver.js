// Voice Co-driver using real rally pacenote radio clips (pre-baked mono Opus OGG)
// Lazily loads ONLY the active game language from ./assets/codriver/<lang>/<cue>.ogg
// Automatically reloads when northLocale language changes; falls back to SpeechSynthesis if unavailable.

const STORAGE_KEY = "minus34.codriver.v1";

const SUPPORTED_PACKS = new Set(["ru", "en", "de", "fr", "es", "pt", "ar", "ja", "zh"]);
const DIST_BUCKETS = [40, 50, 60, 70, 80, 90, 100, 130, 150, 200];

const FALLBACK_COPY = {
  ru: {
    right: "Правый", left: "Левый", finish: "Финиш!", caution: "осторожно", brake: "тормоз",
    severity: (speed) => speed >= 92 ? "пять" : speed >= 76 ? "четыре" : speed >= 60 ? "три" : speed >= 46 ? "два" : "один"
  },
  en: {
    right: "Right", left: "Left", finish: "Finish!", caution: "caution", brake: "brake",
    severity: (speed) => speed >= 92 ? "five" : speed >= 76 ? "four" : speed >= 60 ? "three" : speed >= 46 ? "two" : "one"
  },
  de: {
    right: "Rechts", left: "Links", finish: "Ziel!", caution: "Achtung", brake: "bremsen",
    severity: (speed) => speed >= 92 ? "fünf" : speed >= 76 ? "vier" : speed >= 60 ? "drei" : speed >= 46 ? "zwei" : "eins"
  },
  fr: {
    right: "Droite", left: "Gauche", finish: "Arrivée!", caution: "attention", brake: "frein",
    severity: (speed) => speed >= 92 ? "cinq" : speed >= 76 ? "quatre" : speed >= 60 ? "trois" : speed >= 46 ? "deux" : "un"
  },
  es: {
    right: "Derecha", left: "Izquierda", finish: "Meta!", caution: "cuidado", brake: "frena",
    severity: (speed) => speed >= 92 ? "cinco" : speed >= 76 ? "cuatro" : speed >= 60 ? "tres" : speed >= 46 ? "dos" : "uno"
  },
  pt: {
    right: "Direita", left: "Esquerda", finish: "Chegada!", caution: "atenção", brake: "freia",
    severity: (speed) => speed >= 92 ? "cinco" : speed >= 76 ? "quatro" : speed >= 60 ? "três" : speed >= 46 ? "dois" : "um"
  },
  ar: {
    right: "يمين", left: "يسار", finish: "النهاية!", caution: "انتباه", brake: "فرامل",
    severity: (speed) => speed >= 92 ? "خمسة" : speed >= 76 ? "أربعة" : speed >= 60 ? "ثلاثة" : speed >= 46 ? "اثنين" : "واحد"
  },
  ja: {
    right: "右", left: "左", finish: "フィニッシュ!", caution: "注意", brake: "ブレーキ",
    severity: (speed) => speed >= 92 ? "五" : speed >= 76 ? "四" : speed >= 60 ? "三" : speed >= 46 ? "二" : "一"
  },
  zh: {
    right: "右", left: "左", finish: "终点!", caution: "注意", brake: "刹车",
    severity: (speed) => speed >= 92 ? "五" : speed >= 76 ? "四" : speed >= 60 ? "三" : speed >= 46 ? "二" : "一"
  }
};

function readPref() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function nearestDistCue(dist) {
  let best = DIST_BUCKETS[0];
  let bestDiff = Math.abs(dist - best);
  for (const d of DIST_BUCKETS) {
    const diff = Math.abs(dist - d);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = d;
    }
  }
  return `Dist${best}`;
}

function turnCue(side, turnSpeed) {
  const prefix = side > 0 ? "Right" : "Left";
  if (turnSpeed < 42) return `${prefix}HP`;
  const sev = turnSpeed >= 92 ? 5 : turnSpeed >= 76 ? 4 : turnSpeed >= 60 ? 3 : turnSpeed >= 46 ? 2 : 1;
  return `${prefix}${sev}`;
}

const CUE_LIST = [
  "Left1", "Left2", "Left3", "Left4", "Left5", "LeftHP",
  "Right1", "Right2", "Right3", "Right4", "Right5", "RightHP",
  "Dist40", "Dist50", "Dist60", "Dist70", "Dist80", "Dist90",
  "Dist100", "Dist130", "Dist150", "Dist200",
  "Caution", "Brake", "Finish"
];

export function createCoDriver({ getLang = () => "ru" } = {}) {
  let enabled = readPref();
  let lastIndex = -1;
  let lastCallDist = -1;
  let radioCtx = null;
  let radioGain = null;
  let muted = false;
  let currentLang = "";
  let activeSources = [];
  let packCache = new Map(); // lang -> Map(cue -> AudioBuffer)
  let loadingLang = null;

  function resolveLang() {
    const l = getLang?.() || "en";
    return SUPPORTED_PACKS.has(l) ? l : "en";
  }

  function ensureRadioCtx() {
    if (radioCtx || muted) return radioCtx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      radioCtx = new AC();
      radioGain = radioCtx.createGain();
      radioGain.gain.value = 0.88;
      radioGain.connect(radioCtx.destination);
    } catch {
      return null;
    }
    return radioCtx;
  }

  async function ensurePack(lang) {
    if (packCache.has(lang) || loadingLang === lang) return;
    const ac = ensureRadioCtx();
    if (!ac) return;
    loadingLang = lang;
    try {
      // Probe manifest once so missing languages degrade cleanly without 404 storms
      const map = new Map();
      let allowed = true;
      try {
        const mr = await fetch("./assets/codriver/manifest.json");
        if (mr.ok) {
          const manifest = await mr.json();
          if (Array.isArray(manifest.languages) && !manifest.languages.includes(lang)) {
            allowed = false;
          }
        }
      } catch {}
      if (!allowed) {
        packCache.set(lang, map);
        return;
      }
      await Promise.all(
        CUE_LIST.map(async (cue) => {
          try {
            const res = await fetch(`./assets/codriver/${lang}/${cue}.ogg`);
            if (!res.ok) return;
            const buf = await res.arrayBuffer();
            const audioBuf = await ac.decodeAudioData(buf);
            map.set(cue, audioBuf);
          } catch {}
        })
      );
      packCache.set(lang, map);
    } finally {
      if (loadingLang === lang) loadingLang = null;
    }
  }

  function stopPlayback() {
    for (const src of activeSources) {
      try { src.stop(); } catch {}
    }
    activeSources = [];
    try { window.speechSynthesis?.cancel(); } catch {}
  }

  // Short rally intercom squelch / chirp filtered through a cabin radio bandpass
  function chirp(ac, when, pitch = 920, dur = 0.042, vol = 0.032) {
    const osc = ac.createOscillator();
    const bp = ac.createBiquadFilter();
    const gain = ac.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(pitch, when);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.86, when + dur);
    bp.type = "bandpass";
    bp.frequency.value = 1480;
    bp.Q.value = 2.4;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(vol, when + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(bp).connect(gain).connect(ac.destination);
    osc.start(when);
    osc.stop(when + dur + 0.01);
  }

  function speakFallback(text, lang, urgency = 0) {
    const synth = window.speechSynthesis;
    if (!synth || !text) return;
    try {
      synth.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = lang === "ru" ? "ru-RU" : lang === "de" ? "de-DE" : lang === "fr" ? "fr-FR" : lang === "es" ? "es-ES" : lang === "pt" ? "pt-BR" : lang === "ja" ? "ja-JP" : lang === "zh" ? "zh-CN" : lang === "ar" ? "ar-SA" : "en-US";
      utter.rate = urgency > 0.5 ? 1.22 : 1.12;
      utter.pitch = 0.94;
      utter.volume = 0.82;
      synth.speak(utter);
    } catch {}
  }

  function playCues(cues, fallbackText, urgency = 0) {
    if (!enabled || muted) return;
    const lang = resolveLang();
    if (lang !== currentLang) {
      currentLang = lang;
      ensurePack(lang);
    }
    const ac = ensureRadioCtx();
    const pack = packCache.get(lang);

    // Prefer real pre-baked rally clips scheduled gaplessly on AudioContext timeline
    if (ac && ac.state === "running" && pack && cues.every((c) => pack.has(c))) {
      stopPlayback();
      let t = ac.currentTime + 0.01;
      // Opening intercom click/chirp
      chirp(ac, t, urgency > 0.5 ? 1160 : 880, urgency > 0.5 ? 0.055 : 0.036, urgency > 0.5 ? 0.042 : 0.028);
      t += urgency > 0.5 ? 0.058 : 0.04;
      for (let i = 0; i < cues.length; i++) {
        const buf = pack.get(cues[i]);
        const src = ac.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = urgency > 0.5 ? 1.07 : 1.02;
        src.connect(radioGain);
        src.start(t);
        activeSources.push(src);
        src.onended = () => {
          const idx = activeSources.indexOf(src);
          if (idx >= 0) activeSources.splice(idx, 1);
        };
        t += buf.duration / src.playbackRate.value + 0.035;
      }
      // Subtle closing squelch click
      chirp(ac, t, 640, 0.022, 0.014);
      return;
    }

    // Load pack asynchronously in the background if not fetched yet
    if (!pack && ac) ensurePack(lang);

    // Fallback to SpeechSynthesis only if real clips aren't ready for this language
    if (ac && ac.state === "running") {
      chirp(ac, ac.currentTime, urgency > 0.5 ? 1140 : 880, 0.048, 0.032);
    }
    speakFallback(fallbackText, lang, urgency);
  }

  return {
    get enabled() { return enabled; },
    setEnabled(flag) {
      enabled = !!flag;
      try { localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0"); } catch {}
      if (!enabled) stopPlayback();
      else {
        const lang = resolveLang();
        currentLang = lang;
        ensurePack(lang);
      }
    },
    setMuted(flag) {
      muted = !!flag;
      if (muted) stopPlayback();
    },
    wake() {
      const ac = ensureRadioCtx();
      if (ac && ac.state === "suspended") ac.resume().catch(() => {});
      const lang = resolveLang();
      if (lang !== currentLang || !packCache.has(lang)) {
        currentLang = lang;
        ensurePack(lang);
      }
    },
    reset() {
      lastIndex = -1;
      lastCallDist = -1;
      stopPlayback();
    },
    update(note, index, meters, speedKmh) {
      if (!enabled || muted || !note || speedKmh < 12) return;
      const langNow = resolveLang();
      if (langNow !== currentLang) {
        currentLang = langNow;
        ensurePack(langNow);
      }

      const [apex, , side, turnSpeed] = note;
      const dist = Math.round(apex - meters);
      const dict = FALLBACK_COPY[langNow] || FALLBACK_COPY.en;

      if (index !== lastIndex && dist > 18 && dist < Math.max(95, speedKmh * 3.1)) {
        lastIndex = index;
        lastCallDist = dist;
        if (side === 0) {
          playCues(["Finish"], dict.finish, 0.3);
          return;
        }
        const turn = turnCue(side, turnSpeed);
        const dir = side > 0 ? dict.right : dict.left;
        const sev = dict.severity(turnSpeed);
        const over = speedKmh > turnSpeed + 18;
        if (over) {
          playCues([turn, "Brake"], `${dir} ${sev}, ${dict.brake}!`, 1);
        } else if (dist >= 36) {
          const distCue = nearestDistCue(dist);
          const distNum = distCue.slice(4);
          playCues([distCue, turn], `${distNum}, ${dir} ${sev}`, 0);
        } else {
          playCues([turn], `${dir} ${sev}`, 0);
        }
      } else if (index === lastIndex && side !== 0 && dist <= 32 && dist > 6 && lastCallDist > 55 && speedKmh > turnSpeed + 14) {
        lastCallDist = dist;
        playCues(["Caution", "Brake"], `${dict.caution}, ${dict.brake}!`, 1);
      }
    },
    dispose() {
      stopPlayback();
      packCache.clear();
      if (radioCtx && radioCtx.state !== "closed") radioCtx.close().catch(() => {});
      radioCtx = null;
      radioGain = null;
    }
  };
}
