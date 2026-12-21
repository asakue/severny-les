import { driverBook } from "./driverBook.js";
export const onlineBoard = (() => {
    const sprintTickLimit = 144e3, sprintByteLimit = 135e4;
    const sprintAxes = ["steer", "throttle", "brake", "handbrake"];
    function allowedAxis(i, value, digital) {
      if (!Number.isFinite(value) || value > 1) return false;
      return i === 0 ? value >= -1 && (!digital || Number.isInteger(value)) : value >= 0;
    }
    function createSprintTape() {
      let bytes = new Uint8Array(1024), view = new DataView(bytes.buffer);
      bytes[0] = 1;
      let end = 1, last = 0, repeats = 0, count = 0, invalid = false;
      const previous = [0, 0, 0, 0];
      function step(input) {
        if (invalid) return;
        if (count >= sprintTickLimit) {
          invalid = true;
          return;
        }
        const flags = (input.digital ? 1 : 0) | (input.assist === false ? 0 : 2);
        let tags = 0, size = 4;
        for (let i = 0; i < 4; i++) {
          const v = input[sprintAxes[i]];
          if (!allowedAxis(i, v, flags & 1)) {
            invalid = true;
            return;
          }
          if (Object.is(v, previous[i])) continue;
          const code = Object.is(v, 0) ? 1 : v === 1 ? 2 : 3;
          tags |= code << 2 * i;
          if (code === 3) size += 8;
          previous[i] = v;
        }
        count++;
        if (last && tags === 0 && bytes[last + 2] === flags && repeats < 65535) {
          view.setUint16(last, ++repeats, true);
          return;
        }
        if (end + size > sprintByteLimit) {
          invalid = true;
          return;
        }
        if (end + size > bytes.length) {
          const next = new Uint8Array(Math.min(sprintByteLimit, bytes.length * 2));
          next.set(bytes);
          bytes = next;
          view = new DataView(bytes.buffer);
        }
        last = end;
        repeats = 1;
        view.setUint16(end, 1, true);
        bytes[end + 2] = flags;
        bytes[end + 3] = tags;
        end += 4;
        for (let i = 0; i < 4; i++) if ((tags >> 2 * i & 3) === 3) {
          view.setFloat64(end, previous[i], true);
          end += 8;
        }
      }
      function encode() {
        if (invalid || !count) return null;
        let binary = "";
        for (let at = 0; at < end; at += 8192) {
          binary += String.fromCharCode(...bytes.subarray(at, Math.min(end, at + 8192)));
        }
        return btoa(binary);
      }
      return { step, encode, get count() {
        return count;
      } };
    }
    const api = "https://minus34-records.minus34-rally.workers.dev";
    const enabled = /^https:\/\/[a-z0-9.-]+$/.test(api) && location.protocol === "https:";
    const prefix = "minus34.ranks.v1.";
    const memory = /* @__PURE__ */ new Map(), saving = /* @__PURE__ */ new Map(), failed = /* @__PURE__ */ new Set();
    function read(field, name = driverBook.name) {
      const key = prefix + field + "." + name;
      try {
        return localStorage.getItem(key) ?? memory.get(key) ?? null;
      } catch {
        return memory.get(key) ?? null;
      }
    }
    function write(field, name, value) {
      const key = prefix + field + "." + name;
      memory.set(key, value);
      try {
        localStorage.setItem(key, value);
      } catch {
      }
    }
    function consent(name = driverBook.name) {
      return name ? read("share", name) : null;
    }
    function choose(name, publish) {
      if (enabled && name) write("share", name, publish ? "yes" : "no");
    }
    function identity(name) {
      let token = read("key", name);
      if (!/^[a-f0-9]{64}$/.test(token || "")) {
        token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (v) => v.toString(16).padStart(2, "0")).join("");
        write("key", name, token);
      }
      return token;
    }
    async function request(path, data) {
      if (!enabled) throw Error("disabled");
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), data?.replay ? 35e3 : 8500);
      const keepalive = !data?.replay || data.replay.length <= 60 * 1024;
      try {
        const response = await fetch(api + "/v1/" + path, {
          method: data ? "POST" : "GET",
          credentials: "omit",
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
          referrerPolicy: "no-referrer",
          ...data ? { body: JSON.stringify(data), headers: { "Content-Type": "application/json" }, keepalive } : {}
        });
        if (!response.ok) throw Object.assign(Error("records"), { status: response.status });
        return await response.json();
      } finally {
        clearTimeout(timeout);
      }
    }
    function start(mode) {
      const name = driverBook.name;
      if (!enabled) return null;
      if (name === "") {
        void request("guest-start", { mode }).catch(() => {
        });
        return null;
      }
      if (!name || consent() !== "yes") return null;
      const country = driverBook.country(name), token = identity(name), key = mode + ":" + name;
      const splits = [], tape = mode === "sprint" ? createSprintTape() : null;
      let sent = 0, ended = false, lastBucket = 0;
      const started = request("start", { token, mode }).then(({ runId, playerId }) => {
        if (!runId || !playerId) throw Error("start");
        write("id", name, playerId);
        return runId;
      }).catch(() => null);
      let delivery = Promise.resolve();
      function send(meters, timeMs, finished) {
        if (ended || meters <= sent || timeMs < 1) return;
        sent = meters;
        ended = finished;
        const payload = { token, name, country, meters, timeMs, finished, splits: [...splits] };
        const report = async () => {
          const runId = await started;
          if (!runId) throw Error("offline");
          if (consent(name) !== "yes") return;
          if (tape) {
            payload.replay = tape.encode();
            if (!payload.replay) throw Error("local_only");
          }
          const result = await request("score", { ...payload, runId });
          if (!result.accepted) throw Error("unconfirmed");
        };
        delivery = delivery.then(report).then(() => failed.delete(key), () => {
          failed.add(key);
          if (sent === meters && !finished) sent = 0;
        }).finally(() => {
          if (saving.get(key) === deliveryForThisReport) saving.delete(key);
        });
        const deliveryForThisReport = delivery;
        saving.set(key, delivery);
        return delivery;
      }
      return {
        progress(meters, seconds, force = false) {
          if (mode !== "rally" || meters < 1) return;
          const bucket = Math.floor(meters / 1e3);
          if (!force && bucket <= lastBucket) return;
          lastBucket = bucket;
          return send(Math.floor(meters), Math.round(seconds * 1e3), false);
        },
        checkpoint(meters, seconds, input) {
          if (tape && !ended) tape.step(input);
          if (mode === "sprint" && splits.length < 4 && meters >= (splits.length + 1) * 500) splits.push(Math.round(seconds * 1e3));
        },
        finish(seconds) {
          if (mode !== "sprint" || ended || splits.length !== 4) return;
          const ms = Math.round(seconds * 1e3);
          splits.push(ms);
          return send(2500, ms, true);
        }
      };
    }
    async function list(mode, offset, near = false) {
      const key = mode + ":" + driverBook.name;
      if (saving.has(key)) await saving.get(key);
      const player = consent() === "yes" && read("id");
      const extra = player ? "&player=" + encodeURIComponent(player) + (near ? "&near=1" : "") : "";
      const result = await request("board?mode=" + mode + "&offset=" + offset + "&limit=100" + extra);
      if (!Array.isArray(result.rows) || !Number.isSafeInteger(result.total)) throw Error("board");
      return result;
    }
    return {
      enabled,
      choose,
      consent,
      start,
      list,
      get id() {
        return driverBook.name ? read("id") : null;
      },
      failed: (mode) => failed.has(mode + ":" + driverBook.name)
    };
  })();
