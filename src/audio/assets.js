// Asynchronous binary audio & 3D asset cache shared globally across mode switches.
// Decodes OGG/Opus (with M4A/AAC fallback) off the critical startup frame so
// switching Rally <-> Sprint never re-fetches or re-decodes assets.

const cache = {
  wave: null,
  wiper: null,
  impact: null,
  entryBuffer: null,
  pioneerModel: null,
  codec: null,
  promises: new Map()
};

function detectCodec() {
  if (cache.codec) return cache.codec;
  const test = document.createElement("audio");
  const canOpus = test.canPlayType('audio/ogg; codecs="opus"');
  cache.codec = canOpus === "probably" || canOpus === "maybe" ? "ogg" : "m4a";
  return cache.codec;
}

async function fetchDecode(name, targetSampleRate, stereo = false) {
  const ext = detectCodec();
  const fallbacks = ext === "ogg" ? ["ogg", "m4a"] : ["m4a", "ogg"];
  let lastError = null;
  for (const format of fallbacks) {
    try {
      const res = await fetch(`./assets/audio/${name}.${format}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${name}.${format}`);
      const buf = await res.arrayBuffer();
      const channels = stereo ? 2 : 1;
      const offline = new OfflineAudioContext(channels, 1, targetSampleRate);
      const decoded = await offline.decodeAudioData(buf);
      // Resample accurately to targetSampleRate if the browser decoded at device rate
      if (decoded.sampleRate === targetSampleRate && decoded.numberOfChannels === channels) {
        return decoded;
      }
      const frames = Math.max(1, Math.round(decoded.duration * targetSampleRate));
      const resampler = new OfflineAudioContext(channels, frames, targetSampleRate);
      const src = resampler.createBufferSource();
      src.buffer = decoded;
      src.connect(resampler.destination);
      src.start(0);
      return await resampler.startRendering();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error(`Failed to load audio asset: ${name}`);
}

function fitLength(channelData, exactLength) {
  if (channelData.length === exactLength) return channelData;
  const out = new Float32Array(exactLength);
  out.set(channelData.subarray(0, Math.min(exactLength, channelData.length)));
  return out;
}

export function loadWavePCM() {
  if (cache.wave) return Promise.resolve(cache.wave);
  if (!cache.promises.has("wave")) {
    cache.promises.set("wave", fetchDecode("wave", 8000, false)
      .then((buf) => {
        cache.wave = fitLength(buf.getChannelData(0), 144000);
        return cache.wave;
      })
      .catch((err) => {
        console.warn("Wave audio preload failed:", err);
        cache.promises.delete("wave");
        return null;
      }));
  }
  return cache.promises.get("wave");
}

export function loadWiperPCM() {
  if (cache.wiper) return Promise.resolve(cache.wiper);
  if (!cache.promises.has("wiper")) {
    cache.promises.set("wiper", fetchDecode("wiper", 48000, false)
      .then((buf) => {
        cache.wiper = fitLength(buf.getChannelData(0), 472320);
        return cache.wiper;
      })
      .catch((err) => {
        console.warn("Wiper audio preload failed:", err);
        cache.promises.delete("wiper");
        return null;
      }));
  }
  return cache.promises.get("wiper");
}

export function loadImpactPCM() {
  if (cache.impact) return Promise.resolve(cache.impact);
  if (!cache.promises.has("impact")) {
    cache.promises.set("impact", fetchDecode("impact", 48000, false)
      .then((buf) => {
        cache.impact = fitLength(buf.getChannelData(0), 284160);
        return cache.impact;
      })
      .catch((err) => {
        console.warn("Impact audio preload failed:", err);
        cache.promises.delete("impact");
        return null;
      }));
  }
  return cache.promises.get("impact");
}

export function loadEntryBuffer(audioContext) {
  if (cache.entryBuffer && cache.entryBuffer.sampleRate === audioContext.sampleRate) {
    return Promise.resolve(cache.entryBuffer);
  }
  if (!cache.promises.has("entry")) {
    cache.promises.set("entry", fetchDecode("entry", audioContext.sampleRate, true)
      .then((decoded) => {
        cache.entryBuffer = decoded;
        return decoded;
      })
      .catch((err) => {
        console.warn("Entry audio preload failed:", err);
        cache.promises.delete("entry");
        return null;
      }));
  }
  return cache.promises.get("entry");
}

export function getCachedAudio() {
  return cache;
}

export function preloadAudioAssets() {
  // Kick off background fetch & decode during idle time so first race frame never stalls
  const run = () => {
    void loadWiperPCM();
    void loadImpactPCM();
    void loadWavePCM();
  };
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 1500 });
  else setTimeout(run, 350);
}

export async function loadPioneerFaceGLB(GLTFLoaderClass) {
  if (cache.pioneerModel) return cache.pioneerModel;
  if (!cache.promises.has("pioneer-glb")) {
    const loader = new GLTFLoaderClass();
    cache.promises.set("pioneer-glb", new Promise((resolve, reject) => {
      loader.load("./assets/models/pioneer-face.glb", (gltf) => {
        cache.pioneerModel = gltf.scene;
        resolve(gltf.scene);
      }, undefined, (err) => {
        cache.promises.delete("pioneer-glb");
        reject(err);
      });
    }));
  }
  return cache.promises.get("pioneer-glb");
}
