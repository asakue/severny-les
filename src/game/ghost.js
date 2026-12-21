// Atmospheric Ghost Car recorder, storage, and 3D fog-light renderer.
// Uses compact 10 Hz pose snapshots ([t, x, s, y, body, brake, speed]) and renders
// a lightweight translucent silhouette with glowing red taillights & warm headlamp
// cones so racing your PB feels alive in the winter mist without hurting FPS.

const STORAGE_PREFIX = "minus34.ghost.v1.";
const SAMPLE_INTERVAL = 0.1; // 10 Hz
const MAX_SAMPLES = 900;     // up to 90s sprint or first 90s of rally PB

export function createGhostRecorder() {
  let samples = [];
  let nextT = 0;

  return {
    reset() {
      samples = [];
      nextT = 0;
    },
    sample(car) {
      if (!car || car.crashing || car.t < nextT || samples.length >= MAX_SAMPLES) return;
      nextT = car.t + SAMPLE_INTERVAL;
      samples.push([
        Math.round(car.t * 100) / 100,
        Math.round(car.x * 100) / 100,
        Math.round(car.s * 100) / 100,
        Math.round((car.roadY + car.ht) * 100) / 100,
        Math.round(car.body * 1000) / 1000,
        car.brake > 0.15 ? 1 : 0,
        Math.round(car.speed * 10) / 10
      ]);
    },
    finish() {
      return samples.slice();
    },
    get count() {
      return samples.length;
    }
  };
}

export function saveGhost(key, samples, meta = {}) {
  if (!key || !Array.isArray(samples) || samples.length < 5) return false;
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify({ meta, samples }));
    return true;
  } catch {
    // Evict oldest ghost if quota is tight
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(STORAGE_PREFIX)) keys.push(k);
      }
      if (keys.length) localStorage.removeItem(keys[0]);
      localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify({ meta, samples }));
      return true;
    } catch {
      return false;
    }
  }
}

export function loadGhost(key) {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!Array.isArray(data?.samples) || data.samples.length < 2) return null;
    return data;
  } catch {
    return null;
  }
}

export function createGhostVisual(THREE, world) {
  const root = new THREE.Group();
  root.name = "Ghost car";
  root.visible = false;

  // Low-cost dark translucent chassis silhouette (2 boxes = 2 draw calls)
  const bodyMat = new THREE.MeshBasicMaterial({
    color: 0x0b1018,
    transparent: true,
    opacity: 0.42,
    depthWrite: false
  });
  const lower = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.56, 4.18), bodyMat);
  lower.position.y = 0.54;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.46, 2.08), bodyMat);
  cabin.position.set(0, 1.03, 0.12);
  root.add(lower, cabin);

  // Glowing red taillights + brake intensity pulse
  const tailMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.4, 0.14, 0.08),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    toneMapped: false
  });
  const haloTex = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, "rgba(255,80,45,1)");
    g.addColorStop(0.28, "rgba(255,36,24,0.55)");
    g.addColorStop(1, "rgba(255,20,10,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tx = new THREE.CanvasTexture(c);
    return tx;
  })();
  const tailHaloMat = new THREE.SpriteMaterial({
    map: haloTex,
    color: 0xff4230,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  for (const sx of [-0.62, 0.62]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.11, 0.04), tailMat);
    lamp.position.set(sx, 0.76, 2.1);
    const halo = new THREE.Sprite(tailHaloMat);
    halo.position.set(sx, 0.76, 2.16);
    halo.scale.set(1.15, 0.68, 1);
    root.add(lamp, halo);
  }

  // Warm ghostly headlamp mist cones
  const beamTex = (() => {
    const c = document.createElement("canvas");
    c.width = 64; c.height = 128;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, "rgba(255,220,175,0.42)");
    g.addColorStop(0.45, "rgba(255,208,160,0.14)");
    g.addColorStop(1, "rgba(255,200,150,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(26, 0); ctx.lineTo(38, 0);
    ctx.lineTo(64, 128); ctx.lineTo(0, 128);
    ctx.closePath(); ctx.fill();
    return new THREE.CanvasTexture(c);
  })();
  const beamGeo = new THREE.PlaneGeometry(3.4, 14);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    map: beamTex,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.set(0, 0.28, -9.0);
  root.add(beam);

  world.add(root);

  let data = null;
  let enabled = true;
  let lastDelta = null;

  function interpolatePose(t) {
    const arr = data?.samples;
    if (!arr || !arr.length) return null;
    if (t <= arr[0][0]) return arr[0];
    if (t >= arr[arr.length - 1][0]) return null;
    let lo = 0, hi = arr.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid][0] <= t) lo = mid;
      else hi = mid;
    }
    const a = arr[lo], b = arr[hi];
    const span = Math.max(1e-4, b[0] - a[0]);
    const f = (t - a[0]) / span;
    return [
      t,
      a[1] + (b[1] - a[1]) * f,
      a[2] + (b[2] - a[2]) * f,
      a[3] + (b[3] - a[3]) * f,
      a[4] + (b[4] - a[4]) * f,
      f > 0.5 ? b[5] : a[5],
      a[6] + (b[6] - a[6]) * f
    ];
  }

  return {
    setData(ghostData) {
      data = ghostData;
      lastDelta = null;
    },
    setEnabled(flag) {
      enabled = !!flag;
      if (!enabled) root.visible = false;
    },
    get hasData() {
      return !!data?.samples?.length;
    },
    get delta() {
      return lastDelta;
    },
    update(car, active) {
      if (!enabled || !active || !data || !car) {
        root.visible = false;
        lastDelta = null;
        return null;
      }
      const p = interpolatePose(car.t);
      if (!p) {
        root.visible = false;
        lastDelta = null;
        return null;
      }
      const dist = Math.abs(p[2] - car.s);
      root.visible = dist > 2.2 && dist < 115;
      if (root.visible) {
        root.position.set(p[1], p[3], -p[2]);
        root.rotation.y = -p[4];
        const braking = p[5] > 0;
        const fade = Math.max(0.12, Math.min(1, 1 - (dist - 40) / 75));
        tailMat.color.setRGB(braking ? 3.8 : 2.1, braking ? 0.16 : 0.12, 0.08);
        tailHaloMat.opacity = (braking ? 0.96 : 0.62) * fade;
        bodyMat.opacity = 0.42 * fade;
        beamMat.opacity = 0.52 * fade;
      }
      const avgSpeed = Math.max(8, (car.speed + p[6]) * 0.5);
      lastDelta = (p[2] - car.s) / avgSpeed; // positive = ghost ahead (behind PB)
      return lastDelta;
    },
    dispose() {
      world.remove(root);
      haloTex.dispose();
      beamTex.dispose();
      bodyMat.dispose();
      tailMat.dispose();
      tailHaloMat.dispose();
      beamMat.dispose();
      beamGeo.dispose();
      root.traverse((o) => {
        if (o.geometry && o.geometry !== beamGeo) o.geometry.dispose();
      });
    }
  };
}
