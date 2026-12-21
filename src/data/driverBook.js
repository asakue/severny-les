import { countryNames } from "./countryNames.js";
export const driverBook = (() => {
    const selected = "minus34.driver.v1", store = /* @__PURE__ */ new Map();
    let persistent = true;
    function read(key2) {
      if (persistent) try {
        return localStorage.getItem(key2);
      } catch {
        persistent = false;
      }
      return store.get(key2) ?? null;
    }
    function write(key2, value) {
      store.set(key2, value);
      if (persistent) try {
        localStorage.setItem(key2, value);
      } catch {
        persistent = false;
      }
    }
    function clean(text) {
      const str = text.normalize("NFC").replace(/[\p{Cc}\p{Bidi_Control}\u200B\uFEFF]/gu, "").trim().replace(/\s+/gu, " ");
      return Array.from(str).slice(0, 20).join("").trim();
    }
    function valid(name2) {
      return /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(name2);
    }
    const stored = read(selected);
    let name = stored === null ? null : clean(stored);
    if (name && !valid(name)) name = null;
    const flagKey = (who) => "minus34.country.v1." + who;
    function country(who = name) {
      if (!who) return "";
      const code = read(flagKey(who));
      return code && Object.hasOwn(countryNames, code) ? code : "";
    }
    function choose(text, code) {
      name = clean(text);
      if (name && code !== void 0) write(flagKey(name), Object.hasOwn(countryNames, code) ? code : "");
      write(selected, name);
    }
    const leaderboard = (base) => base + ".driver.";
    const key = (base, who = name) => who ? leaderboard(base) + who : base;
    function best(base) {
      const value = Number(read(key(base)));
      return Number.isFinite(value) && value > 0 ? value : null;
    }
    function improve(base, value, distance) {
      const prior = best(base);
      if (prior !== null && (distance ? prior >= value : prior <= value)) return prior;
      write(key(base), String(value));
      return value;
    }
    function results(base, distance) {
      const prefix = leaderboard(base);
      const names = /* @__PURE__ */ new Set();
      function collect(id) {
        if (!id?.startsWith(prefix)) return;
        const who = id.slice(prefix.length);
        if (clean(who) === who && valid(who)) names.add(who);
      }
      for (const id of store.keys()) collect(id);
      if (persistent) try {
        for (let i = 0; i < localStorage.length; i++) collect(localStorage.key(i));
      } catch {
        persistent = false;
      }
      const rows = [];
      for (const who of names) {
        const score = Number(read(key(base, who)));
        if (Number.isFinite(score) && score > 0) rows.push({ who, score });
      }
      return rows.sort((a, b) => (distance ? b.score - a.score : a.score - b.score) || a.who.localeCompare(b.who));
    }
    return { get name() {
      return name;
    }, get persistent() {
      return persistent;
    }, clean, valid, choose, country, best, improve, results };
  })();
